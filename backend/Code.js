/**
 * AI 語音記事 - 後端（Google Apps Script）
 *
 * 功能：
 *  - 接收前端傳來的文字，交給 Gemini 解析成「記帳」或「行程」
 *  - 記帳寫入 Google 試算表；行程寫入你的 Google 主日曆
 *
 * 機密資料（Gemini 金鑰、通關碼、試算表 ID）都存在「指令碼屬性」，不在程式碼裡。
 */

const TZ = 'Asia/Taipei';
const PROPS = PropertiesService.getScriptProperties();

const EXPENSE_CATS = ['餐飲', '交通', '購物', '娛樂', '居家', '醫療', '其他'];
const INCOME_CATS = ['薪水', '獎金', '其他收入'];
const PAYMENTS = ['現金', '信用卡', '行動支付'];
const HEADERS = ['ID', '日期', '類型', '金額', '分類', '付款方式', '說明', '原始內容', '建立時間'];
const APP_MARK = '🎤 語音記事建立';
const DEFAULT_MODEL = 'gemini-flash-latest';

/* ========== 第一次設定：在 Apps Script 編輯器中執行一次 ========== */

function setup() {
  let token = PROPS.getProperty('APP_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
    PROPS.setProperty('APP_TOKEN', token);
  }
  const sheet = getSheet_();
  const cal = CalendarApp.getDefaultCalendar();
  UrlFetchApp.getRequest('https://generativelanguage.googleapis.com'); // 觸發外部連線授權

  Logger.log('✅ 設定完成');
  Logger.log('通關碼（填到 App 設定頁）：' + token);
  Logger.log('記帳試算表：' + sheet.getParent().getUrl());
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
    case 'warm': return { warm: true }; // 只用來預先喚醒後端，不做任何事
    case 'ping': return { hasKey: !!PROPS.getProperty('GEMINI_API_KEY'), calendar: CalendarApp.getDefaultCalendar().getName(), sheetUrl: getSheet_().getParent().getUrl() };
    case 'setKey': return setKey_(b.key, b.model);
    case 'categories': return getCategories_();
    case 'setCategories': return setCategories_(b.categories);
    case 'parse': return parseText_(b.text);
    case 'save': return withLock_(() => saveItems_(b.items || []));
    case 'expenses': return listExpenses_(b.month);
    case 'updateExpense': return withLock_(() => updateExpense_(b.item));
    case 'deleteExpense': return withLock_(() => deleteExpense_(b.id));
    case 'events': return listEvents_(b.start, b.end);
    case 'deleteEvent': return deleteEvent_(b.id);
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

function setKey_(key, model) {
  if (key) PROPS.setProperty('GEMINI_API_KEY', String(key).trim());
  if (model) PROPS.setProperty('GEMINI_MODEL', String(model).trim());
  return { hasKey: !!PROPS.getProperty('GEMINI_API_KEY'), model: PROPS.getProperty('GEMINI_MODEL') || DEFAULT_MODEL };
}

/* ========== Gemini 解析 ========== */

function parseText_(text) {
  text = String(text || '').trim();
  if (!text) throw new Error('沒有收到內容');
  const key = PROPS.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('尚未設定 Gemini 金鑰，請到設定頁填入');
  const model = PROPS.getProperty('GEMINI_MODEL') || DEFAULT_MODEL;

  const now = new Date();
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][Number(Utilities.formatDate(now, TZ, 'u')) % 7];
  const prompt = [
    '你是記帳與行事曆助理。把使用者的口述內容拆解成一或多筆資料，只輸出 JSON。',
    '現在時間：' + Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + '（星期' + weekday + '，台灣時區）。',
    '',
    '輸出格式：{"items":[...], "message":"若無法解析時給使用者的簡短說明，否則空字串"}',
    '記帳項目：{"type":"expense","kind":"支出或收入","amount":數字,"category":"分類","payment":"付款方式","date":"YYYY-MM-DD","note":"簡短說明"}',
    '行程項目：{"type":"event","title":"標題","date":"YYYY-MM-DD","allDay":true或false,"start":"HH:mm","end":"HH:mm","location":"地點或空字串","reminderMinutes":數字或null,"note":"補充或空字串"}',
    '',
    '規則：',
    '- 支出分類只能是：' + getCategories_().expense.join('、') + '；收入分類只能是：' + getCategories_().income.join('、') + '。選最貼近的一個，真的都不適合才選「其他」',
    '- 付款方式只能是：' + PAYMENTS.join('、') + '；沒提到就填「現金」。提到刷卡填信用卡，提到 Line Pay、街口、Apple Pay、悠遊卡等填行動支付',
    '- 金額轉成阿拉伯數字，例如「一百五」= 150、「兩千三」= 2300、「1.2萬」= 12000',
    '- 相對日期要換算成實際日期：「昨天」「後天」「週五」「下週三」（下週三指下一週的星期三）',
    '- 記帳沒提到日期就用今天',
    '- 行程沒有提到時間就 allDay=true，start 和 end 填空字串；有開始時間沒結束時間就預設一小時',
    '- 「下午兩點」= 14:00，「晚上七點半」= 19:30',
    '- 「提醒我…」「要記得…」這類待辦當作行程；有說提前多久提醒才填 reminderMinutes',
    '- 已經發生的消費或收入只產生記帳，絕對不要同時產生行程',
    '- 只有未來要做的事、約會、會議、提醒才產生行程',
    '- 一句話可以同時包含多筆記帳和行程，請全部拆出來',
    '- 完全無法理解時 items 為空陣列，並在 message 說明',
    '',
    '使用者說：' + text
  ].join('\n');

  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  const call = noThinking => {
    const gen = { responseMimeType: 'application/json', temperature: 0.1 };
    if (noThinking) gen.thinkingConfig = { thinkingBudget: 0 }; // 這個工作不需要「思考」，關掉會快很多
    return UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: gen }),
      muteHttpExceptions: true
    });
  };

  // 有些模型不接受關閉思考的設定：失敗一次就記住，之後不再嘗試
  const skipKey = 'NO_THINK_CFG_' + model;
  const t0 = Date.now();
  let res = call(PROPS.getProperty(skipKey) !== '1');
  if (res.getResponseCode() === 400 && PROPS.getProperty(skipKey) !== '1' && /thinking/i.test(res.getContentText())) {
    PROPS.setProperty(skipKey, '1');
    res = call(false);
  }
  const aiMs = Date.now() - t0;

  const code = res.getResponseCode();
  if (code === 429) throw new Error('Gemini 免費額度暫時用完，請過一分鐘再試');
  if (code === 400 || code === 403) throw new Error('Gemini 金鑰或模型設定有問題（' + code + '）：' + shortErr_(res));
  if (code === 404) throw new Error('找不到 Gemini 模型「' + model + '」，請到設定頁換一個模型名稱');
  if (code >= 300) throw new Error('Gemini 回應錯誤（' + code + '）：' + shortErr_(res));

  const out = JSON.parse(res.getContentText());
  const parts = (((out.candidates || [])[0] || {}).content || {}).parts || [];
  const raw = parts.map(p => p.text || '').join('').replace(/^```(?:json)?\s*|\s*```$/g, '');
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { throw new Error('Gemini 回傳格式無法解讀，請再說一次'); }

  const cats = getCategories_();
  const items = (Array.isArray(parsed) ? parsed : (parsed.items || [])).map(it => normalizeItem_(it, cats)).filter(Boolean);
  return { text: text, items: items, aiMs: aiMs, model: model, message: items.length ? '' : (parsed.message || '聽不太懂，可以換個說法嗎？') };
}

function shortErr_(res) {
  try { return JSON.parse(res.getContentText()).error.message.slice(0, 200); } catch (e) { return res.getContentText().slice(0, 200); }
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
      date: date, note: String(it.note || '')
    };
  }
  if (it.type === 'event') {
    const hhmm = s => /^\d{1,2}:\d{2}$/.test(s || '') ? ('0' + s).slice(-5) : '';
    let start = hhmm(it.start), end = hhmm(it.end);
    const allDay = !start;
    if (start && !end) end = addMinutes_(start, 60);
    return {
      type: 'event', title: String(it.title || '未命名行程'), date: date,
      allDay: !!allDay, start: allDay ? '' : start, end: allDay ? '' : end,
      location: String(it.location || ''),
      reminderMinutes: Number(it.reminderMinutes) > 0 ? Number(it.reminderMinutes) : null,
      note: String(it.note || '')
    };
  }
  return null;
}

function addMinutes_(hhmm, mins) {
  const p = hhmm.split(':').map(Number);
  const t = Math.min(p[0] * 60 + p[1] + mins, 23 * 60 + 59);
  return ('0' + Math.floor(t / 60)).slice(-2) + ':' + ('0' + (t % 60)).slice(-2);
}

/* ========== 儲存 ========== */

function saveItems_(items) {
  const results = [];
  items.forEach(raw => {
    const it = normalizeItem_(raw);
    if (!it) return;
    if (it.type === 'expense') {
      if (!it.amount) throw new Error('金額不能是 0');
      results.push(Object.assign({ id: appendExpense_(it, raw.source) }, it));
    } else {
      results.push(Object.assign({ id: createEvent_(it) }, it));
    }
  });
  return results;
}

function appendExpense_(it, source) {
  const sheet = getSheet_();
  const id = 'E' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  sheet.appendRow([id, it.date, it.kind, it.amount, it.category, it.payment, it.note, source || '', Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss')]);
  return id;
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

/* ========== 記帳查詢 / 修改 ========== */

function getSheet_() {
  let id = PROPS.getProperty('SHEET_ID');
  let ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('AI語音記事-記帳');
    PROPS.setProperty('SHEET_ID', ss.getId());
    const sh = ss.getSheets()[0];
    sh.setName('記帳');
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('@'); // 日期存成文字，避免時區問題
  }
  return ss.getSheetByName('記帳') || ss.getSheets()[0];
}

function readRows_() {
  const sh = getSheet_();
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, HEADERS.length).getValues().map((r, i) => ({
    row: i + 2,
    id: String(r[0]),
    date: r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'yyyy-MM-dd') : String(r[1]),
    kind: r[2], amount: Number(r[3]) || 0, category: r[4], payment: r[5], note: String(r[6] || '')
  }));
}

function listExpenses_(month) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) month = Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  return readRows_()
    .filter(r => r.date.slice(0, 7) === month)
    .map(r => { delete r.row; return r; })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function findRow_(id) {
  const r = readRows_().filter(x => x.id === id)[0];
  if (!r) throw new Error('找不到這筆記帳');
  return r.row;
}

function updateExpense_(item) {
  const row = findRow_(item.id);
  const it = normalizeItem_(Object.assign({}, item, { type: 'expense' }));
  if (!it.amount) throw new Error('金額不能是 0');
  getSheet_().getRange(row, 2, 1, 6).setValues([[it.date, it.kind, it.amount, it.category, it.payment, it.note]]);
  return Object.assign({ id: item.id }, it);
}

function deleteExpense_(id) {
  getSheet_().deleteRow(findRow_(id));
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
    return {
      id: ev.getId(), title: ev.getTitle(), allDay: allDay,
      start: Utilities.formatDate(st, TZ, "yyyy-MM-dd'T'HH:mm"),
      end: Utilities.formatDate(en, TZ, "yyyy-MM-dd'T'HH:mm"),
      location: ev.getLocation() || '',
      fromApp: (ev.getDescription() || '').indexOf(APP_MARK) >= 0
    };
  });
}

/** 只允許刪除本 App 建立的行程，避免誤刪你原本的行程 */
function deleteEvent_(id) {
  const ev = CalendarApp.getDefaultCalendar().getEventById(id);
  if (!ev) throw new Error('找不到這個行程');
  if ((ev.getDescription() || '').indexOf(APP_MARK) < 0) throw new Error('只能刪除由語音記事建立的行程，其他行程請到 Google 日曆操作');
  ev.deleteEvent();
  return { id: id };
}
