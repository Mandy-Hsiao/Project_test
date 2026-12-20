import { NextResponse } from 'next/server'
import { checkQuestion, getFilterRules } from '@/lib/questionFilter'

export async function POST(request: Request) {
  try {
    // 接收使用者的新問題 (question) 與該討論串的前文歷史 (history)
    const { question, history = [] } = await request.json()

    if (!question || typeof question !== 'string') {
      return NextResponse.json({ error: '缺少 question 參數' }, { status: 400 })
    }

    // 第一層（伺服器端防線）：與前端相同的規則過濾
    // 即使有人繞過前端直接打這支 API，也不會呼叫 Python / Pinecone / Gemini
    const rules = await getFilterRules() // 有快取；讀取失敗會自動用內建預設清單
    const check = checkQuestion(question, rules)
    if (!check.allowed) {
      return NextResponse.json({
        status: 'blocked',
        answer: check.message,
        sources: [],
      })
    }

    const apiUrl = process.env.CHAT_API_URL

    if (!apiUrl) {
      return NextResponse.json(
        { error: '缺少 CHAT_API_URL 環境變數' },
        { status: 500 }
      )
    }

    // 去除結尾斜線，確保路徑組合正常
    const cleanUrl = apiUrl.replace(/\/$/, '')

    // 轉發給獨立部署的 Python FastAPI（第二層、第三層都在 Python 端）
    const response = await fetch(`${cleanUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        history, // 傳遞格式範例：[{ role: 'user', content: '...' }, { role: 'assistant', content: '...' }]
      }),
    })

    if (!response.ok) {
      const text = await response.text()
      console.error('Python API 回應失敗:', response.status, text)
      return NextResponse.json({ error: 'Python API 呼叫失敗' }, { status: 502 })
    }

    const data = await response.json()

    // 回傳 AI 回答。
    // status：answered（Gemini 回答）/ insufficient（知識庫資料不足）/ blocked / error
    // sources：原始 SOP 文件來源（前端用來顯示 PDF 引用連結，一定要帶回去）
    return NextResponse.json({
      status: data.status ?? 'answered',
      answer: data.answer,
      sources: Array.isArray(data.sources) ? data.sources : [],
      title: data.title,
      main_category: data.main_category,
      sub_category: data.sub_category,
    })
  } catch (error: any) {
    console.error('Chat API 錯誤:', error)
    return NextResponse.json({ error: error.message || '伺服器錯誤' }, { status: 500 })
  }
}