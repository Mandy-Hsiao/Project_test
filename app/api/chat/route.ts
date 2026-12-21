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

    // 去除結尾斜線，確保路徑組合正常（.env.local 的 .../api/ + chat = .../api/chat）
    const cleanUrl = apiUrl.replace(/\/$/, '')

    const response = await fetch(`${cleanUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        history,
      }),
    })

    if (!response.ok) {
      const text = await response.text()
      console.error('Python API 回應失敗:', response.status, text)
      return NextResponse.json({ error: 'Python API 呼叫失敗' }, { status: 502 })
    }

    const data = await response.json()

    // 直接讀取後端回傳最外層的 4 個真實 Token 欄位，不再過濾掉
    const tokenUsage =
      data.total_tokens !== undefined
        ? {
            input_tokens: data.input_tokens ?? 0,
            thinking_tokens: data.thinking_tokens ?? 0,
            output_tokens: data.output_tokens ?? 0,
            total_tokens: data.total_tokens ?? 0,
          }
        : estimateTokenUsage(question, history, data.answer)

    return NextResponse.json({
      answer: data.answer,
      title: data.title,
      main_category: data.main_category,
      sub_category: data.sub_category,
      token_usage: tokenUsage,
    })
  } catch (error: any) {
    console.error('Chat API 錯誤:', error)
    return NextResponse.json({ error: error.message || '伺服器錯誤' }, { status: 500 })
  }
}