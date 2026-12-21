import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function json(payload: Record<string, unknown>, status = 200) {
  return NextResponse.json(payload, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

function validPdfPath(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1024 &&
    value === value.trim() &&
    !value.includes('\\') &&
    ![...value].some(c =>
      c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127
    ) &&
    !value.split('/').some(
      part => !part || part === '.' || part === '..'
    ) &&
    value.toLowerCase().endsWith('.pdf')
}

function validPage(value: unknown): value is number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 1
}

export async function POST(request: Request) {

  const authHeader = request.headers.get('authorization') || ''
  const tokenMatch = /^Bearer ([^\s]+)$/i.exec(authHeader)

  if (!tokenMatch) {
    return json({ error: '請先登入 SOP 智能知識庫。' }, 401)
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return json({ error: '請求格式不正確。' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: '請求格式不正確。' }, 400)
  }

  const { path, page } = body as {
    path?: unknown
    page?: unknown
  }

  if (!validPdfPath(path) || !validPage(page)) {
    return json({ error: '原始 PDF 路徑或頁碼不正確。' }, 400)
  }

  const appUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  const appKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

  const storageUrl = process.env.SOP_STORAGE_SUPABASE_URL
  const storageKey = process.env.SOP_STORAGE_SUPABASE_SERVICE_ROLE_KEY
  const bucket = process.env.SOP_STORAGE_BUCKET || 'Document'

  if (!appUrl || !appKey || !storageUrl || !storageKey || !bucket) {
    console.error('[SOP source] missing configuration')

    return json({
      error: '原始文件服務尚未完成設定，請聯絡管理者。',
    }, 503)
  }

  try {

    // ========================================
    // 1. 驗證登入身分
    // ========================================

    const token = tokenMatch[1]!

    const appClient = createClient(appUrl, appKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    })

    const { data: authData, error: authError } =
      await appClient.auth.getUser(token)

    if (authError || !authData?.user) {
      return json({
        error: '登入狀態已失效，請重新登入。',
      }, 401)
    }

    // ========================================
    // 2. 判斷是否為具有完整閱讀權限的試用帳號
    // ========================================

    const isTrialAccount =
      authData.user.app_metadata?.sop_trial_read_all === true

    if (isTrialAccount) {

      console.info(
        '[SOP source] 試用帳號：允許讀取所有 SOP PDF'
      )

    } else {

      // ========================================
      // 3. 一般帳號維持原有逐檔權限檢查
      // ========================================

      const { data: access, error: accessError } =
        await appClient
          .from('sop_document_access')
          .select('storage_path')
          .eq('user_id', authData.user.id)
          .eq('storage_path', path)
          .maybeSingle()

      if (accessError) {
        console.error(
          '[SOP source] ACL query failed:',
          accessError.code || 'UnknownError'
        )

        return json({
          error: '文件權限服務暫時無法使用。',
        }, 503)
      }

      if (!access) {
        return json({
          error: '您的帳號尚未取得此原始文件的閱讀權限。',
        }, 403)
      }
    }

    // ========================================
    // 4. 連線至存放原始 PDF 的 Supabase Project
    // ========================================

    const storageClient = createClient(
      storageUrl,
      storageKey,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      }
    )

    // ========================================
    // 5. 動態產生 PDF Signed URL
    // ========================================

    const { data: signedData, error: signedError } =
      await storageClient.storage
        .from(bucket)
        .createSignedUrl(path, 900)

    if (signedError || !signedData?.signedUrl) {

      console.error(
        '[SOP source] storage signing failed:',
        {
          bucket,
          path,
          error: signedError?.name,
          message: signedError?.message,
        }
      )

      return json({
        error: '無法取得原始 PDF，請確認文件是否存在。',
      }, 404)
    }

    // ========================================
    // 6. 開啟 PDF 對應頁碼
    // ========================================

    const signedUrl = new URL(signedData.signedUrl)

    if (signedUrl.protocol !== 'https:') {
      return json({
        error: '原始文件網址格式不正確。',
      }, 502)
    }

    signedUrl.hash = `page=${page}`

    console.info('[SOP source] PDF 簽署成功')

    return json({
      signed_url: signedUrl.toString(),
      expires_in: 900,
    })

  } catch (error: unknown) {

    console.error(
      '[SOP source] request failed:',
      error instanceof Error
        ? error.name
        : 'UnknownError'
    )

    return json({
      error: '原始文件服務暫時無法使用。',
    }, 503)
  }
}