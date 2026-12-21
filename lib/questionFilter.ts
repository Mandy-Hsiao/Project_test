// lib/questionFilter.ts
// 第一層：問題過濾（純規則，不呼叫 Python / Pinecone / Gemini，成本為 0）
// 原則：寧可放行，也不要誤擋。
//
// 關鍵字清單存放在 Supabase 的 question_filter_keywords 資料表：
//   category = 'work'      → 工作關鍵字，出現任何一個就放行
//   category = 'off_topic' → 無關關鍵字，沒有工作關鍵字時出現任何一個就攔截
// 在 Supabase 後台新增 / 停用 / 刪除列，最多約 1 分鐘後生效，不需要改程式碼。
// 讀取失敗（網路、環境變數、資料表不存在）時，自動使用下方的內建預設清單。
//
// 前端（瀏覽器）與 app/api/chat/route.ts（伺服器）共用這個檔案。

export const MAX_QUESTION_CHARS = 500;

export interface FilterResult {
  allowed: boolean;
  message: string; // 被攔截時要顯示給使用者的提示；放行時為空字串
}

export interface FilterRules {
  workHints: string[];
  offTopic: string[];
}

const OFF_TOPIC_MESSAGE =
  '這個問題似乎與本系統的範圍（公司 SOP、工作流程、系統操作）無關，請改問與工作相關的問題。';
const GREETING_MESSAGE = '你好！請直接輸入與公司 SOP、工作流程或系統操作相關的問題。';
const EMPTY_MESSAGE = '請輸入問題。';
const TOO_LONG_MESSAGE = `問題太長了，請精簡到 ${MAX_QUESTION_CHARS} 字以內。`;

// ---------------------------------------------------------------------------
// 內建預設清單（Supabase 讀不到時的後備；平常以 Supabase 的內容為準）
// ---------------------------------------------------------------------------
export const DEFAULT_RULES: FilterRules = {
  workHints: [
    'sop', '流程', '作業', '系統', '帳號', '密碼', '權限', '申請', '登入', '操作', '步驟', '請假', '休假', '特休',
    '產假', '病假', '加班', '差勤', '打卡', '差旅', '報帳', '核銷', '報表', '上傳', '下載', '批次', '異常', '通報',
    '故障', '維護', '表單', '簽核', '核准', '設備', '耗材', '教育訓練', '新進', '窗口', '部門', '主管', '同仁', '公司',
    '制度', '資安', '稽核', '規範', '合規', '法規', '文件', '資料', '薪資', '考核', '合約', '採購', '接地', '電氣',
    '職安', '安全', 'ai', '生成式', '機器學習', '資料治理', '數位', 'vpn', 'email', '信箱', '印表機', '網路', '軟體',
    '安裝',
  ],
  offTopic: [
    '天氣', '氣溫', '會不會下雨', '颱風', '氣象', '好吃', '美食', '餐廳', '吃什麼', '吃啥', '午餐吃', '晚餐吃', '宵夜',
    '火鍋', '手搖', '珍珠奶茶', '食譜', '甜點', '球賽', '比分', '世界盃', '奧運', '棒球', '籃球', '足球', 'nba',
    'mlb', 'wbc', '星座', '運勢', '塔羅', '算命', '生肖', '講個笑話', '說個笑話', '笑話', '講個故事', '猜謎', '唱首歌',
    '寫首詩', '電影推薦', '影集', '追劇', '綜藝', '明星', '偶像', '演唱會', '八卦', '遊戲攻略', '動漫', '樂透', '彩券',
    '比特幣', '加密貨幣', '股票', '基金推薦', '交往', '告白', '怎麼追', '失戀', '減肥', '健身菜單',
  ],
};

// 純打招呼 / 道謝（這個規則不放資料庫）
const GREETING_RE =
  /^(你好|您好|哈囉|哈啰|嗨|嘿|hi|hello|hey|早安|午安|晚安|謝謝|感謝|多謝|thanks?|thank you|再見|掰掰|bye|ok|好的|嗯|喔|哦)+[\s!！。.~～,，]*$/i;

// ---------------------------------------------------------------------------
// 從 Supabase 讀取關鍵字（含快取）
// ---------------------------------------------------------------------------
const RULES_TTL_MS = 60_000; // 成功讀取後，60 秒內不再重新讀
const RULES_FAIL_TTL_MS = 15_000; // 失敗時，15 秒後再試
const FETCH_TIMEOUT_MS = 2_000; // 最多等 2 秒，逾時就用預設清單

let rulesCache: { rules: FilterRules; expires: number } | null = null;
let rulesInflight: Promise<FilterRules> | null = null;

function normalizeList(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const k = String(item ?? '').normalize('NFKC').trim().toLowerCase();
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

async function loadRules(): Promise<FilterRules> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY;

  const useDefaults = (reason: string): FilterRules => {
    console.warn(`[過濾] 使用內建預設關鍵字：${reason}`);
    rulesCache = { rules: DEFAULT_RULES, expires: Date.now() + RULES_FAIL_TTL_MS };
    return DEFAULT_RULES;
  };

  if (!url || !key) return useDefaults('缺少 Supabase 環境變數');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(
      `${url.replace(/\/$/, '')}/rest/v1/question_filter_keywords?select=category,keyword&enabled=eq.true`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: controller.signal,
        cache: 'no-store',
      }
    );
    if (!res.ok) return useDefaults(`Supabase 回應 ${res.status}`);

    const rows: unknown = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      return useDefaults('資料表沒有任何啟用中的關鍵字');
    }

    const pick = (category: string) =>
      normalizeList(
        rows
          .filter((r: any) => r && r.category === category)
          .map((r: any) => String(r.keyword ?? ''))
      );

    const rules: FilterRules = { workHints: pick('work'), offTopic: pick('off_topic') };
    rulesCache = { rules, expires: Date.now() + RULES_TTL_MS };
    return rules;
  } catch (error: any) {
    return useDefaults(error?.name === 'AbortError' ? '讀取逾時' : String(error?.message ?? error));
  } finally {
    clearTimeout(timer);
  }
}

/** 取得目前的過濾關鍵字（有快取，不會每次提問都打資料庫；永遠不會丟出錯誤）。 */
export async function getFilterRules(): Promise<FilterRules> {
  if (rulesCache && rulesCache.expires > Date.now()) return rulesCache.rules;
  if (!rulesInflight) {
    rulesInflight = loadRules().finally(() => {
      rulesInflight = null;
    });
  }
  return rulesInflight;
}

// ---------------------------------------------------------------------------
// 判斷
// ---------------------------------------------------------------------------
export function checkQuestion(
  question: string,
  rules: FilterRules = DEFAULT_RULES
): FilterResult {
  const raw = (question ?? '').trim();
  const text = raw.normalize('NFKC').toLowerCase();

  if (!text) return { allowed: false, message: EMPTY_MESSAGE };

  // 只有符號 / 表情 / 數字，沒有任何文字
  if (!/[A-Za-z\u4e00-\u9fff]/.test(text)) {
    return { allowed: false, message: EMPTY_MESSAGE };
  }

  if (raw.length > MAX_QUESTION_CHARS) {
    return { allowed: false, message: TOO_LONG_MESSAGE };
  }

  // 有工作關鍵字 → 一律放行
  if (rules.workHints.some((hint) => text.includes(hint))) {
    return { allowed: true, message: '' };
  }

  // 純打招呼 / 道謝 → 不需要查知識庫
  if (GREETING_RE.test(text)) {
    return { allowed: false, message: GREETING_MESSAGE };
  }

  // 明顯無關的主題
  if (rules.offTopic.some((keyword) => text.includes(keyword))) {
    return { allowed: false, message: OFF_TOPIC_MESSAGE };
  }

  return { allowed: true, message: '' };
}