'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

// Keep the stable application URL in the address bar.
// Only the embedded PDF receives the short-lived, authorized Storage URL.
export default function SopSourcePage() {
  const [message, setMessage] = useState('正在確認原始 PDF 的存取權限…')
  const [signedLink, setSignedLink] = useState<string | null>(null)
  const [refreshCount, setRefreshCount] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    let renewing = false
    let expiresAt = 0
    let renewTimer: number | undefined
    const controller = new AbortController()
    const renewalLeadMs = 30_000

    function renew() {
      if (!active || renewing || !expiresAt || document.visibilityState !== 'visible') return
      if (Date.now() < expiresAt - renewalLeadMs) return
      renewing = true
      setRefreshCount(count => count + 1)
    }

    async function openPdf() {
      setLoading(true)
      setSignedLink(null)
      setMessage('正在確認原始 PDF 的存取權限…')
      try {
        const params = new URLSearchParams(window.location.search)
        const path = params.get('path') || ''
        const rawPage = params.get('page') || ''
        const page = Number(rawPage)
        if (!path || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1) {
          throw new Error('PDF 路徑或頁碼不正確。')
        }

        // Project~ login session. The separate Storage project's secret
        // never reaches this component.
        const supabase = createClient()
        const { data, error: sessionError } = await supabase.auth.getSession()
        const token = data.session?.access_token
        if (!active) return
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
          signal: controller.signal,
        })

        const result = await response.json().catch(() => null)
        if (!response.ok || typeof result?.signed_url !== 'string') {
          throw new Error(
            typeof result?.error === 'string' ? result.error : '無法取得原始 PDF。'
          )
        }

        const url = new URL(result.signed_url)
        if (url.protocol !== 'https:') {
          throw new Error('原始 PDF 網址格式不正確。')
        }
        if (!active) return

        setSignedLink(url.toString())
        setMessage(`原始 SOP 文件 · 第 ${page} 頁`)

        // Renew before expiry when visible; if hidden, defer until the
        // user returns. Renewals re-check login AND the administrator ACL.
        const lifetime = Number(result.expires_in)
        if (Number.isFinite(lifetime) && lifetime > 60) {
          expiresAt = Date.now() + lifetime * 1000
          renewTimer = window.setTimeout(renew, expiresAt - Date.now() - renewalLeadMs)
        }
      } catch (error: unknown) {
        if (active) {
          setSignedLink(null)
          setMessage(error instanceof Error ? error.message : '無法開啟原始 PDF。')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    document.addEventListener('visibilitychange', renew)
    void openPdf()
    return () => {
      active = false
      controller.abort()
      if (renewTimer !== undefined) window.clearTimeout(renewTimer)
      document.removeEventListener('visibilitychange', renew)
    }
  }, [refreshCount])

  function backToChat() {
    // 原文引用是開新分頁，關閉後就回到原本的對話
    window.close()
    // 瀏覽器不允許關閉分頁時，改為直接前往對話首頁
    window.setTimeout(() => window.location.assign('/'), 200)
  }

  return (
    <main className="flex min-h-screen flex-col bg-white text-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <h1 role="status" className="font-semibold">{message}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="rounded border px-3 py-1.5"
            onClick={backToChat}
          >
            ← 返回對話
          </button>
          <button
            type="button"
            className="rounded border px-3 py-1.5 disabled:opacity-50"
            disabled={loading}
            onClick={() => setRefreshCount(count => count + 1)}
          >
            重新整理 PDF
          </button>
          {signedLink && (
            <a
              className="text-blue-600 underline"
              href={signedLink}
              target="_blank"
              rel="noopener noreferrer"
            >
              在新分頁開啟 PDF
            </a>
          )}
        </div>
      </header>
      {signedLink && (
        <iframe
          title="原始 SOP PDF"
          src={signedLink}
          referrerPolicy="no-referrer"
          className="block min-h-[75vh] w-full flex-1 border-0"
          style={{ height: 'calc(100dvh - 64px)' }}
        />
      )}
    </main>
  )
}