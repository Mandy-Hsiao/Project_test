// lib/questionFilter.ts
// 第一層：前端問題過濾（純規則，不呼叫任何 API，成本為 0）
// 原則：寧可放行，也不要誤擋。規則要與後端 rag/question_filter.py 保持一致。

export const MAX_QUESTION_CHARS = 500;

export interface FilterResult {
  allowed: boolean;
  message: string; // 被攔截時要顯示給使用者的提示；放行時為空字串
}

const OFF_TOPIC_MESSAGE =
  '這個問題似乎與本系統的範圍（公司 SOP、工作流程、系統操作）無關，請改問與工作相關的問題。';
const GREETING_MESSAGE = '你好！請直接輸入與公司 SOP、工作流程或系統操作相關的問題。';
const EMPTY_MESSAGE = '請輸入問題。';
const TOO_LONG_MESSAGE = `問題太長了，請精簡到 ${MAX_QUESTION_CHARS} 字以內。`;

// 只要出現任何一個，就視為可能與工作相關 → 直接放行
const WORK_HINTS: string[] = [
  'sop', '流程', '作業', '系統', '帳號', '密碼', '權限', '申請', '登入', '操作', '步驟',
  '請假', '休假', '特休', '產假', '病假', '加班', '差勤', '打卡', '差旅', '報帳', '核銷',
  '報表', '上傳', '下載', '批次', '異常', '通報', '故障', '維護', '表單', '簽核', '核准',
  '設備', '耗材', '教育訓練', '新進', '窗口', '部門', '主管', '同仁', '公司', '制度',
  '資安', '稽核', '規範', '合規', '法規', '文件', '資料', '薪資', '考核', '合約', '採購',
  '接地', '電氣', '職安', '安全', 'ai', '生成式', '機器學習', '資料治理', '數位',
  'vpn', 'email', '信箱', '印表機', '網路', '軟體', '安裝',
];

// 明顯無關的主題（只有在沒有任何工作關鍵字時才會生效）
const OFF_TOPIC_RE = new RegExp(
  [
    '天氣|氣溫|會不會下雨|颱風|氣象',
    '好吃|美食|餐廳|吃什麼|吃啥|午餐吃|晚餐吃|宵夜|火鍋|手搖|珍珠奶茶|食譜|甜點',
    '球賽|比分|世界盃|奧運|棒球|籃球|足球|nba|mlb|wbc',
    '星座|運勢|塔羅|算命|生肖',
    '講個笑話|說個笑話|笑話|講個故事|猜謎|唱首歌|寫首詩',
    '電影推薦|影集|追劇|綜藝|明星|偶像|演唱會|八卦|遊戲攻略|動漫',
    '樂透|彩券|比特幣|加密貨幣|股票|基金推薦',
    '交往|告白|怎麼追|失戀|減肥|健身菜單',
  ].join('|'),
  'i'
);

const GREETING_RE =
  /^(你好|您好|哈囉|哈啰|嗨|嘿|hi|hello|hey|早安|午安|晚安|謝謝|感謝|多謝|thanks?|thank you|再見|掰掰|bye|ok|好的|嗯|喔|哦)+[\s!！。.~～,，]*$/i;

export function checkQuestion(question: string): FilterResult {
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
  if (WORK_HINTS.some((hint) => text.includes(hint))) {
    return { allowed: true, message: '' };
  }

  // 純打招呼 / 道謝 → 不需要查知識庫
  if (GREETING_RE.test(text)) {
    return { allowed: false, message: GREETING_MESSAGE };
  }

  if (OFF_TOPIC_RE.test(text)) {
    return { allowed: false, message: OFF_TOPIC_MESSAGE };
  }

  return { allowed: true, message: '' };
}