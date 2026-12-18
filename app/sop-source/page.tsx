'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

/*
 * Place at app/sop-source/page.tsx (or src/app/sop-source/page.tsx).
 * Every visit signs the original Storage object with the CURRENT user's session.
 * No service-role key, persistent signature, or public bucket is needed.
 */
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
        if (
          !path || path !== path.trim() || path.includes('\\') ||
          [...path].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
          path.split('/').some(part => !part || part === '.' || part === '..') ||
          !path.toLowerCase().endsWith('.pdf') ||
          !/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1
        ) {
          throw new Error('PDF 路徑或頁碼不正確。')
        }

        const supabase = createClient()
        const { data: auth, error: authError } = await supabase.auth.getUser()
        if (authError || !auth.user) {
          throw new Error('請先登入 SOP 智能知識庫，再點擊原文件連結。')
        }
        const bucket = process.env.NEXT_PUBLIC_SUPABASE_SOP_BUCKET || 'BeforeChunk_PDF'
        const { data, error } = await supabase.storage
          .from(bucket)
          .createSignedUrl(path, 900)
        if (error || !data?.signedUrl) {
          throw new Error('無法開啟文件，可能是文件已移除或您沒有閱讀權限。')
        }

        // Preserve the signature query string; PDF page is a fragment, not a query.
        const url = new URL(data.signedUrl)
        url.hash = `page=${page}`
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
        <a className="mt-4 inline-block text-blue-600 underline" href={signedLink}>
          若未自動跳轉，請點此開啟 PDF
        </a>
      )}
    </main>
  )
}
