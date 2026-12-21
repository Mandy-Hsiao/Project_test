'use client'

import React, { useEffect, useState, useCallback } from 'react'

interface TopicTrend {
  topic: string
  count: number
  percentage: number
}

interface PersonalQuestion {
  question: string
  count: number
}

interface StatsData {
  totalQuestions: number
  questionsPerDay?: Record<string, number>
  departmentBreakdown?: Record<string, { count: number; percentage: string }>
  topTopics: TopicTrend[]
  personalRecentTopics?: PersonalQuestion[]
}

interface AnalyticsPanelProps {
  scope: 'global' | 'department' | 'personal'
  department?: string
  userRole: 'admin' | 'manager' | 'user'
}

export default function AnalyticsPanel({
  scope,
  department,
  userRole,
}: AnalyticsPanelProps) {
  const [data, setData] = useState<StatsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchStats = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)

      const params = new URLSearchParams({ scope })
      if (department) params.append('department', department)

      const res = await fetch(`/api/analytics/stats?${params}`)
      const result = await res.json()

      if (!res.ok) {
        throw new Error(result.error || `HTTP ${res.status}`)
      }

      setData(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [scope, department])

  useEffect(() => {
    fetchStats()
  }, [fetchStats])

  if (loading) {
    return (
      <div className="text-center text-slate-600 py-12 bg-white rounded-lg border border-slate-200">
        載入統計分析數據中...
      </div>
    )
  }

  if (error) {
    return (
      <div className="text-center py-8 bg-white border border-slate-200 rounded-lg p-6">
        <div className="text-amber-700 font-bold mb-2">⚠️ 存取受限</div>
        <div className="text-slate-700 text-sm">{error}</div>
        <div className="text-slate-500 text-xs mt-2">
          {scope !== 'personal'
            ? '為保障同仁隱私，全公司去識別化彙總趨勢僅限總管理員檢視。'
            : '無法載入個人歷史數據，請確認登入狀態。'}
        </div>
      </div>
    )
  }

  if (!data) {
    return <div className="text-center text-slate-500 py-12">暫無統計數據</div>
  }

  const topTopics = Array.isArray(data.topTopics) ? data.topTopics : []
  const dailyMap = data.questionsPerDay || {}
  const weekTrend = getWeekTrend(dailyMap)
  const isPersonal = scope === 'personal'
  const recentDates = Object.entries(dailyMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-7)
  const maxDailyCount = Math.max(...recentDates.map(([, c]) => c), 1)

  return (
    <div className="admin-analytics-panel space-y-6">
      {/* 去識別化合規狀態提示列（僅在彙總模式下顯示） */}
      {!isPersonal && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-emerald-50/90 border border-emerald-200 px-4 py-3 rounded-lg text-xs">
          <div className="flex flex-wrap items-center gap-2 text-emerald-950">
            <span className="font-bold">🛡️ 去識別化統計檢視模式</span>
            <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-950 border border-emerald-300 rounded font-medium">
              僅限總管理員檢視彙總趨勢・已隱藏個人與原始對話明細
            </span>
          </div>
          <span className="text-emerald-900 font-semibold">
            累計樣本數：{data.totalQuestions} 筆
          </span>
        </div>
      )}

      {/* 核心統計卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <MetricCard
          label={isPersonal ? '我的累計提問數' : '累計彙總提問數（去識別化）'}
          value={data.totalQuestions}
          trend={weekTrend}
          color="emerald"
        />
        <MetricCard
          label="涵蓋業務主題類別數"
          value={topTopics.length}
          color="slate"
        />
      </div>

      {/* 區塊一：熱門提問業務主題排行榜（去識別化彙總） */}
      <div className="bg-white border border-slate-200 shadow-xs p-5 rounded-lg">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-slate-800">
            {isPersonal ? '我的常見提問（前 10）' : '🔥 熱門提問業務主題排行榜（去識別化彙總）'}
          </h3>
          {!isPersonal && (
            <span className="text-xs text-slate-500">
              已隱藏提問者與原始對話句型
            </span>
          )}
        </div>

        {isPersonal ? (
          !data.personalRecentTopics || data.personalRecentTopics.length === 0 ? (
            <div className="text-slate-400 text-xs py-4 text-center">暫無提問數據</div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {data.personalRecentTopics.map((q, i) => (
                <div key={i} className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 flex-1 truncate pr-2">
                    {i + 1}. {q.question}
                  </span>
                  <span className="text-emerald-900 font-bold">{q.count}x</span>
                </div>
              ))}
            </div>
          )
        ) : topTopics.length === 0 ? (
          <div className="text-slate-400 text-xs py-4 text-center">暫無主題統計數據</div>
        ) : (
          <div className="space-y-3.5">
            {topTopics.map((item, i) => (
              <div key={item.topic} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                        i === 0
                          ? 'bg-emerald-800 text-white'
                          : i === 1
                            ? 'bg-emerald-700/80 text-white'
                            : i === 2
                              ? 'bg-emerald-600/70 text-white'
                              : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {i + 1}
                    </span>
                    <span className="text-slate-800 font-semibold">{item.topic}</span>
                  </div>
                  <span className="text-emerald-900 font-bold">
                    {item.count} 次（{item.percentage}%）
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-900 to-emerald-700 transition-all"
                    style={{ width: `${Math.max(item.percentage, 3)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 區塊二：近 7 日提問 Log 統計趨勢圖（去識別化時間序列） */}
      <div className="bg-white border border-slate-200 shadow-xs p-5 rounded-lg">
        <h3 className="text-sm font-bold text-slate-800 mb-3">
          📈 近 7 日提問 Log 統計趨勢（去識別化時間序列）
        </h3>
        {recentDates.length === 0 ? (
          <div className="text-slate-400 text-xs py-4 text-center">暫無趨勢數據</div>
        ) : (
          <div className="space-y-2.5">
            {recentDates.map(([date, count]) => (
              <div key={date} className="flex items-center gap-3 text-xs">
                <span className="w-24 text-slate-600 font-mono">{date}</span>
                <div className="flex-1 bg-slate-100 rounded-full h-4 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-900 to-emerald-700 transition-all"
                    style={{ width: `${Math.max((count / maxDailyCount) * 100, 4)}%` }}
                  />
                </div>
                <span className="w-12 text-right text-slate-800 font-semibold">
                  {count} 筆
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 區塊三：各部門諮詢量佔比趨勢（去識別化彙總） */}
      {!isPersonal &&
        userRole === 'admin' &&
        data.departmentBreakdown &&
        Object.keys(data.departmentBreakdown).length > 0 && (
          <div className="bg-white border border-slate-200 shadow-xs p-5 rounded-lg">
            <h3 className="text-sm font-bold text-slate-800 mb-3">
              🏢 各部門諮詢量佔比趨勢（去識別化彙總）
            </h3>
            <div className="space-y-2.5">
              {Object.entries(data.departmentBreakdown)
                .sort(([, a], [, b]) => b.count - a.count)
                .map(([dept, { count, percentage }]) => (
                  <div key={dept} className="flex items-center gap-2 text-xs">
                    <span className="w-28 text-slate-700 truncate">{dept}</span>
                    <div className="flex-1 bg-slate-100 rounded-full h-4 relative overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-teal-900 to-teal-700 transition-all"
                        style={{ width: `${Number(percentage)}%` }}
                      />
                    </div>
                    <span className="text-slate-800 w-20 text-right font-medium">
                      {count} 筆 ({percentage}%)
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
    </div>
  )
}

function MetricCard({
  label,
  value,
  trend,
  color = 'slate',
}: {
  label: string
  value: string | number
  trend?: string
  color?: string
}) {
  const borderMap: Record<string, string> = {
    emerald: 'border-t-4 border-t-emerald-800',
    slate: 'border-t-4 border-t-slate-600',
  }

  return (
    <div
      className={`admin-metric-card bg-white border border-slate-200 shadow-xs p-5 rounded-lg ${borderMap[color]}`}
    >
      <span className="text-xs text-slate-500 font-medium">{label}</span>
      <div className="text-2xl font-bold text-slate-900 mt-1">{value}</div>
      {trend && (
        <span className="text-xs text-emerald-800 font-semibold mt-1 block">
          趨勢：{trend}
        </span>
      )}
    </div>
  )
}

function getWeekTrend(dailyData: Record<string, number>): string {
  const dates = Object.keys(dailyData).sort().slice(-7)
  if (dates.length < 2) return '0%'

  const prev = dates.slice(0, Math.floor(dates.length / 2))
  const curr = dates.slice(Math.floor(dates.length / 2))

  const prevSum = prev.reduce((a, d) => a + (dailyData[d] || 0), 0)
  const currSum = curr.reduce((a, d) => a + (dailyData[d] || 0), 0)

  if (prevSum === 0) return '0%'
  const growth = (((currSum - prevSum) / prevSum) * 100).toFixed(0)
  return `${Number(growth) >= 0 ? '+' : ''}${growth}% (近期變化)`
}