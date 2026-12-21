import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { NextResponse } from 'next/server'

export async function GET(req: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: '未授權存取' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const scope = (searchParams.get('scope') as 'global' | 'department' | 'personal') || 'personal'
    const department = searchParams.get('department') || ''

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, department')
      .eq('id', user.id)
      .single()

    if (profileError) {
      console.warn('[Analytics API] Profile error:', profileError.message)
    }

    const userRole = (profile?.role as 'admin' | 'manager' | 'user') || 'user'
    const userDept = profile?.department || ''

    // 彙總統計數據（global / department）嚴格限制僅總管理員可檢視
    if ((scope === 'global' || scope === 'department') && userRole !== 'admin') {
      return NextResponse.json(
        { error: '權限不足：去識別化彙總統計數據僅限總管理員檢視' },
        { status: 403 },
      )
    }

    const db: any = scope === 'personal' ? supabase : createAdminClient()
    let query = db.from('chat_history').select('id, user_id, question, created_at')

    if (scope === 'personal') {
      query = query.eq('user_id', user.id)
    } else if (scope === 'department') {
      const deptToQuery = department || userDept
      if (deptToQuery) {
        const { data: deptUsers } = await db
          .from('profiles')
          .select('id')
          .eq('department', deptToQuery)
          .neq('role', 'admin')

        const userIds = deptUsers?.map((u: any) => u.id) || []
        if (userIds.length > 0) {
          query = query.in('user_id', userIds)
        } else {
          return NextResponse.json({
            totalQuestions: 0,
            questionsPerDay: {},
            departmentBreakdown: undefined,
            topTopics: [],
          })
        }
      }
    }

    const { data: chats, error: chatsError } = await query.order('created_at', {
      ascending: false,
    })

    if (chatsError) {
      return NextResponse.json({ error: '讀取統計數據失敗' }, { status: 500 })
    }

    const safeChats = chats || []

    return NextResponse.json({
      totalQuestions: safeChats.length,
      questionsPerDay: calculateDailyBreakdown(safeChats),
      departmentBreakdown:
        scope === 'global' ? await calculateDepartmentBreakdown(safeChats, db) : undefined,
      topTopics: getAnonymizedTopicTrends(safeChats),
      personalRecentTopics:
        scope === 'personal' ? getPersonalQuestions(safeChats, 10) : undefined,
    })
  } catch (error) {
    console.error('[Analytics API] Unexpected error:', error)
    return NextResponse.json({ error: '伺服器發生預期外錯誤' }, { status: 500 })
  }
}

const calculateDailyBreakdown = (chats: any[]) => {
  const breakdown: Record<string, number> = {}
  chats.forEach((chat) => {
    const date = new Date(chat.created_at).toISOString().split('T')[0]
    breakdown[date] = (breakdown[date] || 0) + 1
  })
  return breakdown
}

const calculateDepartmentBreakdown = async (chats: any[], supabase: any) => {
  const breakdown: Record<string, number> = {}
  const userIds = [...new Set(chats.map((c: any) => c.user_id))]
  if (userIds.length === 0) return {}

  const { data: users } = await supabase
    .from('profiles')
    .select('id, department, role')
    .in('id', userIds)

  const userDeptMap = new Map<string, string>()
  users?.forEach((u: any) => {
    if (u.role !== 'admin') {
      userDeptMap.set(u.id, u.department || '未分配部門')
    }
  })

  let validDeptChatsCount = 0
  chats.forEach((chat: any) => {
    if (userDeptMap.has(chat.user_id)) {
      const dept = userDeptMap.get(chat.user_id) || '未分配部門'
      breakdown[dept] = (breakdown[dept] || 0) + 1
      validDeptChatsCount++
    }
  })

  const total = validDeptChatsCount
  return Object.fromEntries(
    Object.entries(breakdown).map(([dept, count]) => [
      dept,
      { count, percentage: total > 0 ? ((Number(count) / total) * 100).toFixed(1) : '0' },
    ]),
  )
}

const getAnonymizedTopicTrends = (chats: any[]) => {
  const topicRules: Array<{ topic: string; pattern: RegExp }> = [
    {
      topic: '帳號權限與 AD／VPN 申請',
      pattern: /帳號|權限|密碼|解鎖|重設|AD|SSO|VPN|開通|離職|異動|門禁/i,
    },
    {
      topic: '軟硬體設備與網路連線排除',
      pattern: /電腦|筆電|印表機|螢幕|網路|Wi-Fi|斷線|連線|安裝|軟體|授權|Office|Outlook|Teams/i,
    },
    {
      topic: '資訊安全與憑證金鑰管理',
      pattern: /資安|憑證|SSL|TLS|防火牆|白名單|弱點|掃描|釣魚|病毒|加密|個資|外洩|MFA|雙重驗證/i,
    },
    {
      topic: '系統上線部署與版控變更',
      pattern: /上線|部署|版本|版控|Git|發布|更版|測試環境|UAT|SIT|正式環境|PROD|回滾|變更單/i,
    },
    {
      topic: '資料庫查詢與批次排程異常',
      pattern: /資料庫|DB|SQL|查詢|備份|還原|排程|批次|Batch|ETL|資料同步|交易紀錄|Log/i,
    },
    {
      topic: '伺服器維運與系統效能告警',
      pattern: /伺服器|Server|主機|當機|延遲|效能|CPU|記憶體|磁碟|空間|重啟|API|Timeout|逾時|500|502/i,
    },
  ]

  const counts = new Map<string, number>()

  chats.forEach((chat) => {
    const q = chat.question?.trim() || ''
    if (!q) return

    let matchedTopic = '其他一般業務諮詢'
    for (const rule of topicRules) {
      if (rule.pattern.test(q)) {
        matchedTopic = rule.topic
        break
      }
    }
    counts.set(matchedTopic, (counts.get(matchedTopic) || 0) + 1)
  })

  const total = chats.length || 1
  return Array.from(counts.entries())
    .map(([topic, count]) => ({
      topic,
      count,
      percentage: Number(((count / total) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.count - a.count)
}

const getPersonalQuestions = (chats: any[], limit: number) => {
  const map = new Map<string, number>()
  chats.forEach((chat) => {
    const q = chat.question?.trim() || ''
    if (q) map.set(q, (map.get(q) || 0) + 1)
  })
  return Array.from(map.entries())
    .map(([question, count]) => ({ question, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
}