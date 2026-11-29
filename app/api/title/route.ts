import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  try {
    // 接收要用來產生標題的對話內容：[{ role: 'user' | 'assistant', content: '...' }]
    const { messages } = await request.json()

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: '缺少 messages 參數' }, { status: 400 })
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

    // 轉發給 Python FastAPI 的 /title
    const response = await fetch(`${cleanUrl}/title`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
    })

    if (!response.ok) {
      const text = await response.text()
      console.error('Python Title API 回應失敗:', response.status, text)
      return NextResponse.json({ error: 'Python Title API 呼叫失敗' }, { status: 502 })
    }

    const data = await response.json()

    return NextResponse.json({ title: data.title })
  } catch (error: any) {
    console.error('Title API 錯誤:', error)
    return NextResponse.json({ error: error.message || '伺服器錯誤' }, { status: 500 })
  }
}