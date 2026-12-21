'use client'

import React, { useState, useEffect, useRef } from 'react'
import { createClient } from '@/utils/supabase/client'
import Sidebar, { HistoryItem } from './Sidebar'
import UploadDocumentModal from './UploadDocumentModal'
import { useTheme } from './ThemeProvider'
import { checkQuestion, getFilterRules } from '@/lib/questionFilter'

// 後端聊天 API 路徑（app/api/chat/route.ts）：三層過濾都在這條路徑上
const CHAT_ENDPOINT = '/api/chat'

interface ChatDashboardProps {
  userEmail?: string
  employeeName?: string
  userId?: string
  userRole?: 'admin' | 'manager' | 'user'
  department?: string
  isAdmin?: boolean
  onSignOut: () => void
}

// 定義討論串內的 Token 與訊息結構（相容後端 4 欄位與前端估算欄位）
interface TokenUsage {
  input_tokens?: number
  thinking_tokens?: number
  output_tokens?: number
  prompt_tokens?: number
  candidates_tokens?: number
  total_tokens: number
  source?: string
}

// 原始 SOP 文件來源（由 RAG API 的 sources 欄位提供）
interface SourceItem {
  document_id?: string
  document_title: string
  file_name: string
  storage_path: string
  page: number
  kind: 'cited' | 'retrieved_context'
  evidence_ids: number[]
}

// 過濾不完整的來源，並以原始 PDF 路徑與頁碼去除重複引用
function normalizeSources(value: unknown): SourceItem[] {
  if (!Array.isArray(value)) return []

  const sources: SourceItem[] = []
  const seen = new Set<string>()

  for (const item of value) {
    if (!item || typeof item !== 'object') continue

    const path: string = typeof item.storage_path === 'string'
      ? item.storage_path
      : ''
    const page: number = typeof item.page === 'number'
      ? item.page
      : typeof item.page === 'string' && /^\d+$/.test(item.page)
        ? Number(item.page)
        : NaN

    // 不接受不合法 PDF 路徑或無效頁碼，也不自行推測頁碼
    if (
      !path || path !== path.trim() || path.includes('\\') ||
      [...path].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      path.split('/').some(part => !part || part === '.' || part === '..') ||
      !path.toLowerCase().endsWith('.pdf') ||
      !Number.isSafeInteger(page) || page < 1
    ) continue

    const key = JSON.stringify([path, page])
    if (seen.has(key)) continue
    seen.add(key)

    const fileName = typeof item.file_name === 'string' && item.file_name.trim()
      ? item.file_name
      : path.split('/').pop() || path

    sources.push({
      document_id: typeof item.document_id === 'string' ? item.document_id : undefined,
      document_title: typeof item.document_title === 'string' && item.document_title.trim()
        ? item.document_title
        : fileName,
      file_name: fileName,
      storage_path: path,
      page,
      kind: item.kind === 'cited' ? 'cited' : 'retrieved_context',
      evidence_ids: Array.isArray(item.evidence_ids)
        ? item.evidence_ids.filter((id: unknown) =>
            typeof id === 'number' && Number.isSafeInteger(id) && id > 0
          )
        : [],
    })
  }

  return sources
}

// 使用本機 /sop-source 頁面簽發 PDF 連結，不直接信任 API 提供的外部網址
function sourceHref(source: SourceItem): string {
  return '/sop-source?' + new URLSearchParams({
    path: source.storage_path,
    page: String(source.page),
  }).toString()
}

// 定義討論串內的訊息結構
interface MessageItem {
  id?: string
  role: 'user' | 'assistant'
  content: string
  sources?: SourceItem[]
  rating?: number | null
  token_usage?: TokenUsage | null
  created_at?: string
}

export default function ChatDashboard({
  userEmail,
  employeeName,
  userId,
  userRole = 'user',
  department = '',
  isAdmin,
  onSignOut,
}: ChatDashboardProps) {
  const supabase = createClient()
  const { theme, toggleTheme } = useTheme()

  // 討論串與訊息狀態管理
  const [threads, setThreads] = useState<HistoryItem[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [messages, setMessages] = useState<MessageItem[]>([])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  // 第一層過濾（或後端攔截）的提示訊息：不會寫入聊天紀錄
  const [filterNotice, setFilterNotice] = useState('')

  // 控制「員工 SOP 文件上傳彈窗」開關狀態
  const [isUploadOpen, setIsUploadOpen] = useState(false)

  // 控制左側側邊欄收合／展開（會記住上次的選擇）
  const [isSidebarOpen, setIsSidebarOpen] = useState(true)

  useEffect(() => {
    try {
      if (localStorage.getItem('sidebarOpen') === 'false') {
        setIsSidebarOpen(false)
      }
    } catch {}
  }, [])

  const toggleSidebar = () => {
    setIsSidebarOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('sidebarOpen', String(next))
      } catch {}
      return next
    })
  }

  const messagesEndRef = useRef<HTMLDivElement>(null)

  // 自動捲動到最底部訊息
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  useEffect(() => {
    scrollToBottom()
  }, [messages, isLoading])

  // 1. 初始化時載入此使用者的所有討論串 (threads)
  useEffect(() => {
    async function loadThreads() {
      if (!userId) return

      const { data, error } = await supabase
        .from('threads')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })

      if (!error && data) {
        // 將 threads 映射至 Sidebar 相容的結構 (title -> question)
        const formatted: HistoryItem[] = data.map((t) => ({
          id: t.id,
          question: t.title,
          // 側邊欄顯示的時間改用「最後發問時間」，才會跟排序一致
          created_at: t.updated_at || t.created_at,
        }))
        setThreads(formatted)
      }
    }

    loadThreads()
  }, [userId, supabase])

  // 2. 切換左側討論串時，載入該討論串的所有歷史訊息
  const handleSelectHistory = async (item: HistoryItem) => {
    setActiveThreadId(item.id)
    setErrorMessage('')
    setIsLoading(true)

    const { data, error } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('thread_id', item.id)
      .order('created_at', { ascending: true })

    if (!error && data) {
      setMessages(data.map(row => ({
        ...row,
        sources: normalizeSources('sources' in row ? row.sources : undefined),
      })))
    } else {
      console.error('載入對話失敗:', error?.message)
    }
    setIsLoading(false)
  }

  // 頁面載入時先把第一層過濾的關鍵字（存在 Supabase）讀進快取，送出問題時就不用等
  useEffect(() => {
    void getFilterRules()
  }, [])

  // 3. 送出訊息（三層過濾：前端規則 → 後端 Pinecone 資料充分性 → Gemini 回答）
  const handleSend = async () => {
    if (!input.trim() || isLoading) return

    const questionText = input.trim()

    // 第一層：前端規則過濾
    // 不呼叫 Python / Pinecone / Gemini，也不建立討論串、不寫入聊天紀錄
    const rules = await getFilterRules() // 有快取；讀取失敗會自動用內建預設清單
    const check = checkQuestion(questionText, rules)
    if (!check.allowed) {
      setFilterNotice(check.message)
      setErrorMessage('')
      return // 保留輸入框內容，讓使用者可以直接修改
    }

    setFilterNotice('')
    setInput('')
    setErrorMessage('')

    // A. 樂觀更新：立即將使用者的提問推上畫面
    const userMsg: MessageItem = { role: 'user', content: questionText }
    setMessages((prev) => [...prev, userMsg])
    setIsLoading(true)

    try {
      // B. 提取最近 6 則歷史對話作為 Context 送給後端
      const contextHistory = messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }))

      // C. 先呼叫後端取得回答（第二層、第三層都在後端）
      //    注意：討論串與訊息要等確定「不是被攔截」之後才建立，避免產生無意義的聊天紀錄
      const res = await fetch(CHAT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: questionText,
          history: contextHistory,
        }),
      })
      if (!res.ok) {
        const errorText = await res.text()
        throw new Error(`API 呼叫失敗 (${res.status})：${errorText}`)
      }

      const data = await res.json()
      if (data.error) {
        throw new Error(data.error || '取得回答失敗')
      }

      // 相容 /api/judge 的 { status, result: {...} } 格式，以及 /api/chat 的平面回覆
      const result = data.result && typeof data.result === 'object' ? data.result : data
      const generatedAnswer = data.answer || result.answer || data.message || '未取得有效回覆'
      const sources = normalizeSources(data.sources ?? result.sources)

      // 後端第一層攔截（前端規則漏網時的保險）：不建立任何紀錄
      if (data.status === 'blocked' || result.status === 'blocked') {
        setMessages((prev) => prev.slice(0, -1)) // 移除剛剛的樂觀提問
        setInput(questionText)
        setFilterNotice(generatedAnswer)
        return
      }

      let currentThreadId = activeThreadId
      let isNewThread = false

      // D. 如果是「新對話」（尚未有 thread_id），在 Supabase 建立討論串
      if (!currentThreadId && userId) {
        const pendingTitle = '新對話'
        const { data: threadData, error: threadErr } = await supabase
          .from('threads')
          .insert([
            {
              user_id: userId,
              department: department || '未分配部門',
              title: pendingTitle,
            },
          ])
          .select()
          .single()

        if (threadErr || !threadData) {
          console.error('Supabase 建立 thread 失敗原因:', threadErr)
          throw new Error(threadErr?.message || '建立討論串失敗，請稍後再試')
        }

        currentThreadId = threadData.id
        isNewThread = true
        setActiveThreadId(currentThreadId)

        // 同步更新側邊欄討論串清單
        setThreads((prev) => [
          { id: threadData.id, question: threadData.title, created_at: threadData.created_at },
          ...prev,
        ])
      }

      // 在舊對話追問時，立刻把該討論串移到清單最上面
      if (currentThreadId) {
        const threadId: string = currentThreadId
        const now = new Date().toISOString()

        setThreads((prev) => {
          const target = prev.find((t) => t.id === threadId)
          if (!target) return prev // 新討論串剛剛已經放在最上面
          return [
            { ...target, created_at: now },
            ...prev.filter((t) => t.id !== threadId),
          ]
        })

        // 寫回資料庫，重新整理後順序才會保留
        const { error: touchError } = await supabase
          .from('threads')
          .update({ updated_at: now })
          .eq('id', threadId)

        if (touchError) {
          console.error('更新討論串時間失敗:', touchError.message)
        }
      }

      // E. 將使用者提問寫入 chat_messages 資料表
      if (currentThreadId) {
        await supabase.from('chat_messages').insert([
          {
            thread_id: currentThreadId,
            role: 'user',
            content: questionText,
          },
        ])
      }

      const tokenData = result.token_usage ?? data.token_usage
      const tokenUsage: TokenUsage | null =
        tokenData ??
        (result.total_tokens !== undefined || data.total_tokens !== undefined
          ? {
              input_tokens: result.input_tokens ?? data.input_tokens ?? 0,
              thinking_tokens:
                result.thinking_tokens ?? data.thinking_tokens ?? 0,
              output_tokens: result.output_tokens ?? data.output_tokens ?? 0,
              total_tokens: result.total_tokens ?? data.total_tokens ?? 0,
            }
          : null)
      const generatedTitle =
        isNewThread && typeof data.title === 'string' ? data.title.trim() : ''

      // 僅在新討論串的第一輪使用主 API 產生的標題
      if (currentThreadId && generatedTitle) {
        const { error: titleUpdateError } = await supabase
          .from('threads')
          .update({ title: generatedTitle })
          .eq('id', currentThreadId)

        if (titleUpdateError) {
          console.error('更新 LLM 討論串名稱失敗:', titleUpdateError.message)
        } else {
          setThreads((prev) =>
            prev.map((thread) =>
              thread.id === currentThreadId
                ? { ...thread, question: generatedTitle }
                : thread
            )
          )
        }
      }

      // F. 將 AI 回覆與 token_usage 寫入 chat_messages 資料表
      let assistantMsgId: string | undefined = undefined
      if (currentThreadId) {
        let { data: savedMsg, error: saveError } = await supabase
          .from('chat_messages')
          .insert([
            {
              thread_id: currentThreadId,
              role: 'assistant',
              content: generatedAnswer,
              token_usage: tokenUsage,
              ...(sources.length > 0 ? { sources } : {}),
            },
          ])
          .select()
          .single()

        // 若尚未完成資料庫 migration，保留原有的對話儲存流程。
        // 此時來源仍顯示於本輪，只有歷史對話暫時無法保留來源。
        if (
          sources.length > 0 &&
          saveError &&
          (saveError.code === 'PGRST204' || saveError.code === '42703') &&
          /sources/i.test(saveError.message)
        ) {
          const fallback = await supabase
            .from('chat_messages')
            .insert([
              {
                thread_id: currentThreadId,
                role: 'assistant',
                content: generatedAnswer,
                token_usage: tokenUsage,
              },
            ])
            .select()
            .single()

          savedMsg = fallback.data
          saveError = fallback.error

          if (!saveError) {
            setErrorMessage('回答已儲存，但來源連結尚未保留至歷史對話。請先新增 chat_messages.sources 欄位。')
          }
        }

        if (saveError) {
          console.error('AI 回覆儲存失敗:', saveError.message)
          setErrorMessage('已取得回答，但暫時無法儲存至歷史對話。')
        }

        assistantMsgId = savedMsg?.id
      }

      // G. 畫面加入 AI 回覆氣泡
      setMessages((prev) => [
        ...prev,
        {
          id: assistantMsgId,
          role: 'assistant',
          content: generatedAnswer,
          sources,
          rating: null,
          token_usage: tokenUsage,
        },
      ])

      // H. 僅在主 API 未提供標題時，才非同步呼叫 /api/title 產生對話標題
      if (isNewThread && currentThreadId && !generatedTitle) {
        const titleThreadId: string = currentThreadId
        void (async () => {
          let newTitle = ''

          try {
            const titleRes = await fetch('/api/title', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                messages: [
                  { role: 'user', content: questionText },
                  { role: 'assistant', content: generatedAnswer },
                ],
              }),
            })

            if (titleRes.ok) {
              const titleData = await titleRes.json()
              newTitle =
                typeof titleData.title === 'string' ? titleData.title.trim() : ''
            } else {
              console.error(
                '[標題] /api/title 失敗:',
                titleRes.status,
                await titleRes.text()
              )
            }
          } catch (titleError) {
            console.error('[標題] 呼叫 /api/title 發生錯誤:', titleError)
          }

          // 後備方案：不產生標題、標題 API 失敗或回傳空字串時，用問題前 15 個字
          if (!newTitle) {
            newTitle = questionText.replace(/\s+/g, ' ').trim().slice(0, 15)
          }
          if (!newTitle) return

          const { error: llmTitleError } = await supabase
            .from('threads')
            .update({ title: newTitle })
            .eq('id', titleThreadId)

          if (llmTitleError) {
            console.error('[標題] 更新 Supabase threads 失敗:', llmTitleError.message)
            return
          }

          // 同步更新左側討論串清單的標題
          setThreads((prev) =>
            prev.map((thread) =>
              thread.id === titleThreadId
                ? { ...thread, question: newTitle }
                : thread
            )
          )
        })()
      }
    } catch (error: any) {
      console.error('對話失敗:', error)
      setErrorMessage(error.message || '無法取得回答，請稍後再試。')
    } finally {
      setIsLoading(false)
    }
  }

  // 4. 訊息評分（Rating 👍 / 👎）
  const handleRate = async (messageId: string, ratingValue: number) => {
    const target = messages.find((m) => m.id === messageId)
    const newRating = target?.rating === ratingValue ? null : ratingValue

    // 樂觀更新畫面
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, rating: newRating } : m))
    )

    const { error } = await supabase
      .from('chat_messages')
      .update({ rating: newRating })
      .eq('id', messageId)

    if (error) {
      console.error('評分失敗:', error.message)
    }
  }

  // 5. 開啟新對話
  const handleNewChat = () => {
    setActiveThreadId(null)
    setMessages([])
    setErrorMessage('')
    setFilterNotice('')
    setInput('')
  }

  // 6. 刪除整個討論串
  const handleDeleteHistory = async (e: React.MouseEvent, threadId: string) => {
    e.stopPropagation()

    const { error } = await supabase.from('threads').delete().eq('id', threadId)
    if (!error) {
      setThreads((prev) => prev.filter((t) => t.id !== threadId))
      if (activeThreadId === threadId) {
        handleNewChat()
      }
    }
  }

  // 7. 編輯討論串名稱（Rename）
  const handleRenameHistory = async (threadId: string, newTitle: string) => {
    const { error } = await supabase
      .from('threads')
      .update({ title: newTitle })
      .eq('id', threadId)

    if (error) {
      console.error('更名失敗:', error.message)
      alert('更新討論串名稱失敗')
      return
    }

    setThreads((prev) =>
      prev.map((t) => (t.id === threadId ? { ...t, question: newTitle } : t))
    )
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-900">
      {/* 左側討論串清單（可收合外層） */}
      <div
        className={`flex shrink-0 overflow-hidden transition-[width] duration-300 ease-in-out ${
          isSidebarOpen ? 'w-72' : 'w-0'
        }`}
        aria-hidden={!isSidebarOpen}
        inert={!isSidebarOpen}
      >
        <div className="flex w-72 shrink-0">
          <Sidebar
            userEmail={userEmail}
            employeeName={employeeName}
            userRole={userRole}
            department={department}
            isAdmin={isAdmin}
            onSignOut={onSignOut}
            history={threads}
            activeHistoryId={activeThreadId}
            onSelectHistory={handleSelectHistory}
            onDeleteHistory={handleDeleteHistory}
            onRenameHistory={handleRenameHistory}
            onNewChat={handleNewChat}
            onOpenUploadModal={() => setIsUploadOpen(true)}
          />
        </div>
      </div>

      {/* 右側主對話區 */}
      <main className="flex-1 flex flex-col bg-slate-50 overflow-hidden">
        {/* 頂部導航列 */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={isSidebarOpen ? '收起側邊欄' : '展開側邊欄'}
              title={isSidebarOpen ? '收起側邊欄' : '展開側邊欄'}
              className="mr-1 flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 active:scale-95"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path strokeLinecap="round" d="M9 4v16" />
              </svg>
            </button>
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>兆豐SOP知識問答系統</span>
            {activeThreadId && (
              <span className="text-[11px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                多輪討論串模式
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400">兆豐證券問答系統</span>
            <button
              type="button"
              onClick={toggleTheme}
              suppressHydrationWarning
              aria-label={`切換至${theme === 'light' ? '深色' : '淺色'}模式`}
              title={theme === 'light' ? '切換至深色模式' : '切換至淺色模式'}
              className={`theme-toggle-button ${
                theme === 'light' ? 'theme-toggle-light' : 'theme-toggle-dark'
              }`}
            >
              <span aria-hidden="true">{theme === 'light' ? '☾' : '☼'}</span>
            </button>
          </div>
        </header>

        {/* 訊息流呈現區（支援滾動與連續追問） */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {messages.length === 0 ? (
            <div className="max-w-xl mx-auto mt-24 text-center">
              <div className="h-12 w-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-bold text-xl mx-auto mb-4 shadow-lg shadow-blue-500/20">
                SOP
              </div>
              <h2 className="text-xl font-bold text-slate-800">歡迎使用 SOP 智能知識庫</h2>
              <p className="mt-2 text-sm text-slate-500">請在下方輸入問題...</p>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg, index) => (
                <div key={msg.id || index}>
                  {msg.role === 'user' ? (
                    /* 使用者訊息氣泡（靠右） */
                    <div className="flex justify-end">
                      <div className="max-w-[80%] rounded-2xl rounded-tr-none px-4 py-3 text-sm leading-relaxed bg-blue-600 text-white shadow-sm">
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      </div>
                    </div>
                  ) : (
                    /* AI 回覆氣泡（靠左） */
                    <div className="flex gap-3 justify-start items-start">
                      <div className="h-8 w-8 rounded-lg bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-1 shadow-sm">
                        SOP
                      </div>
                      <div className="max-w-[85%] space-y-2">
                        <div className="rounded-2xl rounded-tl-none px-5 py-4 text-sm leading-relaxed shadow-sm bg-white text-slate-800 border border-slate-200">
                          <p className="whitespace-pre-wrap">{msg.content}</p>
                          {msg.token_usage && (
                            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-xs text-slate-500">
                              <span>
                                🔥 Token 燃燒：{msg.token_usage.total_tokens} tokens
                              </span>
                              <details>
                                <summary className="cursor-pointer hover:text-slate-700">
                                  JSON 明細
                                </summary>
                                <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-600">
                                  {JSON.stringify(msg.token_usage, null, 2)}
                                </pre>
                              </details>
                            </div>
                          )}

                          {/* 原始 SOP 文件來源：點擊即可開啟 PDF 指定頁面 */}
                          {msg.sources && msg.sources.length > 0 && (
                            <section className="mt-4 border-t border-slate-200 pt-3">
                              <h3 className="mb-2 text-xs font-semibold text-slate-600">
                                {msg.sources.every(source => source.kind === 'cited')
                                  ? '原文引用'
                                  : '檢索參考來源'}
                              </h3>
                              <ul className="space-y-2">
                                {msg.sources.map(source => (
                                  <li key={JSON.stringify([source.storage_path, source.page])}>
                                    <a
                                      href={sourceHref(source)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-sm text-blue-600 underline underline-offset-2 hover:text-blue-800 break-all"
                                    >
                                      {source.document_title} · 第 {source.page} 頁 ↗
                                    </a>
                                    {source.evidence_ids.length > 0 && (
                                      <span className="ml-2 text-xs text-slate-400">
                                        {source.evidence_ids.map(id => '證據 ' + id).join('、')}
                                      </span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </section>
                          )}
                        </div>

                        {/* Rating 評分按鈕（綁定該訊息 ID） */}
                        {msg.id && (
                          <div className="flex items-center gap-3 px-1">
                            <span className="text-[11px] text-slate-400">這個回答有幫助嗎？</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleRate(msg.id!, 1)}
                                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                                  msg.rating === 1
                                    ? 'bg-emerald-50 text-emerald-600 border-emerald-300 shadow-sm'
                                    : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                <span>滿意</span>
                              </button>

                              <button
                                onClick={() => handleRate(msg.id!, -1)}
                                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                                  msg.rating === -1
                                    ? 'bg-rose-50 text-rose-600 border-rose-300 shadow-sm'
                                    : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                <span>待改進</span>
                              </button>
                            </div>
                            {msg.rating !== null && msg.rating !== undefined && (
                              <span className="text-[11px] text-emerald-600 font-medium">
                                ✓ 已記錄回饋
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* AI 思考等待狀態 */}
              {isLoading && (
                <div className="flex gap-3 items-center text-xs text-slate-400">
                  <div className="h-2 w-2 rounded-full bg-blue-600 animate-ping"></div>
                  <span>正在思考回答中...</span>
                </div>
              )}

              {/* 錯誤提示 */}
              {errorMessage && (
                <div className="rounded-xl p-3 text-xs bg-red-50 text-red-600 border border-red-200">
                  {errorMessage}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* 底部輸入框 */}
        <div className="p-4 bg-white border-t border-slate-200">
          {/* 第一層過濾提示（不是聊天紀錄，只暫時顯示） */}
          {filterNotice && (
            <div
              role="status"
              className="max-w-4xl mx-auto mb-3 rounded-xl p-3 text-xs bg-amber-50 text-amber-700 border border-amber-200"
            >
              {filterNotice}
            </div>
          )}
          <div className="max-w-4xl mx-auto flex items-center gap-3">
            <div className="relative flex min-w-0 flex-1 items-center">
              <input
                type="text"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value)
                  if (filterNotice) setFilterNotice('')
                }}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder={
                  activeThreadId
                    ? '接續此話題繼續追問...'
                    : '請輸入您想查詢的內部規章或 SOP 流程...'
                }
                disabled={isLoading}
                className="w-full rounded-2xl border border-slate-300 bg-slate-50 py-3.5 pl-4 pr-24 text-sm text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:opacity-50"
              />
              <button
                onClick={handleSend}
                disabled={isLoading || !input.trim()}
                className="absolute right-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:bg-slate-300 transition shadow-sm active:scale-95"
              >
                發送
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* 一般員工 SOP 知識文件上傳與管理彈窗 */}
      <UploadDocumentModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        userId={userId}
        department={department}
        employeeName={employeeName}
      />
    </div>
  )
}