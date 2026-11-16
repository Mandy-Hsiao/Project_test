'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import AnalyticsPanel from '@/components/AnalyticsPanel'
import AdminUserManagement from '@/components/AdminUserManagement'
import ManagerReviewCenter from '@/components/ManagerReviewCenter'
import AdminDocumentRepository from '@/components/AdminDocumentRepository'
import { createClient } from '@/utils/supabase/client'
import Link from 'next/link'
import { useTheme } from '@/components/ThemeProvider'

interface AdminDashboardClientProps {
  user: { id?: string; email?: string }
  isAdmin: boolean
  isManager?: boolean
  department: string
  userRole: 'admin' | 'manager' | 'user'
  employeeName?: string
  initialMembers?: any[] // 接收伺服器端傳來的同仁名單
}

export default function AdminDashboardClient({
  user,
  isAdmin,
  isManager = false,
  department,
  userRole,
  employeeName = '',
  initialMembers = [],
}: AdminDashboardClientProps) {
  const router = useRouter()
  const supabase = createClient()
  const { theme, toggleTheme } = useTheme()

  // 依身分決定預設呈現的分頁
  const [activeTab, setActiveTab] = useState<'global' | 'department' | 'personal' | 'users' | 'review'>(
    isAdmin ? 'global' : isManager ? 'department' : 'personal',
  )

  // 角色分級頁籤：整合數據分析、同仁名單與 SOP 審核中心
  const tabs: Array<{
    id: 'global' | 'department' | 'personal' | 'users' | 'review'
    label: string
    visible: boolean
  }> = [
    { id: 'global', label: '全域數據', visible: isAdmin },
    { id: 'department', label: '部門分析', visible: isManager },
    { id: 'personal', label: '個人歷史', visible: !isAdmin },
    {
      id: 'users',
      label: isAdmin ? '全域用戶管理' : '部門同仁名單',
      visible: isAdmin || isManager,
    },
    // 主管與管理員專屬的知識庫文件審核/原文件庫分頁
    {
      id: 'review',
      label: isAdmin ? ' 知識庫原文件庫' : ' 部門 SOP 審核中心',
      visible: isAdmin || isManager,
    },
  ]

  const visibleTabs = tabs.filter((t) => t.visible)

  const roleLabel = isAdmin ? '最高管理員' : isManager ? '部門主管' : '一般同仁'

  const handleSignOut = async () => {
    const { error } = await supabase.auth.signOut()

    if (error) {
      console.error('[Admin] 登出失敗:', error.message)
      return
    }

    router.push('/login')
  }

  return (
    <div
      className={`admin-dashboard min-h-screen bg-slate-900 text-slate-100 flex flex-col ${
        isAdmin ? 'admin-dashboard-global' : ''
      }`}
    >
      {/* 頂部導航 */}
      <header className="h-14 border-b border-slate-800 bg-slate-950 px-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="text-xl">📊</div>
          <div>
            <h1 className="text-sm font-bold text-white">
              {isAdmin
                ? 'SOP 知識庫全域監控'
                : isManager
                  ? `【${department}】部門數據分析`
                  : '我的提問歷史後台'}
            </h1>
            <p className="text-xs text-slate-400">
              {roleLabel}視圖 {employeeName ? `· ${employeeName}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {isAdmin && (
            <button
              type="button"
              onClick={toggleTheme}
              suppressHydrationWarning
              aria-label={`切換至${theme === 'light' ? '深色' : '淺色'}模式`}
              title={theme === 'light' ? '切換至深色模式' : '切換至淺色模式'}
              className={`theme-toggle-button ${theme === 'light' ? 'theme-toggle-light' : 'theme-toggle-dark'}`}
            >
              {theme === 'light' ? (
                <svg
                  aria-hidden="true"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="h-4 w-4"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"
                  />
                </svg>
              ) : (
                <svg
                  aria-hidden="true"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="h-4 w-4"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
                  />
                </svg>
              )}
            </button>
          )}
          <span className="text-slate-400">{user.email}</span>
          {isAdmin ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 transition text-slate-200"
            >
              登出
            </button>
          ) : (
            <Link
              href="/"
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 transition text-slate-200"
            >
              ← 返回對話
            </Link>
          )}
        </div>
      </header>

      {/* Tab 導航列 */}
      <div className="border-b border-slate-800 bg-slate-900 px-6">
        <div className="flex gap-1 overflow-x-auto">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-sm font-medium transition border-b-2 whitespace-nowrap ${
                activeTab === tab.id
                  ? 'border-emerald-500 text-emerald-400'
                  : 'border-transparent text-slate-400 hover:text-slate-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 內容區域 */}
      <main className="flex-1 p-6 max-w-6xl mx-auto w-full">
        {activeTab === 'users' ? (
          <AdminUserManagement
            isAdmin={isAdmin}
            isManager={isManager}
            currentDepartment={department}
            initialMembers={initialMembers}
          />
        ) : activeTab === 'review' ? (
          /* 判斷：總管理員渲染全公司原文件庫；部門主管渲染審核中心 */
          isAdmin ? (
            <AdminDocumentRepository adminId={user.id || ''} />
          ) : (
            <ManagerReviewCenter
              managerDepartment={department}
              managerId={user.id || ''}
              managerRole={userRole}
            />
          )
        ) : (
          <AnalyticsPanel
            scope={activeTab as 'global' | 'department' | 'personal'}
            department={activeTab === 'department' ? department : undefined}
            userRole={userRole}
          />
        )}
      </main>
    </div>
  )
}