import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { NextResponse } from 'next/server'

export async function POST(req: Request) {
  try {
    const { ticketId, reason } = await req.json()

    // 驗證需求單號與調閱事由（例如要求至少 5 碼以上）
    if (!ticketId || ticketId.trim().length < 5 || !reason || reason.trim().length < 4) {
      return NextResponse.json(
        { error: '請填寫有效的特定需求單編號（至少 5 碼）與完整調閱事由' },
        { status: 400 },
      )
    }

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: '未登入系統' }, { status: 401 })
    }

    // 檢查是否為總管理員 (admin)
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profileError || profile?.role !== 'admin') {
      return NextResponse.json(
        { error: '權限不足：僅限總管理員可提交特定需求單調閱申請' },
        { status: 403 },
      )
    }

    // 設定授權效期為核准後 24 小時自動失效
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const adminDb = createAdminClient()

    const { error: updateError } = await adminDb
      .from('profiles')
      .update({
        audit_ticket_id: ticketId.trim().toUpperCase(),
        audit_access_expires_at: expiresAt,
      })
      .eq('id', user.id)

    if (updateError) {
      console.error('[Request Audit API] Update error:', updateError)
      return NextResponse.json({ error: '需求單授權寫入失敗' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      ticketId: ticketId.trim().toUpperCase(),
      expiresAt,
    })
  } catch (error) {
    console.error('[Request Audit API] Unexpected error:', error)
    return NextResponse.json({ error: '伺服器處理申請時發生錯誤' }, { status: 500 })
  }
}