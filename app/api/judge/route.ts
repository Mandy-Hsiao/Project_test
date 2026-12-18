import { NextResponse } from 'next/server'

export const maxDuration = 150;

export async function POST(request: Request) {
  try {
    // 接收使用者的新問題 (question)
    const { question } = await request.json()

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
      body: JSON.stringify({ question }),
    })

    if (!response.ok) {
      const text = await response.text()
      console.error('Python Judge API 回應失敗:', response.status, text)
      return NextResponse.json(
        { error: 'Python Judge API 呼叫失敗', backendStatus: response.status, detail: text.slice(0, 300) },
        { status: 502 }
      )
    }

    const data = await response.json()

    // 與主題無關 → 把提示訊息當作回答回傳，並標記 blocked
    if (data.status === 'blocked') {
      return NextResponse.json({
        answer: data.message,
        blocked: true,
      })
    }

    // 相關 → 取出 RAG 結果，回傳格式與 /api/chat 一致
    const result = data.result ?? {}
    return NextResponse.json({
      answer: result.answer,
      title: result.title,
      main_category: result.main_category,
      sub_category: result.sub_category,
    })
  } catch (error: any) {
    console.error('Judge API 錯誤:', error)
    return NextResponse.json({ error: error.message || '伺服器錯誤' }, { status: 500 })
  }
}