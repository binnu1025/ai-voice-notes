/**
 * AI 語音記事 - 後端（Google Apps Script）
 *
 * 功能：
 *  - 接收文字或錄音，交給 Gemini 解析成記帳、行程、待辦、訂閱
 *  - 記帳、訂閱：資料以手機為主，同步備份到 Google 試算表
 *  - 行程寫入 Google 主日曆；待辦寫入 Google Tasks（有時間的會加日曆提醒）
 *
 * 機密資料（Gemini 金鑰、通關碼、試算表 ID）都存在「指令碼屬性」，不在程式碼裡。
 */

const TZ = 'Asia/Taipei';
const PROPS = PropertiesService.getScriptProperties();

const EXPENSE_CATS = ['餐飲', '交通', '購物', '娛樂', '居家', '醫療', '其他'];
const INCOME_CATS = ['薪水', '獎金', '其他收入'];
const PAYMENTS = ['現金', '信用卡', '行動支付'];
const APP_MARK = '🎤 語音記事建立';
const DEFAULT_MODEL = 'gemini-3.8-flash';
const FAST_MODEL = 'gemini-3.5-flash-lite'; // 快速模式：輕量模型，回應快很多
const DEPRECATED_MODEL_RE = /^gemini-(1\.|2\.0|2\.5)/i;

/** 濾除已停用的舊版模型（1.x / 2.0 / 2.5）或空值，自動改用目前預設模型 */
function resolveModel_(m, fallback) {
  const s = String(m || '').trim();
  if (!s || DEPRECATED_MODEL_RE.test(s)) return fallback || DEFAULT_MODEL;
  return s;
}

/* ========== 第一次設定：在 Apps Script 編輯器中執行一次 ========== */

function setup() {
  let token = PROPS.getProperty('APP_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
    PROPS.setProperty('APP_TOKEN', token);
  }
  const sheet = getSheet_();
  getTab_('subs');
  getTab_('transfers');
  getTab_(TOMB_TAB);
  const receiptFolder = getReceiptFolder_();
  const cal = CalendarApp.getDefaultCalendar();
  Tasks.Tasklists.list({ maxResults: 1 }); // 觸發 Google Tasks 授權
  UrlFetchApp.getRequest('https://generativelanguage.googleapis.com'); // 觸發外部連線授權

  Logger.log('✅ 設定完成');
  Logger.log('通關碼（填到 App 設定頁）：' + token);
  Logger.log('記帳試算表：' + sheet.getParent().getUrl());
  Logger.log('收據資料夾：' + receiptFolder.getUrl());
  Logger.log('寫入的日曆：' + cal.getName());
}

/** 想換新的通關碼時執行（舊的會失效） */
function resetToken() {
  PROPS.deleteProperty('APP_TOKEN');
  setup();
}

/* ========== Web App 入口 ========== */

function doGet() {
  return json_({ ok: true, app: 'ai-voice-notes' });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const token = PROPS.getProperty('APP_TOKEN');
    if (!token || body.token !== token) {
      return json_({ ok: false, error: '通關碼錯誤，請到設定頁確認' });
    }
    const data = route_(body.action, body);
    return json_({ ok: true, data: data });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function route_(action, b) {
  switch (action) {
    case 'aiConfig': return aiConfig_(); // 手機直連 Gemini 用：只回給有通關碼的自己的手機
    case 'warm': return { warm: true }; // 只用來預先喚醒後端，不做任何事
    case 'ping': return { hasKey: !!PROPS.getProperty('GEMINI_API_KEY'), calendar: CalendarApp.getDefaultCalendar().getName(), sheetUrl: getSheet_().getParent().getUrl() };
    case 'setKey': return setKey_(b.key, b.model);
    case 'categories': return getCategories_();
    case 'setCategories': return setCategories_(b.categories);
    case 'prefs': return getPrefs_();
    case 'setPrefs': return setPrefs_(b.prefs);
    case 'parse': return parse_(b.text, b.audio, b.mimeType, b.speed);
    case 'save': return withLock_(() => saveItems_(b.items || []));
    case 'sync': return withLock_(() => sync_(b));
    case 'expenses': return listExpenses_(b.month);
    case 'events': return listEvents_(b.start, b.end);
    case 'updateEvent': return updateEvent_(b.id, b.event || {});
    case 'todos': return listTodos_();
    case 'updateTodo': return updateTodo_(b.id, b.todo || {});
    case 'completeTodo': return completeTodo_(b.id, b.done !== false);
    case 'deleteTodo': return deleteTodo_(b.id);
    case 'subReminder': return subReminder_(b.sub || {});
    case 'deleteEvent': return deleteEvent_(b.id);
    case 'uploadReceipt': return uploadReceipt_(b.data, b.mimeType, b.name);
    case 'getReceipt': return getReceipt_(b.id);
    case 'deleteReceipt': return deleteReceipt_(b.id);
    default: throw new Error('未知的動作：' + action);
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function aiConfig_() {
  const model = resolveModel_(PROPS.getProperty('GEMINI_MODEL'), DEFAULT_MODEL);
  return {
    key: PROPS.getProperty('GEMINI_API_KEY') || '', model: model, fastModel: FAST_MODEL,
    think: { [model]: PROPS.getProperty('THINK_CFG_' + model) || '', [FAST_MODEL]: PROPS.getProperty('THINK_CFG_' + FAST_MODEL) || '' }
  };
}

function setKey_(key, model) {
  if (key) PROPS.setProperty('GEMINI_API_KEY', String(key).trim());
  if (model) PROPS.setProperty('GEMINI_MODEL', resolveModel_(model, DEFAULT_MODEL));
  return { hasKey: !!PROPS.getProperty('GEMINI_API_KEY'), model: resolveModel_(PROPS.getProperty('GEMINI_MODEL'), DEFAULT_MODEL) };
}

/* ========== Gemini 解析 ========== */

/** 文字或錄音（base64）都走這裡：Gemini 一次完成「聽寫 + 解析」 */
function parse_(text, audio, mimeType, speed) {
  const tStart = Date.now();
  text = String(text || '').trim();
  if (!text && !audio) throw new Error('沒有收到內容');
  const key = PROPS.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('尚未設定 Gemini 金鑰，請到設定頁填入');
  const mainModel = resolveModel_(PROPS.getProperty('GEMINI_MODEL'), DEFAULT_MODEL);
  const cats = getCategories_();
  const prefs = getPrefs_();

  const now = new Date();
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][Number(Utilities.formatDate(now, TZ, 'u')) % 7];
  const prompt = [
    '你是記帳、行事曆與待辦助理。把使用者的' + (audio ? '錄音' : '輸入') + '內容拆解成一或多筆資料，只輸出 JSON。',
    '現在時間：' + Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + '（星期' + weekday + '，台灣時區）。',
    '',
    '輸出格式：{"transcript":"' + (audio ? '錄音的逐字稿（繁體中文）' : '空字串') + '","items":[...],"message":"無法解析時給使用者的簡短說明，否則空字串"}',
    '記帳：{"type":"expense","kind":"支出或收入","amount":數字,"category":"分類","payment":"付款方式","date":"YYYY-MM-DD","note":"簡短說明","project":"專案名稱或空字串"}',
    '行程：{"type":"event","title":"標題","date":"YYYY-MM-DD","allDay":true或false,"start":"HH:mm","end":"HH:mm","location":"地點或空字串","reminderMinutes":數字或null,"note":"補充或空字串"}',
    '待辦：{"type":"todo","title":"要做的事","due":"YYYY-MM-DD 或空字串","dueTime":"HH:mm 或空字串","note":"補充或空字串"}',
    '訂閱：{"type":"subscription","name":"名稱","amount":數字,"cycle":"月或年","day":扣款日1到31,"month":年繳的月份1到12或null,"category":"支出分類","payment":"付款方式"}',
    '',
    '規則：',
    '- 支出分類只能是：' + cats.expense.join('、') + '；收入分類只能是：' + cats.income.join('、') + '。選最貼近的一個，真的都不適合才選「其他」',
    '- 付款方式只能是：' + PAYMENTS.join('、') + '。記帳沒提到填「現金」，訂閱沒提到填「信用卡」。提到刷卡填信用卡，提到 Line Pay、街口、Apple Pay、悠遊卡等填行動支付',
    '- 專案（project）：有提到 #標籤 或明確專案名稱時填入（去掉 #），否則填空字串' + (prefs.projects.length ? '；現有專案：' + prefs.projects.join('、') : ''),
    '- 金額轉成阿拉伯數字，例如「一百五」= 150、「兩千三」= 2300、「1.2萬」= 12000',
    '- 相對日期要換算成實際日期：「昨天」「後天」「週五」「下週三」（下週三指下一週的星期三）',
    '- 「下午兩點」= 14:00，「晚上七點半」= 19:30',
    '- 已經發生的消費或收入 → 記帳，沒提到日期就用今天；絕對不要同時產生行程或待辦',
    '- 會議、約會、看診、聚餐、活動等「在某個時間去某處或和人碰面」→ 行程；沒有時間就 allDay=true，start、end 填空字串；有開始沒結束就預設一小時；有說提前多久提醒才填 reminderMinutes',
    '- 「提醒我…」「要記得…」「待辦」「要去做…」這類自己要完成的事 → 待辦；有期限填 due，有說幾點填 dueTime',
    '- 「訂閱」「月費」「年費」「每月扣款」「自動續訂」→ 訂閱；沒說扣款日就用今天的日期數字；年繳沒說月份就用這個月',
    '- 一句話可以同時包含多筆，請全部拆出來',
    '- 完全無法理解時 items 為空陣列，並在 message 說明',
    '',
    audio ? '使用者的錄音在附件。' : '使用者說：' + text
  ].join('\n');

  const userParts = [{ text: prompt }];
  if (audio) userParts.push({ inline_data: { mime_type: mimeType || 'audio/wav', data: audio } });

  // 關閉「思考」會快很多；不同世代的模型設定方式不同，試過一次就記住哪種可用
  const THINK = { budget: { thinkingBudget: 0 }, level: { thinkingLevel: 'minimal' }, none: null };
  const callModel = model => {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    const fetchWith = mode => {
      const gen = { responseMimeType: 'application/json', temperature: 0.1, maxOutputTokens: 1024 };
      if (THINK[mode]) gen.thinkingConfig = THINK[mode];
      return UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
        payload: JSON.stringify({ contents: [{ role: 'user', parts: userParts }], generationConfig: gen }),
        muteHttpExceptions: true
      });
    };
    const cfgKey = 'THINK_CFG_' + model;
    let known = PROPS.getProperty(cfgKey);
    const allModes = ['level', 'none', 'budget'];
    const order = known ? [known].concat(allModes.filter(m => m !== known)) : allModes;
    let res, mode;
    for (let i = 0; i < order.length; i++) {
      mode = order[i];
      res = fetchWith(mode);
      const retry400 = res.getResponseCode() === 400 && mode !== 'none' && i < order.length - 1;
      if (retry400 && known && mode === known) {
        PROPS.deleteProperty(cfgKey);
        known = '';
      }
      if (!retry400) break;
    }
    if (!known && res.getResponseCode() < 300) PROPS.setProperty(cfgKey, mode);
    return { res: res, mode: mode, model: model };
  };
  const check = (r) => {
    const code = r.res.getResponseCode();
    if (code === 429) throw new Error(/PerDay/i.test(r.res.getContentText()) ? '今天的 Gemini 免費次數已用完，台灣時間下午 3～4 點後恢復' : 'Gemini 每分鐘次數用完了，請過一分鐘再試');
    if (code === 400 || code === 403) throw new Error('Gemini 金鑰或模型設定有問題（' + code + '）：' + shortErr_(r.res));
    if (code === 404) throw new Error('找不到 Gemini 模型「' + r.model + '」，請到設定頁換一個模型名稱');
    if (code >= 300) throw new Error('Gemini 回應錯誤（' + code + '）：' + shortErr_(r.res));
  };
  const readItems = r => {
    const out = JSON.parse(r.res.getContentText());
    const parts = (((out.candidates || [])[0] || {}).content || {}).parts || [];
    const raw = parts.filter(p => !p.thought).map(p => p.text || '').join('').replace(/^```(?:json)?\s*|\s*```$/g, '');
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return null; }
    const items = (Array.isArray(parsed) ? parsed : (parsed.items || [])).map(it => normalizeItem_(it, cats)).filter(Boolean);
    return { parsed: parsed, items: items };
  };

  const t0 = Date.now();
  // 免費額度每個模型分開算：一個用完（429）或找不到（404）就換下一個，並跳過今日已用完的模型
  let order = speed === 'accurate'
    ? [mainModel, FAST_MODEL, 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash']
    : [FAST_MODEL, mainModel, 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];
  order = order.filter((m, i) => m && order.indexOf(m) === i);
  const nowMs = Date.now();
  const avail = order.filter(m => {
    const until = Number(PROPS.getProperty('QUOTA_OUT_' + m)) || 0;
    if (until && until <= nowMs) PROPS.deleteProperty('QUOTA_OUT_' + m);
    return until <= nowMs;
  });
  if (!avail.length) throw new Error('今天的 Gemini 免費次數已用完，台灣時間下午 3～4 點後恢復');
  let r, got = null;
  for (let i = 0; i < avail.length; i++) {
    r = callModel(avail[i]);
    const code = r.res.getResponseCode();
    if (code === 429) {
      if (/PerDay/i.test(r.res.getContentText())) PROPS.setProperty('QUOTA_OUT_' + r.model, String(nextQuotaReset_()));
      if (i < avail.length - 1) continue;
    }
    if (code === 404 && i < avail.length - 1) continue;
    check(r);
    got = readItems(r);
    if (!got) throw new Error('Gemini 回傳格式無法解讀，請再說一次');
    break;
  }
  const fellBack = r.model !== order[0];
  const aiMs = Date.now() - t0;
  const parsed = got.parsed, items = got.items, model = r.model;
  const heard = text || String(parsed.transcript || '').trim();
  return { text: heard, items: items, aiMs: aiMs, serverMs: Date.now() - tStart, model: model, think: r.mode, fellBack: fellBack, message: items.length ? '' : (parsed.message || (audio && !heard ? '沒有聽到內容，再說一次看看' : '聽不太懂，可以換個說法嗎？')) };
}

function shortErr_(res) {
  try { return JSON.parse(res.getContentText()).error.message.slice(0, 200); } catch (e) { return res.getContentText().slice(0, 200); }
}

/** 下一次 Gemini 每日額度重置時間（台灣時間下午 4 點） */
function nextQuotaReset_() {
  const now = new Date();
  const today = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  let reset = tpe_(today, '16:00').getTime();
  if (reset <= now.getTime()) reset += 86400000;
  return reset;
}

/* ========== 偏好設定（預算與預設付款方式，存在指令碼屬性） ========== */

function cleanProjects_(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(s => {
    s = String(s || '').replace(/^#+/, '').trim().slice(0, 20);
    if (s && out.indexOf(s) < 0) out.push(s);
  });
  return out.slice(0, 30);
}

function getPrefs_() {
  const def = { budget: 0, defaultPayment: '現金', projects: [] };
  try {
    const p = JSON.parse(PROPS.getProperty('USER_PREFS') || 'null');
    if (p && typeof p === 'object') {
      const budget = Math.max(0, Math.round(Number(p.budget) || 0));
      const defaultPayment = PAYMENTS.indexOf(p.defaultPayment) >= 0 ? p.defaultPayment : def.defaultPayment;
      const projects = cleanProjects_(p.projects);
      return { budget: budget, defaultPayment: defaultPayment, projects: projects };
    }
  } catch (e) { /* 格式壞掉就用預設 */ }
  return def;
}

function setPrefs_(p) {
  const cur = getPrefs_();
  const next = Object.assign({}, cur);
  if (p && typeof p === 'object') {
    if (p.budget !== undefined) {
      const n = Number(p.budget);
      next.budget = isFinite(n) && n >= 0 ? Math.round(n) : 0;
    }
    if (p.defaultPayment !== undefined && PAYMENTS.indexOf(p.defaultPayment) >= 0) {
      next.defaultPayment = p.defaultPayment;
    }
    if (p.projects !== undefined) {
      next.projects = cleanProjects_(p.projects);
    }
  }
  PROPS.setProperty('USER_PREFS', JSON.stringify(next));
  return next;
}

/* ========== 記帳分類（可在 App 設定頁自訂，存在指令碼屬性） ========== */

function getCategories_() {
  try {
    const c = JSON.parse(PROPS.getProperty('CATEGORIES') || 'null');
    if (c && c.expense && c.expense.length && c.income && c.income.length) return c;
  } catch (e) { /* 格式壞掉就用預設 */ }
  return { expense: EXPENSE_CATS.slice(), income: INCOME_CATS.slice() };
}

function setCategories_(c) {
  const clean = list => {
    const out = [];
    (Array.isArray(list) ? list : []).forEach(s => {
      s = String(s || '').trim().slice(0, 10);
      if (s && out.indexOf(s) < 0) out.push(s);
    });
    return out.slice(0, 30);
  };
  const next = { expense: clean(c && c.expense), income: clean(c && c.income) };
  if (!next.expense.length || !next.income.length) throw new Error('支出和收入至少各要保留一個分類');
  PROPS.setProperty('CATEGORIES', JSON.stringify(next));
  return next;
}

/**
 * 整理一筆資料。
 * cats 有給時（AI 解析）：分類必須在清單內，否則歸到「其他」或最後一個分類。
 * cats 沒給時（使用者手動儲存或修改）：接受任何分類名稱，讓已刪除分類的舊資料仍可保留原分類。
 */
function normalizeItem_(it, cats) {
  if (!it || typeof it !== 'object') return null;
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : today;
  if (it.type === 'expense') {
    const kind = it.kind === '收入' ? '收入' : '支出';
    let category = String(it.category || '').trim().slice(0, 20);
    if (cats) {
      const list = kind === '收入' ? cats.income : cats.expense;
      if (list.indexOf(category) < 0) category = list.indexOf('其他') >= 0 ? '其他' : list.indexOf('其他收入') >= 0 ? '其他收入' : list[list.length - 1];
    } else if (!category) {
      category = kind === '收入' ? '其他收入' : '其他';
    }
    return {
      type: 'expense', kind: kind,
      amount: Math.abs(Number(it.amount)) || 0,
      category: category,
      payment: PAYMENTS.indexOf(it.payment) >= 0 ? it.payment : '現金',
      date: date, note: String(it.note || ''),
      project: String(it.project || '').replace(/^#+/, '').trim().slice(0, 20),
      receipt: String(it.receipt || '').trim().slice(0, 120)
    };
  }
  if (it.type === 'event') {
    const hhmm = s => /^\d{1,2}:\d{2}$/.test(s || '') ? ('0' + s).slice(-5) : '';
    let start = hhmm(it.start), end = hhmm(it.end);
    const allDay = it.allDay === true || !start;
    if (!allDay && start && !end) end = addMinutes_(start, 60);
    return {
      type: 'event', title: String(it.title || '未命名行程'), date: date,
      allDay: !!allDay, start: allDay ? '' : start, end: allDay ? '' : end,
      location: String(it.location || ''),
      reminderMinutes: Number(it.reminderMinutes) > 0 ? Number(it.reminderMinutes) : null,
      note: String(it.note || '')
    };
  }
  if (it.type === 'todo') {
    const due = /^\d{4}-\d{2}-\d{2}$/.test(it.due || '') ? it.due : '';
    const t = /^\d{1,2}:\d{2}$/.test(it.dueTime || '') ? ('0' + it.dueTime).slice(-5) : '';
    const repeat = REPEATS.indexOf(it.repeat) >= 0 ? it.repeat : '';
    return { type: 'todo', title: String(it.title || '未命名待辦').slice(0, 200), due: due || ((t || repeat) ? today : ''), dueTime: t, note: String(it.note || ''), repeat: repeat };
  }
  if (it.type === 'subscription') {
    const list = (cats || getCategories_()).expense;
    let category = String(it.category || '').trim();
    if (list.indexOf(category) < 0) category = list.indexOf('其他') >= 0 ? '其他' : list[list.length - 1];
    const day = Math.min(31, Math.max(1, Math.round(Number(it.day)) || Number(Utilities.formatDate(new Date(), TZ, 'd'))));
    const cycle = it.cycle === '年' ? '年' : '月';
    const month = cycle === '年' ? Math.min(12, Math.max(1, Math.round(Number(it.month)) || Number(Utilities.formatDate(new Date(), TZ, 'M')))) : null;
    return {
      type: 'subscription', name: String(it.name || '未命名訂閱').slice(0, 60),
      amount: Math.abs(Number(it.amount)) || 0, cycle: cycle, day: day, month: month,
      category: category, payment: PAYMENTS.indexOf(it.payment) >= 0 ? it.payment : '信用卡'
    };
  }
  return null;
}

function addMinutes_(hhmm, mins) {
  const p = hhmm.split(':').map(Number);
  const t = Math.min(p[0] * 60 + p[1] + mins, 23 * 60 + 59);
  return ('0' + Math.floor(t / 60)).slice(-2) + ':' + ('0' + (t % 60)).slice(-2);
}

/* ========== 儲存（行程、待辦直接寫入 Google；記帳、訂閱走同步） ========== */

function saveItems_(items) {
  const results = [];
  items.forEach(raw => {
    const it = normalizeItem_(raw);
    if (!it) return;
    if (it.type === 'event') results.push(Object.assign({ id: createEvent_(it) }, it));
    else if (it.type === 'todo') results.push(addTodo_(it));
    else if (it.type === 'expense') { // 舊版 App 相容用
      if (!it.amount) throw new Error('金額不能是 0');
      const rec = Object.assign({ id: 'E' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), source: raw.source || '', updatedAt: Date.now() }, it);
      applyPush_('expenses', [rec], [], Date.now());
      results.push(rec);
    }
  });
  return results;
}

function createEvent_(it) {
  const cal = CalendarApp.getDefaultCalendar();
  const desc = (it.note ? it.note + '\n\n' : '') + APP_MARK;
  const opts = { description: desc, location: it.location || '' };
  let ev;
  if (it.allDay) {
    ev = cal.createAllDayEvent(it.title, tpe_(it.date, '00:00'), opts);
  } else {
    let end = tpe_(it.date, it.end);
    const start = tpe_(it.date, it.start);
    if (end <= start) end = new Date(start.getTime() + 3600000);
    ev = cal.createEvent(it.title, start, end, opts);
  }
  if (it.reminderMinutes) ev.addPopupReminder(it.reminderMinutes);
  return ev.getId();
}

/** 以台灣時區建立時間 */
function tpe_(date, hhmm) {
  return new Date(date + 'T' + (hhmm || '00:00') + ':00+08:00');
}

/* ========== 試算表：記帳、訂閱、刪除紀錄 ========== */

const COLLECTIONS = {
  expenses: {
    tab: '記帳',
    headers: ['ID', '日期', '類型', '金額', '分類', '付款方式', '說明', '原始內容', '建立時間', '專案', '收據', '更新時間', '同步時間'],
    textCols: [2],
    toRow: r => [r.id, r.date, r.kind, r.amount, r.category, r.payment, r.note || '', r.source || '', r.createdAt || fmtNow_(), r.project || '', r.receipt || '', r.updatedAt || 0],
    fromRow: v => ({
      id: String(v[0]), date: v[1] instanceof Date ? Utilities.formatDate(v[1], TZ, 'yyyy-MM-dd') : String(v[1]),
      kind: v[2] === '收入' ? '收入' : '支出', amount: Number(v[3]) || 0, category: String(v[4] || ''), payment: String(v[5] || ''),
      note: String(v[6] || ''), source: String(v[7] || ''),
      createdAt: v[8] instanceof Date ? Utilities.formatDate(v[8], TZ, 'yyyy-MM-dd HH:mm:ss') : String(v[8] || ''),
      project: String(v[9] || '').trim(),
      receipt: String(v[10] || '').trim(),
      updatedAt: Number(v[11]) || 0
    }),
    clean: r => {
      const it = normalizeItem_(Object.assign({}, r, { type: 'expense' }));
      if (!r.id || !it || !it.amount) return null;
      delete it.type;
      return Object.assign(it, { id: String(r.id), source: String(r.source || ''), createdAt: String(r.createdAt || ''), updatedAt: Number(r.updatedAt) || Date.now() });
    }
  },
  subs: {
    tab: '訂閱',
    headers: ['ID', '名稱', '金額', '週期', '扣款日', '月份', '分類', '付款方式', '開始日', '啟用', '提醒天數', '日曆ID', '更新時間', '同步時間'],
    textCols: [9],
    toRow: r => [r.id, r.name, r.amount, r.cycle, r.day, r.month || '', r.category, r.payment, r.startDate, r.active ? '是' : '否', r.remindDays || 0, r.calendarId || '', r.updatedAt || 0],
    fromRow: v => ({
      id: String(v[0]), name: String(v[1] || ''), amount: Number(v[2]) || 0, cycle: v[3] === '年' ? '年' : '月',
      day: Number(v[4]) || 1, month: Number(v[5]) || null, category: String(v[6] || ''), payment: String(v[7] || ''),
      startDate: v[8] instanceof Date ? Utilities.formatDate(v[8], TZ, 'yyyy-MM-dd') : String(v[8] || ''),
      active: v[9] !== '否', remindDays: Number(v[10]) || 0, calendarId: String(v[11] || ''), updatedAt: Number(v[12]) || 0
    }),
    clean: r => {
      const it = normalizeItem_(Object.assign({}, r, { type: 'subscription' }));
      if (!r.id || !it || !it.amount) return null;
      delete it.type;
      return Object.assign(it, {
        id: String(r.id), startDate: /^\d{4}-\d{2}-\d{2}$/.test(r.startDate || '') ? r.startDate : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'),
        active: r.active !== false, remindDays: Math.max(0, Math.min(27, Number(r.remindDays) || 0)),
        calendarId: String(r.calendarId || ''), updatedAt: Number(r.updatedAt) || Date.now()
      });
    }
  }
};
// 貸款（我要還的，只追蹤進度、不進記帳）與借出（別人欠我的）
COLLECTIONS.loans = {
  tab: '貸款借出',
  headers: ['ID', '類型', '名稱', '種類', '金額', '扣款日', '總期數', '起始月份', '我負責期數', '我已付期數', '下次扣款日', '已還金額', '還款紀錄', '日期', '備註', '誰在繳', '更新時間', '同步時間'],
  textCols: [8, 11, 14],
  toRow: r => [r.id, r.kind === 'lend' ? '借出' : '貸款', r.name, r.loanType || '', r.amount, r.payDay || '', r.total || '', r.startMonth || '',
    r.myTotal || '', r.myPaid || 0, r.nextDue || '', r.repaid || 0, JSON.stringify(r.history || []), r.date || '', r.note || '', r.payBy || '', r.updatedAt || 0],
  fromRow: v => {
    const d = x => x instanceof Date ? Utilities.formatDate(x, TZ, 'yyyy-MM-dd') : String(x || '');
    let hist = [];
    try { hist = JSON.parse(v[12] || '[]'); } catch (e) { hist = []; }
    return {
      id: String(v[0]), kind: v[1] === '借出' ? 'lend' : 'loan', name: String(v[2] || ''), loanType: String(v[3] || ''),
      amount: Number(v[4]) || 0, payDay: Number(v[5]) || 0, total: Number(v[6]) || 0,
      startMonth: v[7] instanceof Date ? Utilities.formatDate(v[7], TZ, 'yyyy-MM') : String(v[7] || ''),
      myTotal: Number(v[8]) || 0, myPaid: Number(v[9]) || 0, nextDue: d(v[10]), repaid: Number(v[11]) || 0,
      history: Array.isArray(hist) ? hist : [], date: d(v[13]), note: String(v[14] || ''), payBy: String(v[15] || ''), updatedAt: Number(v[16]) || 0
    };
  },
  clean: r => {
    if (!r.id || !String(r.name || '').trim()) return null;
    const n = (x, max) => Math.max(0, Math.min(max, Math.round(Number(x) || 0)));
    const ymd = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : '';
    return {
      id: String(r.id), kind: r.kind === 'lend' ? 'lend' : 'loan', name: String(r.name).trim().slice(0, 60), loanType: String(r.loanType || '').slice(0, 10),
      amount: Math.abs(Number(r.amount)) || 0, payDay: n(r.payDay, 31), total: n(r.total, 600),
      startMonth: /^\d{4}-\d{2}$/.test(r.startMonth || '') ? r.startMonth : '',
      myTotal: n(r.myTotal, 600), myPaid: n(r.myPaid, 600), nextDue: ymd(r.nextDue), repaid: Math.abs(Number(r.repaid)) || 0,
      history: (Array.isArray(r.history) ? r.history : []).slice(0, 500).map(h => {
        const o = { date: ymd(h.date), amount: Math.abs(Number(h.amount)) || 0 };
        if (h.rid) o.rid = String(h.rid).slice(0, 40); // 同一次還款分攤到多筆時的共同編號
        return o;
      }),
      date: ymd(r.date), note: String(r.note || '').slice(0, 200), payBy: String(r.payBy || '').trim().slice(0, 20),
      updatedAt: Number(r.updatedAt) || Date.now()
    };
  }
};
// 1.32：金流紀錄（銀行／LINEPAY 轉帳紀錄，獨立統計不進日常消費）
COLLECTIONS.transfers = {
  tab: '金流紀錄',
  headers: ['ID', '日期', '類型', '轉出帳戶', '轉入帳戶', '金額', '手續費', '原因', '收據', '建立時間', '更新時間', '同步時間'],
  textCols: [2],
  toRow: r => [r.id, r.date, r.kind, r.from || '', r.to || '', r.amount, r.fee || 0, r.reason || '', r.receipt || '', r.createdAt || fmtNow_(), r.updatedAt || 0],
  fromRow: v => ({
    id: String(v[0]),
    date: v[1] instanceof Date ? Utilities.formatDate(v[1], TZ, 'yyyy-MM-dd') : String(v[1] || ''),
    kind: (v[2] === '轉出' || v[2] === '轉入') ? v[2] : '轉帳',
    from: String(v[3] || '').trim(),
    to: String(v[4] || '').trim(),
    amount: Number(v[5]) || 0,
    fee: Number(v[6]) || 0,
    reason: String(v[7] || ''),
    receipt: String(v[8] || '').trim(),
    createdAt: v[9] instanceof Date ? Utilities.formatDate(v[9], TZ, 'yyyy-MM-dd HH:mm:ss') : String(v[9] || ''),
    updatedAt: Number(v[10]) || 0
  }),
  clean: r => {
    const amt = Math.abs(Number(r && r.amount)) || 0;
    if (!r || !r.id || !(amt > 0)) return null;
    const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const kind = (r.kind === '轉出' || r.kind === '轉入') ? r.kind : '轉帳';
    return {
      id: String(r.id),
      date: /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : today,
      kind: kind,
      from: String(r.from || '').trim().slice(0, 30),
      to: String(r.to || '').trim().slice(0, 30),
      amount: amt,
      fee: Math.max(0, Math.round(Number(r.fee) || 0)),
      reason: String(r.reason || '').trim().slice(0, 200),
      receipt: String(r.receipt || '').trim().slice(0, 120),
      createdAt: String(r.createdAt || fmtNow_()),
      updatedAt: Number(r.updatedAt) || Date.now()
    };
  }
};
const TOMB_TAB = '_刪除紀錄';

function fmtNow_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }

function getSpreadsheet_() {
  const id = PROPS.getProperty('SHEET_ID');
  let ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('AI語音記事-記帳');
    PROPS.setProperty('SHEET_ID', ss.getId());
    ss.getSheets()[0].setName('記帳');
  }
  return ss;
}

/** 取得分頁；不存在就建立，欄位不足就補上（舊版試算表自動升級） */
function getTab_(name) {
  const ss = getSpreadsheet_();
  const isTomb = name === TOMB_TAB;
  const c = isTomb ? { tab: TOMB_TAB, headers: ['ID', '類別', '同步時間'], textCols: [] } : COLLECTIONS[name];
  let sh = ss.getSheetByName(c.tab);
  if (!sh) {
    sh = ss.insertSheet(c.tab);
    if (isTomb) sh.hideSheet();
  }
  // 1.19：貸款分頁在「備註」後多了「誰在繳」，舊分頁先插入一欄讓舊資料對齊
  if (name === 'loans' && sh.getLastColumn() >= 16 && sh.getRange(1, 16).getValue() === '更新時間') sh.insertColumnsBefore(16, 1);
  // 1.30：記帳分頁在「建立時間」後多了「專案」，舊分頁先插入一欄讓舊資料對齊
  if (name === 'expenses' && sh.getLastColumn() >= 10 && sh.getRange(1, 10).getValue() === '更新時間') sh.insertColumnsBefore(10, 1);
  // 1.32：記帳分頁在「專案」後多了「收據」，舊分頁先插入一欄讓舊資料對齊
  if (name === 'expenses' && sh.getLastColumn() >= 11 && sh.getRange(1, 11).getValue() === '更新時間') sh.insertColumnsBefore(11, 1);
  const width = c.headers.length;
  const cur = sh.getRange(1, 1, 1, width).getValues()[0];
  if (cur.join('|') !== c.headers.join('|')) {
    sh.getRange(1, 1, 1, width).setValues([c.headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    c.textCols.forEach(col => sh.getRange(1, col, sh.getMaxRows(), 1).setNumberFormat('@')); // 日期存成文字，避免時區問題
  }
  return sh;
}

function getSheet_() { return getTab_('expenses'); }

function readTab_(name) {
  const c = COLLECTIONS[name], sh = getTab_(name);
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  const w = c.headers.length;
  return sh.getRange(2, 1, n, w).getValues().map((v, i) => {
    const r = c.fromRow(v);
    r._row = i + 2;
    r._synced = Number(v[w - 1]) || 0;
    return r;
  });
}

/** 寫入用戶端送來的新增／修改／刪除（較新的修改才會覆蓋） */
function applyPush_(name, upserts, deletes, now) {
  const c = COLLECTIONS[name], sh = getTab_(name), w = c.headers.length;
  const rows = readTab_(name);
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  const appends = [];
  upserts.forEach(raw => {
    const rec = c.clean(raw);
    if (!rec) return;
    const old = byId[rec.id];
    if (old && old.updatedAt > rec.updatedAt) return; // 雲端的版本比較新
    const values = c.toRow(rec).concat([now]);
    if (old) sh.getRange(old._row, 1, 1, w).setValues([values]);
    else { appends.push(values); byId[rec.id] = rec; }
  });
  const delRows = [];
  const tombs = [];
  (deletes || []).forEach(id => {
    id = String(id);
    if (byId[id] && byId[id]._row) delRows.push(byId[id]._row);
    tombs.push([id, name, now]);
  });
  delRows.sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
  if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, w).setValues(appends);
  if (tombs.length) { const t = getTab_(TOMB_TAB); t.getRange(t.getLastRow() + 1, 1, tombs.length, 3).setValues(tombs); }
}

/**
 * 同步：先寫入手機送來的變更，再回傳「since 之後」雲端的所有變更。
 * since = -1 代表全部（第一次使用或還原時）。
 */
function sync_(b) {
  const since = (b.since === '' || b.since == null) ? -1 : (isFinite(Number(b.since)) ? Number(b.since) : -1);
  const now = Date.now();
  const push = b.push || {};
  Object.keys(COLLECTIONS).forEach(name => {
    const p = push[name] || {};
    if ((p.upserts || []).length || (p.deletes || []).length) applyPush_(name, p.upserts || [], p.deletes || [], now);
  });
  const out = { serverTime: now, changes: {}, deleted: {} };
  Object.keys(COLLECTIONS).forEach(name => {
    out.changes[name] = readTab_(name).filter(r => r._synced > since || (since < 0)).map(r => { delete r._row; delete r._synced; return r; });
    out.deleted[name] = [];
  });
  const t = getTab_(TOMB_TAB), n = t.getLastRow() - 1;
  if (n > 0) t.getRange(2, 1, n, 3).getValues().forEach(v => {
    if (Number(v[2]) > since && out.deleted[v[1]]) out.deleted[v[1]].push(String(v[0]));
  });
  return out;
}

/* 舊版 App 相容：依月份讀記帳 */
function listExpenses_(month) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) month = Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  return readTab_('expenses').filter(r => r.date.slice(0, 7) === month)
    .map(r => { delete r._row; delete r._synced; return r; })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

/* ========== 訂閱扣款提醒（Google 日曆重複行程） ========== */

/** 依訂閱設定建立／更新／移除日曆提醒，回傳新的日曆 ID（沒有提醒時是空字串） */
function subReminder_(sub) {
  const cal = CalendarApp.getDefaultCalendar();
  if (sub.calendarId) {
    try { const old = cal.getEventSeriesById(sub.calendarId); if (old) old.deleteEventSeries(); } catch (e) { /* 已被手動刪除 */ }
  }
  const days = Math.max(0, Math.min(27, Number(sub.remindDays) || 0));
  if (sub.active === false || !days) return { calendarId: '' };

  let first = nextBilling_(sub);
  const targetDay = Math.min(31, Number(sub.day) || 1);
  if (sub.cycle !== '年' && targetDay >= 29) {
    let y = Number(first.slice(0, 4)), m = Number(first.slice(5, 7));
    for (let i = 0; i < 12; i++) {
      const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
      if (dim >= targetDay) {
        first = y + '-' + ('0' + m).slice(-2) + '-' + ('0' + targetDay).slice(-2);
        break;
      }
      if (++m > 12) { m = 1; y++; }
    }
  }
  const rule = sub.cycle === '年' ? CalendarApp.newRecurrence().addYearlyRule() : CalendarApp.newRecurrence().addMonthlyRule();
  const title = '💳 ' + sub.name + ' 扣款 $' + Number(sub.amount || 0).toLocaleString();
  const series = cal.createAllDayEventSeries(title, tpe_(first, '00:00'), rule, { description: '訂閱提醒：' + (sub.payment || '') + '\n\n' + APP_MARK });
  series.removeAllReminders();
  series.addPopupReminder(days * 1440 - 540); // 扣款日前 N 天的早上 9 點
  return { calendarId: series.getId() };
}

/** 今天（含）之後的第一個扣款日（扣款日超過當月天數時，用當月最後一天） */
function nextBilling_(sub) {
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  if (sub.cycle === '年') m = Number(sub.month) || m;
  for (let i = 0; i < 30; i++) {
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const d = y + '-' + ('0' + m).slice(-2) + '-' + ('0' + Math.min(Number(sub.day) || 1, dim)).slice(-2);
    if (d >= today) return d;
    if (sub.cycle === '年') y++;
    else if (++m > 12) { m = 1; y++; }
  }
  return today;
}

/* ========== 待辦（Google Tasks） ========== */

const TODO_MARK = '🎤 語音記事';

const REPEATS = ['day', 'week', 'month', 'year']; // 週期待辦：每天／每週／每月／每年

function buildTodoNotes_(note, calId, time, repeat) {
  return [note || '', TODO_MARK + (time ? ' [time:' + time + ']' : '') + (calId ? ' [cal:' + calId + ']' : '') + (repeat ? ' [repeat:' + repeat + ']' : '')].filter(Boolean).join('\n\n');
}

/** 週期待辦的下一次日期：從這次的期限往後推一個週期；拖太久就推到今天以後 */
function nextRepeatDue_(due, repeat) {
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const base = due || today;
  const anchor = Number(base.slice(8, 10));
  const step = d => {
    const p = d.split('-').map(Number);
    let y = p[0], m = p[1];
    if (repeat === 'day' || repeat === 'week') {
      return Utilities.formatDate(new Date(Date.UTC(y, m - 1, p[2] + (repeat === 'day' ? 1 : 7))), 'UTC', 'yyyy-MM-dd');
    }
    if (repeat === 'year') y++; else if (++m > 12) { m = 1; y++; }
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + Math.min(anchor, last)).slice(-2);
  };
  let next = step(base);
  for (let i = 0; i < 400 && next < today; i++) next = step(next);
  return next;
}

function readTodo_(t) {
  const notes = t.notes || '';
  const time = (notes.match(/\[time:(\d{2}:\d{2})\]/) || [])[1] || '';
  const calId = (notes.match(/\[cal:([^\]]+)\]/) || [])[1] || '';
  const repeat = (notes.match(/\[repeat:(day|week|month|year)\]/) || [])[1] || '';
  return {
    id: t.id, title: t.title || '', due: t.due ? String(t.due).slice(0, 10) : '', dueTime: time,
    note: notes.split('\n').filter(l => l.indexOf(TODO_MARK) < 0).join('\n').trim(),
    done: t.status === 'completed', completedAt: t.completed || '', calId: calId, repeat: repeat, fromApp: notes.indexOf(TODO_MARK) >= 0
  };
}

function listTodos_() {
  const out = [];
  let page;
  do {
    const r = Tasks.Tasks.list('@default', { showCompleted: false, maxResults: 100, pageToken: page });
    (r.items || []).forEach(t => { if (t.title) out.push(readTodo_(t)); });
    page = r.nextPageToken;
  } while (page);
  const done = Tasks.Tasks.list('@default', { showCompleted: true, showHidden: true, maxResults: 50, completedMin: new Date(Date.now() - 3 * 864e5).toISOString() });
  (done.items || []).forEach(t => { if (t.title && t.status === 'completed') out.push(readTodo_(t)); });
  return out;
}

function createTodoReminder_(title, due, dueTime) {
  const start = tpe_(due, dueTime);
  const ev = CalendarApp.getDefaultCalendar().createEvent('⏰ ' + title, start, new Date(start.getTime() + 15 * 60000),
    { description: '待辦提醒\n\n' + APP_MARK });
  ev.removeAllReminders();
  ev.addPopupReminder(0); // 時間到就跳通知
  return ev.getId();
}

function addTodo_(it) {
  let calId = '';
  if (it.due && it.dueTime) calId = createTodoReminder_(it.title, it.due, it.dueTime);
  const task = { title: it.title, notes: buildTodoNotes_(it.note, calId, it.dueTime, it.repeat) };
  if (it.due) task.due = it.due + 'T00:00:00.000Z';
  return readTodo_(Tasks.Tasks.insert(task, '@default'));
}

function updateTodo_(id, raw) {
  if (!id) throw new Error('缺少待辦 ID');
  const old = readTodo_(Tasks.Tasks.get('@default', id));
  const title = raw.title !== undefined ? (String(raw.title || '').trim().slice(0, 200) || '未命名待辦') : old.title;
  let due = raw.due !== undefined ? (/^\d{4}-\d{2}-\d{2}$/.test(raw.due || '') ? raw.due : '') : old.due;
  const dueTime = raw.dueTime !== undefined ? (/^\d{1,2}:\d{2}$/.test(raw.dueTime || '') ? ('0' + raw.dueTime).slice(-5) : '') : old.dueTime;
  if (dueTime && !due) due = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const note = raw.note !== undefined ? String(raw.note || '') : old.note;
  const repeat = raw.repeat !== undefined ? (REPEATS.indexOf(raw.repeat) >= 0 ? raw.repeat : '') : old.repeat;
  if (repeat && !due) due = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');

  let calId = old.calId;
  if (due !== old.due || dueTime !== old.dueTime) {
    removeTodoReminder_(old.calId, false);
    calId = (due && dueTime && !old.done) ? createTodoReminder_(title, due, dueTime) : '';
  } else if (calId && title !== old.title) {
    try {
      const ev = CalendarApp.getDefaultCalendar().getEventById(calId);
      if (ev) ev.setTitle('⏰ ' + title);
    } catch (e) { /* 已被手動刪除 */ }
  }
  const patch = {
    title: title,
    due: due ? (due + 'T00:00:00.000Z') : null,
    notes: buildTodoNotes_(note, calId, dueTime, repeat)
  };
  return readTodo_(Tasks.Tasks.patch(patch, '@default', id));
}

function removeTodoReminder_(calId, onlyFuture) {
  if (!calId) return;
  try {
    const ev = CalendarApp.getDefaultCalendar().getEventById(calId);
    if (ev && (!onlyFuture || ev.getStartTime() > new Date())) ev.deleteEvent();
  } catch (e) { /* 已被手動刪除 */ }
}

function completeTodo_(id, done) {
  const t = readTodo_(Tasks.Tasks.get('@default', id));
  const patch = done ? { status: 'completed' } : { status: 'needsAction', completed: null };
  if (done) {
    removeTodoReminder_(t.calId, true); // 做完了，取消還沒到的提醒
  } else if (t.due && t.dueTime && tpe_(t.due, t.dueTime) > new Date()) {
    removeTodoReminder_(t.calId, false);
    const calId = createTodoReminder_(t.title, t.due, t.dueTime);
    patch.notes = buildTodoNotes_(t.note, calId, t.dueTime, t.repeat);
  }
  const res = readTodo_(Tasks.Tasks.patch(patch, '@default', id));
  // 週期待辦：這次做完就自動排好下一次
  if (done && !t.done && t.repeat) {
    res.next = addTodo_({ title: t.title, note: t.note, due: nextRepeatDue_(t.due, t.repeat), dueTime: t.dueTime, repeat: t.repeat });
  }
  return res;
}

function deleteTodo_(id) {
  const t = readTodo_(Tasks.Tasks.get('@default', id));
  removeTodoReminder_(t.calId, false);
  Tasks.Tasks.remove('@default', id);
  return { id: id };
}

/* ========== 行程查詢 / 刪除 ========== */

function listEvents_(start, end) {
  const s = tpe_(start, '00:00');
  const e = tpe_(end, '00:00');
  return CalendarApp.getDefaultCalendar().getEvents(s, e).map(ev => {
    const allDay = ev.isAllDayEvent();
    const st = allDay ? ev.getAllDayStartDate() : ev.getStartTime();
    const en = allDay ? ev.getAllDayEndDate() : ev.getEndTime();
    const desc = ev.getDescription() || '';
    const fromApp = desc.indexOf(APP_MARK) >= 0;
    const rems = ev.getPopupReminders();
    return {
      id: ev.getId(), title: ev.getTitle(), allDay: allDay,
      start: Utilities.formatDate(st, TZ, "yyyy-MM-dd'T'HH:mm"),
      end: Utilities.formatDate(en, TZ, "yyyy-MM-dd'T'HH:mm"),
      location: ev.getLocation() || '',
      note: desc.split('\n').filter(l => l.indexOf(APP_MARK) < 0).join('\n').trim(),
      reminderMinutes: rems && rems.length ? rems[0] : null,
      fromApp: fromApp,
      kind: fromApp && desc.indexOf('待辦提醒') === 0 ? 'todo' : fromApp && desc.indexOf('訂閱提醒') === 0 ? 'sub' : 'event'
    };
  });
}

/** 只允許修改本 App 建立的行程 */
function updateEvent_(id, raw) {
  const cal = CalendarApp.getDefaultCalendar();
  const ev = cal.getEventById(id);
  if (!ev) throw new Error('找不到這個行程');
  if ((ev.getDescription() || '').indexOf(APP_MARK) < 0) throw new Error('只能修改由語音記事建立的行程');
  const it = normalizeItem_(Object.assign({}, raw, { type: 'event' }));
  if (!it) throw new Error('行程資料格式不正確');

  const wasAllDay = ev.isAllDayEvent();
  if (wasAllDay !== it.allDay) {
    const newId = createEvent_(it);
    ev.deleteEvent();
    return { id: newId };
  }
  ev.setTitle(it.title);
  if (it.allDay) {
    ev.setAllDayDate(tpe_(it.date, '00:00'));
  } else {
    const start = tpe_(it.date, it.start);
    let end = tpe_(it.date, it.end);
    if (end <= start) end = new Date(start.getTime() + 3600000);
    ev.setTime(start, end);
  }
  ev.setLocation(it.location || '');
  ev.setDescription((it.note ? it.note + '\n\n' : '') + APP_MARK);
  if (raw && raw.reminderMinutes !== undefined) {
    ev.removeAllReminders();
    if (it.reminderMinutes) ev.addPopupReminder(it.reminderMinutes);
  }
  return { id: ev.getId() };
}

/** 只允許刪除本 App 建立的行程，避免誤刪你原本的行程 */
function deleteEvent_(id) {
  const ev = CalendarApp.getDefaultCalendar().getEventById(id);
  if (!ev) throw new Error('找不到這個行程');
  if ((ev.getDescription() || '').indexOf(APP_MARK) < 0) throw new Error('只能刪除由語音記事建立的行程，其他行程請到 Google 日曆操作');
  ev.deleteEvent();
  return { id: id };
}

/* ========== 收據照片（存放在使用者自己的 Google 雲端硬碟） ========== */

function getReceiptFolder_() {
  const id = PROPS.getProperty('RECEIPT_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (f && !f.isTrashed()) return f;
    } catch (e) { /* 資料夾被刪或遺失就重建 */ }
  }
  const it = DriveApp.getFoldersByName('AI語音記事-收據');
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder('AI語音記事-收據');
  PROPS.setProperty('RECEIPT_FOLDER_ID', folder.getId());
  return folder;
}

function uploadReceipt_(b64, mimeType, name) {
  const cleanB64 = String(b64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanB64) throw new Error('沒有收到照片內容');
  if (cleanB64.length > 6 * 1024 * 1024) throw new Error('照片檔案太大，請縮小後再試');
  const mime = /^image\/(jpeg|jpg|png|webp)$/i.test(mimeType || '') ? String(mimeType) : 'image/jpeg';
  const ext = mime.indexOf('png') >= 0 ? '.png' : mime.indexOf('webp') >= 0 ? '.webp' : '.jpg';
  const baseName = String(name || '收據_' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd_HHmmss'))
    .replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 60) || '收據';
  const fileName = /\.(jpg|jpeg|png|webp)$/i.test(baseName) ? baseName : (baseName + ext);
  const bytes = Utilities.base64Decode(cleanB64);
  const blob = Utilities.newBlob(bytes, mime, fileName);
  const file = getReceiptFolder_().createFile(blob);
  return { id: file.getId(), url: file.getUrl(), name: file.getName() };
}

function getReceipt_(id) {
  const fid = String(id || '').trim();
  if (!fid) throw new Error('缺少收據編號');
  const file = DriveApp.getFileById(fid);
  if (!file || file.isTrashed()) throw new Error('找不到這張收據照片（可能已在雲端硬碟移除）');
  const blob = file.getBlob();
  return {
    id: file.getId(),
    mimeType: blob.getContentType() || 'image/jpeg',
    data: Utilities.base64Encode(blob.getBytes()),
    url: file.getUrl(),
    name: file.getName()
  };
}

function deleteReceipt_(id) {
  const fid = String(id || '').trim();
  if (!fid) return { id: '' };
  try {
    const file = DriveApp.getFileById(fid);
    if (file) file.setTrashed(true);
  } catch (e) { /* 已被刪除 */ }
  return { id: fid };
}
