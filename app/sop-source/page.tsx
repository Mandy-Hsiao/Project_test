'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

// Uses the original Project~ login session. The separate Storage project
// is accessed only by the authorized Next.js server route.
export default function SopSourcePage() {
  const [message, setMessage] = useState('正在確認原始 PDF 的存取權限…')
  const [signedLink, setSignedLink] = useState<string | null>(null)

  useEffect(() => {
    let active = true

    async function openPdf() {
      try {
        const params = new URLSearchParams(window.location.search)
        const path = params.get('path') || ''
        const rawPage = params.get('page') || ''
        const page = Number(rawPage)
        if (!path || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1) {
          throw new Error('PDF 路徑或頁碼不正確。')
        }

        // The browser's session belongs to Project~, not Database_Beforechunk.
        // The server validates this token with getUser(token) before authorizing.
        const supabase = createClient()
        const { data, error: sessionError } = await supabase.auth.getSession()
        const token = data.session?.access_token
        if (sessionError || !token) {
          throw new Error('請先登入 SOP 智能知識庫，再點擊原文件連結。')
        }

        const response = await fetch('/api/sop-source', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ path, page }),
          cache: 'no-store',
        })

        const result = await response.json().catch(() => null)
        if (!response.ok || typeof result?.signed_url !== 'string') {
          throw new Error(
            typeof result?.error === 'string' ? result.error : '無法取得原始 PDF。'
          )
        }

        const url = new URL(result.signed_url)
        if (!['http:', 'https:'].includes(url.protocol)) {
          throw new Error('原始 PDF 網址格式不正確。')
        }

        if (!active) return
        setSignedLink(url.toString())
        setMessage(`正在開啟原始 PDF 第 ${page} 頁…`)
        window.location.replace(url.toString())
      } catch (error: unknown) {
        if (active) {
          setMessage(error instanceof Error ? error.message : '無法開啟原始 PDF。')
        }
      }
    }

    void openPdf()
    return () => { active = false }
  }, [])

  return (
    <main className="mx-auto max-w-lg px-6 py-16 text-sm leading-relaxed">
      <h1 className="mb-4 text-lg font-semibold">原始 SOP 文件</h1>
      <p role="status">{message}</p>
      {signedLink && (
        <a className="mt-4 inline-block text-blue-600 underline" href={signedLink} rel="noreferrer">
          若未自動跳轉，請點此開啟 PDF
        </a>
      )}
    </main>
  )
}
