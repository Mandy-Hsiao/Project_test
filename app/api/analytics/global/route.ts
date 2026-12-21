import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: '未授權存取' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, audit_ticket_id, audit_access_expires_at')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: '僅限總管理員調閱' }, { status: 403 })
  }

  const now = new Date()
  const expiresAt = profile.audit_access_expires_at
    ? new Date(profile.audit_access_expires_at)
    : null

  if (!profile.audit_ticket_id || !expiresAt || expiresAt <= now) {
    return NextResponse.json(
      { error: '需申請特定需求單授權後方可調閱全局統計', requireTicket: true },
      { status: 403 },
    )
  }

  try {
    const adminDb = createAdminClient()
    const { data: trends, error } = await adminDb
      .from('anonymized_query_trends')
      .select('query_date, topic_category, total_queries, positive_count, negative_count')
      .limit(100)

    if (error) throw error

    return NextResponse.json({
      ticketId: profile.audit_ticket_id,
      expiresAt: profile.audit_access_expires_at,
      trends: trends ?? [],
    })
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 })
  }
}