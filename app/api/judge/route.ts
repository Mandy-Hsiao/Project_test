import { NextResponse } from 'next/server'

function estimateTokenUsage(
  question: string,
  history: unknown,
  answer: unknown
) {
  const historyContentLength = Array.isArray(history)
    ? history.reduce((length, item: unknown) => {
        if (!item || typeof item !== 'object' || !('content' in item)) {
          return length
        }
        return length + (typeof item.content === 'string' ? item.content.length : 0)
      }, 0)
    : 0

  const inputTokens = Math.ceil((question.length + historyContentLength) * 1.5)
  const outputTokens = Math.ceil(
    (typeof answer === 'string' ? answer.length : 0) * 1.5
  )

  return {
    input_tokens: inputTokens,
    thinking_tokens: 0,
    output_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
  }
}

// Vercel 前端 Function 可等待後端完成 Judge + RAG。
// 請確認前端專案已啟用 Fluid Compute，且方案允許此執行時間。
export const maxDuration = 300

// 預留時間回傳明確錯誤，避免前端先被 Vercel 強制終止。
const BACKEND_TIMEOUT_MS = 280_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// 相容 CHAT_API_URL 設成 origin、/api、/api/chat 或 /api/judge。
function buildJudgeUrl(apiUrl: string): string {
  const url = new URL(apiUrl.trim())

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username || url.password || url.search || url.hash
  ) {
    throw new Error('CHAT_API_URL 必須是有效的後端 HTTP(S) 網址')
  }

  const path = url.pathname.replace(/\/+$/, '')

  if (!path) {
    url.pathname = '/api/judge'
  } else if (path.endsWith('/api/judge') || path.endsWith('/judge')) {
    url.pathname = path
  } else if (path.endsWith('/api/chat') || path.endsWith('/chat')) {
    url.pathname = path.replace(/\/chat$/, '/judge')
  } else {
    // 保留原有「API 基底路徑 + /judge」的作法。
    url.pathname = path + '/judge'
  }

  return url.toString()
}

export async function POST(request: Request) {
  const startedAt = Date.now()

  try {
    // 接收使用者的新問題 (question) 與前文歷史 (history)
    const { question, history = [] } = await request.json()

    if (!question || typeof question !== 'string' || !question.trim()) {
      return NextResponse.json({ error: '缺少 question 參數' }, { status: 400 })
    }

    const apiUrl = process.env.CHAT_API_URL

    if (!apiUrl) {
      return NextResponse.json(
        { error: '缺少 CHAT_API_URL 環境變數' },
        { status: 500 }
      )
    }

    // 安全地組合後端 /api/judge 網址，不重複附加 /judge。
    const judgeUrl = buildJudgeUrl(apiUrl)
    console.info('[Judge proxy] start:', judgeUrl)

    // 轉發給 Python FastAPI 的 /judge（先判斷主題相關性，相關才走 RAG 回答）
    const response = await fetch(judgeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, history }),
      cache: 'no-store',
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    })

    console.info(
      '[Judge proxy] backend response:',
      response.status,
      'elapsed_ms:',
      Date.now() - startedAt
    )

    if (!response.ok) {
      const text = await response.text()
      const isTimeout = response.status === 504 || text.includes('FUNCTION_INVOCATION_TIMEOUT')

      console.error(
        '[Judge proxy] Python Judge API 回應失敗:',
        response.status,
        isTimeout ? 'FUNCTION_INVOCATION_TIMEOUT' : 'upstream error'
      )

      return NextResponse.json(
        {
          error: isTimeout
            ? 'Python Judge API 執行逾時'
            : 'Python Judge API 呼叫失敗',
          backendStatus: response.status,
          detail: isTimeout
            ? '後端 Function 在期限內未能回應'
            : text.slice(0, 300),
        },
        { status: isTimeout ? 504 : 502 }
      )
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return NextResponse.json(
        { error: 'Python Judge API 未回傳有效 JSON' },
        { status: 502 }
      )
    }

    if (!isRecord(payload)) {
      return NextResponse.json(
        { error: 'Python Judge API 未回傳有效 JSON 物件' },
        { status: 502 }
      )
    }
    const data = payload

    // 與主題無關 → 把提示訊息當作回答回傳，並標記 blocked（若後端有回傳 judge 階段的 Token 也一併保留）
    if (data.status === 'blocked') {
      const blockedTokenUsage =
        data.total_tokens !== undefined
          ? {
              input_tokens: data.input_tokens ?? 0,
              thinking_tokens: data.thinking_tokens ?? 0,
              output_tokens: data.output_tokens ?? 0,
              total_tokens: data.total_tokens ?? 0,
            }
          : null

      return NextResponse.json({
        answer:
          typeof data.message === 'string'
            ? data.message
            : '此問題與目前 SOP 主題無關。',
        blocked: true,
        token_usage: blockedTokenUsage,
        sources: [],
      })
    }

    // 相關 → 取出 RAG 結果，回傳格式與 /api/chat 一致。
    // 同時相容新版平面 JSON 與 { status: "ok", result: {...} }。
    const result = isRecord(data.result)
      ? data.result
      : data

    if (typeof result.answer !== 'string') {
      console.error('[Judge proxy] invalid backend answer format')
      return NextResponse.json(
        { error: 'Python Judge API 未回傳有效 answer 欄位' },
        { status: 502 }
      )
    }

    const tokenUsage =
      result.token_usage ??
      (result.total_tokens !== undefined || data.total_tokens !== undefined
        ? {
            input_tokens: result.input_tokens ?? data.input_tokens ?? 0,
            thinking_tokens:
              result.thinking_tokens ?? data.thinking_tokens ?? 0,
            output_tokens: result.output_tokens ?? data.output_tokens ?? 0,
            total_tokens: result.total_tokens ?? data.total_tokens ?? 0,
          }
        : estimateTokenUsage(question, history, result.answer))

    return NextResponse.json({
      answer: result.answer,
      title: result.title ?? data.title,
      main_category: result.main_category ?? data.main_category,
      sub_category: result.sub_category ?? data.sub_category,

      // 將後端 RAG 原文來源完整交給 ChatDashboard.tsx。
      // 來源資料為原始文件 metadata，不重新生成頁碼或網址。
      sources: Array.isArray(result.sources)
        ? result.sources
        : Array.isArray(data.sources)
          ? data.sources
          : [],
      token_usage: tokenUsage,
    })
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError'
    const timedOut = errorName === 'TimeoutError' || errorName === 'AbortError'

    console.error(
      '[Judge proxy] 錯誤:',
      errorName,
      'elapsed_ms:',
      Date.now() - startedAt
    )

    return NextResponse.json(
      { error: timedOut ? '等待 Python Judge API 回覆逾時' : 'Judge API 伺服器錯誤，請確認 CHAT_API_URL 與後端連線' },
      { status: timedOut ? 504 : 500 }
    )
  }
}
