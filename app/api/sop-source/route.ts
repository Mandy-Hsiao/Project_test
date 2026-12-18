import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// Only the server can read the original-document project's secret.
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
    ![...value].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
    !value.split('/').some((part: string) => !part || part === '.' || part === '..') &&
    value.toLowerCase().endsWith('.pdf')
}

function validPage(value: unknown): value is number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) && value >= 1
}

export async function POST(request: Request) {
  // Never accept a user ID, bucket name, or file URL supplied by the browser.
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

  const { path, page } = body as { path?: unknown; page?: unknown }
  if (!validPdfPath(path) || !validPage(page)) {
    return json({ error: '原始 PDF 路徑或頁碼不正確。' }, 400)
  }

  const appUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const appKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

  const storageUrl = process.env.SOP_STORAGE_SUPABASE_URL
  const storageKey = process.env.SOP_STORAGE_SUPABASE_SERVICE_ROLE_KEY
  const bucket = process.env.SOP_STORAGE_BUCKET || 'Document'

  if (!appUrl || !appKey || !storageUrl || !storageKey || !bucket) {
    console.error('[SOP source] missing server or application configuration')
    return json({ error: '原始文件服務尚未完成設定，請聯絡管理者。' }, 503)
  }

  try {
    // Project~: verify the real user against the Auth server.
    const token = tokenMatch[1]!
    const appClient = createClient(appUrl, appKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    })

    const { data: authData, error: authError } = await appClient.auth.getUser(token)

    if (authError || !authData?.user) {
      return json({ error: '登入狀態已失效，請重新登入。' }, 401)
    }

    // Authorize using an administrator-managed ACL on Project~.
    // NEVER let client-writable chat_messages.sources grant file access.
    const { data: access, error: accessError } = await appClient
      .from('sop_document_access')
      .select('storage_path')
      .eq('user_id', authData.user.id)
      .eq('storage_path', path)
      .maybeSingle()

    if (accessError) {
      console.error('[SOP source] ACL query failed:', accessError.code || 'UnknownError')
      return json({ error: '文件權限服務暫時無法使用。' }, 503)
    }

    if (!access) {
      return json({ error: '您的帳號尚未取得此原始文件的閱讀權限。' }, 403)
    }

    // Database_Beforechunk / Project_Database: privileged client is created
    // ONLY after the real user and exact document permission are confirmed.
    // Do not pass the Project~ user token or the browser's credentials here.
    const storageClient = createClient(storageUrl, storageKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })

    const { data: signedData, error: signedError } = await storageClient.storage
      .from(bucket)
      .createSignedUrl(path, 900)

    if (signedError || !signedData?.signedUrl) {
      console.error('[SOP source] storage signing failed:', signedError?.name || 'missing signed URL')
      return json({ error: '無法取得原始 PDF，請確認原始文件專案、Bucket 及檔案路徑。' }, 404)
    }

    const signedUrl = new URL(signedData.signedUrl)
    if (signedUrl.protocol !== 'https:' && signedUrl.protocol !== 'http:') {
      return json({ error: '原始文件網址格式不正確。' }, 502)
    }

    // Keep the signature query intact and use the PDF page fragment.
    signedUrl.hash = `page=${page}`

    // Do not write the signed URL, service key or access token into logs or DB.
    return json({ signed_url: signedUrl.toString(), expires_in: 900 })
  } catch (error: unknown) {
    console.error('[SOP source] request failed:', error instanceof Error ? error.name : 'UnknownError')
    return json({ error: '原始文件服務暫時無法使用。' }, 503)
  }
}
