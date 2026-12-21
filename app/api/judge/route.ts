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

export async function POST(request: Request) {
  try {
    // 接收使用者的新問題 (question) 與前文歷史 (history)
    const { question, history = [] } = await request.json()

    if (!question || typeof question !== 'string') {
      return NextResponse.json({ error: '缺少 question 參數' }, { status: 400 })
    }

    const apiUrl = process.env.CHAT_API_URL

    if (!apiUrl) {
      return NextResponse.json(
        { error: '缺少 CHAT_API_URL 環境變數' },
        { status: 500 }
      )
    }

    // 去除結尾斜線，確保路徑組合正常（與 /api/chat 的作法一致）
    const cleanUrl = apiUrl.replace(/\/$/, '')

    // 轉發給 Python FastAPI 的 /judge（先判斷主題相關性，相關才走 RAG 回答）
    const response = await fetch(`${cleanUrl}/judge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, history }),
    })

    if (!response.ok) {
      const text = await response.text()
      console.error('Python Judge API 回應失敗:', response.status, text)
      return NextResponse.json(
        {
          error: 'Python Judge API 呼叫失敗',
          backendStatus: response.status,
          detail: text.slice(0, 300),
        },
        { status: 502 }
      )
    }

    const data = await response.json()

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
        answer: data.message,
        blocked: true,
        token_usage: blockedTokenUsage,
      })
    }

    // 相關 → 取出 RAG 結果，直接讀取後端真實的 4 個 Token 欄位
    const result = data.result ?? {}
    const tokenUsage =
      result.total_tokens !== undefined
        ? {
            input_tokens: result.input_tokens ?? 0,
            thinking_tokens: result.thinking_tokens ?? 0,
            output_tokens: result.output_tokens ?? 0,
            total_tokens: result.total_tokens ?? 0,
          }
        : result.token_usage
          ? result.token_usage
          : estimateTokenUsage(question, history, result.answer)

    return NextResponse.json({
      answer: result.answer,
      title: result.title,
      main_category: result.main_category,
      sub_category: result.sub_category,
      token_usage: tokenUsage,
    })
  } catch (error: any) {
    console.error('Judge API 錯誤:', error)
    return NextResponse.json({ error: error.message || '伺服器錯誤' }, { status: 500 })
  }
}