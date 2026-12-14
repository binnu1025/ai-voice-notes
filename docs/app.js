/* 語音記事 PWA 前端
 *
 * 資料放哪裡：
 *  - 記帳、訂閱：存在手機（IndexedDB），有網路時自動同步備份到 Google 試算表
 *  - 行程：Google 日曆；待辦：Google Tasks（線上讀寫，手機上留一份快取）
 */
'use strict';

const APP_VERSION = '1.33';

/* ================= 常數 ================= */
const DEFAULT_CATS = { expense: ['餐飲', '交通', '購物', '娛樂', '居家', '醫療', '其他'], income: ['薪水', '獎金', '其他收入'] };
const PAYMENTS = ['現金', '信用卡', '行動支付'];
const ACCOUNTS = ['LINE BANK', '富邦銀行', '彰化銀行', '中國信託', 'LINEPAY'];
const CAT_COLORS = {
  '餐飲': '#b5653d', '交通': '#6f6d4a', '購物': '#c9a26b', '娛樂': '#8a5a44', '居家': '#9a8f7f', '醫療': '#5f7a4f', '安麗': '#2b4c7e', '其他': '#cbbfae',
  '薪水': '#5f7a4f', '獎金': '#7f9a6a', '其他收入': '#a8b892'
};
const EARTH = ['#b5653d', '#6f6d4a', '#c9a26b', '#8a5a44', '#5f7a4f', '#9a8f7f', '#a8763e', '#7d8b6a', '#b98b73', '#665446', '#d0a77f', '#87765f'];
const catColor = c => CAT_COLORS[c] || EARTH[[...String(c)].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) >>> 0, 7) % EARTH.length];
const icon = id => '<svg><use href="#i-' + id + '"/></svg>';

/* ================= 暖水彩雙貓情境夥伴（靜態融底） ================= */
const CAT_MOODS = {
  listen: 'icons/cat-listen.jpg?v=35',
  think: 'icons/cat-think.jpg?v=23',
  sweat: 'icons/cat-sweat.jpg?v=23',
  sleep: 'icons/cat-sleep.jpg?v=23',
  happy: 'icons/cat-hero.jpg?v=23'
};
function mascotSvg(mood) {
  const src = CAT_MOODS[mood] || CAT_MOODS.happy;
  return '<img class="cat-art" src="' + src + '" alt="" aria-hidden="true">';
}
function cheerHero() { /* 依使用者偏好保持靜止 */ }
const emptyHtml = (tag, text) => '<' + tag + ' class="empty cat-nest"><div class="empty-mascot">' + mascotSvg('sleep') + '</div><div>' + text + '</div></' + tag + '>';

const $ = s => document.querySelector(s);
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem('vn.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => localStorage.setItem('vn.' + k, JSON.stringify(v))
};

/* ================= 小工具 ================= */
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const ym = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const money = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('zh-TW');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const dayLabel = s => { const d = new Date(s + 'T00:00:00'); return (d.getMonth() + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）'; };
const fullDay = s => s ? s.slice(0, 4) + '/' + dayLabel(s) : ''; // 含年份，例如 2026/9/1（二）
const nowStamp = () => { const d = new Date(); return ymd(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); };
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const defaultPayment = () => { const p = LS.get('defaultPayment', '現金'); return PAYMENTS.indexOf(p) >= 0 ? p : '現金'; };
const cleanProject = s => String(s || '').replace(/^#+/, '').trim().slice(0, 20);
function allProjects() {
  const out = [];
  const add = s => { s = cleanProject(s); if (s && out.indexOf(s) < 0) out.push(s); };
  (LS.get('projects', []) || []).forEach(add);
  DB.expenses.forEach(e => { if (e.project) add(e.project); });
  return out;
}
function ensureProject(name) {
  name = cleanProject(name);
  if (!name) return '';
  const list = (LS.get('projects', []) || []).map(cleanProject).filter(Boolean);
  if (list.indexOf(name) < 0) {
    list.push(name);
    LS.set('projects', list.slice(0, 30));
    savePrefs();
  }
  return name;
}

let toastTimer;
function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms || 2600);
}

/* ================= 對話框（取代系統的 confirm / prompt） ================= */
/**
 * ask({ title, message, ok, cancel, danger, icon, input: { value, placeholder, prefix, suffix, hint } })
 * 確認框回傳 true/false；有 input 時回傳輸入文字，取消回傳 null
 */
function ask(o) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'dialog';
    const tone = o.danger ? 'danger' : 'accent';
    wrap.innerHTML = '<div class="dialog-card" role="alertdialog" aria-modal="true">' +
      '<span class="dialog-ico ' + tone + '">' + icon(o.icon || (o.danger ? 'trash' : o.input ? 'wallet' : 'info')) + '</span>' +
      '<h3>' + esc(o.title) + '</h3>' +
      (o.message ? '<p>' + esc(o.message).replace(/\n/g, '<br>') + '</p>' : '') +
      (o.input ? '<div class="dialog-input">' + (o.input.prefix ? '<span>' + esc(o.input.prefix) + '</span>' : '') +
        '<input type="' + (o.input.password ? 'password' : 'text') + '" autocomplete="off" inputmode="' + (o.input.numeric ? 'numeric' : 'text') + '" value="' + esc(o.input.value == null ? '' : o.input.value) + '" placeholder="' + esc(o.input.placeholder || '') + '">' +
        (o.input.suffix ? '<span>' + esc(o.input.suffix) + '</span>' : '') + '</div>' +
        (o.input.hint ? '<div class="dialog-hint">' + esc(o.input.hint) + '</div>' : '') : '') +
      '<div class="dialog-actions"><button class="btn" data-r="0">' + esc(o.cancel || '取消') + '</button>' +
      '<button class="btn ' + (o.danger ? 'danger-fill' : 'primary') + '" data-r="1">' + esc(o.ok || '確定') + '</button></div></div>';
    document.body.appendChild(wrap);
    document.body.classList.add('dialog-open');
    const inp = wrap.querySelector('input');
    const done = r => {
      wrap.classList.add('closing');
      document.removeEventListener('keydown', onKey);
      if (!document.querySelector('.dialog:not(.closing)')) document.body.classList.remove('dialog-open');
      setTimeout(() => wrap.remove(), 150);
      resolve(o.input ? (r ? inp.value : null) : r);
    };
    wrap._cancel = () => done(false); // 給返回手勢用
    const onKey = e => { if (e.key === 'Escape') done(false); if (e.key === 'Enter' && inp) done(true); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', e => {
      if (e.target === wrap) return done(false);
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1');
    });
    setTimeout(() => (inp ? (inp.focus(), inp.select()) : wrap.querySelector('[data-r="1"]').focus()), 60);
  });
}

/* ================= 分類與個人分類詞典 ================= */
let categories = LS.get('cats', DEFAULT_CATS);
const catsFor = kind => kind === '收入' ? categories.income : categories.expense;
const catOptions = (kind, cur) => { const l = catsFor(kind).slice(); if (cur && l.indexOf(cur) < 0) l.push(cur); return l; };
const firstCat = kind => catsFor(kind)[0];
const otherCat = () => catsFor('支出').indexOf('其他') >= 0 ? '其他' : firstCat('支出');

function learnCategory(note, category) {
  if (!note || !category) return;
  const key = String(note).replace(/[（(][^）)]*[）)]/g, '').replace(/^[\s\d.,，。、!！?？:：\-]+|[\s\d.,，。、!！?？:：\-]+$/g, '').trim();
  if (key.length < 2 || key.length > 12) return;
  const learned = LS.get('learned', {});
  delete learned[key];
  learned[key] = category;
  const keys = Object.keys(learned);
  if (keys.length > 200) keys.slice(0, keys.length - 200).forEach(k => delete learned[k]);
  LS.set('learned', learned);
}

/* ================= 後端 API ================= */
const settings = () => LS.get('settings', { url: '', token: '' });
const isDemo = () => !settings().url;
class NetworkError extends Error {}

async function api(action, payload) {
  if (isDemo()) return demoApi(action, payload || {});
  const s = settings();
  const ctrl = new AbortController();
  const timeoutMs = (action === 'uploadReceipt' || action === 'getReceipt') ? 35000 : 15000;
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(s.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action: action, token: s.token }, payload || {})),
      signal: ctrl.signal
    });
  } catch (e) {
    throw new NetworkError(e.name === 'AbortError' ? '連線逾時，請稍後再試' : '網路連線失敗');
  } finally {
    clearTimeout(timer);
  }
  let out;
  try { out = await res.json(); } catch (e) { throw new Error('後端回應不是正確格式。如果剛更新過，請到 Apps Script 重新執行一次 setup 授權'); }
  if (!out.ok) throw new Error(out.error || '發生錯誤');
  return out.data;
}

let lastWarm = 0;
function warmBackend() {
  if (isDemo() || Date.now() - lastWarm < 4 * 60 * 1000) return;
  lastWarm = Date.now();
  api('warm').catch(() => { lastWarm = 0; });
}

/* 試用模式：沒有後端時，行程和待辦存在手機，語音解析用簡單規則 */
function demoApi(action, p) {
  const evs = LS.get('demo.events', []), todos = LS.get('demo.todos', []);
  const newId = () => uid('D');
  switch (action) {
    case 'ping': return { hasKey: false, calendar: '試用模式', sheetUrl: '' };
    case 'parse': {
      const text = p.text || '';
      if (/訂閱|月費|年費/.test(text)) {
        const m = text.match(/(\d+)/);
        return { text: text, items: [{ type: 'subscription', name: text.replace(/訂閱|月費|年費|\d+|元/g, '').trim() || '訂閱', amount: m ? Number(m[1]) : 0, cycle: /年/.test(text) ? '年' : '月', day: new Date().getDate(), month: null, category: otherCat(), payment: '信用卡' }] };
      }
      if (/提醒|記得|待辦/.test(text)) return { text: text, items: [{ type: 'todo', title: text.replace(/提醒我|記得|待辦/g, '').trim(), due: '', dueTime: '', note: '' }] };
      const m = text.match(/(?<![\d.:：])(\d+(?:\.\d+)?)(?![\d.]*\s*(點|時|:|：|號|月|日|分))\s*(元|塊)?/);
      if (m) {
        const cat = /餐|飯|麵|飲|咖啡|吃/.test(text) ? '餐飲' : /車|油|捷運|公車|高鐵|計程/.test(text) ? '交通' : otherCat();
        return { text: text, items: [{ type: 'expense', kind: '支出', amount: Number(m[1]), category: catsFor('支出').indexOf(cat) >= 0 ? cat : otherCat(), payment: defaultPayment(), date: today(), note: text.replace(m[0], '').trim() }] };
      }
      return { text: text, items: [{ type: 'event', title: text, date: today(), allDay: true, start: '', end: '', location: '', reminderMinutes: null, note: '' }] };
    }
    case 'save': return p.items.map(it => {
      const saved = Object.assign({}, it, { id: newId() });
      if (it.type === 'event') { evs.push(saved); LS.set('demo.events', evs); }
      if (it.type === 'todo') { todos.push(Object.assign(saved, { done: false, fromApp: true })); LS.set('demo.todos', todos); }
      return saved;
    });
    case 'events': return evs.filter(e => e.date >= p.start && e.date < p.end).map(e => ({
      id: e.id, title: e.title, allDay: e.allDay, location: e.location || '', note: e.note || '', reminderMinutes: e.reminderMinutes || null,
      fromApp: true, kind: 'event',
      start: e.date + 'T' + (e.allDay ? '00:00' : (e.start || '09:00')),
      end: (e.allDay ? addDays(e.date, 1) : e.date) + 'T' + (e.allDay ? '00:00' : (e.end || plusHour(e.start || '09:00')))
    }));
    case 'updateEvent': {
      const ev = evs.find(e => e.id === p.id);
      if (!ev) throw new Error('找不到這個行程');
      Object.assign(ev, p.event);
      LS.set('demo.events', evs);
      return { id: ev.id };
    }
    case 'deleteEvent': LS.set('demo.events', evs.filter(e => e.id !== p.id)); return { id: p.id };
    case 'todos': return todos;
    case 'updateTodo': {
      const t = todos.find(x => x.id === p.id);
      if (!t) throw new Error('找不到這筆待辦');
      Object.assign(t, p.todo);
      LS.set('demo.todos', todos);
      return t;
    }
    case 'completeTodo': {
      const t = todos.find(x => x.id === p.id);
      let next = null;
      if (t) {
        const was = t.done;
        t.done = p.done !== false; t.completedAt = t.done ? new Date().toISOString() : '';
        if (t.done && !was && t.repeat) {
          let d = t.due || today();
          const step = x => t.repeat === 'day' ? addDays(x, 1) : t.repeat === 'week' ? addDays(x, 7) : (() => {
            const y = Number(x.slice(0, 4)) + (t.repeat === 'year' ? 1 : 0), m0 = Number(x.slice(5, 7)) + (t.repeat === 'month' ? 1 : 0);
            const yy = m0 > 12 ? y + 1 : y, mm = m0 > 12 ? 1 : m0;
            return yy + '-' + pad(mm) + '-' + pad(Math.min(Number((t.due || today()).slice(8)), daysInMonth(yy, mm)));
          })();
          d = step(d); while (d < today()) d = step(d);
          next = Object.assign({}, t, { id: newId(), due: d, done: false, completedAt: '' });
          todos.push(next);
        }
      }
      LS.set('demo.todos', todos);
      return t ? Object.assign({}, t, { next: next }) : t;
    }
    case 'deleteTodo': LS.set('demo.todos', todos.filter(t => t.id !== p.id)); return { id: p.id };
    case 'subReminder': return { calendarId: '' };
    case 'categories': return categories;
    case 'setCategories': return p.categories;
    case 'prefs': return { budget: Number(LS.get('budget', 0)) || 0, defaultPayment: defaultPayment(), projects: LS.get('projects', []) };
    case 'setPrefs': return p.prefs;
    case 'uploadReceipt': {
      const id = uid('DRC');
      const map = LS.get('demo.receipts', {});
      map[id] = { id, mimeType: p.mimeType || 'image/jpeg', data: p.data, name: p.name || '收據.jpg', url: '' };
      try { LS.set('demo.receipts', map); } catch (e) { /* 試用空間滿了僅留記憶體 */ }
      return { id, url: '', name: p.name || '收據.jpg' };
    }
    case 'getReceipt': {
      const rec = (LS.get('demo.receipts', {}))[p.id];
      if (!rec) throw new Error('試用模式找不到這張收據');
      return rec;
    }
    case 'deleteReceipt': {
      const map = LS.get('demo.receipts', {});
      delete map[p.id];
      try { LS.set('demo.receipts', map); } catch (e) { /* ignore */ }
      return { id: p.id };
    }
  }
  throw new Error('試用模式不支援這個功能，請先到設定頁連線');
}

/* ================= 手機資料庫（IndexedDB） ================= */
const COLLS = ['expenses', 'subs', 'loans', 'transfers'];
const emptyDB = () => ({
  expenses: [], subs: [], loans: [], transfers: [],
  outbox: { expenses: { up: {}, del: [] }, subs: { up: {}, del: [] }, loans: { up: {}, del: [] }, transfers: { up: {}, del: [] } },
  since: -1, tomb: [], lastSync: 0
});
const DB = emptyDB();
const dbKey = () => isDemo() ? 'db_demo' : 'db';
let idb;

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('voice-notes', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbGet(key) {
  return new Promise((resolve, reject) => {
    const r = idb.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
let saveTimer;
function writeDBNow() {
  if (!idb) return;
  try { idb.transaction('kv', 'readwrite').objectStore('kv').put(JSON.parse(JSON.stringify(DB)), dbKey()); } catch (e) { console.error(e); }
}
function persist(immediate) {
  clearTimeout(saveTimer);
  if (immediate) { writeDBNow(); return; }
  saveTimer = setTimeout(writeDBNow, 150);
}

async function loadDB() {
  Object.assign(DB, emptyDB());
  try {
    if (!idb) idb = await idbOpen();
    const saved = await idbGet(dbKey());
    if (saved) Object.assign(DB, saved);
    // 舊版資料升級：補上新的資料類別
    COLLS.forEach(c => { if (!Array.isArray(DB[c])) DB[c] = []; if (!DB.outbox[c]) DB.outbox[c] = { up: {}, del: [] }; });
  } catch (e) {
    toast('無法使用手機儲存空間，資料可能無法保存', 4000);
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

const pendingCount = () => COLLS.reduce((n, c) => n + Object.keys(DB.outbox[c].up).length + DB.outbox[c].del.length, 0);

function queueUp(coll, rec) {
  DB.outbox[coll].up[rec.id] = rec;
  DB.outbox[coll].del = DB.outbox[coll].del.filter(id => id !== rec.id);
}
function queueDel(coll, id) {
  delete DB.outbox[coll].up[id];
  if (DB.outbox[coll].del.indexOf(id) < 0) DB.outbox[coll].del.push(id);
  if (DB.tomb.indexOf(id) < 0) DB.tomb.push(id);
}

function changed() { persist(); updateBadge(); scheduleSync(); }

/* ---------- 記帳 ---------- */
function addExpense(it, source, id) {
  const project = cleanProject(it.project);
  const rec = {
    id: id || uid('E'), date: it.date || today(), kind: it.kind === '收入' ? '收入' : '支出', amount: Math.abs(Number(it.amount)) || 0,
    category: it.category || firstCat(it.kind), payment: it.payment || defaultPayment(), note: it.note || '', source: source || '',
    project: project, receipt: String(it.receipt || '').trim(),
    createdAt: nowStamp(), updatedAt: Date.now()
  };
  if (project) ensureProject(project);
  DB.expenses.push(rec);
  queueUp('expenses', rec);
  return rec;
}
function updateExpense(id, fields) {
  const rec = DB.expenses.find(e => e.id === id);
  if (!rec) return;
  const patch = Object.assign({}, fields);
  if ('project' in patch) {
    patch.project = cleanProject(patch.project);
    if (patch.project) ensureProject(patch.project);
  }
  Object.assign(rec, patch, { updatedAt: Date.now() });
  queueUp('expenses', rec);
}
function deleteExpense(id) {
  DB.expenses = DB.expenses.filter(e => e.id !== id);
  queueDel('expenses', id);
}

/* ---------- 金流紀錄 ---------- */
function addTransfer(it) {
  const rec = {
    id: uid('T'),
    date: it.date || today(),
    kind: (it.kind === '轉出' || it.kind === '轉入') ? it.kind : '轉帳',
    from: String(it.from || '').trim().slice(0, 30),
    to: String(it.to || '').trim().slice(0, 30),
    amount: Math.abs(Number(it.amount)) || 0,
    fee: Math.max(0, Math.round(Number(it.fee) || 0)),
    reason: String(it.reason || '').trim().slice(0, 200),
    receipt: String(it.receipt || '').trim(),
    createdAt: nowStamp(),
    updatedAt: Date.now()
  };
  DB.transfers.push(rec);
  queueUp('transfers', rec);
  return rec;
}
function updateTransfer(id, fields) {
  const rec = DB.transfers.find(x => x.id === id);
  if (!rec) return;
  Object.assign(rec, fields, { updatedAt: Date.now() });
  queueUp('transfers', rec);
}
function deleteTransfer(id) {
  DB.transfers = DB.transfers.filter(x => x.id !== id);
  queueDel('transfers', id);
}
const expensesOfMonth = month => DB.expenses.filter(e => e.date.slice(0, 7) === month)
  .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));

/* ---------- 訂閱 ---------- */
/** 從 from 到 to（含）之間的扣款日 */
function billingDates(sub, from, to) {
  const out = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  if (sub.cycle === '年') m = Number(sub.month) || m;
  for (let i = 0; i < 400; i++) {
    const d = y + '-' + pad(m) + '-' + pad(Math.min(Number(sub.day) || 1, daysInMonth(y, m)));
    if (d > to) break;
    if (d >= from) out.push(d);
    if (sub.cycle === '年') y++; else if (++m > 12) { m = 1; y++; }
  }
  return out;
}
const nextBilling = sub => billingDates(sub, today(), addDays(today(), 400))[0] || '';

const monthEndOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(daysInMonth(d.getFullYear(), d.getMonth() + 1));

/** 自動記帳：當月（含尚未到期的固定支出）與過去漏記的扣款一律計入，讓本月支出與預算即時反映固定支出 */
function generateSubCharges() {
  const t = today(), floor = addDays(t, -400), end = monthEndOf(new Date());
  let added = 0;
  DB.subs.forEach(sub => {
    if (!sub.active || !sub.amount) return;
    const from = sub.startDate > floor ? sub.startDate : floor;
    billingDates(sub, from, end).forEach(d => {
      const id = 'S-' + sub.id + '-' + d;
      if (DB.tomb.indexOf(id) >= 0 || DB.expenses.some(e => e.id === id)) return;
      addExpense({ date: d, kind: '支出', amount: sub.amount, category: sub.category, payment: sub.payment, note: sub.name + '（訂閱）' }, '訂閱自動記帳', id);
      added++;
    });
  });
  if (added) { changed(); toast('已自動計入 ' + added + ' 筆固定支出'); }
  return added;
}

/** 同步更新或移除尚未到扣款日的未來自動記帳（編輯金額／日期、暫停或刪除訂閱時呼叫） */
function syncFutureSubCharges(sub, keepActive) {
  const t = today(), end = monthEndOf(new Date()), prefix = 'S-' + sub.id + '-';
  const validDates = keepActive && sub.active ? new Set(billingDates(sub, sub.startDate, end)) : new Set();
  DB.expenses.slice().forEach(e => {
    if (!String(e.id).startsWith(prefix) || e.date <= t) return;
    if (validDates.has(e.date)) {
      updateExpense(e.id, { amount: sub.amount, category: sub.category, payment: sub.payment, note: sub.name + '（訂閱）' });
    } else {
      deleteExpense(e.id);
    }
  });
}

async function syncSubReminder(sub) {
  if (isDemo()) return;
  try {
    const r = await api('subReminder', { sub: sub });
    sub.calendarId = r.calendarId;
  } catch (e) {
    toast('扣款提醒沒有設定成功：' + (e instanceof NetworkError ? '沒有網路' : e.message), 3500);
  }
}

async function saveSub(fields, existingId) {
  let sub = existingId && DB.subs.find(s => s.id === existingId);
  const before = sub ? JSON.stringify([sub.name, sub.amount, sub.cycle, sub.day, sub.month, sub.payment, sub.active, sub.remindDays]) : '';
  if (sub) {
    const scheduleChanged =
      ('day' in fields && Number(fields.day) !== Number(sub.day)) ||
      ('month' in fields && Number(fields.month || 0) !== Number(sub.month || 0)) ||
      ('cycle' in fields && fields.cycle !== sub.cycle);
    Object.assign(sub, fields);
    if (scheduleChanged && !fields.startDate) sub.startDate = today(); // 修改扣款日不回頭補記過去 400 天
    syncFutureSubCharges(sub, sub.active);
  } else {
    sub = Object.assign({ id: uid('S'), startDate: today(), active: true, remindDays: 0, calendarId: '' }, fields);
    DB.subs.push(sub);
  }
  const after = JSON.stringify([sub.name, sub.amount, sub.cycle, sub.day, sub.month, sub.payment, sub.active, sub.remindDays]);
  if (before !== after && (sub.remindDays || sub.calendarId)) await syncSubReminder(sub);
  sub.updatedAt = Date.now();
  queueUp('subs', sub);
  generateSubCharges();
  changed();
  return sub;
}

async function deleteSub(id) {
  const sub = DB.subs.find(s => s.id === id);
  if (!sub) return;
  if (sub.calendarId) await syncSubReminder(Object.assign({}, sub, { active: false }));
  syncFutureSubCharges(sub, false);
  DB.subs = DB.subs.filter(s => s.id !== id);
  queueDel('subs', id);
  changed();
}

/* ================= 同步（手機 ⇄ Google 試算表） ================= */
let syncing = false, syncTimer;
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms == null ? 1500 : ms); }

async function syncNow(opts) {
  opts = opts || {};
  if (isDemo() || syncing) return false;
  syncing = true; updateBadge();
  const sent = {};
  const push = {};
  COLLS.forEach(c => {
    const ups = Object.values(DB.outbox[c].up);
    sent[c] = { up: ups.map(r => [r.id, r.updatedAt]), del: DB.outbox[c].del.slice() };
    push[c] = { upserts: ups, deletes: sent[c].del };
  });
  try {
    const r = await api('sync', { since: opts.full ? -1 : DB.since, push: push });
    COLLS.forEach(c => {
      // 已送出的變更移出待同步清單（送出後又改過的保留）
      sent[c].up.forEach(([id, at]) => { const cur = DB.outbox[c].up[id]; if (cur && cur.updatedAt === at) delete DB.outbox[c].up[id]; });
      DB.outbox[c].del = DB.outbox[c].del.filter(id => sent[c].del.indexOf(id) < 0);
      // 合併雲端的變更（比較新的才覆蓋）
      const list = DB[c];
      const byId = {}; list.forEach((x, i) => { byId[x.id] = i; });
      (r.changes[c] || []).forEach(rec => {
        if (DB.outbox[c].up[rec.id]) return; // 手機上有還沒送出的修改，以手機為準
        if (DB.tomb.indexOf(rec.id) >= 0 && !opts.full) return;
        const i = byId[rec.id];
        if (i == null) { list.push(rec); byId[rec.id] = list.length - 1; }
        else if ((list[i].updatedAt || 0) <= (rec.updatedAt || 0)) list[i] = rec;
      });
      const dels = r.deleted[c] || [];
      if (dels.length) {
        DB[c] = DB[c].filter(x => dels.indexOf(x.id) < 0 || DB.outbox[c].up[x.id]);
        dels.forEach(id => { if (DB.tomb.indexOf(id) < 0) DB.tomb.push(id); });
      }
    });
    if (DB.tomb.length > 3000) DB.tomb = DB.tomb.slice(-3000);
    DB.since = r.serverTime;
    DB.lastSync = Date.now();
    persist();
    syncing = false;
    if (generateSubCharges()) scheduleSync(300);
    renderLocal();
    updateBadge();
    return true;
  } catch (e) {
    syncing = false; updateBadge();
    if (opts.loud) toast(e instanceof NetworkError ? '沒有網路，等連上網路會自動備份' : e.message, 4000);
    return false;
  }
}

function updateBadge() {
  const n = pendingCount() + LS.get('pending', []).reduce((s, b) => s + b.length, 0);
  const b = $('#badge');
  if (isDemo()) { b.hidden = false; b.textContent = '試用模式'; }
  else if (n) { b.hidden = false; b.textContent = syncing ? '同步中…' : n + ' 筆待同步'; }
  else b.hidden = true;
  $('#demoNotice').hidden = !isDemo();
  const st = $('#syncStatus');
  if (st) {
    if (isDemo()) { st.className = 'key-status'; st.textContent = '試用模式：資料只在這支手機上'; }
    else if (n) { st.className = 'key-status bad'; st.textContent = syncing ? '同步中…' : '有 ' + n + ' 筆還沒備份（有網路時會自動備份）'; }
    else if (DB.lastSync) { const d = new Date(DB.lastSync); st.className = 'key-status ok'; st.textContent = '✅ 已全部備份｜上次同步 ' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
    else { st.className = 'key-status'; st.textContent = '尚未同步'; }
  }
}

/* 行程、待辦的離線暫存（加防重入鎖） */
let flushing = false;
async function flushPending() {
  if (flushing) return;
  let q = LS.get('pending', []);
  if (!q.length || isDemo()) return updateBadge();
  flushing = true;
  try {
    while (q.length) {
      try { await api('save', { items: q[0] }); } catch (e) { break; }
      q.shift(); LS.set('pending', q);
    }
    updateBadge();
    if (!q.length) loadOnline();
  } finally {
    flushing = false;
  }
}

/* ================= 線上資料的快取（行程、待辦） ================= */
const CACHE_MAX = 24;
let dataCache = LS.get('cache', {});
function cacheSet(key, value) {
  delete dataCache[key];
  dataCache[key] = value;
  const keys = Object.keys(dataCache);
  keys.slice(0, Math.max(0, keys.length - CACHE_MAX)).forEach(k => delete dataCache[k]);
  try { LS.set('cache', dataCache); } catch (e) { dataCache = {}; }
}
async function cachedApi(key, action, payload, onData, onOffline) {
  if (isDemo()) { if (onOffline) onOffline(false); onData(await api(action, payload)); return; }
  const cached = dataCache[key];
  if (cached !== undefined) onData(cached);
  let fresh;
  try {
    fresh = await api(action, payload);
    if (onOffline) onOffline(false);
  } catch (e) {
    if (cached !== undefined) { if (onOffline) onOffline(true); return; }
    if (onOffline) onOffline(false);
    throw e;
  }
  if (JSON.stringify(fresh) !== JSON.stringify(cached)) { cacheSet(key, fresh); onData(fresh); }
}
const loadErr = e => e instanceof NetworkError ? '離線中，無法讀取'
  : /權限|permission|auth\/|authoriz/i.test(e.message)
    ? '後端還沒取得授權（這版新增了 Google Tasks 待辦）。<br>請到 Apps Script 編輯器執行一次 <b>setup</b> 並按「允許」，再重新整理。'
    : esc(e.message);

/* ================= 分頁 ================= */
let currentView = 'home';
const TITLES = { home: '語音記事', ledger: '收支總覽', subs: '固定支出／訂閱', projects: '專案記帳', transfers: '金流紀錄', report: '橘貓收支報表', loans: '私密備忘', notes: '記事', settings: '設定' };
let loansFrom = 'settings';
let reportFrom = 'home';
let projectsFrom = 'home';
const VAULT_HASH = '9b7e92bf421296a587386557ad9af72930be8efc3a418a0da68a4359a2288bc3';
let vaultUnlocked = false;
async function hashVaultPin(pin) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vn-vault:' + String(pin || '').trim()));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function openVaultView() {
  if (!vaultUnlocked) {
    const v = await ask({
      title: '私密備忘', message: '請輸入密碼以開啟內容', icon: 'lock', ok: '解鎖',
      input: { password: true, numeric: true, placeholder: '輸入密碼' }
    });
    if (v == null) return;
    const h = await hashVaultPin(v);
    if (h !== VAULT_HASH) { toast('密碼錯誤'); return; }
    vaultUnlocked = true;
  }
  showView('loans');
}
function showView(v) {
  if (v === 'loans' && !vaultUnlocked) { openVaultView(); return; }
  const currentViewPrev = currentView;
  if (currentViewPrev === 'loans' && v !== 'loans') vaultUnlocked = false; // 離開私密頁自動上鎖
  currentView = v;
  document.querySelectorAll('.view').forEach(el => el.classList.toggle('active', el.id === 'view-' + v));
  if (v === 'loans' && currentViewPrev !== 'loans') loansFrom = currentViewPrev;
  if (v === 'report' && currentViewPrev !== 'report') reportFrom = currentViewPrev;
  if (v === 'projects' && currentViewPrev !== 'projects') projectsFrom = currentViewPrev;
  const tab = (v === 'subs' || v === 'transfers') ? 'ledger' : (v === 'loans' || v === 'report' || v === 'projects') ? '' : v;
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === tab));
  $('#title').textContent = TITLES[v];
  if (v === 'ledger') renderLedger();
  if (v === 'subs') renderSubs();
  if (v === 'projects') renderProjects();
  if (v === 'transfers') renderTransfers();
  if (v === 'report') renderReport();
  if (v === 'loans') renderLoans();
  if (v === 'notes') { if (noteSeg === 'cal') loadCalendar(); else loadTodos(); }
  if (v === 'settings') fillSettings();
  window.scrollTo(0, 0);
}

/* ================= 錄音／語音轉文字 ================= */
let rec = null;
let busy = false;
let sr = null;
let srCancelled = false;
let srBaseText = '';

function feedback(kind) {
  const mode = LS.get('feedback', 'vibrate');
  if (mode === 'vibrate' && navigator.vibrate) navigator.vibrate(kind === 'start' ? 25 : [18, 60, 18]);
  if (mode === 'soft') {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const notes = kind === 'start' ? [523.25, 659.25] : [659.25, 523.25];
      notes.forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.09;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.24);
      });
      setTimeout(() => ctx.close(), 600);
    } catch (e) { /* 不支援就略過 */ }
  }
}

function setMic(state, hint) {
  const b = $('#micBtn');
  b.classList.toggle('recording', state === 'rec');
  b.classList.toggle('busy', state === 'busy');
  $('#micIcon').innerHTML = '<use href="#i-' + (state === 'rec' ? 'stop' : 'mic') + '"/>';
  $('#micLevel').style.transform = 'scale(1)';
  $('#micCancelBtn').hidden = state !== 'rec';
  if (state !== 'rec') { $('#micLive').hidden = true; $('#micLive').textContent = ''; }
  const mm = $('#micMascot');
  if (mm) {
    mm.hidden = state !== 'rec';
    if (state === 'rec' && !mm.innerHTML) mm.innerHTML = mascotSvg('listen') + '<span>韓籍豎起耳朵中…</span>';
  }
  $('#micHint').textContent = hint || { rec: '錄音中…說完會自動結束，也可以再點一下', busy: 'AI 辨識中…', idle: '點麥克風開始說話，說完會自動結束' }[state];
}

function cancelMic() {
  if (sr) {
    srCancelled = true;
    try { sr.abort(); } catch (e) { /* ignore */ }
    sr = null;
    $('#textInput').value = srBaseText;
    setMic('idle', '已取消語音輸入');
    return;
  }
  if (rec) stopRecording(true);
}

/* ---------- 手機內建語音轉文字（不經過 AI） ---------- */
function toggleMic() {
  if (busy) return;
  if (sr) { sr.stop(); return; }
  if (rec) { stopRecording(false); return; }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) { // 不支援內建辨識的瀏覽器：改用錄音交給 AI
    if (isDemo()) { toast('這個瀏覽器不支援語音轉文字，請用鍵盤上的麥克風或直接打字', 4000); return; }
    toggleRecording(); return;
  }
  const r = new SpeechRec();
  r.lang = 'zh-TW'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  srBaseText = $('#textInput').value.trim();
  srCancelled = false;
  let text = '', err = '';
  r.onstart = () => { feedback('start'); setMic('rec', '請說…說完會自動結束'); };
  r.onresult = e => {
    if (srCancelled) return;
    let fin = '', mid = '';
    for (let i = 0; i < e.results.length; i++) (e.results[i].isFinal ? (fin += e.results[i][0].transcript) : (mid += e.results[i][0].transcript));
    text = (fin + mid).trim();
    const combined = srBaseText ? (srBaseText + ' ' + text).trim() : text;
    $('#textInput').value = combined;
    $('#micLive').hidden = !text;
    $('#micLive').textContent = text;
    $('#micHint').textContent = '辨識中…點右側「取消」可放棄';
  };
  r.onerror = e => {
    if (srCancelled) return;
    err = { 'not-allowed': '請允許麥克風權限後再試一次', 'service-not-allowed': '請允許麥克風權限後再試一次', 'no-speech': '沒有聽到聲音，再試一次',
      network: '語音轉文字需要網路，請改用打字', 'audio-capture': '無法開啟麥克風', aborted: '' }[e.error];
    if (err == null) err = '語音辨識失敗（' + e.error + '）';
  };
  r.onend = () => {
    sr = null;
    if (srCancelled) {
      srCancelled = false;
      $('#textInput').value = srBaseText;
      setMic('idle', '已取消語音輸入');
      return;
    }
    feedback('stop');
    const combined = srBaseText ? (srBaseText + ' ' + text).trim() : text;
    if (!err && text) {
      if (LS.get('voiceAutoSubmit', true)) {
        setMic('idle');
        submitInput({ text: combined });
      } else {
        $('#textInput').value = combined;
        setMic('idle', '已填入輸入框，改好字再按送出');
        const inp = $('#textInput');
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else {
      setMic('idle', err || '沒有聽到聲音，再試一次');
    }
  };
  sr = r;
  try { r.start(); } catch (e) { sr = null; setMic('idle', '無法啟動語音辨識'); }
}

async function toggleRecording() {
  if (busy) return;
  if (rec) { stopRecording(false); return; }
  if (isDemo()) { toast('試用模式無法使用語音，請先到「設定」連線，或直接打字', 3500); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('這個瀏覽器不支援錄音，請直接打字'); return; }
  warmBackend();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    setMic('idle', e.name === 'NotAllowedError' ? '請允許麥克風權限後再試一次' : '無法開啟麥克風');
    return;
  }
  feedback('start');
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const r = { stream: stream, ctx: ctx, src: src, proc: proc, chunks: [], rate: ctx.sampleRate, total: 0, silent: 0, spoke: false, noise: 0, frames: 0 };
  rec = r;
  proc.onaudioprocess = e => {
    if (rec !== r) return;
    const d = e.inputBuffer.getChannelData(0);
    r.chunks.push(new Float32Array(d));
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / d.length);
    const ms = d.length / r.rate * 1000;
    r.total += ms; r.frames++;
    if (r.frames <= 3) r.noise = Math.min(0.03, Math.max(r.noise, rms)); // 開頭約 0.3 秒估算環境噪音
    const th = Math.max(0.012, r.noise * 2.5);
    if (rms > th) { r.spoke = true; r.silent = 0; } else r.silent += ms;
    $('#micLevel').style.transform = 'scale(' + (1 + Math.min(rms / th, 4) * 0.12).toFixed(2) + ')';
    if ((r.spoke && r.silent > 1000) || r.total > 30000 || (!r.spoke && r.total > 7000)) stopRecording(false);
  };
  src.connect(proc);
  proc.connect(ctx.destination);
  setMic('rec');
}

async function stopRecording(cancelled) {
  const r = rec;
  if (!r) return;
  rec = null;
  try { r.proc.disconnect(); r.src.disconnect(); } catch (e) { /* 已中斷 */ }
  r.stream.getTracks().forEach(t => t.stop());
  r.ctx.close();
  if (cancelled) { setMic('idle', '已取消錄音'); return; }
  feedback('stop');
  if (!r.spoke || r.total < 500) { setMic('idle', '沒有聽到聲音，再試一次'); return; }
  // 去掉結尾的靜音再上傳（檔案更小、AI 處理更快）
  const tail = Math.floor(Math.max(0, r.silent - 300) / 1000 * r.rate / 4096);
  if (tail > 0) r.chunks.splice(r.chunks.length - tail, tail);
  const wav = encodeWav(r.chunks, r.rate, 16000);
  const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(wav); });
  submitInput({ audio: b64, mimeType: 'audio/wav' });
}

/** 把錄音轉成 16kHz 單聲道 WAV（檔案小、上傳快） */
function encodeWav(chunks, inRate, outRate) {
  const len = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(len);
  let off = 0;
  chunks.forEach(c => { all.set(c, off); off += c.length; });
  const ratio = inRate / outRate, outLen = Math.floor(len / ratio);
  const buf = new ArrayBuffer(44 + outLen * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + outLen * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, outRate, true); v.setUint32(28, outRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, outLen * 2, true);
  for (let i = 0; i < outLen; i++) {
    const a = Math.floor(i * ratio), b = Math.min(len, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += all[j];
    const x = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/* ================= 解析 → 確認卡片 ================= */
let drafts = [];
let suspectMsg = '';

/* ================= 手機直連 Gemini（跳過後端，較快） ================= */
// 金鑰只存在這支手機（localStorage），不會出現在 GitHub 上
let aiCfg = LS.get('ai', null);
const aiResultCache = new Map(); // 同句話 5 分鐘內快取

function getAiCount() {
  const c = LS.get('aiCount', { date: today(), count: 0 });
  return c && c.date === today() ? (Number(c.count) || 0) : 0;
}
function bumpAiCount() {
  const next = { date: today(), count: getAiCount() + 1 };
  LS.set('aiCount', next);
  const el = $('#aiUsageText');
  if (el) el.textContent = '今日已用 AI：' + next.count + ' 次';
}

const DEFAULT_AI_FAST = 'gemini-3.5-flash-lite';
const DEFAULT_AI_MAIN = 'gemini-3.8-flash';
const AI_FALLBACKS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];
function cleanModelName(m, dflt) {
  const s = String(m || '').trim();
  if (!s || /^gemini-(1\.|2\.0|2\.5)/i.test(s)) return dflt;
  return s;
}

async function loadAiConfig() {
  if (isDemo()) return null;
  try {
    const c = await api('aiConfig');
    aiCfg = c && c.key ? Object.assign({}, c, {
      model: cleanModelName(c.model, DEFAULT_AI_MAIN),
      fastModel: cleanModelName(c.fastModel, DEFAULT_AI_FAST),
      think: Object.assign({}, (aiCfg && aiCfg.think) || {}, c.think)
    }) : null;
    LS.set('ai', aiCfg);
  } catch (e) { /* 後端舊版或離線：維持原本設定 */ }
  return aiCfg;
}

function buildPrompt(text, isAudio) {
  const cats = { expense: catsFor('支出'), income: catsFor('收入') };
  const defPay = defaultPayment();
  const d = new Date();
  return [
    '你是繁體中文記帳、行事曆與待辦助理。把使用者的' + (isAudio ? '錄音' : '輸入') + '內容拆解成一或多筆資料，只輸出純 JSON。',
    '現在時間：' + today() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + '（星期' + WEEK[d.getDay()] + '，台灣時區）。',
    '',
    '輸出格式：{"transcript":"' + (isAudio ? '錄音的逐字稿（繁體中文）' : '') + '","items":[...],"message":"無法解析或缺少必要資訊（例如沒講金額）時給使用者的簡短說明，否則空字串"}',
    '記帳：{"type":"expense","kind":"支出或收入","amount":數字,"category":"分類","payment":"付款方式","date":"YYYY-MM-DD","note":"簡短說明","project":"專案名稱或空字串"}',
    '行程：{"type":"event","title":"標題","date":"YYYY-MM-DD","allDay":true或false,"start":"HH:mm","end":"HH:mm","location":"地點或空字串","reminderMinutes":數字或null,"note":"補充或空字串"}',
    '待辦：{"type":"todo","title":"要做的事","due":"YYYY-MM-DD 或空字串","dueTime":"HH:mm 或空字串","note":"補充或空字串"}',
    '訂閱：{"type":"subscription","name":"名稱","amount":數字,"cycle":"月或年","day":扣款日1到31,"month":年繳的月份1到12或null,"category":"支出分類","payment":"付款方式"}',
    '',
    '規則：',
    '- 支出分類只能是：' + cats.expense.join('、') + '；收入分類只能是：' + cats.income.join('、') + '。選最貼近的一個，真的都不適合才選「其他」。',
    '- 付款方式只能是：' + PAYMENTS.join('、') + '。記帳沒提到填「' + defPay + '」，訂閱沒提到填「信用卡」。提到刷卡填信用卡，提到 Line Pay、街口、Apple Pay、悠遊卡等填行動支付。',
    '- 專案（project）：有提到 #標籤 或明確專案名稱時填入（去掉 #），否則填空字串' + (allProjects().length ? '；現有專案：' + allProjects().join('、') : '') + '。',
    '- 金額轉成阿拉伯數字，例如「一百五」= 150、「兩千三」= 2300、「1.2萬」= 12000。',
    '- 相對日期換算成 YYYY-MM-DD：「昨天」「後天」「週五」「下週三」（下週三指下一週的星期三）。',
    '- 「下午兩點」= 14:00，「晚上七點半」= 19:30。',
    '- 已發生的消費或收入 → expense，沒提日期用今天；不要同時產生行程或待辦。',
    '- 會議、約會、看診、聚餐、活動等 → event；沒時間則 allDay=true、start/end 空字串；有開始沒結束預設一小時；有說提前多久提醒才填 reminderMinutes。',
    '- 「提醒我…」「要記得…」「待辦」「要去做…」「買便當（沒講金額像要去做的事）」→ todo；有期限填 due，有說幾點填 dueTime。',
    '- 「訂閱」「月費」「年費」「每月扣款」「自動續訂」→ subscription；沒說扣款日用今天日期數字；年繳沒說月份用這個月。',
    '- 一句話可包含多筆，請全部拆出來；完全無法理解時 items 為空陣列並在 message 簡短說明。',
    '',
    isAudio ? '使用者的錄音在附件。' : '使用者說：' + text
  ].join('\n');
}

const hhmm = s => /^\d{1,2}:\d{2}$/.test(s || '') ? ('0' + s).slice(-5) : '';
function plusHour(t) { const p = t.split(':').map(Number), m = Math.min(p[0] * 60 + p[1] + 60, 23 * 60 + 59); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
function normalizeAiItem(it) {
  if (!it || typeof it !== 'object') return null;
  const t0 = today(), date = /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : t0;
  const fixCat = (kind, c) => { const list = catsFor(kind); c = String(c || '').trim(); if (list.indexOf(c) >= 0) return c; const o = list.find(x => /其他/.test(x)); return o || list[list.length - 1]; };
  if (it.type === 'expense') {
    const kind = it.kind === '收入' ? '收入' : '支出';
    return { type: 'expense', kind, amount: Math.abs(Number(it.amount)) || 0, category: fixCat(kind, it.category),
      payment: PAYMENTS.indexOf(it.payment) >= 0 ? it.payment : defaultPayment(), date, note: String(it.note || ''),
      project: cleanProject(it.project) };
  }
  if (it.type === 'event') {
    let start = hhmm(it.start), end = hhmm(it.end);
    const allDay = !start;
    if (start && !end) end = plusHour(start);
    return { type: 'event', title: String(it.title || '未命名行程'), date, allDay, start: allDay ? '' : start, end: allDay ? '' : end,
      location: String(it.location || ''), reminderMinutes: Number(it.reminderMinutes) > 0 ? Number(it.reminderMinutes) : null, note: String(it.note || '') };
  }
  if (it.type === 'todo') {
    const due = /^\d{4}-\d{2}-\d{2}$/.test(it.due || '') ? it.due : '', t = hhmm(it.dueTime);
    return { type: 'todo', title: String(it.title || '未命名待辦').slice(0, 200), due: due || (t ? t0 : ''), dueTime: t, note: String(it.note || '') };
  }
  if (it.type === 'subscription') {
    const d = new Date(), cycle = it.cycle === '年' ? '年' : '月';
    return { type: 'subscription', name: String(it.name || '未命名訂閱').slice(0, 60), amount: Math.abs(Number(it.amount)) || 0, cycle,
      day: Math.min(31, Math.max(1, Math.round(Number(it.day)) || d.getDate())),
      month: cycle === '年' ? Math.min(12, Math.max(1, Math.round(Number(it.month)) || d.getMonth() + 1)) : null,
      category: fixCat('支出', it.category), payment: PAYMENTS.indexOf(it.payment) >= 0 ? it.payment : '信用卡' };
  }
  return null;
}

class AiError extends Error { constructor(msg, code, body) { super(msg); this.code = code; this.body = body || ''; } }

/* 免費額度：每個模型各自計算，分「每分鐘」和「每天」兩種。
   用完的模型先記下來暫停使用，改用另一個模型，不浪費次數 */
const quotaOut = () => LS.get('quotaOut', {});
function markQuota(model, body) {
  const perDay = /PerDay|per.?day/i.test(body);
  let until;
  if (perDay) { // 每日額度在美西午夜（台灣約下午 3～4 點）重置
    const d = new Date(); d.setHours(16, 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); until = d.getTime();
  } else {
    const m = String(body).match(/"retryDelay"\s*:\s*"(\d+)/);
    until = Date.now() + ((m ? Number(m[1]) : 60) + 2) * 1000;
  }
  const q = quotaOut(); q[model] = { until, perDay }; LS.set('quotaOut', q);
}
const quotaOk = model => { const q = quotaOut()[model]; return !q || q.until < Date.now(); };
function quotaMsg() {
  const q = quotaOut(), list = Object.keys(q).filter(m => q[m].until > Date.now());
  if (!list.length) return 'Gemini 免費額度暫時用完，請過一分鐘再試';
  const soon = Math.min(...list.map(m => q[m].until)), anyMin = list.some(m => !q[m].perDay);
  if (anyMin) return 'Gemini 每分鐘次數用完了，約 ' + Math.max(1, Math.ceil((soon - Date.now()) / 1000)) + ' 秒後再試';
  const t = new Date(soon);
  return '今天的 Gemini 免費次數已用完，' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ' 後會恢復。這段時間可以先用打字或 ＋ 手動記帳';
}
const THINK = { budget: { thinkingBudget: 0 }, level: { thinkingLevel: 'minimal' }, none: null };

/** 串流呼叫一個模型；onText 會收到目前累積的文字 */
async function streamModel(model, parts, onText) {
  const known = aiCfg.think && aiCfg.think[model];
  const order = known ? [known].concat(['level', 'none', 'budget'].filter(x => x !== known)) : ['level', 'none', 'budget'];
  for (let i = 0; i < order.length; i++) {
    const gen = { responseMimeType: 'application/json', temperature: 0.1, maxOutputTokens: 1024 };
    if (THINK[order[i]]) gen.thinkingConfig = THINK[order[i]];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    let res;
    try {
      res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': aiCfg.key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: gen
        }),
        signal: ctrl.signal
      });
    } catch (e) {
      clearTimeout(timer);
      throw new NetworkError(e.name === 'AbortError' ? 'AI 回應逾時，請稍後再試' : '網路連線失敗');
    }
    if (!res.ok) {
      clearTimeout(timer);
      const body = await res.text();
      // 任何帶 thinkingConfig 的 400（含籠統的 Request contains an invalid argument）都自動降級重試
      if (res.status === 400 && order[i] !== 'none' && i < order.length - 1) {
        if (known && i === 0 && aiCfg.think) { delete aiCfg.think[model]; LS.set('ai', aiCfg); }
        continue;
      }
      let msg = body; try { msg = JSON.parse(body).error.message; } catch (e) { /* 保留原文 */ }
      throw new AiError(msg.slice(0, 200), res.status, body);
    }
    if (!known || i > 0) { aiCfg.think = aiCfg.think || {}; aiCfg.think[model] = order[i]; LS.set('ai', aiCfg); }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', text = '';
    const consumeLine = line => {
      line = line.trim();
      if (!line.startsWith('data:')) return;
      try {
        const j = JSON.parse(line.slice(5));
        const ps = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        text += ps.filter(p => !p.thought).map(p => p.text || '').join('');
        if (onText) onText(text);
      } catch (e) { /* 不完整的行，略過 */ }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          consumeLine(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
        }
      }
      buf += dec.decode();
      if (buf.trim()) buf.split('\n').forEach(consumeLine);
    } catch (e) {
      throw new NetworkError(e.name === 'AbortError' ? 'AI 回應逾時，請稍後再試' : '網路連線中斷');
    } finally {
      clearTimeout(timer);
    }
    return text;
  }
}

async function directParse(payload) {
  const isAudio = !!payload.audio;
  const parts = [{ text: buildPrompt(payload.text || '', isAudio) }];
  if (isAudio) parts.push({ inline_data: { mime_type: payload.mimeType || 'audio/wav', data: payload.audio } });
  const onText = t => {
    const m = t.match(/"transcript"\s*:\s*"((?:[^"\\]|\\.)*)/);
    if (m && m[1]) $('#micHint').textContent = '聽到：' + m[1].replace(/\\(.)/g, '$1');
  };
  const read = raw => {
    try {
      const j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      return { parsed: j, items: (Array.isArray(j) ? j : (j.items || [])).map(normalizeAiItem).filter(Boolean) };
    } catch (e) { return null; }
  };
  const t0 = performance.now();
  const fast = cleanModelName(aiCfg.fastModel, DEFAULT_AI_FAST);
  const main = cleanModelName(aiCfg.model, DEFAULT_AI_MAIN);
  let order = LS.get('speed', 'fast') === 'accurate'
    ? [main, fast, ...AI_FALLBACKS]
    : [fast, main, ...AI_FALLBACKS];
  order = order.filter((m, i) => m && order.indexOf(m) === i);
  const usable = order.filter(quotaOk);
  if (!usable.length) throw new AiError(quotaMsg(), 429);
  let got = null, model = usable[0], lastErr = null;
  for (let i = 0; i < usable.length; i++) {
    model = usable[i];
    try {
      bumpAiCount();
      got = read(await streamModel(model, parts, onText));
      if (got) break; // 有解析出結果就停；聽不懂（items 空）也停，不再多花一次額度
    } catch (e) {
      if (e instanceof NetworkError) throw e;
      lastErr = e;
      if (e.code === 429) { markQuota(model, e.body); continue; } // 這個模型額度用完，換另一個
      if (e.code === 401 || e.code === 403) throw e; // 金鑰問題直接中斷
      // 400 / 404 / 5xx：換下一個可用模型試試
    }
  }
  if (!got) {
    if (lastErr && lastErr.code === 429) throw new AiError(quotaMsg(), 429);
    if (lastErr) throw new AiError('AI 暫時無法解讀（' + (lastErr.code || '錯誤') + '）：' + lastErr.message, lastErr.code, lastErr.body);
    throw new Error('Gemini 回傳格式無法解讀，請再說一次');
  }
  const fellBack = model !== order[0];
  const heard = payload.text || String(got.parsed.transcript || '').trim();
  return { text: heard, items: got.items, aiMs: performance.now() - t0, model, fellBack, direct: true,
    message: got.items.length ? '' : (got.parsed.message || (isAudio && !heard ? '沒有聽到內容，再說一次看看' : '聽不太懂，可以換個說法嗎？')) };
}

/** 優先直連；僅在沒有金鑰或 401/403 時才回退後端，避免重複扣額度；同句話 5 分鐘內用快取 */
async function parseInput(payload) {
  const cacheKey = payload.text && !payload.audio ? payload.text.trim() : '';
  if (cacheKey && aiResultCache.has(cacheKey)) {
    const hit = aiResultCache.get(cacheKey);
    if (Date.now() - hit.ts < 5 * 60 * 1000) return Object.assign({}, hit.res, { cached: true });
    aiResultCache.delete(cacheKey);
  }
  if (!isDemo() && !aiCfg) await loadAiConfig();
  let res;
  if (!isDemo() && aiCfg && aiCfg.key) {
    try {
      res = await directParse(payload);
    } catch (e) {
      if (e.code === 401 || e.code === 403) {
        aiCfg = null; LS.set('ai', null); // 金鑰可能換了，改走後端一次
        bumpAiCount();
        res = await api('parse', Object.assign({ speed: LS.get('speed', 'fast') }, payload));
      } else {
        throw e;
      }
    }
  } else {
    bumpAiCount();
    res = await api('parse', Object.assign({ speed: LS.get('speed', 'fast') }, payload));
  }
  if (cacheKey && res && res.items && res.items.length) {
    aiResultCache.set(cacheKey, { ts: Date.now(), res: res });
  }
  return res;
}

let heardText = '', heardMeta = '';
let unknownParts = [];
const parseCtx = () => ({
  now: new Date(),
  cats: { expense: catsFor('支出'), income: catsFor('收入') },
  payments: PAYMENTS,
  defaultPayment: defaultPayment(),
  learned: LS.get('learned', {})
});


/* ---------- 時間合理性檢查：時間已過就順延、日期怪怪的就標出來 ---------- */
const EXPLICIT_DATE_RE = /今天|今日|今晚|今早|明天|明日|明早|明晚|後天|昨天|昨晚|前天|週|周|禮拜|星期|月\s*\S{1,3}\s*[日號]|\d{1,2}\s*\/\s*\d{1,2}|[0-9一二三四五六七八九十]+\s*號/;
function checkTimes(items, text) {
  const now = new Date(), t0 = today(), hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
  const explicit = EXPLICIT_DATE_RE.test(text || '');
  items.forEach(it => {
    delete it._fix;
    if (it.type === 'event' && !it.allDay && it.start) {
      if (it.date === t0 && it.start < hm) {
        if (!explicit) {
          it.date = addDays(t0, 1);
          it._fix = '今天 ' + it.start + ' 已經過了，已改成明天，不對的話請改日期';
        } else it._fix = '這個時間今天已經過了，確認一下日期';
      } else if (it.date < t0) it._fix = '這是過去的日期，確認一下是不是說錯了';
    } else if (it.type === 'event' && it.date < t0) {
      it._fix = '這是過去的日期，確認一下是不是說錯了';
    } else if (it.type === 'todo' && it.dueTime && it.due === t0 && it.dueTime < hm) {
      if (!explicit) {
        it.due = addDays(t0, 1);
        it._fix = '今天 ' + it.dueTime + ' 已經過了，已改成明天提醒';
      } else it._fix = '這個提醒時間今天已經過了，確認一下';
    } else if (it.type === 'expense' && it.date > t0) {
      it._fix = '記帳日期在未來（' + it.date.slice(5).replace('-', '/') + '），確認一下是不是記錯了';
    }
  });
  return items;
}

/* ---------- 收集看不懂／判錯的句子（只存在這支手機），用來改進判斷規則 ---------- */
function logMiss(text, kind) {
  text = String(text || '').trim();
  if (!text) return;
  const list = LS.get('missLog', []).filter(x => !(x.text === text && x.kind === kind));
  list.unshift({ text: text, kind: kind, at: Date.now() });
  LS.set('missLog', list.slice(0, 100));
}

async function submitInput(payload, opts) {
  opts = opts || {};
  if (busy) return;
  if (payload.text != null && !payload.text.trim()) { toast('請先說話或輸入文字'); return; }
  // 文字一律先用本機規則判斷：瞬間完成、不花 AI 次數；看不懂或判錯再交給 AI
  if (payload.text != null && !opts.ai) {
    const text = payload.text.trim();
    const r = localParse(text, parseCtx());
    heardText = text; heardMeta = '';
    drafts = checkTimes(r.items || [], text);
    unknownParts = r.unknown || [];
    suspectMsg = r.suspect || '';
    if (unknownParts.length) logMiss(text, '看不懂');
    $('#textInput').value = '';
    renderDrafts();
    setMic('idle');
    return;
  }
  busy = true;
  $('#sendBtn').disabled = true;
  const triggerEl = opts.triggerBtn ? $(opts.triggerBtn) : null;
  const prevLabel = triggerEl ? triggerEl.innerHTML : '';
  if (triggerEl) { triggerEl.disabled = true; triggerEl.textContent = 'AI 判斷中…'; }
  setMic('busy');
  const t0 = performance.now();
  try {
    const tick = setInterval(() => { if (!/^聽到/.test($('#micHint').textContent)) $('#micHint').textContent = 'AI 辨識中… ' + ((performance.now() - t0) / 1000).toFixed(1) + ' 秒'; }, 100);
    let res;
    try { res = await parseInput(payload); } finally { clearInterval(tick); }
    const sec = ms => (ms / 1000).toFixed(1) + ' 秒';
    const total = performance.now() - t0;
    heardMeta = res.cached ? '使用近期 AI 結果（未重複扣額度）' :
      ('共 ' + sec(total) + (res.aiMs != null ? (res.direct ? '（直連 AI）' : '（AI ' + sec(res.aiMs) + '、網路與伺服器 ' + sec(total - res.aiMs) + '）') : '') +
      (res.model ? '｜' + (/lite/.test(res.model) ? '快速' : '精準') + (res.fellBack ? '（原本的模型額度用完，已自動換另一個）' : '') : ''));
    if (!res.items.length) { toast(res.message || '聽不太懂，可以換個說法嗎？', 3500); setMic('idle'); return; }
    if (!opts.keep) heardText = res.text || payload.text || '';
    if (!opts.keep && payload.text) logMiss(payload.text, '改用 AI'); // 本機判斷不滿意，改問 AI
    drafts = (opts.keep ? drafts : []).concat(checkTimes(res.items, payload.text || res.text));
    unknownParts = [];
    suspectMsg = '';
    $('#textInput').value = '';
    renderDrafts();
    setMic('idle');
  } catch (e) {
    setMic('idle', e instanceof NetworkError ? '沒有網路，無法辨識' : '辨識失敗');
    toast(e instanceof NetworkError ? '沒有網路，暫時無法解析，請稍後再試' : e.message, 4000);
  } finally {
    busy = false;
    $('#sendBtn').disabled = false;
    if (triggerEl && triggerEl.isConnected) { triggerEl.disabled = false; triggerEl.innerHTML = prevLabel; }
  }
}

function options(list, val) {
  return list.map(o => '<option' + (String(o) === String(val) ? ' selected' : '') + '>' + esc(o) + '</option>').join('');
}
const f = (k, name, attrs) => 'data-k="' + k + '" data-f="' + name + '"' + (attrs ? ' ' + attrs : '');

function expenseFields(it, k) {
  const projs = allProjects();
  if (it.project && projs.indexOf(it.project) < 0) projs.push(it.project);
  return '<div class="grid2">' +
    '<label>類型<select ' + f(k, 'kind') + '>' + options(['支出', '收入'], it.kind) + '</select></label>' +
    '<label>金額<input ' + f(k, 'amount', 'type="number" inputmode="decimal"') + ' value="' + esc(it.amount || '') + '"></label>' +
    '<label>分類<select ' + f(k, 'category') + '>' + options(catOptions(it.kind, it.category), it.category) + '</select></label>' +
    '<label>付款方式<select ' + f(k, 'payment') + '>' + options(PAYMENTS, it.payment) + '</select></label>' +
    '<label>日期<input ' + f(k, 'date', 'type="date"') + ' value="' + esc(it.date) + '"></label>' +
    '<label>說明<input ' + f(k, 'note') + ' value="' + esc(it.note) + '"></label>' +
    '</div>' +
    (projs.length ? '<label>專案（選填）<select ' + f(k, 'project') + '><option value="">無專案</option>' +
      projs.map(p => '<option value="' + esc(p) + '"' + (p === (it.project || '') ? ' selected' : '') + '>' + esc(p) + '</option>').join('') +
      '</select></label>' : '');
}

function eventFields(it, k) {
  return '<label>標題<input ' + f(k, 'title') + ' value="' + esc(it.title) + '"></label>' +
    '<div class="grid2">' +
    '<label>日期<input ' + f(k, 'date', 'type="date"') + ' value="' + esc(it.date) + '"></label>' +
    '<label class="check" style="margin-top:28px"><input ' + f(k, 'allDay', 'type="checkbox"') + (it.allDay ? ' checked' : '') + '>整天</label>' +
    (it.allDay ? '' :
      '<label>開始<input ' + f(k, 'start', 'type="time"') + ' value="' + esc(it.start) + '"></label>' +
      '<label>結束<input ' + f(k, 'end', 'type="time"') + ' value="' + esc(it.end) + '"></label>') +
    '<label>地點<input ' + f(k, 'location') + ' value="' + esc(it.location) + '"></label>' +
    '<label>提前提醒（分鐘）<input ' + f(k, 'reminderMinutes', 'type="number" inputmode="numeric" placeholder="用日曆預設"') + ' value="' + esc(it.reminderMinutes || '') + '"></label>' +
    '</div>' +
    '<label>備註<input ' + f(k, 'note') + ' value="' + esc(it.note) + '"></label>';
}

const REPEAT_LABEL = { '': '不重複', day: '每天', week: '每週', month: '每月', year: '每年' };
const repeatOptions = v => Object.keys(REPEAT_LABEL).map(k => '<option value="' + k + '"' + ((v || '') === k ? ' selected' : '') + '>' + REPEAT_LABEL[k] + '</option>').join('');

function todoFields(it, k) {
  return '<label>要做的事<input ' + f(k, 'title') + ' value="' + esc(it.title) + '"></label>' +
    '<div class="grid2">' +
    '<label>期限（可空白）<input ' + f(k, 'due', 'type="date"') + ' value="' + esc(it.due) + '"></label>' +
    '<label>提醒時間（可空白）<input ' + f(k, 'dueTime', 'type="time"') + ' value="' + esc(it.dueTime) + '"></label>' +
    '</div>' +
    '<div class="grid2">' +
    '<label>重複<select ' + f(k, 'repeat') + '>' + repeatOptions(it.repeat) + '</select></label>' +
    '<label>備註<input ' + f(k, 'note') + ' value="' + esc(it.note) + '"></label>' +
    '</div>';
}

function subFields(it, k) {
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  return '<div class="grid2">' +
    '<label>名稱<input ' + f(k, 'name') + ' value="' + esc(it.name) + '"></label>' +
    '<label>金額<input ' + f(k, 'amount', 'type="number" inputmode="decimal"') + ' value="' + esc(it.amount || '') + '"></label>' +
    '<label>週期<select ' + f(k, 'cycle') + '>' + options(['月', '年'], it.cycle) + '</select></label>' +
    (it.cycle === '年' ? '<label>扣款月份<select ' + f(k, 'month') + '>' + options(Array.from({ length: 12 }, (_, i) => i + 1), it.month || (new Date().getMonth() + 1)) + '</select></label>' : '<span></span>') +
    '<label>扣款日<select ' + f(k, 'day') + '>' + options(days, it.day) + '</select></label>' +
    '<label>扣款前提醒<select ' + f(k, 'remindDays') + '>' + options(['不提醒', '1 天前', '3 天前', '7 天前'], ({ 0: '不提醒', 1: '1 天前', 3: '3 天前', 7: '7 天前' })[it.remindDays || 0]) + '</select></label>' +
    '<label>分類<select ' + f(k, 'category') + '>' + options(catOptions('支出', it.category), it.category) + '</select></label>' +
    '<label>付款方式<select ' + f(k, 'payment') + '>' + options(PAYMENTS, it.payment) + '</select></label>' +
    '</div>';
}

const KIND_LABEL = { expense: ['wallet', '記帳'], event: ['cal', '行程'], todo: ['check', '待辦'], subscription: ['repeat', '訂閱'] };
const FIELDS = { expense: expenseFields, event: eventFields, todo: todoFields, subscription: subFields };

function renderDrafts() {
  const box = $('#drafts');
  if (!drafts.length && !unknownParts.length) { box.innerHTML = ''; return; }
  const heardBar = heardText ? '<div class="heard-bar">' +
    '<p class="heard">' + (heardMeta ? '' : '你說：') + '「' + esc(heardText) + '」' + (heardMeta ? '<span class="meta">' + esc(heardMeta) + '</span>' : '') + '</p>' +
    '<div class="heard-actions"><button type="button" class="text-btn small" id="editHeard">改字重判</button>' +
    (isDemo() ? '' : '<button type="button" class="text-btn small accent-text" id="reparseAi">交給 AI 重判</button>') +
    '</div></div>' : '';
  const suspectBar = suspectMsg ? '<div class="suspect-bar"><span>' + esc(suspectMsg) + '</span>' +
    (isDemo() ? '' : '<button type="button" class="btn small accent" id="suspectAiBtn">交給 AI 重判</button>') + '</div>' : '';
  const unknown = unknownParts.length ? '<div class="card unknown-card">' +
    '<div class="unknown-head"><div class="unknown-body">' +
    '<div class="card-title"><span class="kind">' + icon('info') + (drafts.length ? '有一段看不懂' : '看不懂這句') + '</span></div>' +
    '<p class="unknown-text">「' + esc(unknownParts.join('，')) + '」</p></div>' +
    '<div class="unknown-mascot">' + mascotSvg('think') + '</div></div>' +
    '<p class="hint">可以換個說法再說一次，例如「午餐 150」「明天下午三點開會」「提醒我繳電費」。</p>' +
    '<div class="btn-row">' + (isDemo() ? '' : '<button class="btn accent" id="askAi">' + icon('cloud') + '交給 AI 判斷</button>') +
    '<button class="btn" id="manualFromUnknown">' + icon('plus') + '手動記帳</button>' +
    '<button class="text-btn" id="dropUnknown">略過</button></div></div>' : '';
  box.innerHTML =
    heardBar +
    suspectBar +
    drafts.map((it, i) => '<div class="card">' +
      '<div class="card-title"><span class="kind">' + icon(KIND_LABEL[it.type][0]) + KIND_LABEL[it.type][1] + '</span>' +
      '<span><select class="type-switch" data-switch="' + i + '" aria-label="改成其他類型">' +
      options(['記帳', '行程', '待辦', '訂閱'], KIND_LABEL[it.type][1]) + '</select> ' +
      '<button class="btn small danger" data-drop="' + i + '">移除</button></span></div>' +
      (it._fix ? '<p class="fix-note">' + icon('info') + '<span>' + esc(it._fix) + '</span></p>' : '') +
      FIELDS[it.type](it, 'd' + i) +
      '</div>').join('') +
    unknown +
    (drafts.length ? '<div class="actions"><button class="btn" id="cancelDrafts">取消</button>' +
    '<button class="btn primary" id="saveDrafts">確認儲存' + (drafts.length > 1 ? '（' + drafts.length + ' 筆）' : '') + '</button></div>' : '');
}

function readField(el) {
  const n = el.dataset.f;
  if (el.type === 'checkbox') return el.checked;
  if (n === 'amount') return Number(el.value) || 0;
  if (n === 'reminderMinutes') return Number(el.value) || null;
  if (n === 'day' || n === 'month') return Number(el.value) || 1;
  if (n === 'remindDays') return Number(String(el.value).replace(/\D/g, '')) || 0;
  return el.value;
}

/** 卡片欄位改變後的連動（換類型、週期、整天） */
function afterFieldChange(it, name, rerender) {
  if (name === 'kind') { it.category = firstCat(it.kind); rerender(); }
  if (name === 'cycle') { if (it.cycle === '年' && !it.month) it.month = new Date().getMonth() + 1; rerender(); }
  if (name === 'allDay') { if (!it.allDay && !it.start) { it.start = '09:00'; it.end = '10:00'; } rerender(); }
}

function convertDraft(old, label) {
  const date = old.date || old.due || today();
  const title = old.title || old.note || old.name || heardText || '';
  switch (label) {
    case '記帳': return { type: 'expense', kind: '支出', amount: old.amount || 0, category: otherCat(), payment: old.payment || defaultPayment(), date: date, note: title, project: old.project || '' };
    case '行程': return { type: 'event', title: title, date: date, allDay: true, start: '', end: '', location: '', reminderMinutes: null, note: '' };
    case '待辦': return { type: 'todo', title: title, due: old.due || '', dueTime: old.dueTime || '', note: '' };
    default: return { type: 'subscription', name: title, amount: old.amount || 0, cycle: '月', day: new Date().getDate(), month: null, category: otherCat(), payment: '信用卡', remindDays: 0 };
  }
}

$('#drafts').addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.switch != null) {
    const i = Number(el.dataset.switch);
    drafts[i] = convertDraft(drafts[i], el.value);
    renderDrafts();
    return;
  }
  if (!el.dataset.k) return;
  const it = drafts[Number(el.dataset.k.slice(1))];
  it[el.dataset.f] = readField(el);
  if (el.dataset.f === 'category') it._catChanged = true;
  if (it._fix && /^(date|start|end|due|dueTime)$/.test(el.dataset.f)) {
    delete it._fix;
    const note = el.closest('.card') && el.closest('.card').querySelector('.fix-note');
    if (note) note.remove();
  }
  afterFieldChange(it, el.dataset.f, renderDrafts);
});
$('#drafts').addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.k && el.type !== 'checkbox') drafts[Number(el.dataset.k.slice(1))][el.dataset.f] = readField(el);
});
$('#drafts').addEventListener('click', e => {
  const t = e.target;
  if (t.dataset.drop != null) { drafts.splice(Number(t.dataset.drop), 1); if (!drafts.length && !unknownParts.length) { heardText = ''; suspectMsg = ''; } renderDrafts(); }
  if (t.id === 'cancelDrafts') { drafts = []; unknownParts = []; heardText = ''; suspectMsg = ''; renderDrafts(); }
  const b = t.closest('button');
  if (b && b.id === 'editHeard') {
    const prev = heardText;
    drafts = []; unknownParts = []; heardText = ''; heardMeta = ''; suspectMsg = '';
    renderDrafts();
    const inp = $('#textInput');
    inp.value = prev;
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    return;
  }
  if (b && b.id === 'reparseAi') { submitInput({ text: heardText }, { ai: true, triggerBtn: '#reparseAi' }); return; }
  if (b && b.id === 'suspectAiBtn') { submitInput({ text: heardText }, { ai: true, triggerBtn: '#suspectAiBtn' }); return; }
  if (b && b.id === 'askAi') { submitInput({ text: unknownParts.join('，') }, { ai: true, keep: true, triggerBtn: '#askAi' }); return; }
  if (b && b.id === 'dropUnknown') { unknownParts = []; if (!drafts.length) { heardText = ''; suspectMsg = ''; } renderDrafts(); return; }
  if (b && b.id === 'manualFromUnknown') { const note = unknownParts.join('，'); unknownParts = []; if (!drafts.length) { heardText = ''; suspectMsg = ''; } renderDrafts(); openSheet(null); $('#sheetNote').value = note; return; }
  if (t.id === 'saveDrafts') saveDrafts();
});

function validateItem(it) {
  if (it.type === 'expense') { if (!(it.amount > 0)) return '請填寫金額'; if (!it.date) return '請填寫日期'; }
  if (it.type === 'event') {
    if (!String(it.title).trim()) return '請填寫行程標題';
    if (!it.date) return '請填寫行程日期';
    if (!it.allDay && !it.start) return '請填寫開始時間，或勾選整天';
  }
  if (it.type === 'todo') { if (!String(it.title).trim()) return '請填寫待辦內容'; if (it.dueTime && !it.due) return '有提醒時間時，請一併填寫期限日期'; }
  if (it.type === 'subscription') { if (!String(it.name).trim()) return '請填寫訂閱名稱'; if (!(it.amount > 0)) return '請填寫訂閱金額'; }
  return '';
}

async function saveDrafts() {
  for (const it of drafts) { const err = validateItem(it); if (err) { toast(err); return; } }
  const btn = $('#saveDrafts'); btn.disabled = true;
  const local = drafts.filter(it => it.type === 'expense' || it.type === 'subscription');
  const remote = drafts.filter(it => it.type === 'event' || it.type === 'todo').map(it => { const o = Object.assign({}, it, { source: heardText }); delete o._fix; return o; });
  let msg = [];

  local.forEach(it => {
    if (it.type === 'expense') {
      addExpense(it, heardText);
      if (it.note && (it._catChanged || it.category !== otherCat())) learnCategory(it.note, it.category);
    }
  });
  for (const it of local.filter(x => x.type === 'subscription')) {
    await saveSub({ name: it.name, amount: it.amount, cycle: it.cycle, day: it.day, month: it.cycle === '年' ? it.month : null, category: it.category, payment: it.payment, remindDays: it.remindDays || 0 });
  }
  if (local.length) { changed(); msg.push('記帳／訂閱 ' + local.length + ' 筆'); }

  if (remote.length) {
    try {
      await api('save', { items: remote });
      msg.push('行程／待辦 ' + remote.length + ' 筆');
    } catch (e) {
      if (!(e instanceof NetworkError)) { toast(e.message, 4000); btn.disabled = false; return; }
      const q = LS.get('pending', []); q.push(remote); LS.set('pending', q);
      msg.push('行程／待辦已暫存，有網路會自動送出');
    }
  }
  toast('✅ 已儲存 ' + msg.join('，'), 3000);
  cheerHero();
  drafts = []; heardText = ''; suspectMsg = '';
  renderDrafts();
  renderLocal();
  loadOnline();
}

/* ================= 首頁 ================= */
function renderHome() {
  const t = today(), month = ym(new Date());
  const list = expensesOfMonth(month);
  const out = list.filter(e => e.kind === '支出');
  $('#todaySpent').textContent = money(out.filter(e => e.date === t).reduce((s, e) => s + e.amount, 0));
  $('#monthSpent').textContent = money(out.reduce((s, e) => s + e.amount, 0));
  $('#monthIncome').textContent = money(list.filter(e => e.kind === '收入').reduce((s, e) => s + e.amount, 0));
}

async function loadHomeOnline() {
  const t = today();
  let evOffline = false, tdOffline = false;
  const syncHomeOff = () => { $('#homeOfflineNote').hidden = !(evOffline || tdOffline); };
  // 行程和待辦分開讀：其中一個失敗，另一個照樣顯示
  const ev = cachedApi('ev:' + t, 'events', { start: t, end: addDays(t, 1) }, evs => {
    renderEventList($('#todayEvents'), evs.filter(e => e.kind !== 'todo'), '今天沒有行程');
  }, off => { evOffline = off; syncHomeOff(); }).catch(e => { $('#todayEvents').innerHTML = '<li class="empty">' + loadErr(e) + '</li>'; });
  const td = cachedApi('todos', 'todos', {}, list => { todoData = list; renderTodosEverywhere(); }, off => { tdOffline = off; syncHomeOff(); })
    .catch(e => { if (!(e instanceof NetworkError)) toast(loadErr(e).replace(/<[^>]+>/g, ''), 6000); });
  await Promise.all([ev, td]);
}

const eventById = {};
function renderEventList(ul, evs, emptyText) {
  if (!evs.length) { ul.innerHTML = emptyHtml('li', emptyText); return; }
  evs = evs.slice().sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
  ul.innerHTML = evs.map(ev => {
    eventById[ev.id] = ev;
    const editable = ev.fromApp && ev.kind === 'event';
    return '<li' + (editable ? ' class="ev-editable"' : '') + '>' +
      '<div class="time-box">' + (ev.allDay ? '<b>整天</b>' : '<b>' + ev.start.slice(11, 16) + '</b><span>' + ev.end.slice(11, 16) + '</span>') + '</div>' +
      '<div class="main"' + (editable ? ' data-edit-ev="' + esc(ev.id) + '"' : '') + '><div class="t">' + esc(ev.title) + '</div>' +
      (ev.location ? '<div class="sub"><a class="map-link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent(ev.location) + '">' + icon('pin') + esc(ev.location) + '</a></div>' : '') + '</div>' +
      (editable ? '<span class="tag">語音</span><button class="btn small danger" data-del-ev="' + esc(ev.id) + '">刪除</button>' : '') +
      (ev.kind === 'sub' ? '<span class="tag">訂閱</span>' : '') +
      '</li>';
  }).join('');
}

document.addEventListener('click', async e => {
  const id = e.target.dataset && e.target.dataset.delEv;
  if (id) {
    if (!await ask({ title: '刪除行程', message: '會從你的 Google 日曆刪除這個行程。', ok: '刪除', danger: true })) return;
    try { await api('deleteEvent', { id: id }); toast('已刪除'); dataCache = {}; LS.set('cache', {}); loadOnline(); } catch (err) { toast(err.message, 4000); }
    return;
  }
  if (e.target.closest('.map-link')) return;
  const editEv = e.target.closest('[data-edit-ev]');
  if (editEv) {
    const ev = eventById[editEv.dataset.editEv];
    if (ev) openEventSheet(ev);
  }
});

/* ---------- 行程新增／編輯底部面板 ---------- */
let eventSheetId = null;
function syncEventTimeFields() {
  const allDay = $('#evAllDay').checked;
  $('#evStartWrap').hidden = allDay;
  $('#evEndWrap').hidden = allDay;
}
function openEventSheet(ev) {
  eventSheetId = ev ? ev.id : null;
  $('#eventSheetTitle').textContent = ev ? '編輯行程' : '新增行程';
  $('#evTitle').value = ev ? (ev.title || '') : '';
  $('#evDate').value = ev ? ev.start.slice(0, 10) : (calSelected || today());
  $('#evAllDay').checked = ev ? !!ev.allDay : false;
  $('#evStart').value = ev ? (ev.allDay ? '09:00' : ev.start.slice(11, 16)) : '09:00';
  $('#evEnd').value = ev ? (ev.allDay ? '10:00' : ev.end.slice(11, 16)) : '10:00';
  $('#evLocation').value = ev ? (ev.location || '') : '';
  $('#evReminder').value = ev && ev.reminderMinutes ? ev.reminderMinutes : '';
  $('#evNote').value = ev ? (ev.note || '') : '';
  $('#eventSheetDelete').hidden = !ev;
  syncEventTimeFields();
  $('#eventSheet').hidden = false;
  document.body.classList.add('sheet-open');
  if (!ev) setTimeout(() => $('#evTitle').focus(), 100);
}
function closeEventSheet() {
  $('#eventSheet').hidden = true;
  document.body.classList.remove('sheet-open');
  eventSheetId = null;
}
$('#evAllDay').addEventListener('change', syncEventTimeFields);
$('#eventSheetCancel').addEventListener('click', closeEventSheet);
$('#eventSheet').addEventListener('click', e => { if (e.target.id === 'eventSheet') closeEventSheet(); });
$('#eventSheetSave').addEventListener('click', async () => {
  const allDay = $('#evAllDay').checked;
  let start = allDay ? '' : $('#evStart').value;
  let end = allDay ? '' : $('#evEnd').value;
  if (!allDay && start && !end) end = plusHour(start);
  const ev = {
    type: 'event',
    title: $('#evTitle').value.trim(),
    date: $('#evDate').value,
    allDay: allDay,
    start: start,
    end: end,
    location: $('#evLocation').value.trim(),
    reminderMinutes: Number($('#evReminder').value) > 0 ? Number($('#evReminder').value) : null,
    note: $('#evNote').value.trim()
  };
  const err = validateItem(ev);
  if (err) { toast(err); return; }
  const btn = $('#eventSheetSave'); btn.disabled = true;
  try {
    if (eventSheetId) {
      await api('updateEvent', { id: eventSheetId, event: ev });
      toast('✅ 已更新行程');
    } else {
      try {
        await api('save', { items: [ev] });
        toast('✅ 已新增行程');
      } catch (e) {
        if (!(e instanceof NetworkError)) throw e;
        const q = LS.get('pending', []); q.push([ev]); LS.set('pending', q);
        updateBadge();
        toast('離線中，行程已暫存，連上網路會自動送出', 3500);
      }
    }
    dataCache = {}; LS.set('cache', {});
    closeEventSheet();
    loadOnline();
  } catch (e) {
    toast(e instanceof NetworkError ? '沒有網路，請稍後再試' : e.message, 4000);
  } finally { btn.disabled = false; }
});
$('#eventSheetDelete').addEventListener('click', async () => {
  if (!eventSheetId) return;
  if (!await ask({ title: '刪除行程', message: '會從你的 Google 日曆刪除這個行程。', ok: '刪除', danger: true })) return;
  try {
    await api('deleteEvent', { id: eventSheetId });
    dataCache = {}; LS.set('cache', {});
    closeEventSheet();
    toast('已刪除');
    loadOnline();
  } catch (e) { toast(e.message, 4000); }
});

/* ================= 待辦 ================= */
let todoData = dataCache.todos || [];

function todoGroups(list) {
  const t = today();
  const open = list.filter(x => !x.done);
  const by = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.dueTime || '99').localeCompare(b.dueTime || '99');
  return {
    overdue: open.filter(x => x.due && x.due < t).sort(by),
    today: open.filter(x => x.due === t).sort(by),
    later: open.filter(x => x.due && x.due > t).sort(by),
    none: open.filter(x => !x.due),
    done: list.filter(x => x.done).sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))
  };
}

function todoItem(x, overdue) {
  const t = today();
  let when = '';
  if (x.due) {
    const diff = Math.round((new Date(x.due + 'T00:00:00') - new Date(t + 'T00:00:00')) / 864e5);
    when = x.done ? dayLabel(x.due) : diff === 0 ? '今天' : diff === 1 ? '明天' : diff < 0 ? '過期 ' + (-diff) + ' 天' : dayLabel(x.due);
    if (x.dueTime) when += ' ' + x.dueTime + ' 提醒';
  }
  if (x.repeat) when = (when ? when + '・' : '') + '🔁 ' + REPEAT_LABEL[x.repeat];
  return '<li class="todo' + (x.done ? ' done' : '') + (overdue ? ' overdue' : '') + '">' +
    '<button class="chk" data-todo-done="' + esc(x.id) + '" aria-label="' + (x.done ? '標成未完成' : '完成') + '">' + icon('check') + '</button>' +
    '<div class="main todo-editable" data-todo-edit="' + esc(x.id) + '"><div class="t">' + esc(x.title) + '</div>' + (when || x.note ? '<div class="sub">' + esc([when, x.note].filter(Boolean).join('｜')) + '</div>' : '') + '</div>' +
    '<button class="del-x" data-todo-del="' + esc(x.id) + '" aria-label="刪除">×</button></li>';
}

function renderTodosEverywhere() {
  const g = todoGroups(todoData);
  const urgent = g.overdue.length + g.today.length;
  const c = $('#todoCount'); c.hidden = !urgent; c.textContent = urgent;

  // 首頁：過期的置頂、再來是今天的
  $('#homeTodos').innerHTML = g.overdue.map(x => todoItem(x, true)).join('') + g.today.map(x => todoItem(x, false)).join('');

  // 記事 → 待辦
  const sec = (title, items, cls, overdue) => items.length ? '<div class="group-head ' + (cls || '') + '">' + title + '（' + items.length + '）</div><ul class="list">' + items.map(x => todoItem(x, overdue)).join('') + '</ul>' : '';
  const html = sec('已過期', g.overdue, 'overdue', true) + sec('今天', g.today) + sec('之後', g.later) + sec('沒有期限', g.none) + sec('最近完成', g.done);
  $('#todoList').innerHTML = html || emptyHtml('div', '目前沒有待辦事項');
}

async function loadTodos() {
  if (!dataCache.todos && !isDemo()) $('#todoList').innerHTML = '<p class="empty">讀取中…</p>';
  try {
    await cachedApi('todos', 'todos', {}, list => { todoData = list; renderTodosEverywhere(); }, off => { $('#todoOfflineNote').hidden = !off; });
  } catch (e) { $('#todoList').innerHTML = '<p class="empty">' + loadErr(e) + '</p>'; }
}

/* ---------- 待辦編輯底部面板 ---------- */
let todoSheetId = null;
function openTodoSheet(item) {
  todoSheetId = item.id;
  $('#tdTitle').value = item.title || '';
  $('#tdDue').value = item.due || '';
  $('#tdTime').value = item.dueTime || '';
  $('#tdNote').value = item.note || '';
  $('#tdRepeat').innerHTML = repeatOptions(item.repeat);
  $('#todoSheet').hidden = false;
  document.body.classList.add('sheet-open');
}
function closeTodoSheet() {
  $('#todoSheet').hidden = true;
  document.body.classList.remove('sheet-open');
  todoSheetId = null;
}
async function saveTodoSheet() {
  if (!todoSheetId) return;
  const title = $('#tdTitle').value.trim();
  const dueTime = $('#tdTime').value;
  const due = $('#tdDue').value || (dueTime ? today() : '');
  const note = $('#tdNote').value.trim();
  const repeat = $('#tdRepeat').value;
  if (!title) { toast('請填寫待辦內容'); return; }
  const btn = $('#todoSheetSave'); btn.disabled = true;
  try {
    const updated = await api('updateTodo', { id: todoSheetId, todo: { title, due: due || (repeat ? today() : ''), dueTime, note, repeat } });
    const idx = todoData.findIndex(x => x.id === todoSheetId);
    if (idx >= 0) todoData[idx] = Object.assign({}, todoData[idx], updated || { title, due, dueTime, note, repeat });
    cacheSet('todos', todoData);
    renderTodosEverywhere();
    closeTodoSheet();
    toast('✅ 已更新待辦');
  } catch (e) {
    toast(e instanceof NetworkError ? '沒有網路，請稍後再試' : e.message, 4000);
  } finally { btn.disabled = false; }
}
$('#todoSheetCancel').addEventListener('click', closeTodoSheet);
$('#todoSheet').addEventListener('click', e => { if (e.target.id === 'todoSheet') closeTodoSheet(); });
$('#todoSheetSave').addEventListener('click', saveTodoSheet);
$('#todoTomorrowBtn').addEventListener('click', () => {
  $('#tdDue').value = addDays(today(), 1);
  saveTodoSheet();
});
$('#todoSheetDelete').addEventListener('click', async () => {
  if (!todoSheetId) return;
  const item = todoData.find(x => x.id === todoSheetId);
  if (!await ask({ title: '刪除待辦', message: '「' + (item ? item.title : '') + '」會從 Google Tasks 刪除。', ok: '刪除', danger: true })) return;
  const id = todoSheetId;
  try {
    await api('deleteTodo', { id: id });
    todoData = todoData.filter(x => x.id !== id);
    cacheSet('todos', todoData);
    renderTodosEverywhere();
    closeTodoSheet();
    toast('已刪除');
  } catch (e) { toast(e instanceof NetworkError ? '沒有網路，請稍後再試' : e.message, 4000); }
});

document.addEventListener('click', async e => {
  const editTd = e.target.closest('[data-todo-edit]');
  if (editTd) {
    const item = todoData.find(x => x.id === editTd.dataset.todoEdit);
    if (item && !String(item.id).startsWith('PENDING-')) openTodoSheet(item);
    return;
  }
  const done = e.target.closest('[data-todo-done]');
  const del = e.target.closest('[data-todo-del]');
  if (!done && !del) return;
  const id = (done || del).dataset[done ? 'todoDone' : 'todoDel'];
  const item = todoData.find(x => x.id === id);
  if (!item) return;
  if (String(id).startsWith('PENDING-')) { toast('這筆待辦尚未同步到雲端，請連上網路後操作'); return; }
  if (del && !await ask({ title: '刪除待辦', message: '「' + item.title + '」會從 Google Tasks 刪除。', ok: '刪除', danger: true })) return;
  const backup = todoData.slice();
  if (done) { item.done = !item.done; item.completedAt = item.done ? new Date().toISOString() : ''; if (item.done && navigator.vibrate && LS.get('feedback', 'vibrate') === 'vibrate') navigator.vibrate(15); }
  else todoData = todoData.filter(x => x.id !== id);
  renderTodosEverywhere();
  try {
    if (done) {
      const r = await api('completeTodo', { id: id, done: item.done });
      if (r && r.next) {
        todoData = todoData.concat([Object.assign({ done: false }, r.next)]);
        renderTodosEverywhere();
        toast('🔁 已排好下一次：' + dayLabel(r.next.due), 3000);
      }
    } else await api('deleteTodo', { id: id });
    cacheSet('todos', todoData);
  } catch (err) {
    todoData = backup; renderTodosEverywhere();
    toast(err instanceof NetworkError ? '沒有網路，請稍後再試' : err.message, 3500);
  }
});

$('#todoAddBtn').addEventListener('click', async () => {
  const dueTime = $('#todoTime').value;
  const due = $('#todoDue').value || (dueTime ? today() : '');
  const it = { type: 'todo', title: $('#todoTitle').value.trim(), due: due, dueTime: dueTime, note: '' };
  const err = validateItem(it);
  if (err) { toast(err); return; }
  $('#todoAddBtn').disabled = true;
  try {
    const saved = (await api('save', { items: [it] }))[0];
    todoData = todoData.concat([Object.assign({ done: false }, it, saved)]);
    cacheSet('todos', todoData);
    renderTodosEverywhere();
    $('#todoTitle').value = ''; $('#todoDue').value = ''; $('#todoTime').value = '';
    toast(it.dueTime ? '✅ 已新增，' + it.dueTime + ' 會在手機跳提醒' : '✅ 已新增待辦');
  } catch (e) {
    if (e instanceof NetworkError && !isDemo()) {
      const q = LS.get('pending', []); q.push([it]); LS.set('pending', q);
      todoData = todoData.concat([Object.assign({ id: uid('PENDING-'), done: false }, it)]);
      renderTodosEverywhere();
      updateBadge();
      $('#todoTitle').value = ''; $('#todoDue').value = ''; $('#todoTime').value = '';
      toast('離線中，待辦已暫存，連上網路會自動送出', 3500);
    } else {
      toast(e instanceof NetworkError ? '沒有網路，請稍後再試' : e.message, 3500);
    }
  } finally { $('#todoAddBtn').disabled = false; }
});
$('#todoTitle').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#todoAddBtn').click(); } });

/* ================= 記事：行事曆 ================= */
let noteSeg = 'cal';
function setNoteSeg(seg) {
  if (noteSeg === seg) return;
  noteSeg = seg;
  document.querySelectorAll('[data-seg]').forEach(x => x.classList.toggle('active', x.dataset.seg === seg));
  $('#seg-cal').hidden = noteSeg !== 'cal';
  $('#seg-todo').hidden = noteSeg !== 'todo';
  if (noteSeg === 'cal') loadCalendar(); else loadTodos();
}
document.querySelectorAll('[data-seg]').forEach(b => b.addEventListener('click', () => setNoteSeg(b.dataset.seg)));

// 記事頁左右滑動切換「行事曆 ⇄ 待辦」
(function bindNotesSwipe() {
  const view = $('#view-notes');
  if (!view) return;
  let sx = 0, sy = 0, st = 0, track = false;
  view.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { track = false; return; }
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') { track = false; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); track = true;
  }, { passive: true });
  view.addEventListener('touchend', e => {
    if (!track || !e.changedTouches.length) return;
    track = false;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Date.now() - st > 700 || Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx < 0 && noteSeg === 'cal') setNoteSeg('todo');
    else if (dx > 0 && noteSeg === 'todo') setNoteSeg('cal');
  }, { passive: true });
})();

let calMonth = new Date(); calMonth.setDate(1);
let calSelected = today();
let calEvents = {};

function calGrid(monthDate) {
  const first = new Date(monthDate); first.setDate(1 - first.getDay());
  const start = ymd(first);
  return { start: start, end: addDays(start, 42) };
}

async function loadCalendar() {
  $('#calMonth').textContent = calMonth.getFullYear() + ' 年 ' + (calMonth.getMonth() + 1) + ' 月';
  const g = calGrid(calMonth);
  if (dataCache['cal:' + g.start] === undefined) { calEvents = {}; renderCalGrid(g.start); }
  try {
    await cachedApi('cal:' + g.start, 'events', { start: g.start, end: g.end }, evs => {
      if (calGrid(calMonth).start !== g.start) return;
      calEvents = {};
      evs.filter(ev => ev.kind !== 'todo').forEach(ev => {
        let d = ev.start.slice(0, 10);
        let endDay = ev.end.slice(0, 10);
        // 整天事件或跨日剛好在 00:00 結束的事件，不重複顯示在隔天
        if (ev.allDay || (endDay > d && ev.end.slice(11, 16) === '00:00')) endDay = addDays(endDay, -1);
        do { (calEvents[d] = calEvents[d] || []).push(ev); d = addDays(d, 1); } while (d <= endDay && d < g.end);
      });
      renderCalGrid(g.start);
    }, off => { $('#calOfflineNote').hidden = !off; });
  } catch (e) {
    if (calGrid(calMonth).start === g.start) $('#calDayList').innerHTML = '<li class="empty">' + loadErr(e) + '</li>';
  }
}

function renderCalGrid(gridStart) {
  const t = today(), mon = calMonth.getMonth();
  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i), dt = new Date(d + 'T00:00:00');
    const n = (calEvents[d] || []).length;
    const cls = [dt.getMonth() !== mon ? 'other' : '', d === t ? 'today' : '', d === calSelected ? 'sel' : ''].join(' ');
    html += '<button class="' + cls + '" data-day="' + d + '">' + dt.getDate() +
      (n ? '<span class="dots">' + '<i></i>'.repeat(Math.min(n, 3)) + '</span>' : '') + '</button>';
  }
  $('#calGrid').innerHTML = html;
  $('#calDayTitle').textContent = dayLabel(calSelected) + ' 的行程';
  renderEventList($('#calDayList'), (calEvents[calSelected] || []).slice(), '這天沒有行程');
}

function prefetchCalendar() {
  if (isDemo()) return;
  const g = calGrid(calMonth);
  api('events', { start: g.start, end: g.end }).then(evs => cacheSet('cal:' + g.start, evs)).catch(() => {});
}

$('#calGrid').addEventListener('click', e => {
  const b = e.target.closest('[data-day]');
  if (!b) return;
  calSelected = b.dataset.day;
  renderCalGrid(calGrid(calMonth).start);
});
document.querySelectorAll('[data-cal-nav]').forEach(b => b.addEventListener('click', () => {
  calMonth.setMonth(calMonth.getMonth() + Number(b.dataset.calNav));
  loadCalendar();
}));
$('#calTodayBtn').addEventListener('click', () => {
  calMonth = new Date(); calMonth.setDate(1);
  calSelected = today();
  loadCalendar();
});
$('#addEventBtn').addEventListener('click', () => openEventSheet(null));

/* ================= 記帳頁 ================= */
const CAT_ICONS = [
  [/咖啡|飲料|茶/, 'coffee'], [/餐|食|吃|飯|零嘴|點心/, 'food'], [/交通|車|油|捷運|高鐵|停車|機票/, 'bus'],
  [/購物|買|衣|服飾|日用/, 'bag'], [/娛樂|遊戲|電影|旅|休閒/, 'play'], [/居家|房|租|水電|家/, 'home'],
  [/醫|藥|健康|保險/, 'med'], [/薪|工作|兼職/, 'work'], [/獎|紅包|禮/, 'gift'], [/投資|股|利息|理財/, 'chart'],
  [/教育|書|學|課/, 'book'], [/電信|手機|網路|電話/, 'phone'], [/訂閱|會員/, 'repeat'], [/其他/, 'dots']
];
const CAT_PHOTO_ICONS = [
  [/安麗|amway/i, 'icons/cat-amway.jpg?v=34'],
  [/餐|食|吃|飯|麵|咖啡|飲料|茶|點心|零嘴/, 'icons/cat-food.jpg?v=34'],
  [/交通|車|油|捷運|高鐵|停車|機票/, 'icons/cat-transport.jpg?v=34'],
  [/購物|買|衣|服飾|日用/, 'icons/cat-shop.jpg?v=34'],
  [/娛樂|遊戲|電影|旅|休閒/, 'icons/cat-play.jpg?v=34'],
  [/居家|房|租|水電|家/, 'icons/cat-home.jpg?v=34'],
  [/醫|藥|健康|保險/, 'icons/cat-med.jpg?v=34'],
  [/薪|工作|兼職/, 'icons/cat-salary.jpg?v=34'],
  [/獎|紅包|禮/, 'icons/cat-bonus.jpg?v=34'],
  [/其他/, 'icons/cat-other.jpg?v=34']
];
function catPhoto(text) {
  const hit = CAT_PHOTO_ICONS.find(([re]) => re.test(String(text || '')));
  return hit ? hit[1] : '';
}
function catIcon(c) {
  const photo = catPhoto(c);
  if (photo) return '<img class="ico-photo" src="' + photo + '" alt="">';
  const hit = CAT_ICONS.find(([re]) => re.test(c));
  return hit ? (hit[1] === 'home' || hit[1] === 'repeat' ? icon(hit[1]) : icon('c-' + hit[1])) : esc(String(c).slice(0, 1));
}
const catIco = c => {
  const photo = catPhoto(c);
  if (photo) return '<span class="ico cat-photo-ico"><img class="ico-photo" src="' + photo + '" alt=""></span>';
  return '<span class="ico" style="background:' + catColor(c) + '">' + catIcon(c) + '</span>';
};

const BRAND_ICONS = [
  [/line\s*premium|line\s*會員|line\s*tv|line\s*music|\bline\b/i, 'b-line', '#06c755'],
  [/claude|anthropic/i, 'b-claude', '#d97757'],
  [/netflix/i, 'b-netflix', '#e50914'],
  [/spotify/i, 'b-spotify', '#1db954'],
  [/youtube|yt\s*premium/i, 'b-youtube', '#e62117'],
  [/chatgpt|openai/i, 'b-chatgpt', '#10a37f'],
  [/gemini|google\s*(one|ai)/i, 'b-gemini', '#4285f4'],
  [/disney\+|disney/i, 'b-disney', '#113ccf'],
  [/apple|icloud/i, 'b-apple', '#2e2621'],
  [/kkbox/i, 'b-kkbox', '#00aed8']
];
function brandIco(name, fallbackCat) {
  if (/安麗|amway/i.test(String(name || ''))) return '<span class="ico cat-photo-ico"><img class="ico-photo" src="icons/cat-amway.jpg?v=34" alt=""></span>';
  const hit = BRAND_ICONS.find(([re]) => re.test(String(name || '')));
  if (hit) return '<span class="ico brand-ico" style="background:' + hit[2] + '">' + icon(hit[1]) + '</span>';
  return catIco(fallbackCat);
}

let ledgerDate = new Date();
let ledgerPeriod = LS.get('ledgerPeriod', 'month');
let ledgerTab = 'list';
let ledgerCat = null; // 分類篩選
let ledgerQuery = ''; // 關鍵字搜尋
let trendBuckets = []; // 供走勢圖點擊查詢

/** 目前期間的起訖（含）與標題 */
function periodRange() {
  const d = new Date(ledgerDate.getFullYear(), ledgerDate.getMonth(), ledgerDate.getDate());
  const y = d.getFullYear(), m = d.getMonth();
  if (ledgerPeriod === 'day') return { from: ymd(d), to: ymd(d), label: y + '/' + (m + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）', name: '今日' };
  if (ledgerPeriod === 'week') {
    const s = new Date(d); s.setDate(d.getDate() - (d.getDay() + 6) % 7);
    const e = new Date(s); e.setDate(s.getDate() + 6);
    return { from: ymd(s), to: ymd(e), label: (s.getMonth() + 1) + '/' + s.getDate() + ' – ' + (e.getMonth() + 1) + '/' + e.getDate(), name: '本週' };
  }
  if (ledgerPeriod === 'year') return { from: y + '-01-01', to: y + '-12-31', label: y + ' 年', name: '今年' };
  return { from: ym(d) + '-01', to: ym(d) + '-' + pad(daysInMonth(y, m + 1)), label: y + ' 年 ' + (m + 1) + ' 月', name: '本月' };
}
function shiftPeriod(n) {
  const d = ledgerDate;
  if (ledgerPeriod === 'day') d.setDate(d.getDate() + n);
  else if (ledgerPeriod === 'week') d.setDate(d.getDate() + 7 * n);
  else if (ledgerPeriod === 'year') d.setFullYear(d.getFullYear() + n);
  else { d.setDate(1); d.setMonth(d.getMonth() + n); }
}
const expensesBetween = (from, to) => DB.expenses.filter(e => e.date >= from && e.date <= to)
  .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));

function renderLedger() {
  const r = periodRange(), data = expensesBetween(r.from, r.to);
  const isNow = today() >= r.from && today() <= r.to;
  $('#ledgerMonth').textContent = r.label;
  $('#ledgerTodayBtn').hidden = isNow;
  document.querySelectorAll('#periodTabs button').forEach(b => b.classList.toggle('active', b.dataset.period === ledgerPeriod));
  document.querySelectorAll('#ledgerTabs button').forEach(b => b.classList.toggle('active', b.dataset.ltab === ledgerTab));
  const out = data.filter(e => e.kind === '支出'), inc = data.filter(e => e.kind === '收入');
  const sumOut = out.reduce((s, e) => s + e.amount, 0), sumIn = inc.reduce((s, e) => s + e.amount, 0);
  $('#lhLabel').textContent = (isNow ? r.name : r.label) + '支出';
  $('#mExpense').textContent = money(sumOut);
  $('#mOut').textContent = money(sumOut);
  $('#mIncome').textContent = money(sumIn);
  $('#mBalance').textContent = money(sumIn - sumOut);
  $('#mCount').textContent = data.length + ' 筆';

  // 預算（每月；依日／週／月／年自動換算比例與每天可花）
  const budget = Number(LS.get('budget', 0)) || 0;
  $('#budgetRing').hidden = false;
  const line = $('#budgetLine');
  const overBanner = $('#ledgerOverBanner');
  let overBudget = false;
  if (budget > 0) {
    let b = budget;
    let labelPrefix = '預算 ';
    if (ledgerPeriod === 'year') {
      b = budget * 12;
      labelPrefix = '年度預算 ';
    } else if (ledgerPeriod === 'week') {
      let sum = 0;
      for (let d = r.from; d <= r.to; d = addDays(d, 1)) {
        sum += budget / daysInMonth(Number(d.slice(0, 4)), Number(d.slice(5, 7)));
      }
      b = Math.round(sum);
      labelPrefix = isNow ? '本週預算 ' : '單週預算 ';
    } else if (ledgerPeriod === 'day') {
      const y = Number(r.from.slice(0, 4)), m = Number(r.from.slice(5, 7));
      b = Math.round(budget / daysInMonth(y, m));
      labelPrefix = isNow ? '今日預算 ' : '單日預算 ';
    }
    const used = b > 0 ? sumOut / b : 0, left = b - sumOut;
    overBudget = used > 1;
    const C = 2 * Math.PI * 18;
    $('#budgetBar').setAttribute('stroke-dasharray', (Math.min(used, 1) * C).toFixed(1) + ' ' + C.toFixed(1));
    $('#budgetRing').classList.toggle('over', overBudget);
    $('#budgetPct').textContent = Math.round(used * 100) + '%';
    let txt = labelPrefix + money(b) + '｜' + (left >= 0 ? '剩 <b>' + money(left) + '</b>' : '<b class="over">超支 ' + money(-left) + '</b>');
    if (isNow) {
      if (ledgerPeriod === 'month' && left > 0) {
        const daysLeft = Number(r.to.slice(8)) - new Date().getDate() + 1;
        txt += '｜每天可花 ' + money(left / daysLeft);
      } else if (ledgerPeriod === 'week' && left > 0) {
        const daysLeft = Math.max(1, Math.round((new Date(r.to + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5) + 1);
        txt += '｜每天可花 ' + money(left / daysLeft);
      } else if (ledgerPeriod === 'day') {
        const curYm = today().slice(0, 7);
        const mOut = expensesOfMonth(curYm).filter(e => e.kind === '支出').reduce((s, e) => s + e.amount, 0);
        const mLeft = budget - mOut;
        const dim = daysInMonth(Number(curYm.slice(0, 4)), Number(curYm.slice(5, 7)));
        const daysLeft = Math.max(1, dim - new Date().getDate() + 1);
        if (mLeft > 0) txt += '｜本月每天可花 ' + money(mLeft / daysLeft);
        else txt += '｜<b class="over">本月已超支 ' + money(-mLeft) + '</b>';
      }
    }
    line.innerHTML = txt; line.hidden = false;
  } else {
    $('#budgetBar').setAttribute('stroke-dasharray', '0 200');
    $('#budgetRing').classList.remove('over');
    $('#budgetPct').textContent = '預算';
    line.hidden = true;
  }
  if (overBanner) {
    overBanner.hidden = !overBudget;
    if (overBudget && !overBanner.innerHTML) {
      overBanner.innerHTML = '<div class="cat-over-art">' + mascotSvg('sweat') + '</div><div><b>喵嗚！預算超支了</b><span>錢包快空了，接下來幾天一起省一點～</span></div>';
    }
  }

  renderSubsSummary();
  renderProjectsSummary();
  renderTransfersSummary();
  $('#ledgerSearchRow').hidden = ledgerTab !== 'list';
  $('#ledgerFilter').innerHTML = ledgerCat && ledgerTab === 'list'
    ? '<button class="filter-chip" id="clearCat">' + catIco(ledgerCat) + '只看「' + esc(ledgerCat) + '」<span>✕</span></button>' : '';
  if (ledgerTab === 'cat') renderLedgerCats(out, inc, sumOut, sumIn);
  else if (ledgerTab === 'trend') renderLedgerTrend(r, data);
  else {
    let filtered = ledgerCat ? data.filter(e => e.category === ledgerCat) : data;
    if (ledgerQuery) {
      filtered = filtered.filter(e =>
        (e.note || '').toLowerCase().includes(ledgerQuery) ||
        (e.category || '').toLowerCase().includes(ledgerQuery) ||
        (e.payment || '').toLowerCase().includes(ledgerQuery) ||
        (e.project || '').toLowerCase().includes(ledgerQuery) ||
        String(e.amount).includes(ledgerQuery));
    }
    renderLedgerList(filtered);
  }
}

function renderLedgerList(data) {
  if (!data.length) {
    $('#ledgerBody').innerHTML = ledgerQuery
      ? emptyHtml('div', '找不到符合「' + esc(ledgerQuery) + '」的記帳')
      : emptyHtml('div', '這段期間還沒有記帳<br>按右下角 ＋ 或回首頁用說的');
    return;
  }
  const days = {};
  data.forEach(e => { (days[e.date] = days[e.date] || []).push(e); });
  $('#ledgerBody').innerHTML = Object.keys(days).sort().reverse().map(d => {
    const list = days[d], o = list.filter(e => e.kind === '支出').reduce((s, e) => s + e.amount, 0),
      i = list.filter(e => e.kind === '收入').reduce((s, e) => s + e.amount, 0);
    return '<div class="day-head"><span>' + dayLabel(d) + (d === today() ? ' 今天' : d > today() ? ' 預計' : '') + '</span><span>' +
      (i ? '<span class="pos">+' + money(i) + '</span>　' : '') + (o ? '支出 ' + money(o) : '') + '</span></div>' +
      '<div class="day-card">' + list.map(e =>
        '<div class="tx" data-edit="' + esc(e.id) + '">' + brandIco(e.note, e.category) +
        '<div class="main"><div class="t">' + esc(e.note || e.category) + '</div>' +
        '<div class="sub">' + esc(e.category) + ' · ' + esc(e.payment) + (e.project ? ' <span class="proj-badge">#' + esc(e.project) + '</span>' : '') + (e.receipt ? ' <span class="rc-badge">🧾 收據</span>' : '') + (e.date > today() && String(e.id).startsWith('S-') ? ' · 預計扣款' : '') + (DB.outbox.expenses.up[e.id] ? ' · 待備份' : '') + '</div></div>' +
        '<span class="' + (e.kind === '收入' ? 'amt-in">+' : 'amt-out">-') + money(e.amount) + '</span></div>').join('') + '</div>';
  }).join('');
}

function renderLedgerCats(out, inc, sumOut, sumIn) {
  const group = (list, total) => {
    const by = {};
    list.forEach(e => { const c = by[e.category] = by[e.category] || { n: 0, v: 0 }; c.n++; c.v += e.amount; });
    return Object.keys(by).sort((a, b) => by[b].v - by[a].v).map(c => ({ c, n: by[c].n, v: by[c].v, p: by[c].v / total }));
  };
  const rank = (rows, sign) => rows.map(x =>
    '<div class="rank" data-cat="' + esc(x.c) + '">' + catIco(x.c) +
    '<div class="main"><div class="rank-top"><span class="t">' + esc(x.c) + '</span><span class="sub">' + x.n + ' 筆</span>' +
    '<b class="' + (sign > 0 ? 'pos' : '') + '">' + (sign > 0 ? '+' : '') + money(x.v) + '</b></div>' +
    '<div class="rank-bar"><i style="width:' + Math.max(x.p * 100, 2).toFixed(1) + '%;background:' + catColor(x.c) + '"></i><span>' + (x.p * 100).toFixed(1) + '%</span></div></div></div>').join('');
  const o = group(out, sumOut), i = group(inc, sumIn);
  if (!o.length && !i.length) { $('#ledgerBody').innerHTML = '<p class="empty">這段期間還沒有記帳</p>'; return; }
  let html = '';
  if (o.length) {
    html += '<div class="panel cat-panel"><div class="donut-wrap"><svg id="donut" viewBox="0 0 120 120"></svg>' +
      '<div class="donut-center"><span>支出</span><b>' + money(sumOut) + '</b></div></div></div>' +
      '<div class="section-head"><h2>支出分類</h2><span class="sub">點分類看明細</span></div><div class="rank-list">' + rank(o, -1) + '</div>';
    // 付款方式小計
    const byPay = {};
    out.forEach(e => { const p = e.payment || '現金'; (byPay[p] = byPay[p] || { n: 0, v: 0 }).n++; byPay[p].v += e.amount; });
    const pays = Object.keys(byPay).sort((a, b) => byPay[b].v - byPay[a].v);
    html += '<div class="section-head"><h2>付款方式小計</h2><span class="sub">支出合計</span></div>' +
      '<div class="panel pay-summary">' + pays.map(p =>
        '<div class="pay-row"><span class="t">' + esc(p) + '</span><span class="sub">' + byPay[p].n + ' 筆 · ' + (byPay[p].v / sumOut * 100).toFixed(0) + '%</span><b>' + money(byPay[p].v) + '</b></div>'
      ).join('') + '</div>';
  }
  if (i.length) html += '<div class="section-head"><h2>收入分類</h2></div><div class="rank-list">' + rank(i, 1) + '</div>';
  $('#ledgerBody').innerHTML = html;
  if (o.length) renderDonut(o.map(x => ({ v: x.v, color: catColor(x.c) })));
}

function renderLedgerTrend(r, data) {
  // 每一根柱子：日（週、月）或月（年）；看「日」時顯示最近 7 天
  let buckets = [];
  if (ledgerPeriod === 'year') {
    for (let m = 1; m <= 12; m++) buckets.push({ key: r.from.slice(0, 5) + pad(m), label: m + '', title: m + ' 月' });
  } else {
    let from = r.from;
    if (ledgerPeriod === 'day') from = addDays(r.to, -6);
    for (let d = from; d <= r.to; d = addDays(d, 1)) buckets.push({ key: d, label: String(Number(d.slice(8))), title: dayLabel(d) });
  }
  const src = ledgerPeriod === 'day' ? expensesBetween(buckets[0].key, r.to) : data;
  const keyLen = ledgerPeriod === 'year' ? 7 : 10;
  buckets.forEach(b => { b.v = src.filter(e => e.kind === '支出' && e.date.slice(0, keyLen) === b.key).reduce((s, e) => s + e.amount, 0); });
  trendBuckets = buckets;
  const total = buckets.reduce((s, b) => s + b.v, 0);
  if (!total) { $('#ledgerBody').innerHTML = '<p class="empty">這段期間還沒有支出</p>'; return; }
  const max = Math.max(...buckets.map(b => b.v));
  const unit = ledgerPeriod === 'year' ? '每月' : '每日';
  // 平均：只算到今天為止
  const counted = buckets.filter(b => b.key <= today().slice(0, keyLen)).length || buckets.length;
  const avg = total / counted, top = buckets.find(b => b.v === max);
  const W = 320, H = 140, gap = buckets.length > 20 ? 2 : 6, bw = (W - gap * (buckets.length - 1)) / buckets.length;
  const step = buckets.length > 20 ? 5 : 1;
  let svg = '<svg class="bars" viewBox="0 0 ' + W + ' ' + H + '">';
  buckets.forEach((b, k) => {
    const h = b.v ? Math.max(b.v / max * H, 4) : 0, x = k * (bw + gap);
    const isNow = b.key === today().slice(0, keyLen);
    svg += '<rect data-bar-idx="' + k + '" x="' + x.toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="' + Math.min(3, bw / 2).toFixed(1) + '"' +
      (isNow ? ' class="now"' : '') + '/>';
    // 隱形點擊熱區，讓很矮或 0 元的柱子也好點
    svg += '<rect data-bar-idx="' + k + '" x="' + x.toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '" class="bar-hit"/>';
  });
  const ay = H - avg / max * H;
  svg += '<line x1="0" x2="' + W + '" y1="' + ay.toFixed(1) + '" y2="' + ay.toFixed(1) + '" class="avg"/></svg>';
  const labels = '<div class="bar-labels">' + buckets.map((b, k) =>
    '<span>' + (k % step === 0 || k === buckets.length - 1 ? b.label : '') + '</span>'
  ).join('') + '</div>';
  $('#ledgerBody').innerHTML = '<div class="panel trend-panel"><div class="trend-head"><h2>' + unit + '支出走勢</h2>' +
    '<span class="sub">虛線平均 ' + money(avg) + '</span></div>' +
    '<div id="trendPicked" class="trend-picked">點擊柱狀圖查看單' + (ledgerPeriod === 'year' ? '月' : '日') + '金額</div>' +
    svg + labels + '</div>' +
    '<div class="stats"><div><span>' + unit + '平均</span><b>' + money(avg) + '</b></div>' +
    '<div><span>最高' + (ledgerPeriod === 'year' ? '月份' : '一天') + '</span><b>' + money(max) + '</b><span>' +
    (ledgerPeriod === 'year' ? top.label + ' 月' : dayLabel(top.key)) + '</span></div>' +
    '<div><span>總支出</span><b>' + money(total) + '</b></div></div>';
}

function renderDonut(parts) {
  const R = 48, C = 2 * Math.PI * R, total = parts.reduce((s, p) => s + p.v, 0);
  let off = 0, html = '<circle cx="60" cy="60" r="' + R + '" stroke="#efe9e1" stroke-width="14"/>';
  parts.forEach(p => {
    const len = p.v / total * C;
    html += '<circle cx="60" cy="60" r="' + R + '" stroke="' + p.color + '" stroke-width="14" ' +
      'stroke-dasharray="' + Math.max(len - 1.5, 0.5).toFixed(2) + ' ' + C.toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"/>';
    off += len;
  });
  $('#donut').innerHTML = html;
}

$('#ledgerBody').addEventListener('click', e => {
  const bar = e.target.closest('[data-bar-idx]');
  if (bar) {
    const idx = Number(bar.dataset.barIdx);
    const b = trendBuckets[idx];
    if (b) {
      $('#ledgerBody').querySelectorAll('rect.picked').forEach(el => el.classList.remove('picked'));
      const vis = $('#ledgerBody').querySelector('rect[data-bar-idx="' + idx + '"]:not(.bar-hit)');
      if (vis) vis.classList.add('picked');
      const pk = $('#trendPicked');
      if (pk) pk.innerHTML = '<b>' + esc(b.title) + '</b>：' + money(b.v);
    }
    return;
  }
  const row = e.target.closest('[data-edit]');
  if (row) { openSheet(row.dataset.edit); return; }
  const cat = e.target.closest('[data-cat]');
  if (cat) { ledgerCat = cat.dataset.cat; ledgerTab = 'list'; renderLedger(); window.scrollTo(0, 0); }
});
$('#ledgerFilter').addEventListener('click', e => { if (e.target.closest('#clearCat')) { ledgerCat = null; renderLedger(); } });
$('#ledgerSearch').addEventListener('input', e => {
  ledgerQuery = e.target.value.trim().toLowerCase();
  $('#ledgerSearchClear').hidden = !ledgerQuery;
  renderLedger();
});
$('#ledgerSearchClear').addEventListener('click', () => {
  ledgerQuery = '';
  $('#ledgerSearch').value = '';
  $('#ledgerSearchClear').hidden = true;
  renderLedger();
});
$('#ledgerTodayBtn').addEventListener('click', () => {
  ledgerDate = new Date();
  renderLedger();
});
document.querySelectorAll('[data-ledger-nav]').forEach(b => b.addEventListener('click', () => {
  shiftPeriod(Number(b.dataset.ledgerNav));
  renderLedger();
}));
document.querySelectorAll('#periodTabs button').forEach(b => b.addEventListener('click', () => {
  ledgerPeriod = b.dataset.period; LS.set('ledgerPeriod', ledgerPeriod);
  ledgerDate = new Date();
  renderLedger();
}));
document.querySelectorAll('#ledgerTabs button').forEach(b => b.addEventListener('click', () => {
  ledgerTab = b.dataset.ltab; renderLedger();
}));
$('#budgetRing').addEventListener('click', async () => {
  const cur = Number(LS.get('budget', 0)) || 0;
  const v = await ask({ title: '每月預算', message: '設定後，記帳頁會顯示用掉幾 %、還剩多少、每天可以花多少。', icon: 'wallet', ok: '儲存',
    input: { value: cur || '', placeholder: '例如 20000', prefix: '$', numeric: true, hint: '留空或填 0 表示不設定預算' } });
  if (v == null) return;
  const n = Math.max(0, Math.round(Number(String(v).replace(/[^\d.]/g, '')) || 0));
  LS.set('budget', n);
  savePrefs();
  renderLedger();
  toast(n ? '每月預算設為 ' + money(n) : '已取消預算');
});

/* ---------- 收據照片（壓縮 ＋ Google 雲端硬碟上傳 ＋ 快取預覽） ---------- */
const receiptCache = new Map(); // id -> { dataUrl, url, name }
function compressReceipt(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('讀取照片失敗'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('無法解讀這張圖片'));
      img.onload = () => {
        const MAX = 1280;
        let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (w > MAX || h > MAX) {
          if (w >= h) { h = Math.round(h * MAX / w); w = MAX; }
          else { w = Math.round(w * MAX / h); h = MAX; }
        }
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = cv.toDataURL('image/jpeg', 0.78);
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
async function uploadReceiptPhoto(dataUrl, baseName) {
  const b64 = String(dataUrl || '').replace(/^data:[^;]+;base64,/, '');
  const r = await api('uploadReceipt', { data: b64, mimeType: 'image/jpeg', name: baseName });
  receiptCache.set(r.id, { dataUrl, url: r.url || ('https://drive.google.com/file/d/' + r.id + '/view'), name: r.name || baseName });
  return r.id;
}
function receiptErrMsg(e) {
  if (e instanceof NetworkError) return '沒有網路，收據照片無法上傳雲端';
  if (/權限|permission|auth\/|authoriz|DriveApp|drive/i.test(String(e && e.message))) {
    return '後端尚未授權 Google 雲端硬碟，請到 Apps Script 執行一次 setup 並按「允許」';
  }
  return (e && e.message) || '收據上傳失敗';
}
function openReceiptModal(dataUrl, url, title) {
  $('#rcModalTitle').textContent = title || '收據照片';
  $('#rcModalImg').src = dataUrl;
  const link = $('#rcModalDrive');
  if (url) { link.href = url; link.hidden = false; } else link.hidden = true;
  $('#receiptModal').hidden = false;
  document.body.classList.add('sheet-open');
  armBack();
}
function closeReceiptModal() {
  $('#receiptModal').hidden = true;
  if ($('#sheet').hidden && $('#transferSheet').hidden) document.body.classList.remove('sheet-open');
}
$('#rcModalClose').addEventListener('click', closeReceiptModal);
$('#receiptModal').addEventListener('click', e => { if (e.target.id === 'receiptModal') closeReceiptModal(); });

function renderReceiptPreviewBox(boxEl, delBtn, stateObj, titleLabel) {
  if (!boxEl || !delBtn) return;
  if (stateObj.pendingReceipt) {
    delBtn.hidden = false;
    boxEl.hidden = false;
    boxEl.innerHTML = '<img src="' + stateObj.pendingReceipt + '" alt="待上傳收據"><div class="rc-status">已選取照片，按「儲存」自動上傳至 Google 雲端硬碟</div>';
    boxEl.querySelector('img').onclick = () => openReceiptModal(stateObj.pendingReceipt, '', titleLabel);
    return;
  }
  const id = stateObj.receipt;
  if (!id) {
    delBtn.hidden = true;
    boxEl.hidden = true;
    boxEl.innerHTML = '';
    return;
  }
  delBtn.hidden = false;
  boxEl.hidden = false;
  const cached = receiptCache.get(id);
  if (cached) {
    boxEl.innerHTML = '<img src="' + cached.dataUrl + '" alt="收據照片"><div class="rc-status">☁️ 已存雲端硬碟（點圖放大查看）</div>';
    boxEl.querySelector('img').onclick = () => openReceiptModal(cached.dataUrl, cached.url, titleLabel);
    return;
  }
  boxEl.innerHTML = '<div class="rc-status">☁️ 讀取雲端收據照片中…</div>';
  api('getReceipt', { id }).then(r => {
    const dataUrl = 'data:' + (r.mimeType || 'image/jpeg') + ';base64,' + r.data;
    const url = r.url || (isDemo() ? '' : 'https://drive.google.com/file/d/' + id + '/view');
    receiptCache.set(id, { dataUrl, url, name: r.name || '' });
    if (stateObj.receipt === id && !stateObj.pendingReceipt && boxEl.isConnected) {
      boxEl.innerHTML = '<img src="' + dataUrl + '" alt="收據照片"><div class="rc-status">☁️ 已存雲端硬碟（點圖放大查看）</div>';
      boxEl.querySelector('img').onclick = () => openReceiptModal(dataUrl, url, titleLabel);
    }
  }).catch(e => {
    if (stateObj.receipt === id && boxEl.isConnected) {
      const driveUrl = isDemo() ? '' : 'https://drive.google.com/file/d/' + encodeURIComponent(id) + '/view';
      boxEl.innerHTML = '<div class="rc-status">無法預覽收據：' + esc(receiptErrMsg(e)) + (driveUrl ? ' <a href="' + driveUrl + '" target="_blank" rel="noopener">雲端開啟</a>' : '') + '</div>';
    }
  });
}

/* ---------- 記一筆（底部面板） ---------- */
let sheet = null; // { id, kind, category, payment, project, receipt, pendingReceipt, origReceipt }
function openSheet(id, presetProject) {
  const rec = id ? DB.expenses.find(e => e.id === id) : null;
  sheet = rec ? { id, kind: rec.kind, category: rec.category, payment: rec.payment, project: cleanProject(rec.project), receipt: rec.receipt || '', pendingReceipt: '', origReceipt: rec.receipt || '' }
    : { id: null, kind: '支出', category: firstCat('支出'), payment: defaultPayment(), project: cleanProject(presetProject), receipt: '', pendingReceipt: '', origReceipt: '' };
  $('#sheetAmount').value = rec ? rec.amount : '';
  $('#sheetNote').value = rec ? rec.note : '';
  $('#sheetDate').value = rec ? rec.date : (ledgerPeriod === 'day' ? ymd(ledgerDate) : today());
  $('#sheetDelete').hidden = !rec;
  $('#sheetCamInput').value = '';
  $('#sheetGalInput').value = '';
  renderSheet();
  $('#sheet').hidden = false;
  document.body.classList.add('sheet-open');
  if (!rec) setTimeout(() => $('#sheetAmount').focus(), 120);
}
function closeSheet() { $('#sheet').hidden = true; document.body.classList.remove('sheet-open'); sheet = null; }
function renderSheet() {
  const cats = catOptions(sheet.kind, sheet.category);
  if (cats.indexOf(sheet.category) < 0) sheet.category = cats[0];
  document.querySelectorAll('#sheetKind button').forEach(b => b.classList.toggle('active', b.dataset.kind === sheet.kind));
  $('#sheetAmountBox').style.background = catColor(sheet.category);
  $('#sheetCatIco').innerHTML = catIcon(sheet.category);
  $('#sheetCatName').textContent = sheet.category;
  $('#sheetCats').innerHTML = cats.map(c => '<button class="cat-cell' + (c === sheet.category ? ' active' : '') + '" data-c="' + esc(c) + '">' +
    catIco(c) + '<span>' + esc(c) + '</span></button>').join('');
  $('#sheetPay').innerHTML = PAYMENTS.map(p => '<button class="' + (p === sheet.payment ? 'active' : '') + '" data-p="' + esc(p) + '">' + esc(p) + '</button>').join('');
  const projs = allProjects();
  if (sheet.project && projs.indexOf(sheet.project) < 0) projs.push(sheet.project);
  $('#sheetProj').innerHTML =
    '<button type="button" class="' + (!sheet.project ? 'active' : '') + '" data-proj="">無專案</button>' +
    projs.map(p => '<button type="button" class="' + (p === sheet.project ? 'active' : '') + '" data-proj="' + esc(p) + '">#' + esc(p) + '</button>').join('') +
    '<button type="button" class="proj-add-chip" data-proj-new="1">＋ 新專案</button>';
  renderReceiptPreviewBox($('#sheetRcPreview'), $('#sheetRcDel'), sheet, '記帳收據');
}
$('#addManual').addEventListener('click', () => openSheet(null));
$('#sheetCancel').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
$('#sheetKind').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (b) { sheet.kind = b.dataset.kind; renderSheet(); } });
$('#sheetCats').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) { sheet.category = b.dataset.c; renderSheet(); } });
$('#sheetPay').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) { sheet.payment = b.dataset.p; renderSheet(); } });
$('#sheetCamBtn').addEventListener('click', () => $('#sheetCamInput').click());
$('#sheetGalBtn').addEventListener('click', () => $('#sheetGalInput').click());
['#sheetCamInput', '#sheetGalInput'].forEach(sel => $(sel).addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file || !sheet) return;
  try {
    sheet.pendingReceipt = await compressReceipt(file);
    renderReceiptPreviewBox($('#sheetRcPreview'), $('#sheetRcDel'), sheet, '記帳收據');
  } catch (err) { toast(err.message || '無法讀取照片'); }
}));
$('#sheetRcDel').addEventListener('click', () => {
  if (!sheet) return;
  sheet.pendingReceipt = '';
  sheet.receipt = '';
  renderReceiptPreviewBox($('#sheetRcPreview'), $('#sheetRcDel'), sheet, '記帳收據');
});
$('#sheetProj').addEventListener('click', async e => {
  const addB = e.target.closest('[data-proj-new]');
  if (addB) {
    const v = await ask({ title: '新增專案', message: '例如：日本旅遊、搬家、養貓開銷', icon: 'tag', ok: '建立', input: { placeholder: '輸入專案名稱（最多 20 字）' } });
    if (v == null) return;
    const name = ensureProject(v);
    if (!name) { toast('請輸入專案名稱'); return; }
    if (sheet) { sheet.project = name; renderSheet(); }
    renderProjectsSummary();
    return;
  }
  const b = e.target.closest('[data-proj]');
  if (b && sheet) { sheet.project = b.dataset.proj; renderSheet(); }
});
$('#sheetSave').addEventListener('click', async () => {
  if (!sheet) return;
  const amount = Math.abs(Number($('#sheetAmount').value.replace(/[^\d.]/g, ''))) || 0;
  if (!(amount > 0)) { toast('請輸入金額'); $('#sheetAmount').focus(); return; }
  const date = $('#sheetDate').value || today();
  const note = $('#sheetNote').value.trim();
  const btn = $('#sheetSave');
  let receiptId = sheet.receipt || '';
  if (sheet.pendingReceipt) {
    btn.disabled = true; btn.textContent = '上傳中…';
    try {
      const fname = date + '_' + (note || sheet.category) + '_' + Math.round(amount);
      receiptId = await uploadReceiptPhoto(sheet.pendingReceipt, fname);
    } catch (e) {
      btn.disabled = false; btn.textContent = '儲存';
      toast(receiptErrMsg(e), 4500);
      return;
    }
    btn.disabled = false; btn.textContent = '儲存';
  }
  const oldRc = sheet.origReceipt;
  if (oldRc && oldRc !== receiptId) api('deleteReceipt', { id: oldRc }).catch(() => {});
  const fields = { kind: sheet.kind, amount, category: sheet.category, payment: sheet.payment, date, note, project: cleanProject(sheet.project), receipt: receiptId };
  if (sheet.id) updateExpense(sheet.id, fields); else addExpense(fields, '手動');
  if (fields.note) learnCategory(fields.note, fields.category);
  const wasEdit = !!sheet.id;
  closeSheet(); changed(); renderLocal(); cheerHero(); toast(wasEdit ? '已更新' : '已記一筆 ' + money(amount));
});
$('#sheetDelete').addEventListener('click', async () => {
  if (!sheet || !sheet.id) return;
  if (!await ask({ title: '刪除這筆記帳', message: '刪除後會一併從雲端備份移除。', ok: '刪除', danger: true })) return;
  if (!sheet) return;
  if (sheet.origReceipt) api('deleteReceipt', { id: sheet.origReceipt }).catch(() => {});
  deleteExpense(sheet.id);
  closeSheet(); changed(); renderLocal(); toast('已刪除');
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('#receiptModal').hidden) closeReceiptModal();
  else if (sheet) closeSheet();
  else if (!$('#transferSheet').hidden) closeTransferSheet();
  else if (!$('#eventSheet').hidden) closeEventSheet();
  else if (!$('#todoSheet').hidden) closeTodoSheet();
});

/* ================= 金流紀錄頁 ================= */
let tfFilterAcc = ''; // '' = 全部帳戶
let tfQuery = '';
let tfSheet = null; // { id, kind, receipt, pendingReceipt, origReceipt }

function renderTransfersSummary() {
  const el = $('#transfersSummary');
  if (!el) return;
  const n = DB.transfers.length;
  if (!n) { el.textContent = 'LINE BANK・富邦・彰銀・中信・LINEPAY'; return; }
  const total = DB.transfers.reduce((s, x) => s + (x.amount || 0), 0);
  el.textContent = '共 ' + n + ' 筆金流｜累計 ' + money(total);
}

function renderTransfers() {
  const accs = [''].concat(ACCOUNTS);
  $('#tfAccFilters').innerHTML = accs.map(a =>
    '<button type="button" data-tf-acc="' + esc(a) + '" class="' + (a === tfFilterAcc ? 'active' : '') + '">' + (a ? esc(a) : '全部帳戶') + '</button>'
  ).join('');

  let list = DB.transfers.slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
  if (tfFilterAcc) list = list.filter(x => x.from === tfFilterAcc || x.to === tfFilterAcc);

  // 統計摘要卡
  const totalFee = list.reduce((s, x) => s + (x.fee || 0), 0);
  if (tfFilterAcc) {
    const sumOut = list.filter(x => x.from === tfFilterAcc).reduce((s, x) => s + x.amount, 0);
    const sumIn = list.filter(x => x.to === tfFilterAcc).reduce((s, x) => s + x.amount, 0);
    const net = sumIn - sumOut;
    $('#tfHero').innerHTML =
      '<div class="hero cat-house">' +
        '<div class="hero-label">' + esc(tfFilterAcc) + '・淨流動（轉入 − 轉出）</div>' +
        '<div class="hero-amount">' + (net > 0 ? '+' : '') + money(net) + '</div>' +
        '<div class="hero-row">' +
          '<div><span>累計轉出</span><b>' + money(sumOut) + '</b></div>' +
          '<div><span>累計轉入</span><b>' + money(sumIn) + '</b></div>' +
        '</div>' +
        '<div class="lh-foot"><span>' + (totalFee ? '手續費 ' + money(totalFee) : '共 ' + list.length + ' 筆紀錄') + '</span><span>' + list.length + ' 筆</span></div>' +
      '</div>';
  } else {
    const sumAll = list.reduce((s, x) => s + x.amount, 0);
    const swapN = list.filter(x => x.kind === '轉帳').length;
    const outN = list.filter(x => x.kind === '轉出').length;
    const inN = list.filter(x => x.kind === '轉入').length;
    $('#tfHero').innerHTML =
      '<div class="hero cat-house">' +
        '<div class="hero-label">全部帳戶金流總額</div>' +
        '<div class="hero-amount">' + money(sumAll) + '</div>' +
        '<div class="lh-foot"><span>互轉 ' + swapN + '｜轉出 ' + outN + '｜轉入 ' + inN + '</span><span>' + (totalFee ? '手續費 ' + money(totalFee) : list.length + ' 筆') + '</span></div>' +
      '</div>';
  }

  if (tfQuery) {
    list = list.filter(x =>
      (x.reason || '').toLowerCase().includes(tfQuery) ||
      (x.from || '').toLowerCase().includes(tfQuery) ||
      (x.to || '').toLowerCase().includes(tfQuery) ||
      (x.date || '').includes(tfQuery) ||
      String(x.amount).includes(tfQuery));
  }

  if (!list.length) {
    $('#transfersBody').innerHTML = tfQuery
      ? emptyHtml('div', '找不到符合「' + esc(tfQuery) + '」的金流紀錄')
      : emptyHtml('div', '還沒有金流紀錄<br>點右上角「＋ 記一筆金流」記錄每次轉帳');
    return;
  }

  const days = {};
  list.forEach(x => { (days[x.date] = days[x.date] || []).push(x); });
  $('#transfersBody').innerHTML = Object.keys(days).sort().reverse().map(d => {
    const items = days[d];
    const daySum = items.reduce((s, x) => s + x.amount, 0);
    return '<div class="day-head"><span>' + fullDay(d) + '</span><span>' + items.length + ' 筆・' + money(daySum) + '</span></div>' +
      '<div class="day-card">' + items.map(x => {
        const cls = x.kind === '轉入' ? 'in' : x.kind === '轉出' ? 'out' : 'swap';
        const icoTxt = x.kind === '轉入' ? '入' : x.kind === '轉出' ? '出' : '轉';
        const amtCls = tfFilterAcc ? (x.to === tfFilterAcc && x.from !== tfFilterAcc ? 'in' : x.from === tfFilterAcc && x.to !== tfFilterAcc ? 'out' : '') : (x.kind === '轉入' ? 'in' : x.kind === '轉出' ? 'out' : '');
        const amtSign = amtCls === 'in' ? '+' : amtCls === 'out' ? '-' : '';
        return '<div class="tf-card" data-tf-edit="' + esc(x.id) + '">' +
          '<span class="tf-ico ' + cls + '">' + icoTxt + '</span>' +
          '<div class="tf-main">' +
            '<div class="tf-route">' + esc(x.from || '外部') + '<span class="tf-arrow">→</span>' + esc(x.to || '外部') + '</div>' +
            (x.reason ? '<div class="tf-reason">' + esc(x.reason) + '</div>' : '') +
            '<div class="tf-meta"><span>' + esc(x.kind === '轉帳' ? '帳戶互轉' : x.kind === '轉出' ? '轉出給人' : '收到轉入') + '</span>' +
              (x.receipt ? '<span class="rc-badge">🧾 截圖</span>' : '') +
              (DB.outbox.transfers.up[x.id] ? '<span>· 待備份</span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="tf-amt ' + amtCls + '">' + amtSign + money(x.amount) + (x.fee ? '<span class="tf-fee">手續費 ' + money(x.fee) + '</span>' : '') + '</div>' +
        '</div>';
      }).join('') + '</div>';
  }).join('');
}

function renderTransferSheetFields() {
  if (!tfSheet) return;
  const k = tfSheet.kind;
  document.querySelectorAll('#tfKind button').forEach(b => b.classList.toggle('active', b.dataset.tfk === k));
  $('#tfFromLabel').textContent = k === '轉入' ? '誰轉給我的（來源）' : '轉出帳戶';
  $('#tfToLabel').textContent = k === '轉出' ? '轉給誰（對象／外部帳戶）' : '轉入帳戶';
  $('#tfFromChips').hidden = k === '轉入';
  $('#tfToChips').hidden = k === '轉出';
  const curFrom = $('#tfFrom').value.trim(), curTo = $('#tfTo').value.trim();
  $('#tfFromChips').innerHTML = ACCOUNTS.map(a => '<button type="button" data-tf-from="' + esc(a) + '" class="' + (a === curFrom ? 'active' : '') + '">' + esc(a) + '</button>').join('');
  $('#tfToChips').innerHTML = ACCOUNTS.map(a => '<button type="button" data-tf-to="' + esc(a) + '" class="' + (a === curTo ? 'active' : '') + '">' + esc(a) + '</button>').join('');
  renderReceiptPreviewBox($('#tfRcPreview'), $('#tfRcDel'), tfSheet, '轉帳截圖／收據');
}

function openTransferSheet(id) {
  const rec = id ? DB.transfers.find(x => x.id === id) : null;
  tfSheet = rec
    ? { id: rec.id, kind: rec.kind || '轉帳', receipt: rec.receipt || '', pendingReceipt: '', origReceipt: rec.receipt || '' }
    : { id: null, kind: '轉帳', receipt: '', pendingReceipt: '', origReceipt: '' };
  $('#tfSheetTitle').textContent = rec ? '編輯金流紀錄' : '新增金流紀錄';
  $('#tfDate').value = rec ? rec.date : today();
  $('#tfAmount').value = rec ? rec.amount : '';
  $('#tfFee').value = rec && rec.fee ? rec.fee : '';
  $('#tfFrom').value = rec ? (rec.from || '') : (tfFilterAcc || ACCOUNTS[0]);
  $('#tfTo').value = rec ? (rec.to || '') : (tfFilterAcc && tfFilterAcc !== ACCOUNTS[1] ? ACCOUNTS[1] : (ACCOUNTS[0] === tfFilterAcc ? ACCOUNTS[1] : ACCOUNTS[0]));
  if (!rec && $('#tfFrom').value === $('#tfTo').value) $('#tfTo').value = ACCOUNTS[1];
  $('#tfReason').value = rec ? (rec.reason || '') : '';
  $('#tfDelete').hidden = !rec;
  $('#tfCamInput').value = '';
  $('#tfGalInput').value = '';
  renderTransferSheetFields();
  $('#transferSheet').hidden = false;
  document.body.classList.add('sheet-open');
  if (!rec) setTimeout(() => $('#tfAmount').focus(), 100);
}
function closeTransferSheet() {
  $('#transferSheet').hidden = true;
  document.body.classList.remove('sheet-open');
  tfSheet = null;
}

$('#transfersBack').addEventListener('click', () => showView('ledger'));
$('#addTransferBtn').addEventListener('click', () => openTransferSheet(null));
$('#tfAccFilters').addEventListener('click', e => {
  const b = e.target.closest('[data-tf-acc]');
  if (!b) return;
  tfFilterAcc = b.dataset.tfAcc;
  renderTransfers();
});
$('#tfSearch').addEventListener('input', e => {
  tfQuery = e.target.value.trim().toLowerCase();
  $('#tfSearchClear').hidden = !tfQuery;
  renderTransfers();
});
$('#tfSearchClear').addEventListener('click', () => {
  tfQuery = ''; $('#tfSearch').value = ''; $('#tfSearchClear').hidden = true; renderTransfers();
});
$('#transfersBody').addEventListener('click', e => {
  const row = e.target.closest('[data-tf-edit]');
  if (row) openTransferSheet(row.dataset.tfEdit);
});
$('#tfCancel').addEventListener('click', closeTransferSheet);
$('#transferSheet').addEventListener('click', e => { if (e.target.id === 'transferSheet') closeTransferSheet(); });
$('#tfKind').addEventListener('click', e => {
  const b = e.target.closest('[data-tfk]');
  if (!b || !tfSheet) return;
  tfSheet.kind = b.dataset.tfk;
  if (tfSheet.kind === '轉入' && ACCOUNTS.indexOf($('#tfFrom').value.trim()) >= 0) $('#tfFrom').value = '';
  if (tfSheet.kind === '轉出' && ACCOUNTS.indexOf($('#tfTo').value.trim()) >= 0) $('#tfTo').value = '';
  renderTransferSheetFields();
});
$('#tfFromChips').addEventListener('click', e => {
  const b = e.target.closest('[data-tf-from]');
  if (b) { $('#tfFrom').value = b.dataset.tfFrom; renderTransferSheetFields(); }
});
$('#tfToChips').addEventListener('click', e => {
  const b = e.target.closest('[data-tf-to]');
  if (b) { $('#tfTo').value = b.dataset.tfTo; renderTransferSheetFields(); }
});
['#tfFrom', '#tfTo'].forEach(sel => $(sel).addEventListener('input', renderTransferSheetFields));
$('#tfCamBtn').addEventListener('click', () => $('#tfCamInput').click());
$('#tfGalBtn').addEventListener('click', () => $('#tfGalInput').click());
['#tfCamInput', '#tfGalInput'].forEach(sel => $(sel).addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file || !tfSheet) return;
  try {
    tfSheet.pendingReceipt = await compressReceipt(file);
    renderReceiptPreviewBox($('#tfRcPreview'), $('#tfRcDel'), tfSheet, '轉帳截圖／收據');
  } catch (err) { toast(err.message || '無法讀取照片'); }
}));
$('#tfRcDel').addEventListener('click', () => {
  if (!tfSheet) return;
  tfSheet.pendingReceipt = '';
  tfSheet.receipt = '';
  renderReceiptPreviewBox($('#tfRcPreview'), $('#tfRcDel'), tfSheet, '轉帳截圖／收據');
});
$('#tfSave').addEventListener('click', async () => {
  if (!tfSheet) return;
  const amount = Math.abs(Number($('#tfAmount').value.replace(/[^\d.]/g, ''))) || 0;
  if (!(amount > 0)) { toast('請輸入轉帳金額'); $('#tfAmount').focus(); return; }
  const from = $('#tfFrom').value.trim();
  const to = $('#tfTo').value.trim();
  if (!from && tfSheet.kind !== '轉入') { toast('請選擇或輸入轉出帳戶'); return; }
  if (!to && tfSheet.kind !== '轉出') { toast('請選擇或輸入轉入帳戶'); return; }
  if (tfSheet.kind === '轉帳' && from && to && from === to) { toast('轉出與轉入不能是同一個帳戶'); return; }
  const date = $('#tfDate').value || today();
  const fee = Math.max(0, Math.round(Number($('#tfFee').value) || 0));
  const reason = $('#tfReason').value.trim();
  const btn = $('#tfSave');
  let receiptId = tfSheet.receipt || '';
  if (tfSheet.pendingReceipt) {
    btn.disabled = true; btn.textContent = '上傳中…';
    try {
      const fname = '金流_' + date + '_' + (from || '外') + '轉' + (to || '外') + '_' + Math.round(amount);
      receiptId = await uploadReceiptPhoto(tfSheet.pendingReceipt, fname);
    } catch (e) {
      btn.disabled = false; btn.textContent = '儲存';
      toast(receiptErrMsg(e), 4500);
      return;
    }
    btn.disabled = false; btn.textContent = '儲存';
  }
  const oldRc = tfSheet.origReceipt;
  if (oldRc && oldRc !== receiptId) api('deleteReceipt', { id: oldRc }).catch(() => {});
  const fields = { kind: tfSheet.kind, date, from, to, amount, fee, reason, receipt: receiptId };
  const wasEdit = !!tfSheet.id;
  if (wasEdit) updateTransfer(tfSheet.id, fields); else addTransfer(fields);
  closeTransferSheet(); changed(); renderLocal();
  toast(wasEdit ? '✅ 已更新金流紀錄' : '✅ 已記一筆金流 ' + money(amount));
});
$('#tfDelete').addEventListener('click', async () => {
  if (!tfSheet || !tfSheet.id) return;
  if (!await ask({ title: '刪除金流紀錄', message: '刪除後會一併從 Google 試算表移除。', ok: '刪除', danger: true })) return;
  if (!tfSheet) return;
  if (tfSheet.origReceipt) api('deleteReceipt', { id: tfSheet.origReceipt }).catch(() => {});
  deleteTransfer(tfSheet.id);
  closeTransferSheet(); changed(); renderLocal(); toast('已刪除');
});

/* ================= 專案記帳頁 ================= */
let activeProject = null;

function renderProjectsSummary() {
  const el = $('#projectsSummary');
  if (!el) return;
  const list = allProjects();
  if (!list.length) { el.textContent = '旅遊、搬家、活動獨立統計'; return; }
  const count = DB.expenses.filter(e => e.project).length;
  el.textContent = list.length + ' 個專案｜共 ' + count + ' 筆記帳';
}

function renderProjects() {
  const list = allProjects();
  if (activeProject && list.indexOf(activeProject) < 0) activeProject = null;
  $('#projectsBackLabel').textContent = activeProject ? '所有專案' : '返回';
  $('#addProjectBtn').hidden = !!activeProject;
  const body = $('#projectsBody');
  if (!activeProject) {
    if (!list.length) {
      body.innerHTML = emptyHtml('div', '還沒有專案<br>點右上角「新增專案」，或記帳時加上 #日本旅遊');
      return;
    }
    const cards = list.map(name => {
      const items = DB.expenses.filter(e => e.project === name);
      const out = items.filter(e => e.kind === '支出').reduce((s, e) => s + e.amount, 0);
      const inc = items.filter(e => e.kind === '收入').reduce((s, e) => s + e.amount, 0);
      const dates = items.map(e => e.date).sort();
      const span = dates.length ? (dates[0] === dates[dates.length - 1] ? dates[0].replace(/-/g, '/') : dates[0].replace(/-/g, '/') + ' – ' + dates[dates.length - 1].replace(/-/g, '/')) : '尚無記帳';
      return { name, items, out, inc, span, lastDate: dates[dates.length - 1] || '' };
    }).sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.out - a.out);

    body.innerHTML =
      '<p class="hint">每個專案會獨立統計總花費與分類，點進去可看明細、直接記一筆或匯出專案報表。</p>' +
      cards.map(p =>
        '<div class="proj-card" data-proj-open="' + esc(p.name) + '">' +
          '<div class="proj-card-top">' +
            '<span class="proj-ico">' + icon('tag') + '</span>' +
            '<div class="proj-card-main">' +
              '<div class="proj-card-name">#' + esc(p.name) + '</div>' +
              '<div class="proj-card-sub">' + p.items.length + ' 筆・' + esc(p.span) + '</div>' +
            '</div>' +
            '<div class="proj-card-amt"><b>' + money(p.out) + '</b>' + (p.inc ? '<span>收入 +' + money(p.inc) + '</span>' : '') + '</div>' +
          '</div>' +
        '</div>'
      ).join('');
    return;
  }

  // 專案詳情
  const name = activeProject;
  const items = DB.expenses.filter(e => e.project === name)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const out = items.filter(e => e.kind === '支出');
  const inc = items.filter(e => e.kind === '收入');
  const sumOut = out.reduce((s, e) => s + e.amount, 0);
  const sumIn = inc.reduce((s, e) => s + e.amount, 0);
  const dates = items.map(e => e.date).sort();
  const span = dates.length ? (dates[0] === dates[dates.length - 1] ? dates[0].replace(/-/g, '/') : dates[0].replace(/-/g, '/') + ' – ' + dates[dates.length - 1].replace(/-/g, '/')) : '尚無記帳';

  const byCat = {};
  out.forEach(e => { const c = byCat[e.category] = byCat[e.category] || { n: 0, v: 0 }; c.n++; c.v += e.amount; });
  const cats = Object.keys(byCat).sort((a, b) => byCat[b].v - byCat[a].v)
    .map(c => ({ c, n: byCat[c].n, v: byCat[c].v, p: sumOut > 0 ? byCat[c].v / sumOut : 0 }));

  const days = {};
  items.forEach(e => { (days[e.date] = days[e.date] || []).push(e); });
  const listHtml = items.length ? Object.keys(days).sort().reverse().map(d => {
    const ls = days[d], o = ls.filter(e => e.kind === '支出').reduce((s, e) => s + e.amount, 0),
      i = ls.filter(e => e.kind === '收入').reduce((s, e) => s + e.amount, 0);
    return '<div class="day-head"><span>' + dayLabel(d) + '</span><span>' +
      (i ? '<span class="pos">+' + money(i) + '</span>　' : '') + (o ? '支出 ' + money(o) : '') + '</span></div>' +
      '<div class="day-card">' + ls.map(e =>
        '<div class="tx" data-edit="' + esc(e.id) + '">' + brandIco(e.note, e.category) +
        '<div class="main"><div class="t">' + esc(e.note || e.category) + '</div>' +
        '<div class="sub">' + esc(e.category) + ' · ' + esc(e.payment) + '</div></div>' +
        '<span class="' + (e.kind === '收入' ? 'amt-in">+' : 'amt-out">-') + money(e.amount) + '</span></div>'
      ).join('') + '</div>';
  }).join('') : emptyHtml('div', '這個專案還沒有記帳<br>點上方「＋ 記一筆」開始記錄');

  body.innerHTML =
    '<div class="hero cat-house">' +
      '<div class="hero-label">#' + esc(name) + '・' + esc(span) + '</div>' +
      '<div class="hero-amount">' + money(sumOut) + '</div>' +
      '<div class="lh-foot"><span>' + (sumIn ? '收入 ' + money(sumIn) + '｜結餘 ' + money(sumIn - sumOut) : '專案總支出') + '</span><span>' + items.length + ' 筆</span></div>' +
    '</div>' +
    '<div class="proj-detail-actions">' +
      '<button class="btn primary" type="button" data-proj-add-tx="1">＋ 記一筆</button>' +
      '<button class="btn accent" type="button" data-proj-report="1">📊 看報表</button>' +
      '<button class="btn" type="button" data-proj-rename="1">改名</button>' +
      '<button class="btn danger" type="button" data-proj-del="1">刪除</button>' +
    '</div>' +
    (cats.length ? '<div class="section-head"><h2>分類統計</h2><span class="sub">' + out.length + ' 筆支出</span></div><div class="rank-list">' +
      cats.map(x =>
        '<div class="rank">' + catIco(x.c) +
        '<div class="main"><div class="rank-top"><span class="t">' + esc(x.c) + '</span><span class="sub">' + x.n + ' 筆</span><b>' + money(x.v) + '</b></div>' +
        '<div class="rank-bar"><i style="width:' + Math.max(x.p * 100, 2).toFixed(1) + '%;background:' + catColor(x.c) + '"></i><span>' + (x.p * 100).toFixed(1) + '%</span></div></div></div>'
      ).join('') + '</div>' : '') +
    '<div class="section-head"><h2>專案明細</h2><span class="sub">點項目可編輯</span></div>' +
    listHtml;
}

$('#projectsBack').addEventListener('click', () => {
  if (activeProject) { activeProject = null; renderProjects(); window.scrollTo(0, 0); }
  else showView(projectsFrom || 'home');
});
$('#addProjectBtn').addEventListener('click', async () => {
  const v = await ask({ title: '新增專案', message: '把旅遊、搬家、活動或毛孩開銷獨立分類統計。', icon: 'tag', ok: '建立', input: { placeholder: '例如：日本旅遊' } });
  if (v == null) return;
  const name = ensureProject(v);
  if (!name) { toast('請輸入專案名稱'); return; }
  activeProject = name;
  renderProjects();
  renderProjectsSummary();
  toast('✅ 已建立專案「#' + name + '」');
});
$('#projectsBody').addEventListener('click', async e => {
  const open = e.target.closest('[data-proj-open]');
  if (open) { activeProject = open.dataset.projOpen; renderProjects(); window.scrollTo(0, 0); return; }
  const row = e.target.closest('[data-edit]');
  if (row) { openSheet(row.dataset.edit); return; }
  if (e.target.closest('[data-proj-add-tx]') && activeProject) { openSheet(null, activeProject); return; }
  if (e.target.closest('[data-proj-report]') && activeProject) {
    repProject = activeProject;
    const dates = DB.expenses.filter(x => x.project === activeProject).map(x => x.date).sort();
    if (dates.length) { repPreset = ''; repFrom = dates[0]; repTo = dates[dates.length - 1]; }
    showView('report');
    return;
  }
  if (e.target.closest('[data-proj-rename]') && activeProject) {
    const oldName = activeProject;
    const v = await ask({ title: '重新命名專案', message: '所有標記為 #' + oldName + ' 的記帳都會一起更新。', icon: 'tag', ok: '儲存', input: { value: oldName, placeholder: '輸入新的專案名稱' } });
    if (v == null) return;
    const nextName = cleanProject(v);
    if (!nextName) { toast('請輸入專案名稱'); return; }
    if (nextName === oldName) return;
    const list = (LS.get('projects', []) || []).map(cleanProject).filter(x => x && x !== oldName);
    if (list.indexOf(nextName) < 0) list.push(nextName);
    LS.set('projects', list.slice(0, 30));
    DB.expenses.forEach(x => { if (x.project === oldName) updateExpense(x.id, { project: nextName }); });
    if (repProject === oldName) repProject = nextName;
    activeProject = nextName;
    savePrefs(); changed(); renderLocal();
    toast('✅ 已改名為「#' + nextName + '」');
    return;
  }
  if (e.target.closest('[data-proj-del]') && activeProject) {
    const oldName = activeProject;
    if (!await ask({ title: '刪除專案', message: '會移除「#' + oldName + '」專案與所有記帳上的這個標籤，原本的記帳明細都會完整保留。', ok: '刪除', danger: true })) return;
    LS.set('projects', (LS.get('projects', []) || []).filter(x => cleanProject(x) !== oldName));
    DB.expenses.forEach(x => { if (x.project === oldName) updateExpense(x.id, { project: '' }); });
    if (repProject === oldName) repProject = '';
    activeProject = null;
    savePrefs(); changed(); renderLocal();
    toast('已刪除專案「#' + oldName + '」');
  }
});

/* ================= 訂閱頁 ================= */
let subEditing = null; // null：沒有在編輯；'new'：新增；其他：訂閱 ID
let subDraft = null;
const monthlyOf = s => s.cycle === '年' ? s.amount / 12 : s.amount;
function isSubBillingThisMonth(s) {
  const d = new Date();
  const dim = daysInMonth(d.getFullYear(), d.getMonth() + 1);
  const billDay = Math.min(Number(s.day) || 1, dim);
  return billDay >= d.getDate() && (s.cycle !== '年' || Number(s.month || (d.getMonth() + 1)) === d.getMonth() + 1);
}
function nextMonthFirst() {
  const d = new Date();
  return ymd(new Date(d.getFullYear(), d.getMonth() + 1, 1));
}

function renderSubsSummary() {
  const active = DB.subs.filter(s => s.active);
  $('#subsSummary').textContent = active.length ? active.length + ' 項｜每月約 ' + money(active.reduce((n, s) => n + monthlyOf(s), 0)) : '尚未設定，例如 Netflix、Spotify';
}

function renderSubs() {
  const active = DB.subs.filter(s => s.active);
  $('#subsMonthly').textContent = money(active.reduce((n, s) => n + monthlyOf(s), 0));
  $('#subsYearly').textContent = money(active.reduce((n, s) => n + (s.cycle === '年' ? s.amount : s.amount * 12), 0));
  const skipBox = subEditing === 'new' && subDraft && isSubBillingThisMonth(subDraft)
    ? '<label class="check sub-skip-today"><input type="checkbox" ' + f('s', 'skipToday') + (subDraft.skipToday ? ' checked' : '') + '>本月已扣款，從下期開始自動記</label>' : '';
  $('#subEditor').innerHTML = subEditing ? '<div class="card">' + subFields(subDraft, 's') + skipBox +
    '<div class="actions">' + (subEditing !== 'new' ? '<button class="btn small danger" data-sub-del>刪除</button>' : '') +
    '<button class="btn small" data-sub-cancel>取消</button><button class="btn small primary" data-sub-save>儲存</button></div></div>' : '';
  const list = DB.subs.slice().sort((a, b) => (b.active - a.active) || (nextBilling(a) || '9').localeCompare(nextBilling(b) || '9'));
  $('#subsList').innerHTML = list.length ? '<ul class="list">' + list.map(s => {
    const nb = s.active ? nextBilling(s) : '';
    return '<li class="sub-item' + (s.active ? '' : ' paused') + '">' +
      brandIco(s.name, s.category) +
      '<div class="main" data-sub-edit="' + esc(s.id) + '" style="cursor:pointer"><div class="t">' + esc(s.name) + '</div>' +
      '<div class="sub">' + (s.cycle === '年' ? '每年 ' + s.month + '/' + s.day : '每月 ' + s.day + ' 號') + ' · ' + esc(s.payment) +
      (s.active ? '｜下次 ' + dayLabel(nb) : '｜已暫停') + (s.remindDays ? '｜前 ' + s.remindDays + ' 天提醒' : '') + '</div></div>' +
      '<span class="amt-out">' + money(s.amount) + '</span>' +
      '<button class="switch' + (s.active ? ' on' : '') + '" data-sub-toggle="' + esc(s.id) + '" aria-label="' + (s.active ? '暫停' : '恢復') + '"></button>' +
      '</li>';
  }).join('') + '</ul>' : (subEditing ? '' : emptyHtml('div', '還沒有訂閱。按「新增」，或在首頁說「新增訂閱 Netflix 每月 15 號 390」'));
}

$('#addSub').addEventListener('click', () => {
  subEditing = 'new';
  subDraft = { name: '', amount: 0, cycle: '月', day: new Date().getDate(), month: null, category: otherCat(), payment: '信用卡', remindDays: 0, skipToday: false };
  renderSubs();
});

$('#view-subs').addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.k !== 's') return;
  subDraft[el.dataset.f] = readField(el);
  if (subEditing === 'new' && (el.dataset.f === 'day' || el.dataset.f === 'month')) renderSubs();
  else afterFieldChange(subDraft, el.dataset.f, renderSubs);
});
$('#view-subs').addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.k === 's' && el.tagName === 'INPUT' && el.type !== 'checkbox') subDraft[el.dataset.f] = readField(el);
});
$('#view-subs').addEventListener('click', async e => {
  const t = e.target;
  const edit = t.closest('[data-sub-edit]');
  if (edit) { const s = DB.subs.find(x => x.id === edit.dataset.subEdit); subEditing = s.id; subDraft = Object.assign({}, s); renderSubs(); window.scrollTo(0, 0); return; }
  const tog = t.closest('[data-sub-toggle]');
  if (tog) {
    const s = DB.subs.find(x => x.id === tog.dataset.subToggle);
    const resume = !s.active;
    await saveSub(resume ? { active: true, startDate: today() } : { active: false }, s.id); // 恢復時從今天起算，不補記暫停期間
    toast(resume ? '已恢復「' + s.name + '」' : '已暫停「' + s.name + '」，不會再自動記帳');
    renderSubs(); return;
  }
  if (t.dataset.subCancel != null) { subEditing = null; renderSubs(); }
  if (t.dataset.subSave != null) {
    const err = validateItem(Object.assign({ type: 'subscription' }, subDraft));
    if (err) { toast(err); return; }
    t.disabled = true;
    const fields = { name: subDraft.name.trim(), amount: subDraft.amount, cycle: subDraft.cycle, day: subDraft.day, month: subDraft.cycle === '年' ? (subDraft.month || new Date().getMonth() + 1) : null, category: subDraft.category, payment: subDraft.payment, remindDays: subDraft.remindDays || 0 };
    if (subEditing === 'new' && subDraft.skipToday && isSubBillingThisMonth(subDraft)) fields.startDate = nextMonthFirst();
    await saveSub(fields, subEditing === 'new' ? null : subEditing);
    toast(subEditing === 'new' ? '✅ 已新增訂閱' : '✅ 已更新，之後的扣款照新設定');
    subEditing = null; renderSubs();
  }
  if (t.dataset.subDel != null) {
    const s = DB.subs.find(x => x.id === subEditing);
    if (!await ask({ title: '刪除訂閱', message: '「' + s.name + '」之後不會再自動記帳。\n已經記好的扣款紀錄會保留。', ok: '刪除', danger: true })) return;
    await deleteSub(subEditing);
    subEditing = null; renderSubs(); toast('已刪除');
  }
});

/* ================= 貸款與借出（只追蹤進度，不進記帳） ================= */
/** 把 YYYY-MM-DD 往後推 n 個月，日子固定在 day（超過月底就用月底） */
function addMonthsKeepDay(s, n, day) {
  let y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)) + n;
  y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1;
  return y + '-' + pad(m) + '-' + pad(Math.min(day || Number(s.slice(8, 10)), daysInMonth(y, m)));
}
const ymLabel = s => s ? s.slice(0, 4) + '/' + s.slice(5, 7) : '';
function defaultNextDue(payDay) {
  const t = today(), d = Math.min(payDay || 1, daysInMonth(Number(t.slice(0, 4)), Number(t.slice(5, 7))));
  const thisMonth = t.slice(0, 8) + pad(d);
  return thisMonth >= t ? thisMonth : addMonthsKeepDay(thisMonth, 1, payDay);
}

function loanCalc(l) {
  const myTotal = l.payBy ? 0 : (l.myTotal || l.total || 0); // 別人在繳：我不用付
  const myRemain = Math.max(0, myTotal - (l.myPaid || 0));
  const myFinish = myRemain && l.nextDue ? addMonthsKeepDay(l.nextDue, myRemain - 1, l.payDay) : '';
  let wholeRemain = null, wholeEnd = '';
  if (l.total && /^\d{4}-\d{2}$/.test(l.startMonth || '')) {
    const t = today(), sy = Number(l.startMonth.slice(0, 4)), sm = Number(l.startMonth.slice(5, 7));
    const ty = Number(t.slice(0, 4)), tm = Number(t.slice(5, 7));
    const elapsed = (ty - sy) * 12 + (tm - sm) + (Number(t.slice(8, 10)) >= (l.payDay || 1) ? 1 : 0);
    wholeRemain = Math.max(0, Math.min(l.total, l.total - elapsed));
    wholeEnd = addMonthsKeepDay(l.startMonth + '-01', l.total - 1, 1).slice(0, 7);
  }
  const estPaid = wholeRemain != null ? l.total - wholeRemain : null; // 依月份推算的已繳期數
  // 別人在繳、但我有按「已繳這期」或填了已繳幾期：以實際紀錄為準
  const tracked = !!(l.payBy && l.total && ((l.myPaid || 0) > 0 || l.nextDue));
  if (tracked) {
    wholeRemain = Math.max(0, l.total - Math.min(l.total, l.myPaid || 0));
    wholeEnd = wholeRemain ? (l.nextDue ? addMonthsKeepDay(l.nextDue, wholeRemain - 1, l.payDay).slice(0, 7) : wholeEnd) : '';
  }
  const wholePaid = wholeRemain != null ? l.total - wholeRemain : null;
  return {
    myTotal, myRemain, myRemainAmt: myRemain * (l.amount || 0), myFinish,
    pct: myTotal ? Math.min(100, (l.myPaid || 0) / myTotal * 100) : 0,
    overdue: !!((myRemain || (tracked && wholeRemain)) && l.nextDue && l.nextDue < today()), wholeRemain, wholeEnd, wholePaid, estPaid, tracked,
    wholeRemainAmt: wholeRemain != null ? wholeRemain * (l.amount || 0) : null,
    allDone: !myRemain && !wholeRemain // 我的部分付完，且整筆也還清（或沒填整筆資料）
  };
}
const lendRemain = l => Math.max(0, (l.amount || 0) - (l.repaid || 0));
const loanIcon = l => l.kind === 'lend' ? 'hand' : /機車/.test(l.loanType) ? 'moto' : /車/.test(l.loanType) ? 'car' : 'bank';
const LOAN_COLOR = { 車貸: '#8a6a52', 機車貸: '#a37b55', 信貸: '#6f7d5c', 房貸: '#7d6a8a', 其他: '#9a8f7f' };

function saveLoan(rec) {
  rec.updatedAt = Date.now();
  const i = DB.loans.findIndex(x => x.id === rec.id);
  if (i >= 0) DB.loans[i] = rec; else DB.loans.push(rec);
  queueUp('loans', rec);
  changed();
}

function renderLoansSummary() {
  const el = $('#loansSummary');
  if (!el) return;
  const loans = DB.loans.filter(l => l.kind === 'loan' && loanCalc(l).myRemain > 0);
  const lends = DB.loans.filter(l => l.kind === 'lend' && lendRemain(l) > 0);
  const parts = [];
  if (loans.length) parts.push('我還要付 ' + money(loans.reduce((s, l) => s + loanCalc(l).myRemainAmt, 0)));
  if (lends.length) parts.push('別人欠我 ' + money(lends.reduce((s, l) => s + lendRemain(l), 0)));
  const late = loans.filter(l => loanCalc(l).overdue).length;
  el.textContent = parts.length ? parts.join('｜') + (late ? '｜' + late + ' 筆待標已繳' : '') : '尚未設定，例如車貸、信貸、借給朋友的錢';
}

function loanCard(l) {
  const c = loanCalc(l), color = LOAN_COLOR[l.loanType] || LOAN_COLOR.其他;
  if (l.payBy) return loanOtherCard(l, c, color);
  const done = !c.myRemain, shared = !!(l.myTotal && l.myTotal !== l.total);
  return '<div class="loan-card' + (c.overdue ? ' overdue' : '') + (c.allDone ? ' done' : '') + '" data-loan-edit="' + esc(l.id) + '">' +
    '<div class="loan-top"><span class="ico" style="background:' + color + '">' + icon(loanIcon(l)) + '</span>' +
    '<div class="main"><div class="t">' + esc(l.name) + '</div><div class="sub">' + esc(l.loanType || '貸款') + '・每月 ' + money(l.amount) + (l.payDay ? '・' + l.payDay + ' 號扣款' : '') + '</div></div>' +
    '<div class="loan-right">' + (c.allDone ? '<b class="pos">已還清</b>'
      : done ? '<b>' + money(c.wholeRemainAmt) + '</b><span>整筆還欠</span>'
      : '<b>' + money(c.myRemainAmt) + '</b><span>我還要付</span>') + '</div></div>' +
    '<div class="loan-bar"><i style="width:' + c.pct.toFixed(1) + '%;background:' + color + '"></i></div>' +
    '<div class="loan-meta"><span>' + (shared ? '我的部分 ' : '') + '已付 ' + (l.myPaid || 0) + ' / ' + c.myTotal + ' 期' + (done ? '<em class="paid-tag">' + (shared ? '我的已付完' : '已付完') + '</em>' : '・還剩 <b>' + c.myRemain + '</b> 期') + '</span>' +
    (c.myFinish ? '<span>預計 ' + ymLabel(c.myFinish) + ' 付完</span>' : '') + '</div>' +
    (c.wholeRemain && shared ? '<div class="loan-whole">整筆貸款：還欠 <b>' + money(c.wholeRemainAmt) + '</b>・剩 ' + c.wholeRemain + ' 期，' + ymLabel(c.wholeEnd) + ' 還清</div>'
      : c.wholeRemain ? '<div class="loan-whole">' + ymLabel(c.wholeEnd) + ' 還清</div>' : '') +
    (done ? '' : '<div class="loan-actions"><span class="due' + (c.overdue ? ' late' : '') + '">' +
      (l.nextDue ? (c.overdue ? dayLabel(l.nextDue) + ' 已到期，繳了記得按' : '下次 ' + dayLabel(l.nextDue)) : '') + '</span>' +
      '<button class="btn small primary" data-loan-pay="' + esc(l.id) + '" type="button">已繳這期</button></div>') +
    '</div>';
}

// 別人用我的名字借、由別人在繳：只看整筆進度，沒有「已繳這期」
function loanOtherCard(l, c, color) {
  const paid = c.wholePaid || 0, pct = l.total ? paid / l.total * 100 : 0;
  return '<div class="loan-card' + (c.overdue ? ' overdue' : '') + (c.allDone ? ' done' : '') + '" data-loan-edit="' + esc(l.id) + '">' +
    '<div class="loan-top"><span class="ico" style="background:' + color + '">' + icon(loanIcon(l)) + '</span>' +
    '<div class="main"><div class="t">' + esc(l.name) + '</div><div class="sub">' + esc(l.loanType || '貸款') + '・每月 ' + money(l.amount) + (l.payDay ? '・' + l.payDay + ' 號扣款' : '') + '</div></div>' +
    '<div class="loan-right">' + (c.allDone ? '<b class="pos">已還清</b>' : '<b>' + money(c.wholeRemainAmt) + '</b><span>整筆還欠</span>') + '</div></div>' +
    '<div class="loan-bar"><i style="width:' + pct.toFixed(1) + '%;background:' + color + '"></i></div>' +
    '<div class="loan-meta"><span>已繳 ' + paid + ' / ' + l.total + ' 期' + (c.wholeRemain ? '・還剩 <b>' + c.wholeRemain + '</b> 期' : '') +
    '<em class="payby-tag">' + esc(l.payBy) + '在繳・我的名字</em></span>' +
    (c.wholeRemain ? '<span>' + ymLabel(c.wholeEnd) + ' 還清</span>' : '') + '</div>' +
    (c.wholeRemain ? '<div class="loan-actions"><span class="due' + (c.overdue ? ' late' : '') + '">' +
      (l.nextDue ? (c.overdue ? dayLabel(l.nextDue) + ' 已到期，繳了記得按' : '下次 ' + dayLabel(l.nextDue)) : '') + '</span>' +
      '<button class="btn small primary" data-loan-pay="' + esc(l.id) + '" type="button">已繳這期</button></div>' : '') +
    '</div>';
}

function lendCard(l) {
  const rem = lendRemain(l), pct = l.amount ? Math.min(100, (l.repaid || 0) / l.amount * 100) : 0;
  const n = (l.history || []).length;
  return '<div class="loan-card' + (rem ? '' : ' done') + '" data-loan-edit="' + esc(l.id) + '">' +
    '<div class="loan-top"><span class="ico" style="background:#b98b73">' + icon('hand') + '</span>' +
    '<div class="main"><div class="t">' + esc(l.name) + '</div><div class="sub">借出 ' + money(l.amount) + (l.date ? '・' + fullDay(l.date) : '') + '</div></div>' +
    '<div class="loan-right">' + (rem ? '<b>' + money(rem) + '</b><span>還欠我</span>' : '<b class="pos">已還清</b>') + '</div></div>' +
    '<div class="loan-bar"><i style="width:' + pct.toFixed(1) + '%;background:#b98b73"></i></div>' +
    '<div class="loan-meta"><span>已還 ' + money(l.repaid || 0) + (n ? '（' + n + ' 次）' : '') + '</span>' + (l.note ? '<span>' + esc(l.note) + '</span>' : '') + '</div>' +
    (rem ? '<div class="loan-actions"><span></span><button class="btn small primary" data-lend-repay="' + esc(l.id) + '" type="button">收到還款</button></div>' : '') +
    '</div>';
}

/* ---------- 借出：同一個人合併成一張卡 ---------- */
const personKey = n => String(n || '').trim();
const openPeople = new Set();
function lendGroups(lends) {
  const map = new Map();
  lends.forEach(l => {
    const k = personKey(l.name);
    if (!map.has(k)) map.set(k, { name: k, items: [], lent: 0, repaid: 0, owed: 0, last: '' });
    const g = map.get(k);
    g.items.push(l); g.lent += l.amount || 0; g.repaid += Math.min(l.repaid || 0, l.amount || 0); g.owed += lendRemain(l);
    if ((l.date || '') > g.last) g.last = l.date || '';
  });
  map.forEach(g => g.items.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.updatedAt || 0) - (b.updatedAt || 0)));
  return [...map.values()].sort((a, b) => b.owed - a.owed || b.last.localeCompare(a.last));
}
// 同一次還款（rid 相同）合併成一行；舊資料沒有 rid 就各自一行
function personRepays(g) {
  const m = new Map();
  g.items.forEach(l => (l.history || []).forEach((h, i) => {
    const k = h.rid || (l.id + '#' + i);
    const r = m.get(k) || { date: h.date || '', amount: 0 };
    r.amount += Number(h.amount) || 0; m.set(k, r);
  }));
  return [...m.values()].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}
function personCard(g) {
  const pct = g.lent ? Math.min(100, g.repaid / g.lent * 100) : 0, open = openPeople.has(g.name);
  const reps = personRepays(g);
  return '<div class="loan-card person' + (g.owed ? '' : ' done') + (open ? ' open' : '') + '">' +
    '<div class="loan-top" data-person-toggle="' + esc(g.name) + '"><span class="ico" style="background:#b98b73">' + icon('hand') + '</span>' +
    '<div class="main"><div class="t">' + esc(g.name) + '</div><div class="sub">借了 ' + g.items.length + ' 筆・共 ' + money(g.lent) + (g.items[0] && g.items[0].date ? '・' + g.items[0].date.slice(0, 4) + '/' + Number(g.items[0].date.slice(5, 7)) + ' 起' : '') + '</div></div>' +
    '<div class="loan-right">' + (g.owed ? '<b>' + money(g.owed) + '</b><span>還欠我</span>' : '<b class="pos">已還清</b>') + '</div></div>' +
    '<div class="loan-bar"><i style="width:' + pct.toFixed(1) + '%;background:#b98b73"></i></div>' +
    '<div class="loan-meta" data-person-toggle="' + esc(g.name) + '"><span>已還 ' + money(g.repaid) + (reps.length ? '（' + reps.length + ' 次）' : '') + '</span>' +
    '<span class="more">' + (open ? '收起 ▲' : '明細 ▼') + '</span></div>' +
    (open ? '<div class="person-detail"><div class="pd-title">借出明細</div><ul class="lend-hist">' +
      g.items.map(l => '<li data-loan-edit="' + esc(l.id) + '"><span>' + fullDay(l.date) + (l.note ? '・' + esc(l.note) : '') + '</span>' +
        '<b class="' + (lendRemain(l) ? 'neg' : '') + '">' + money(l.amount) + '</b><em>' + (lendRemain(l) ? (l.repaid ? '還欠 ' + money(lendRemain(l)) : '未還') : '已還清') + '</em></li>').join('') + '</ul>' +
      (reps.length ? '<div class="pd-title">還款紀錄</div><ul class="lend-hist">' +
        reps.map(r => '<li><span>' + fullDay(r.date) + '</span><b>' + money(r.amount) + '</b></li>').join('') + '</ul>' : '') +
      '</div>' : '') +
    '<div class="loan-actions"><button class="btn small" data-lend-more="' + esc(g.name) + '" type="button">再借一筆</button>' +
    (g.owed ? '<button class="btn small primary" data-person-repay="' + esc(g.name) + '" type="button">收到還款</button>' : '') + '</div>' +
    '</div>';
}

function renderLoans() {
  const loans = DB.loans.filter(l => l.kind === 'loan'), lends = DB.loans.filter(l => l.kind === 'lend');
  const activeLoans = loans.filter(l => !loanCalc(l).allDone)
    .sort((a, b) => (loanCalc(a).myRemain ? 0 : 1) - (loanCalc(b).myRemain ? 0 : 1) || (a.nextDue || '9').localeCompare(b.nextDue || '9'));
  const activeLends = lends.filter(l => lendRemain(l) > 0);
  const groups = lendGroups(lends), activeGroups = groups.filter(g => g.owed > 0), doneGroups = groups.filter(g => !g.owed);
  const doneLoans = loans.filter(l => loanCalc(l).allDone);
  $('#loanRemain').textContent = money(activeLoans.reduce((s, l) => s + loanCalc(l).myRemainAmt, 0));
  $('#loanMonthly').textContent = money(activeLoans.filter(l => loanCalc(l).myRemain).reduce((s, l) => s + (l.amount || 0), 0));
  const whole = activeLoans.reduce((s, l) => { const c = loanCalc(l); return s + (c.wholeRemainAmt != null ? c.wholeRemainAmt : c.myRemainAmt); }, 0);
  $('#loanWholeTotal').innerHTML = activeLoans.some(l => loanCalc(l).wholeRemain != null) ? '所有貸款整筆加起來還欠 <b>' + money(whole) + '</b>' : '';
  $('#lendRemain').textContent = money(activeLends.reduce((s, l) => s + lendRemain(l), 0));
  $('#loanList').innerHTML = activeLoans.length ? activeLoans.map(loanCard).join('') : '<p class="empty">還沒有貸款，按右上「新增」</p>';
  $('#lendList').innerHTML = activeGroups.length ? activeGroups.map(personCard).join('') : '<p class="empty">沒有人欠你錢 👍</p>';
  $('#loanDoneList').innerHTML = doneLoans.length || doneGroups.length ? '<div class="section-head"><h2>已結清</h2></div>' +
    doneLoans.map(loanCard).join('') + doneGroups.map(personCard).join('') : '';
  renderLoansSummary();
}

/* ---------- 收到還款面板：可選日期、可選還哪一筆 ---------- */
let repayFor = null;
function openRepaySheet(name) {
  const g = lendGroups(DB.loans.filter(x => x.kind === 'lend')).find(x => x.name === name);
  if (!g || !g.owed) return;
  repayFor = name;
  const open = g.items.filter(l => lendRemain(l) > 0);
  $('#repayTitle').textContent = name + ' 還錢';
  $('#repayInfo').innerHTML = '總共還欠 <b>' + money(g.owed) + '</b>，只還一部分也可以。';
  $('#rpAmount').value = ''; $('#rpDate').value = today();
  $('#rpTarget').innerHTML = (open.length > 1 ? '<option value="">自動：從最早借的那筆開始抵</option>' : '') +
    open.map(l => '<option value="' + esc(l.id) + '">' + (l.date ? l.date.slice(0, 4) + '/' + Number(l.date.slice(5, 7)) + '/' + Number(l.date.slice(8, 10)) + ' ' : '') + money(l.amount) + '・欠 ' + money(lendRemain(l)) + (l.note ? '・' + esc(l.note) : '') + '</option>').join('');
  updateRepayHint();
  $('#repaySheet').hidden = false;
  document.body.classList.add('sheet-open');
  setTimeout(() => $('#rpAmount').focus(), 50);
}
function closeRepaySheet() { $('#repaySheet').hidden = true; document.body.classList.remove('sheet-open'); repayFor = null; }
function updateRepayHint() {
  const l = DB.loans.find(x => x.id === $('#rpTarget').value), n = numVal('#rpAmount');
  const cap = l ? lendRemain(l) : null;
  $('#repayHint').textContent = l && n > cap ? '這筆只欠 ' + money(cap) + '，多出的 ' + money(n - cap) + ' 會接著抵其他筆。'
    : l ? '' : '會先抵最早借的那筆，還清了再抵下一筆。';
}
['#rpAmount', '#rpTarget'].forEach(s => $(s).addEventListener('input', updateRepayHint));
$('#rpTarget').addEventListener('change', updateRepayHint);
$('#repayCancel').addEventListener('click', closeRepaySheet);
$('#repaySheet').addEventListener('click', e => { if (e.target.id === 'repaySheet') closeRepaySheet(); });
$('#repaySave').addEventListener('click', () => {
  const name = repayFor;
  const g = lendGroups(DB.loans.filter(x => x.kind === 'lend')).find(x => x.name === name);
  if (!g) { closeRepaySheet(); return; }
  let n = numVal('#rpAmount');
  if (!(n > 0)) { toast('請輸入還了多少'); return; }
  const d = $('#rpDate').value || today();
  if (d > today()) { toast('還款日期不能在未來'); return; }
  const extra = Math.max(0, n - g.owed); n -= extra;
  const target = $('#rpTarget').value, rid = uid('R');
  // 選了某一筆就先抵那一筆，多的再從最早的開始抵
  const order = target ? g.items.filter(l => l.id === target).concat(g.items.filter(l => l.id !== target)) : g.items;
  let left = n;
  order.forEach(l => {
    const rem = lendRemain(l);
    if (!left || !rem) return;
    const pay = Math.min(rem, left); left -= pay;
    l.history = (l.history || []).concat([{ date: d, amount: pay, rid }]);
    l.repaid = l.history.reduce((s, h) => s + (Number(h.amount) || 0), 0);
    saveLoan(l);
  });
  closeRepaySheet(); renderLoans();
  const owed = g.owed - n;
  toast((owed ? '✅ 已記下 ' + money(n) + '，' + name + '還欠 ' + money(owed) : '🎉 ' + name + ' 全部還清了') + (extra ? '（多出的 ' + money(extra) + ' 沒有記）' : ''), 3500);
});

/* ---------- 新增／編輯面板 ---------- */
let loanSheet = null; // 正在編輯的紀錄（複本）
function openLoanSheet(rec) {
  loanSheet = JSON.parse(JSON.stringify(rec));
  const isLend = loanSheet.kind === 'lend', isNew = !DB.loans.some(x => x.id === loanSheet.id);
  $('#loanSheetTitle').textContent = (isNew ? '新增' : '編輯') + (isLend ? '借出' : '貸款');
  $('#loanFields').hidden = isLend; $('#lendFields').hidden = !isLend;
  $('#loanSheetDelete').hidden = isNew;
  $('#lnNote').value = loanSheet.note || '';
  if (isLend) {
    $('#ldName').value = loanSheet.name || ''; $('#ldAmount').value = loanSheet.amount || ''; $('#ldDate').value = loanSheet.date || today();
    $('#ldNames').innerHTML = [...new Set(DB.loans.filter(x => x.kind === 'lend').map(x => personKey(x.name)).filter(Boolean))].map(n => '<option value="' + esc(n) + '">').join('');
    renderLendHistory();
  } else {
    $('#lnName').value = loanSheet.name || ''; $('#lnType').value = loanSheet.loanType || '車貸';
    $('#lnAmount').value = loanSheet.amount || ''; $('#lnPayDay').value = loanSheet.payDay || '';
    $('#lnNextDue').value = loanSheet.nextDue || ''; $('#lnTotal').value = loanSheet.total || '';
    $('#lnStart').value = loanSheet.startMonth || ''; $('#lnMyTotal').value = loanSheet.myTotal && loanSheet.myTotal !== loanSheet.total ? loanSheet.myTotal : '';
    $('#lnMyPaid').value = loanSheet.myPaid != null ? loanSheet.myPaid : '';
    $('#lnPayer').value = loanSheet.payBy ? 'other' : 'me'; $('#lnPayBy').value = loanSheet.payBy || '';
    $('#lnOtherPaid').value = loanSheet.payBy && loanSheet.total ? (loanCalc(loanSheet).wholePaid ?? '') : '';
    syncPayerFields();
    updateLoanPreview();
  }
  $('#loanSheet').hidden = false;
  document.body.classList.add('sheet-open');
}
function closeLoanSheet() { $('#loanSheet').hidden = true; document.body.classList.remove('sheet-open'); loanSheet = null; }
const numVal = sel => Math.max(0, Math.round(Number($(sel).value) || 0));
function readLoanForm() {
  const r = loanSheet;
  r.note = $('#lnNote').value.trim();
  if (r.kind === 'lend') {
    r.name = personKey($('#ldName').value); r.amount = numVal('#ldAmount'); r.date = $('#ldDate').value || today();
    r.repaid = (r.history || []).reduce((s, h) => s + (Number(h.amount) || 0), 0);
  } else {
    r.name = $('#lnName').value.trim(); r.loanType = $('#lnType').value; r.amount = numVal('#lnAmount');
    r.payDay = Math.min(31, numVal('#lnPayDay')); r.total = numVal('#lnTotal'); r.startMonth = $('#lnStart').value || '';
    r.payBy = $('#lnPayer').value === 'other' ? ($('#lnPayBy').value.trim() || '家人') : '';
    if (r.payBy) {
      r.myTotal = 0;
      r.nextDue = $('#lnNextDue').value || (r.payDay ? defaultNextDue(r.payDay) : '');
      const typed = $('#lnOtherPaid').value.trim();
      // 空白就用月份推算的期數當起點
      r.myPaid = typed !== '' ? Math.min(numVal('#lnOtherPaid'), r.total || 600) : (loanCalc(Object.assign({}, r, { payBy: '' })).estPaid || 0);
    }
    else {
      r.myTotal = numVal('#lnMyTotal') || r.total; r.myPaid = Math.min(numVal('#lnMyPaid'), r.myTotal || 600);
      r.nextDue = $('#lnNextDue').value || (r.payDay ? defaultNextDue(r.payDay) : '');
    }
  }
  return r;
}
function updateLoanPreview() {
  if (!loanSheet || loanSheet.kind === 'lend') return;
  const r = readLoanForm(), c = loanCalc(r);
  if (r.payBy) {
    $('#lnPreview').innerHTML = c.wholeRemain != null && r.amount
      ? '這筆由' + esc(r.payBy) + '在繳，你不用付。整筆還欠 <b>' + money(c.wholeRemainAmt) + '</b>（剩 ' + c.wholeRemain + ' 期），' + ymLabel(c.wholeEnd) + ' 還清。'
      : '填入月付金、總期數和第一期月份，這裡會算出整筆還欠多少。';
    return;
  }
  $('#lnPreview').innerHTML = r.amount && c.myTotal
    ? '我還要付 <b>' + c.myRemain + '</b> 期，共 <b>' + money(c.myRemainAmt) + '</b>' + (c.myFinish ? '，預計 ' + ymLabel(c.myFinish) + ' 付完' : '') +
      (c.wholeRemain != null ? '。整筆貸款還欠 <b>' + money(c.wholeRemainAmt) + '</b>（剩 ' + c.wholeRemain + ' 期），' + ymLabel(c.wholeEnd) + ' 還清' : '') + '。'
    : '填入月付金和期數，這裡會算出還要付多少。';
}
['#lnAmount', '#lnPayDay', '#lnNextDue', '#lnTotal', '#lnStart', '#lnMyTotal', '#lnMyPaid', '#lnPayBy', '#lnOtherPaid'].forEach(s => $(s).addEventListener('input', updateLoanPreview));
function syncPayerFields() {
  const other = $('#lnPayer').value === 'other';
  $('#lnPayByWrap').hidden = !other; $('#lnOtherPaidWrap').hidden = !other; $('#lnMyFields').hidden = other;
}
$('#lnPayer').addEventListener('change', () => { syncPayerFields(); updateLoanPreview(); });
$('#lnPayDay').addEventListener('change', () => { if (!$('#lnNextDue').value && numVal('#lnPayDay')) { $('#lnNextDue').value = defaultNextDue(numVal('#lnPayDay')); updateLoanPreview(); } });
function renderLendHistory() {
  const h = (loanSheet.history || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  loanSheet.history = h;
  $('#ldHistory').innerHTML = (h.length ? '<ul class="lend-hist">' + h.map((x, i) =>
    '<li><span>' + fullDay(x.date) + '</span><b>' + money(x.amount) + '</b><button class="del-x" type="button" data-hist-del="' + i + '" aria-label="刪除這筆還款">×</button></li>').join('') + '</ul>'
    : '<p class="hint">還沒有還款紀錄。可以在下面補登以前的還款。</p>');
  $('#ldRpDate').value = today(); $('#ldRpAmount').value = '';
}
// 編輯單筆借出時補登還款（按「儲存」才真的存）
$('#ldRpAdd').addEventListener('click', () => {
  const n = numVal('#ldRpAmount'), d = $('#ldRpDate').value || today();
  if (!(n > 0)) { toast('請輸入還款金額'); return; }
  loanSheet.history = (loanSheet.history || []).concat([{ date: d, amount: n }]);
  renderLendHistory();
  toast('已加入，記得按「儲存」');
});
$('#ldHistory').addEventListener('click', e => {
  const b = e.target.closest('[data-hist-del]');
  if (!b) return;
  loanSheet.history.splice(Number(b.dataset.histDel), 1);
  renderLendHistory();
});

$('#loanSheetSave').addEventListener('click', () => {
  const r = readLoanForm();
  if (!r.name) { toast(r.kind === 'lend' ? '請填寫借給誰' : '請填寫貸款名稱'); return; }
  if (!(r.amount > 0)) { toast(r.kind === 'lend' ? '請填寫借出金額' : '請填寫月付金'); return; }
  if (r.kind === 'loan' && r.payBy && !(r.total > 0 && r.startMonth)) { toast('請填寫總期數和第一期月份'); return; }
  if (r.kind === 'loan' && !r.payBy && !(r.myTotal > 0)) { toast('請填寫總期數或我要付幾期'); return; }
  const isNew = !DB.loans.some(x => x.id === r.id);
  saveLoan(r);
  closeLoanSheet(); renderLoans();
  toast(isNew ? '✅ 已新增' : '✅ 已更新');
});
$('#loanSheetCancel').addEventListener('click', closeLoanSheet);
$('#loanSheet').addEventListener('click', e => { if (e.target.id === 'loanSheet') closeLoanSheet(); });
$('#loanSheetDelete').addEventListener('click', async () => {
  if (!loanSheet) return;
  const r = loanSheet;
  if (!await ask({ title: '刪除「' + r.name + '」', message: '刪除後這筆' + (r.kind === 'lend' ? '借出和還款紀錄' : '貸款進度') + '就不見了。', ok: '刪除', danger: true })) return;
  DB.loans = DB.loans.filter(x => x.id !== r.id);
  queueDel('loans', r.id); changed();
  closeLoanSheet(); renderLoans(); toast('已刪除');
});

$('#view-loans').addEventListener('click', async e => {
  const add = e.target.closest('[data-loan-add]');
  if (add) {
    const kind = add.dataset.loanAdd;
    openLoanSheet(kind === 'lend'
      ? { id: uid('L'), kind: 'lend', name: '', amount: 0, date: today(), repaid: 0, history: [], note: '' }
      : { id: uid('L'), kind: 'loan', name: '', loanType: '車貸', amount: 0, payDay: 0, total: 0, startMonth: '', myTotal: 0, myPaid: 0, nextDue: '', note: '' });
    return;
  }
  const pay = e.target.closest('[data-loan-pay]');
  if (pay) {
    const l = DB.loans.find(x => x.id === pay.dataset.loanPay);
    if (!l) return;
    const c = loanCalc(l);
    if (l.payBy) {
      if (!c.wholeRemain) return;
      l.myPaid = (c.wholePaid || 0) + 1;
      const left = l.total - l.myPaid;
      l.nextDue = left > 0 ? addMonthsKeepDay(l.nextDue || defaultNextDue(l.payDay || 1), 1, l.payDay) : '';
      saveLoan(l); renderLoans();
      toast(left > 0 ? '✅ 已繳第 ' + l.myPaid + ' 期，整筆還剩 ' + left + ' 期' : '🎉 「' + l.name + '」整筆還清了！', 3000);
      return;
    }
    if (!c.myRemain) return;
    l.myPaid = (l.myPaid || 0) + 1;
    l.nextDue = c.myRemain - 1 > 0 ? addMonthsKeepDay(l.nextDue || defaultNextDue(l.payDay), 1, l.payDay) : '';
    saveLoan(l); renderLoans();
    toast(c.myRemain - 1 > 0 ? '✅ 已繳第 ' + l.myPaid + ' 期，還剩 ' + (c.myRemain - 1) + ' 期' : '🎉 「' + l.name + '」我的部分付完了！', 3000);
    return;
  }
  const more = e.target.closest('[data-lend-more]');
  if (more) {
    openLoanSheet({ id: uid('L'), kind: 'lend', name: more.dataset.lendMore, amount: 0, date: today(), repaid: 0, history: [], note: '' });
    setTimeout(() => $('#ldAmount').focus(), 50);
    return;
  }
  const prep = e.target.closest('[data-person-repay]');
  if (prep) {
    const name = prep.dataset.personRepay;
    openRepaySheet(name);
    return;
  }
  const tog = e.target.closest('[data-person-toggle]');
  if (tog) {
    const k = tog.dataset.personToggle;
    if (openPeople.has(k)) openPeople.delete(k); else openPeople.add(k);
    renderLoans();
    return;
  }
  const rep = e.target.closest('[data-lend-repay]');
  if (rep) {
    const l = DB.loans.find(x => x.id === rep.dataset.lendRepay);
    if (!l) return;
    const v = await ask({ title: l.name + ' 還錢了', message: '還欠 ' + money(lendRemain(l)) + '，這次還了多少？', icon: 'hand', ok: '記下',
      input: { value: lendRemain(l), prefix: '$', numeric: true } });
    if (v == null) return;
    const n = Math.round(Number(String(v).replace(/[^\d.]/g, '')) || 0);
    if (!(n > 0)) { toast('請輸入金額'); return; }
    l.history = (l.history || []).concat([{ date: today(), amount: n }]);
    l.repaid = l.history.reduce((s, h) => s + (Number(h.amount) || 0), 0);
    saveLoan(l); renderLoans();
    toast(lendRemain(l) ? '✅ 已記下，還欠 ' + money(lendRemain(l)) : '🎉 ' + l.name + ' 已經還清了', 3000);
    return;
  }
  const edit = e.target.closest('[data-loan-edit]');
  if (edit) { const l = DB.loans.find(x => x.id === edit.dataset.loanEdit); if (l) openLoanSheet(l); }
});

/* ================= 設定頁 ================= */
async function savePrefs() {
  if (isDemo()) return;
  try {
    await api('setPrefs', { prefs: { budget: Number(LS.get('budget', 0)) || 0, defaultPayment: defaultPayment(), projects: LS.get('projects', []) } });
  } catch (e) { /* 離線或後端尚未升級時靜默略過 */ }
}
async function syncPrefs() {
  if (isDemo()) return;
  try {
    const p = await api('prefs');
    if (p && typeof p === 'object') {
      if (isFinite(Number(p.budget))) LS.set('budget', Math.max(0, Math.round(Number(p.budget))));
      if (PAYMENTS.indexOf(p.defaultPayment) >= 0) LS.set('defaultPayment', p.defaultPayment);
      if (Array.isArray(p.projects)) {
        const merged = [];
        p.projects.concat(LS.get('projects', []) || []).forEach(x => { const s = cleanProject(x); if (s && merged.indexOf(s) < 0) merged.push(s); });
        LS.set('projects', merged.slice(0, 30));
      }
      if (currentView === 'settings') document.querySelectorAll('[data-defpay]').forEach(b => b.classList.toggle('active', b.dataset.defpay === defaultPayment()));
      if (currentView === 'ledger') renderLedger();
      if (currentView === 'projects') renderProjects();
    }
  } catch (e) { /* 離線或舊版後端 */ }
}

function renderMissList() {
  const list = LS.get('missLog', []);
  $('#missList').innerHTML = list.length
    ? '<ul class="miss-list">' + list.slice(0, 30).map(x => {
        const d = new Date(x.at);
        return '<li><span class="miss-tag' + (x.kind === '看不懂' ? '' : ' ai') + '">' + esc(x.kind) + '</span>' +
          '<span class="miss-text">' + esc(x.text) + '</span><span class="miss-date">' + (d.getMonth() + 1) + '/' + d.getDate() + '</span></li>';
      }).join('') + '</ul>' + (list.length > 30 ? '<p class="hint">另有 ' + (list.length - 30) + ' 句，複製時會一起帶上。</p>' : '')
    : '<p class="empty">目前沒有，手機都判斷得出來 👍</p>';
  $('#copyMiss').disabled = $('#clearMiss').disabled = !list.length;
}
$('#copyMiss').addEventListener('click', async () => {
  const list = LS.get('missLog', []);
  const txt = '語音記事・看不懂的句子（' + list.length + ' 句）' + String.fromCharCode(10) + list.map(x => '[' + x.kind + '] ' + x.text).join(String.fromCharCode(10));
  try { await navigator.clipboard.writeText(txt); toast('已複製 ' + list.length + ' 句'); }
  catch (e) { toast('無法複製，請長按文字自行複製', 3500); }
});
$('#clearMiss').addEventListener('click', async () => {
  if (!await ask({ title: '清除紀錄', message: '清除後就看不到這些句子了。', ok: '清除', danger: true })) return;
  LS.set('missLog', []); renderMissList(); toast('已清除');
});

function fillSettings() {
  renderMissList();
  const s = settings();
  $('#setUrl').value = s.url;
  $('#setToken').value = s.token;
  $('#connDetails').open = isDemo();
  $('#connBadge').textContent = isDemo() ? '未連線' : '已連線';
  $('#keyDetails').open = !isDemo() && !(aiCfg && aiCfg.key);
  $('#keyBadge').textContent = aiCfg && aiCfg.key ? '已設定' : (isDemo() ? '需先連線' : '檢查中');
  $('#aiUsageText').textContent = '今日已用 AI：' + getAiCount() + ' 次';
  document.querySelectorAll('[data-fb]').forEach(b => b.classList.toggle('active', b.dataset.fb === LS.get('feedback', 'vibrate')));
  document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('active', b.dataset.speed === LS.get('speed', 'fast')));
  const autoVal = LS.get('voiceAutoSubmit', true) ? '1' : '0';
  document.querySelectorAll('[data-voice-auto]').forEach(b => b.classList.toggle('active', b.dataset.voiceAuto === autoVal));
  document.querySelectorAll('[data-defpay]').forEach(b => b.classList.toggle('active', b.dataset.defpay === defaultPayment()));
  renderCatEditor();
  updateBadge();
  refreshKeyStatus();
  syncCategories();
  syncPrefs();
}

function showKeyStatus(hasKey) {
  const el = $('#keyStatus');
  el.className = 'key-status ' + (hasKey ? 'ok' : 'bad');
  el.textContent = hasKey ? '✅ 已設定（後端已保存金鑰）' : '尚未設定，請貼上金鑰後按「送出金鑰」';
  $('#keyBadge').textContent = hasKey ? '已設定' : '未設定';
  if (!hasKey && !isDemo()) $('#keyDetails').open = true;
}
async function refreshKeyStatus() {
  const el = $('#keyStatus');
  if (isDemo()) { el.className = 'key-status'; el.textContent = '請先完成上方的連線設定'; $('#keyBadge').textContent = '需先連線'; return; }
  el.className = 'key-status'; el.textContent = '檢查中…';
  try { showKeyStatus((await api('ping')).hasKey); }
  catch (e) { el.className = 'key-status bad'; el.textContent = '無法確認：' + e.message; }
}

$('#saveSettings').addEventListener('click', async () => {
  const url = $('#setUrl').value.trim(), token = $('#setToken').value.trim();
  if (url && !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(url)) {
    $('#connStatus').textContent = '⚠️ 網址格式不對，應該是 https://script.google.com/macros/s/…/exec';
    return;
  }
  if (url && !token) { $('#connStatus').textContent = '⚠️ 請填寫通關碼'; return; }
  const prevUrl = settings().url;
  const switched = url !== prevUrl;
  LS.set('settings', { url: url, token: token });
  if (switched) {
    dataCache = {}; LS.set('cache', {});
    aiCfg = null; LS.set('ai', null);
    LS.set('quotaOut', {});
    aiResultCache.clear();
    await loadDB(); // 切換試用／正式資料庫隔離
    if (url && prevUrl) { DB.since = -1; persist(true); }
  }
  $('#connBadge').textContent = isDemo() ? '未連線' : '已連線';
  updateBadge();
  if (!url) {
    $('#connStatus').textContent = '已切換為試用模式';
    renderLocal();
    loadOnline();
    return;
  }
  $('#connStatus').textContent = '測試連線中…';
  try {
    const r = await api('ping');
    showKeyStatus(r.hasKey);
    $('#connStatus').innerHTML = '✅ 連線成功｜日曆：' + esc(r.calendar) +
      (r.sheetUrl ? '<br><a href="' + esc(r.sheetUrl) + '" target="_blank" rel="noopener">開啟備份試算表</a>' : '');
    await syncNow({ loud: true });
    flushPending(); syncCategories(); syncPrefs(); loadOnline(); loadAiConfig();
  } catch (e) {
    $('#connStatus').textContent = '❌ ' + e.message;
  }
});

$('#saveKey').addEventListener('click', async () => {
  const key = $('#setKey').value.trim(), model = $('#setModel').value.trim();
  if (!key && !model) { toast('請填寫金鑰'); return; }
  if (isDemo()) { toast('請先完成上面的連線設定'); return; }
  try {
    const r = await api('setKey', { key: key, model: model });
    $('#setKey').value = '';
    showKeyStatus(r.hasKey);
    toast(r.hasKey ? '✅ 金鑰已保存到你的 Apps Script' : '金鑰未設定');
    loadAiConfig();
  } catch (e) { toast(e.message, 4000); }
});

$('#syncNowBtn').addEventListener('click', async () => {
  if (isDemo()) { toast('請先完成連線設定'); return; }
  if (await syncNow({ loud: true })) toast('✅ 已備份到 Google 試算表');
});
$('#restoreBtn').addEventListener('click', async () => {
  if (isDemo()) { toast('請先完成連線設定'); return; }
  if (!await ask({ title: '從雲端還原', message: '從 Google 試算表把所有記帳和訂閱下載回這支手機。\n手機上還沒備份的資料會先上傳，不會遺失。', ok: '開始還原', icon: 'cloud' })) return;
  if (await syncNow({ full: true, loud: true })) toast('✅ 還原完成，共 ' + DB.expenses.length + ' 筆記帳、' + DB.subs.length + ' 項訂閱、' + DB.loans.length + ' 筆貸款／借出', 3500);
});

document.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => {
  LS.set('speed', b.dataset.speed);
  document.querySelectorAll('[data-speed]').forEach(x => x.classList.toggle('active', x === b));
  toast(b.dataset.speed === 'fast' ? '已切換為快速模式' : '已切換為精準模式');
}));
document.querySelectorAll('[data-voice-auto]').forEach(b => b.addEventListener('click', () => {
  const on = b.dataset.voiceAuto === '1';
  LS.set('voiceAutoSubmit', on);
  document.querySelectorAll('[data-voice-auto]').forEach(x => x.classList.toggle('active', x === b));
  toast(on ? '語音結束後將自動解析' : '語音結束後會先停在輸入框讓你改字');
}));
document.querySelectorAll('[data-fb]').forEach(b => b.addEventListener('click', () => {
  LS.set('feedback', b.dataset.fb);
  document.querySelectorAll('[data-fb]').forEach(x => x.classList.toggle('active', x === b));
  feedback('start'); // 試聽／試震
}));
document.querySelectorAll('[data-defpay]').forEach(b => b.addEventListener('click', () => {
  LS.set('defaultPayment', b.dataset.defpay);
  document.querySelectorAll('[data-defpay]').forEach(x => x.classList.toggle('active', x === b));
  savePrefs();
  toast('預設付款方式已設為「' + b.dataset.defpay + '」');
}));

$('#clearPending').addEventListener('click', async () => {
  if (!LS.get('pending', []).length) { toast('沒有暫存資料'); return; }
  if (!await ask({ title: '清除暫存', message: '尚未送出的行程／待辦會被清除，無法復原。', ok: '清除', danger: true })) return;
  LS.set('pending', []); updateBadge(); toast('已清除');
});
$('#clearLearned').addEventListener('click', async () => {
  const n = Object.keys(LS.get('learned', {})).length;
  if (!n) { toast('目前還沒有分類記憶'); return; }
  if (!await ask({ title: '清除分類記憶', message: '會清除手機記住的 ' + n + ' 筆個人分類習慣，之後會重新學習。', ok: '清除', danger: true })) return;
  LS.set('learned', {}); toast('已清除分類記憶');
});

/* ---------- 分類管理（含調整順序） ---------- */
const catSortMode = { expense: false, income: false };
function renderCatEditor() {
  ['expense', 'income'].forEach(kind => {
    const box = kind === 'expense' ? $('#catsExpense') : $('#catsIncome');
    const btn = document.querySelector('[data-cat-sort="' + kind + '"]');
    const sorting = catSortMode[kind];
    if (btn) btn.textContent = sorting ? '完成' : '調整順序';
    box.className = sorting ? 'cat-sort-list' : 'chips';
    const list = categories[kind];
    if (sorting) {
      box.innerHTML = list.map((c, idx) =>
        '<div class="cat-sort-row"><i style="background:' + catColor(c) + '"></i><span>' + esc(c) + '</span>' +
        '<div class="cat-sort-btns">' +
        '<button type="button" class="sort-btn" data-move-kind="' + kind + '" data-move-idx="' + idx + '" data-move-dir="-1" aria-label="上移"' + (idx === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" class="sort-btn" data-move-kind="' + kind + '" data-move-idx="' + idx + '" data-move-dir="1" aria-label="下移"' + (idx === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
        '</div></div>').join('');
    } else {
      box.innerHTML = list.map(c => '<span class="chip"><i style="background:' + catColor(c) + '"></i>' + esc(c) +
        '<button data-del-cat="' + esc(c) + '" aria-label="刪除' + esc(c) + '">×</button></span>').join('');
    }
  });
}
function applyCategories(next) {
  categories = { expense: next.expense.slice(), income: next.income.slice() };
  LS.set('cats', categories);
  renderCatEditor();
  if (drafts.length) renderDrafts();
}
async function saveCategories(next) {
  if (isDemo()) { applyCategories(next); return true; }
  try { applyCategories(await api('setCategories', { categories: next })); return true; }
  catch (e) { toast(e instanceof NetworkError ? '沒有網路，分類無法儲存' : e.message, 3500); return false; }
}
async function syncCategories() {
  if (isDemo()) return;
  try { const c = await api('categories'); if (JSON.stringify(c) !== JSON.stringify(categories)) applyCategories(c); } catch (e) { /* 離線沿用手機上的分類 */ }
}
let catSaveTimer;
$('#view-settings').addEventListener('click', async e => {
  const sortToggle = e.target.closest('[data-cat-sort]');
  if (sortToggle) {
    const kind = sortToggle.dataset.catSort;
    catSortMode[kind] = !catSortMode[kind];
    renderCatEditor();
    return;
  }
  const move = e.target.closest('[data-move-dir]');
  if (move && !move.disabled) {
    const kind = move.dataset.moveKind, idx = Number(move.dataset.moveIdx), dir = Number(move.dataset.moveDir);
    const target = idx + dir;
    if (target < 0 || target >= categories[kind].length) return;
    const next = { expense: categories.expense.slice(), income: categories.income.slice() };
    const tmp = next[kind][idx]; next[kind][idx] = next[kind][target]; next[kind][target] = tmp;
    applyCategories(next);
    clearTimeout(catSaveTimer);
    catSaveTimer = setTimeout(() => { saveCategories(categories); }, 450);
    return;
  }
  const del = e.target.closest('[data-del-cat]');
  if (del) {
    const name = del.dataset.delCat;
    const kind = categories.expense.indexOf(name) >= 0 ? 'expense' : 'income';
    if (categories[kind].length <= 1) { toast('每種至少要保留一個分類'); return; }
    if (!await ask({ title: '刪除分類', message: '「' + name + '」會從分類清單移除，已經記好的帳不受影響。', ok: '刪除', danger: true })) return;
    const next = { expense: categories.expense.slice(), income: categories.income.slice() };
    next[kind] = next[kind].filter(c => c !== name);
    if (await saveCategories(next)) toast('已刪除「' + name + '」');
    return;
  }
  const add = e.target.closest('[data-add-cat]');
  if (add) {
    const kind = add.dataset.addCat === '收入' ? 'income' : 'expense';
    const input = kind === 'income' ? $('#newIncomeCat') : $('#newExpenseCat');
    const name = input.value.trim();
    if (!name) { toast('請輸入分類名稱'); return; }
    if (categories.expense.indexOf(name) >= 0 || categories.income.indexOf(name) >= 0) { toast('「' + name + '」已經存在'); return; }
    const next = { expense: categories.expense.slice(), income: categories.income.slice() };
    next[kind].push(name);
    if (await saveCategories(next)) { input.value = ''; toast('已新增「' + name + '」'); }
  }
});
['#newExpenseCat', '#newIncomeCat'].forEach(sel => $(sel).addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); $(sel).nextElementSibling.click(); }
}));

/* ================= 橘貓收支報表 ================= */
let repPreset = 'thisMonth';
let repFrom = '', repTo = '';
let repProject = '';
let repTrendBuckets = [];
let repPngBlob = null, repPngUrl = '', repPngName = '';

function reportPresetRange(p) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1, t = today();
  if (p === 'lastMonth') {
    const d = new Date(y, m - 2, 1), ly = d.getFullYear(), lm = d.getMonth() + 1;
    return [ly + '-' + pad(lm) + '-01', ly + '-' + pad(lm) + '-' + pad(daysInMonth(ly, lm))];
  }
  if (p === '7d') return [addDays(t, -6), t];
  if (p === '30d') return [addDays(t, -29), t];
  if (p === 'thisYear') return [y + '-01-01', y + '-12-31'];
  if (p === 'lastYear') return [(y - 1) + '-01-01', (y - 1) + '-12-31'];
  return [y + '-' + pad(m) + '-01', y + '-' + pad(m) + '-' + pad(daysInMonth(y, m))];
}

function buildReportStats(from, to, project) {
  if (from > to) { const tmp = from; from = to; to = tmp; }
  const proj = cleanProject(project);
  const days = Math.max(1, Math.round((new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 864e5) + 1);
  const byProj = list => proj ? list.filter(e => e.project === proj) : list;
  const data = byProj(expensesBetween(from, to));
  const out = data.filter(e => e.kind === '支出'), inc = data.filter(e => e.kind === '收入');
  const sumOut = out.reduce((s, e) => s + e.amount, 0), sumIn = inc.reduce((s, e) => s + e.amount, 0);
  const balance = sumIn - sumOut;
  const saveRate = sumIn > 0 ? Math.round(balance / sumIn * 100) : null;
  const dailyAvg = sumOut / days;

  // 等長前期對比
  const prevFrom = addDays(from, -days), prevTo = addDays(from, -1);
  const prevOut = byProj(expensesBetween(prevFrom, prevTo)).filter(e => e.kind === '支出').reduce((s, e) => s + e.amount, 0);
  const diffOut = sumOut - prevOut;
  const diffPct = prevOut > 0 ? Math.round(diffOut / prevOut * 100) : null;

  // 分類統計
  const byCat = {};
  out.forEach(e => { const c = byCat[e.category] = byCat[e.category] || { n: 0, v: 0 }; c.n++; c.v += e.amount; });
  const cats = Object.keys(byCat).sort((a, b) => byCat[b].v - byCat[a].v)
    .map(c => ({ c, n: byCat[c].n, v: byCat[c].v, p: sumOut > 0 ? byCat[c].v / sumOut : 0 }));

  // 付款方式統計
  const byPay = {};
  out.forEach(e => { const p = e.payment || '現金'; (byPay[p] = byPay[p] || { n: 0, v: 0 }).n++; byPay[p].v += e.amount; });
  const pays = Object.keys(byPay).sort((a, b) => byPay[b].v - byPay[a].v)
    .map(p => ({ p, n: byPay[p].n, v: byPay[p].v, pct: sumOut > 0 ? byPay[p].v / sumOut : 0 }));

  // Top 5 最大筆支出
  const top5 = out.slice().sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date)).slice(0, 5);

  // 走勢分桶（<=31 天按日、<=92 天按週、>92 天按月）
  const buckets = [];
  let unit = '每日';
  if (days <= 31) {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const v = out.filter(e => e.date === d).reduce((s, e) => s + e.amount, 0);
      buckets.push({ key: d, label: String(Number(d.slice(8))), title: dayLabel(d), v });
    }
  } else if (days <= 92) {
    unit = '每週';
    let cur = from;
    while (cur <= to) {
      const end = addDays(cur, 6) < to ? addDays(cur, 6) : to;
      const v = out.filter(e => e.date >= cur && e.date <= end).reduce((s, e) => s + e.amount, 0);
      buckets.push({ key: cur, label: Number(cur.slice(5, 7)) + '/' + Number(cur.slice(8)), title: cur.slice(5) + '～' + end.slice(5), v });
      cur = addDays(end, 1);
    }
  } else {
    unit = '每月';
    let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
    const endYm = to.slice(0, 7);
    for (let i = 0; i < 60; i++) {
      const k = y + '-' + pad(m);
      if (k > endYm) break;
      const v = out.filter(e => e.date.slice(0, 7) === k).reduce((s, e) => s + e.amount, 0);
      buckets.push({ key: k, label: (m === 1 ? y.toString().slice(2) + '/' : '') + m + '月', title: y + '年' + m + '月', v });
      if (++m > 12) { m = 1; y++; }
    }
  }

  let mood = 'happy', comment = '收支紀錄整齊清楚，這段期間平均每天花 ' + money(dailyAvg) + '，繼續保持！';
  if (!data.length) { mood = 'sleep'; comment = '這段期間還沒有記帳紀錄，兩隻橘貓先睡個午覺～'; }
  else if (balance < 0 && sumIn > 0) { mood = 'sweat'; comment = '喵嗚！支出比收入多了 ' + money(-balance) + '，接下來一起稍微省一點喔～'; }
  else if (saveRate != null && saveRate >= 30) { mood = 'happy'; comment = '超棒的！這段期間存下了 ' + saveRate + '%，橘貓給你大大的讚！'; }

  return { from, to, project: proj, days, data, out, inc, sumOut, sumIn, balance, saveRate, dailyAvg, prevOut, diffOut, diffPct, cats, pays, top5, buckets, unit, mood, comment };
}

function renderReport() {
  if (!repFrom || !repTo) { const r = reportPresetRange(repPreset); repFrom = r[0]; repTo = r[1]; }
  $('#repFrom').value = repFrom;
  $('#repTo').value = repTo;
  const projs = allProjects();
  if (repProject && projs.indexOf(repProject) < 0) repProject = '';
  const sel = $('#repProject');
  if (sel) {
    sel.innerHTML = '<option value="">全部記帳</option>' + projs.map(p => '<option value="' + esc(p) + '"' + (p === repProject ? ' selected' : '') + '>#' + esc(p) + '</option>').join('');
    sel.value = repProject;
  }
  document.querySelectorAll('#repPresets button').forEach(b => b.classList.toggle('active', b.dataset.preset === repPreset));

  const s = buildReportStats(repFrom, repTo, repProject);
  repTrendBuckets = s.buckets;
  const body = $('#reportBody');

  if (!s.data.length) {
    body.innerHTML = emptyHtml('div', s.from + ' ～ ' + s.to + (s.project ? '（#' + esc(s.project) + '）' : '') + '<br>這段期間還沒有記帳紀錄');
    return;
  }

  const diffHtml = s.diffPct == null
    ? '<span class="rep-diff flat">前期無支出紀錄</span>'
    : '<span class="rep-diff ' + (s.diffOut > 0 ? 'up' : 'down') + '">' +
      (s.diffOut > 0 ? '較前期 +' + s.diffPct + '%（多花 ' + money(s.diffOut) + '）'
        : s.diffOut < 0 ? '較前期 ' + s.diffPct + '%（少花 ' + money(-s.diffOut) + '）'
        : '與前期持平') + '</span>';

  // 走勢圖 SVG
  const maxV = Math.max(1, ...s.buckets.map(b => b.v));
  const avgV = s.buckets.length ? s.sumOut / s.buckets.length : 0;
  const W = 320, H = 136, gap = s.buckets.length > 18 ? 2 : 6, bw = (W - gap * (s.buckets.length - 1)) / Math.max(1, s.buckets.length);
  const step = s.buckets.length > 20 ? 5 : s.buckets.length > 10 ? 2 : 1;
  let barSvg = '<svg class="bars" viewBox="0 0 ' + W + ' ' + H + '">';
  s.buckets.forEach((b, k) => {
    const h = b.v ? Math.max(b.v / maxV * H, 4) : 0, x = k * (bw + gap);
    barSvg += '<rect data-rep-bar="' + k + '" x="' + x.toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="' + Math.min(3, bw / 2).toFixed(1) + '"' + (b.v === maxV && b.v > 0 ? ' class="now"' : '') + '/>';
    barSvg += '<rect data-rep-bar="' + k + '" x="' + x.toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '" class="bar-hit"/>';
  });
  const ay = H - avgV / maxV * H;
  barSvg += '<line x1="0" x2="' + W + '" y1="' + ay.toFixed(1) + '" y2="' + ay.toFixed(1) + '" class="avg"/></svg>';
  const barLabels = '<div class="bar-labels">' + s.buckets.map((b, k) =>
    '<span>' + (k % step === 0 || k === s.buckets.length - 1 ? esc(b.label) : '') + '</span>'
  ).join('') + '</div>';

  body.innerHTML =
    '<div class="hero cat-house rep-hero">' +
      '<svg class="cat-ears-svg" viewBox="0 0 116 30" aria-hidden="true">' +
        '<path d="M8 30 L21 4 Q23 1 26 4 L46 30 Z" fill="#dc863e" stroke="#433126" stroke-width="2.6" stroke-linejoin="round"/>' +
        '<path d="M16 28 L23 11 L36 28 Z" fill="#f3b7a8"/>' +
        '<path d="M16 14 L23 17 M13 20 L20 22" stroke="#b55d24" stroke-width="2" stroke-linecap="round"/>' +
        '<path d="M70 30 L90 4 Q93 1 95 4 L108 30 Z" fill="#dc863e" stroke="#433126" stroke-width="2.6" stroke-linejoin="round"/>' +
        '<path d="M80 28 L93 11 L100 28 Z" fill="#f3b7a8"/>' +
        '<path d="M100 14 L93 17 M103 20 L96 22" stroke="#b55d24" stroke-width="2" stroke-linecap="round"/>' +
      '</svg>' +
      '<div class="cat-window"><img src="' + (CAT_MOODS[s.mood] || CAT_MOODS.happy) + '" class="hero-mascot" alt=""></div>' +
      '<div class="hero-label">' + (s.project ? '#' + esc(s.project) + '・' : '') + esc(s.from.replace(/-/g, '/')) + ' – ' + esc(s.to.replace(/-/g, '/')) + '（' + s.days + ' 天）</div>' +
      '<div class="hero-amount">' + money(s.sumOut) + '</div>' +
      diffHtml +
      '<div class="rep-kpi-grid">' +
        '<div><span>總收入</span><b class="rep-in">' + money(s.sumIn) + '</b></div>' +
        '<div><span>淨結餘</span><b>' + money(s.balance) + '</b></div>' +
        '<div><span>日均支出</span><b>' + money(s.dailyAvg) + '</b></div>' +
        '<div><span>' + (s.saveRate != null ? '儲蓄率' : '總筆數') + '</span><b>' + (s.saveRate != null ? s.saveRate + '%' : s.data.length + ' 筆') + '</b></div>' +
      '</div>' +
    '</div>' +

    '<div class="panel rep-comment-card">' +
      '<div class="rep-comment-art">' + mascotSvg(s.mood) + '</div>' +
      '<div><div class="cat-banner-title">橘貓財務小評</div><p class="hint" style="margin:2px 0 0">' + esc(s.comment) + '</p></div>' +
    '</div>' +

    (s.cats.length ? (
      '<div class="section-head"><h2>支出分類佔比</h2><span class="sub">' + s.out.length + ' 筆支出</span></div>' +
      '<div class="panel cat-panel"><div class="donut-wrap"><svg id="repDonut" viewBox="0 0 120 120"></svg>' +
        '<div class="donut-center"><span>總支出</span><b>' + money(s.sumOut) + '</b></div></div></div>' +
      '<div class="rank-list">' + s.cats.map(x =>
        '<div class="rank">' + catIco(x.c) +
        '<div class="main"><div class="rank-top"><span class="t">' + esc(x.c) + '</span><span class="sub">' + x.n + ' 筆</span>' +
        '<b>' + money(x.v) + '</b></div>' +
        '<div class="rank-bar"><i style="width:' + Math.max(x.p * 100, 2).toFixed(1) + '%;background:' + catColor(x.c) + '"></i><span>' + (x.p * 100).toFixed(1) + '%</span></div></div></div>'
      ).join('') + '</div>'
    ) : '') +

    (s.sumOut > 0 ? (
      '<div class="panel trend-panel"><div class="trend-head"><h2>' + s.unit + '支出走勢</h2><span class="sub">虛線平均 ' + money(avgV) + '</span></div>' +
      '<div id="repTrendPicked" class="trend-picked">點擊柱狀圖查看單期金額</div>' +
      barSvg + barLabels + '</div>'
    ) : '') +

    (s.pays.length ? (
      '<div class="section-head"><h2>付款方式分析</h2><span class="sub">支出合計</span></div>' +
      '<div class="panel pay-summary">' + s.pays.map(p =>
        '<div class="pay-row"><span class="t">' + esc(p.p) + '</span><span class="sub">' + p.n + ' 筆 · ' + (p.pct * 100).toFixed(0) + '%</span><b>' + money(p.v) + '</b></div>'
      ).join('') + '</div>'
    ) : '') +

    (s.top5.length ? (
      '<div class="section-head"><h2>最高支出 Top ' + s.top5.length + '</h2><span class="sub">點項目可編輯</span></div>' +
      '<div class="day-card">' + s.top5.map((e, idx) =>
        '<div class="tx" data-edit="' + esc(e.id) + '">' + brandIco(e.note, e.category) +
        '<div class="main"><div class="t"><span class="rep-rank-num">' + (idx + 1) + '</span>' + esc(e.note || e.category) + '</div>' +
        '<div class="sub">' + esc(e.date.replace(/-/g, '/')) + ' · ' + esc(e.category) + ' · ' + esc(e.payment) + '</div></div>' +
        '<span class="amt-out">-' + money(e.amount) + '</span></div>'
      ).join('') + '</div>'
    ) : '');

  if (s.cats.length) {
    const R = 48, C = 2 * Math.PI * R;
    let off = 0, html = '<circle cx="60" cy="60" r="' + R + '" stroke="#efe9e1" stroke-width="14"/>';
    s.cats.forEach(p => {
      const len = p.v / s.sumOut * C;
      html += '<circle cx="60" cy="60" r="' + R + '" stroke="' + catColor(p.c) + '" stroke-width="14" ' +
        'stroke-dasharray="' + Math.max(len - 1.5, 0.5).toFixed(2) + ' ' + C.toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"/>';
      off += len;
    });
    const dn = $('#repDonut');
    if (dn) dn.innerHTML = html;
  }
}

/* ---------- 繪製高畫質「橘貓收支報表」PNG 圖片 ---------- */
function loadImgSafe(src) {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawPaw(ctx, x, y, sc, alpha) {
  ctx.save(); ctx.translate(x, y); ctx.scale(sc, sc);
  ctx.fillStyle = 'rgba(201,111,59,' + alpha + ')';
  [[-12, -10, 4.2], [-4, -16, 4.4], [5, -16, 4.4], [13, -10, 4.2]].forEach(([cx, cy, rad]) => {
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill();
  });
  ctx.beginPath(); ctx.ellipse(0, 2, 10, 8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

async function exportReportImage() {
  const s = buildReportStats(repFrom, repTo, repProject);
  if (!s.data.length) { toast('這段期間沒有記帳資料可匯出'); return; }
  const btn = $('#repExportImg');
  btn.disabled = true; btn.textContent = '繪製報表中…';
  try {
    const showCats = s.cats.slice(0, 7);
    const showTop = s.top5.slice(0, 5);
    const heroImg = await loadImgSafe(CAT_MOODS[s.mood] || CAT_MOODS.happy);
    const sleepImg = await loadImgSafe(CAT_MOODS.sleep);
    const catImgs = {};
    await Promise.all(showCats.map(async x => { catImgs[x.c] = await loadImgSafe(catPhoto(x.c)); }));

    const W = 900, padX = 48;
    const catSectionH = showCats.length ? (310 + showCats.length * 64 + 28) : 0;
    const trendSectionH = s.sumOut > 0 ? 290 : 0;
    const paySectionH = s.pays.length ? (90 + s.pays.length * 46) : 0;
    const topSectionH = showTop.length ? (86 + showTop.length * 62) : 0;
    const H = 430 + catSectionH + trendSectionH + paySectionH + topSectionH + 150;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const FONT = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';

    // 1. 暖奶油紙底 + 貓腳印點綴
    ctx.fillStyle = '#f6efe6';
    ctx.fillRect(0, 0, W, H);
    for (let gy = 70; gy < H; gy += 210) {
      drawPaw(ctx, 56, gy, 1.3, 0.08);
      drawPaw(ctx, W - 56, gy + 95, 1.2, 0.08);
    }

    // 2. 暖木貓屋主卡（含橘貓尖耳 + 雙貓拱窗）
    let y = 58;
    const cardW = W - padX * 2;
    // 橘貓尖耳
    const drawEar = (ox, flip) => {
      ctx.save(); ctx.translate(ox, y);
      if (flip) ctx.scale(-1, 1);
      ctx.beginPath(); ctx.moveTo(0, 6); ctx.lineTo(18, -32); ctx.lineTo(48, 6); ctx.closePath();
      ctx.fillStyle = '#dc863e'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = '#433126'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(11, 3); ctx.lineTo(20, -20); ctx.lineTo(36, 3); ctx.closePath();
      ctx.fillStyle = '#f3b7a8'; ctx.fill();
      ctx.restore();
    };
    drawEar(padX + 34, false);
    drawEar(padX + 152, true);

    const heroH = 326;
    const grad = ctx.createLinearGradient(padX, y, padX + cardW, y + heroH);
    grad.addColorStop(0, '#4b372b'); grad.addColorStop(1, '#3a2a20');
    rr(ctx, padX, y, cardW, heroH, 32);
    ctx.fillStyle = grad; ctx.fill();

    // 拱窗雙貓
    if (heroImg) {
      const wx = padX + cardW - 178, wy = y + 26, ws = 148;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(wx, wy + ws - 24);
      ctx.lineTo(wx, wy + 74);
      ctx.arc(wx + ws / 2, wy + 74, ws / 2, Math.PI, 0);
      ctx.lineTo(wx + ws, wy + ws - 24);
      ctx.arcTo(wx + ws, wy + ws, wx + ws - 24, wy + ws, 24);
      ctx.lineTo(wx + 24, wy + ws);
      ctx.arcTo(wx, wy + ws, wx, wy + ws - 24, 24);
      ctx.closePath();
      ctx.fillStyle = '#faf6f0'; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.drawImage(heroImg, wx, wy, ws, ws);
      ctx.restore();
      ctx.lineWidth = 4; ctx.strokeStyle = '#e6cdb6'; ctx.stroke();
      ctx.restore();
    }

    // 標題與日期區間
    ctx.fillStyle = '#e6cdb6'; ctx.font = '600 22px ' + FONT;
    ctx.fillText('橘貓收支報表' + (s.project ? '・#' + s.project : ''), padX + 36, y + 54);
    ctx.fillStyle = '#c9b7a6'; ctx.font = '500 20px ' + FONT;
    ctx.fillText(s.from.replace(/-/g, '/') + ' – ' + s.to.replace(/-/g, '/') + '（共 ' + s.days + ' 天）', padX + 36, y + 88);

    // 總支出大數字
    ctx.fillStyle = '#fff'; ctx.font = '700 62px ' + FONT;
    ctx.fillText(money(s.sumOut), padX + 36, y + 162);

    // 較前期對比
    if (s.diffPct != null) {
      const dt = s.diffOut > 0 ? '較前期 +' + s.diffPct + '%（多花 ' + money(s.diffOut) + '）'
        : s.diffOut < 0 ? '較前期 ' + s.diffPct + '%（少花 ' + money(-s.diffOut) + '）' : '與前期持平';
      ctx.fillStyle = s.diffOut > 0 ? '#f0a690' : '#a8cf97';
      ctx.font = '600 20px ' + FONT;
      ctx.fillText(dt, padX + 36, y + 198);
    }

    // 四格 KPI
    const kpis = [
      ['總收入', money(s.sumIn), '#a8cf97'],
      ['淨結餘', money(s.balance), '#fff'],
      ['日均支出', money(s.dailyAvg), '#f5d4b8'],
      [s.saveRate != null ? '儲蓄率' : '總筆數', s.saveRate != null ? s.saveRate + '%' : s.data.length + ' 筆', '#fff']
    ];
    const kw = (cardW - 72 - 36) / 4;
    kpis.forEach(([lbl, val, col], i) => {
      const kx = padX + 36 + i * (kw + 12), ky = y + 224;
      rr(ctx, kx, ky, kw, 76, 16);
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
      ctx.fillStyle = '#c9b7a6'; ctx.font = '500 17px ' + FONT;
      ctx.fillText(lbl, kx + 16, ky + 28);
      ctx.fillStyle = col; ctx.font = '700 24px ' + FONT;
      ctx.fillText(val, kx + 16, ky + 60);
    });
    y += heroH + 28;

    // 3. 支出分類圓環圖 + 貓咪分類排行
    if (showCats.length) {
      const ch = 280 + showCats.length * 64 + 24;
      rr(ctx, padX, y, cardW, ch, 28);
      ctx.fillStyle = '#faf6f0'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(112,78,52,0.12)'; ctx.stroke();

      ctx.fillStyle = '#34261d'; ctx.font = '700 26px ' + FONT;
      ctx.fillText('支出分類佔比', padX + 32, y + 48);
      ctx.fillStyle = '#7c6b5d'; ctx.font = '500 20px ' + FONT;
      ctx.textAlign = 'right';
      ctx.fillText(s.out.length + ' 筆支出', padX + cardW - 32, y + 48);
      ctx.textAlign = 'left';

      // Donut
      const cx = W / 2, cy = y + 164, R = 82;
      ctx.lineWidth = 26;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.strokeStyle = '#efe7dc'; ctx.stroke();
      let ang = -Math.PI / 2;
      s.cats.forEach(p => {
        const sweep = (p.v / s.sumOut) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(cx, cy, R, ang, ang + Math.max(sweep - 0.03, 0.02));
        ctx.strokeStyle = catColor(p.c); ctx.stroke();
        ang += sweep;
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = '#7c6b5d'; ctx.font = '500 18px ' + FONT; ctx.fillText('總支出', cx, cy - 6);
      ctx.fillStyle = '#34261d'; ctx.font = '700 26px ' + FONT; ctx.fillText(money(s.sumOut), cx, cy + 26);
      ctx.textAlign = 'left';

      // 分類排行（帶暖水彩貓咪圓圖）
      let ry = y + 282;
      showCats.forEach(x => {
        const ix = padX + 32, iy = ry;
        if (catImgs[x.c]) {
          ctx.save();
          ctx.beginPath(); ctx.arc(ix + 24, iy + 24, 24, 0, Math.PI * 2); ctx.clip();
          ctx.drawImage(catImgs[x.c], ix, iy, 48, 48);
          ctx.restore();
          ctx.beginPath(); ctx.arc(ix + 24, iy + 24, 24, 0, Math.PI * 2);
          ctx.lineWidth = 2; ctx.strokeStyle = '#e6dfd4'; ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(ix + 24, iy + 24, 24, 0, Math.PI * 2);
          ctx.fillStyle = catColor(x.c); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = '700 20px ' + FONT; ctx.textAlign = 'center';
          ctx.fillText(x.c.slice(0, 1), ix + 24, iy + 31); ctx.textAlign = 'left';
        }
        const tx = ix + 64, barW = cardW - 128;
        ctx.fillStyle = '#34261d'; ctx.font = '700 22px ' + FONT;
        ctx.fillText(x.c + '（' + x.n + ' 筆）', tx, iy + 22);
        ctx.textAlign = 'right';
        ctx.fillText(money(x.v) + '  ' + (x.p * 100).toFixed(1) + '%', padX + cardW - 32, iy + 22);
        ctx.textAlign = 'left';
        rr(ctx, tx, iy + 34, barW, 10, 5); ctx.fillStyle = '#ede5da'; ctx.fill();
        rr(ctx, tx, iy + 34, Math.max(barW * x.p, 10), 10, 5); ctx.fillStyle = catColor(x.c); ctx.fill();
        ry += 64;
      });
      y += ch + 24;
    }

    // 4. 走勢長條圖
    if (s.sumOut > 0) {
      const th = 266;
      rr(ctx, padX, y, cardW, th, 28);
      ctx.fillStyle = '#faf6f0'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(112,78,52,0.12)'; ctx.stroke();
      const maxV = Math.max(1, ...s.buckets.map(b => b.v));
      const avgV = s.sumOut / Math.max(1, s.buckets.length);
      ctx.fillStyle = '#34261d'; ctx.font = '700 26px ' + FONT;
      ctx.fillText(s.unit + '支出走勢', padX + 32, y + 48);
      ctx.fillStyle = '#7c6b5d'; ctx.font = '500 19px ' + FONT; ctx.textAlign = 'right';
      ctx.fillText('平均 ' + money(avgV) + '｜最高 ' + money(maxV), padX + cardW - 32, y + 48);
      ctx.textAlign = 'left';

      const bx0 = padX + 34, by0 = y + 76, bwAll = cardW - 68, bhAll = 142;
      const gap = s.buckets.length > 18 ? 4 : 10;
      const bw = (bwAll - gap * (s.buckets.length - 1)) / Math.max(1, s.buckets.length);
      const step = s.buckets.length > 20 ? 5 : s.buckets.length > 10 ? 2 : 1;
      s.buckets.forEach((b, k) => {
        const bh = b.v ? Math.max(b.v / maxV * bhAll, 6) : 0;
        const bx = bx0 + k * (bw + gap);
        if (bh > 0) {
          rr(ctx, bx, by0 + bhAll - bh, bw, bh, Math.min(6, bw / 2));
          ctx.fillStyle = b.v === maxV ? '#c96f3b' : '#dfbe9f'; ctx.fill();
        }
        if (k % step === 0 || k === s.buckets.length - 1) {
          ctx.fillStyle = '#7c6b5d'; ctx.font = '500 16px ' + FONT; ctx.textAlign = 'center';
          ctx.fillText(b.label, bx + bw / 2, by0 + bhAll + 26);
        }
      });
      ctx.textAlign = 'left';
      const ay = by0 + bhAll - avgV / maxV * bhAll;
      ctx.save(); ctx.setLineDash([8, 6]); ctx.strokeStyle = 'rgba(67,49,38,0.45)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(bx0, ay); ctx.lineTo(bx0 + bwAll, ay); ctx.stroke(); ctx.restore();
      y += th + 24;
    }

    // 5. 付款方式
    if (s.pays.length) {
      const ph = 68 + s.pays.length * 44;
      rr(ctx, padX, y, cardW, ph, 24);
      ctx.fillStyle = '#faf6f0'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(112,78,52,0.12)'; ctx.stroke();
      ctx.fillStyle = '#34261d'; ctx.font = '700 24px ' + FONT;
      ctx.fillText('付款方式分析', padX + 32, y + 44);
      let py = y + 84;
      s.pays.forEach(p => {
        ctx.fillStyle = '#47372c'; ctx.font = '600 21px ' + FONT;
        ctx.fillText(p.p + '（' + p.n + ' 筆 · ' + (p.pct * 100).toFixed(0) + '%）', padX + 32, py);
        ctx.textAlign = 'right'; ctx.fillStyle = '#34261d'; ctx.font = '700 22px ' + FONT;
        ctx.fillText(money(p.v), padX + cardW - 32, py);
        ctx.textAlign = 'left';
        py += 44;
      });
      y += ph + 24;
    }

    // 6. 最高支出 Top 5
    if (showTop.length) {
      const th2 = 66 + showTop.length * 58;
      rr(ctx, padX, y, cardW, th2, 24);
      ctx.fillStyle = '#faf6f0'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(112,78,52,0.12)'; ctx.stroke();
      ctx.fillStyle = '#34261d'; ctx.font = '700 24px ' + FONT;
      ctx.fillText('最高支出 Top ' + showTop.length, padX + 32, y + 44);
      let ty = y + 86;
      showTop.forEach((e, idx) => {
        ctx.fillStyle = '#c96f3b'; ctx.font = '700 20px ' + FONT;
        ctx.fillText((idx + 1) + '.', padX + 32, ty);
        ctx.fillStyle = '#34261d'; ctx.font = '600 21px ' + FONT;
        ctx.fillText((e.note || e.category).slice(0, 18), padX + 64, ty);
        ctx.fillStyle = '#7c6b5d'; ctx.font = '500 16px ' + FONT;
        ctx.fillText(e.date.replace(/-/g, '/') + ' · ' + e.category + ' · ' + e.payment, padX + 64, ty + 23);
        ctx.textAlign = 'right'; ctx.fillStyle = '#34261d'; ctx.font = '700 22px ' + FONT;
        ctx.fillText('-' + money(e.amount), padX + cardW - 32, ty + 6);
        ctx.textAlign = 'left';
        ty += 58;
      });
      y += th2 + 28;
    }

    // 7. 可愛貓咪頁尾
    if (sleepImg) {
      ctx.save();
      rr(ctx, W / 2 - 42, y, 84, 84, 20); ctx.clip();
      ctx.drawImage(sleepImg, W / 2 - 42, y, 84, 84);
      ctx.restore();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#7c6b5d'; ctx.font = '600 18px ' + FONT;
    ctx.fillText('語音記事・橘貓樂園  ｜  產生於 ' + today().replace(/-/g, '/'), W / 2, y + 114);

    const blob = await new Promise(resolve => cv.toBlob(resolve, 'image/png'));
    if (repPngUrl) URL.revokeObjectURL(repPngUrl);
    repPngBlob = blob;
    repPngUrl = URL.createObjectURL(blob);
    repPngName = '橘貓收支報表' + (s.project ? '_' + s.project : '') + '_' + s.from + '_' + s.to + '.png';
    $('#repPrevImg').src = repPngUrl;
    $('#reportPreview').hidden = false;
    document.body.classList.add('sheet-open');
    armBack();
  } catch (e) {
    toast('產生報表圖片失敗：' + e.message, 3500);
  } finally {
    btn.disabled = false; btn.textContent = '📸 輸出報表圖片';
  }
}

function closeReportPreview() {
  $('#reportPreview').hidden = true;
  document.body.classList.remove('sheet-open');
}
function downloadReportPng() {
  if (!repPngUrl) return;
  const a = document.createElement('a');
  a.href = repPngUrl; a.download = repPngName || '橘貓收支報表.png';
  document.body.appendChild(a); a.click(); a.remove();
  toast('✅ 已開始下載報表圖片');
}
async function shareReportPng() {
  if (!repPngBlob) return;
  try {
    const file = new File([repPngBlob], repPngName || '橘貓收支報表.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: '橘貓收支報表' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  downloadReportPng();
}

$('#repPresets').addEventListener('click', e => {
  const b = e.target.closest('[data-preset]');
  if (!b) return;
  repPreset = b.dataset.preset;
  const r = reportPresetRange(repPreset);
  repFrom = r[0]; repTo = r[1];
  renderReport();
});
['#repFrom', '#repTo'].forEach(sel => $(sel).addEventListener('change', () => {
  repPreset = '';
  repFrom = $('#repFrom').value || today();
  repTo = $('#repTo').value || repFrom;
  renderReport();
}));
$('#repProject').addEventListener('change', () => {
  repProject = $('#repProject').value;
  renderReport();
});
$('#reportBody').addEventListener('click', e => {
  const bar = e.target.closest('[data-rep-bar]');
  if (bar) {
    const idx = Number(bar.dataset.repBar), b = repTrendBuckets[idx];
    if (b) {
      $('#reportBody').querySelectorAll('rect.picked').forEach(el => el.classList.remove('picked'));
      const vis = $('#reportBody').querySelector('rect[data-rep-bar="' + idx + '"]:not(.bar-hit)');
      if (vis) vis.classList.add('picked');
      const pk = $('#repTrendPicked');
      if (pk) pk.innerHTML = '<b>' + esc(b.title) + '</b>：' + money(b.v);
    }
    return;
  }
  const row = e.target.closest('[data-edit]');
  if (row) openSheet(row.dataset.edit);
});
$('#repExportImg').addEventListener('click', exportReportImage);
$('#repPrevClose').addEventListener('click', closeReportPreview);
$('#reportPreview').addEventListener('click', e => { if (e.target.id === 'reportPreview') closeReportPreview(); });
$('#repPrevSave').addEventListener('click', shareReportPng);
$('#repPrevShare').addEventListener('click', shareReportPng);
$('#repPrevDown').addEventListener('click', downloadReportPng);
$('#repCopyText').addEventListener('click', async () => {
  const s = buildReportStats(repFrom, repTo, repProject);
  if (!s.data.length) { toast('這段期間沒有記帳資料'); return; }
  const lines = [
    '🐱 橘貓收支報表' + (s.project ? '・#' + s.project : '') + '（' + s.from + ' ～ ' + s.to + '，共 ' + s.days + ' 天）',
    '總支出：' + money(s.sumOut) + '｜總收入：' + money(s.sumIn) + '｜淨結餘：' + money(s.balance),
    '日均支出：' + money(s.dailyAvg) + (s.saveRate != null ? '｜儲蓄率：' + s.saveRate + '%' : ''),
    '',
    '【支出分類】',
    ...s.cats.map(x => '・' + x.c + '：' + money(x.v) + '（' + (x.p * 100).toFixed(1) + '%，' + x.n + ' 筆）'),
    '',
    '【最高支出 Top ' + s.top5.length + '】',
    ...s.top5.map((e, i) => (i + 1) + '. ' + e.date + ' ' + (e.note || e.category) + ' ' + money(e.amount))
  ].join('\n');
  try { await navigator.clipboard.writeText(lines); toast('✅ 已複製報表摘要'); }
  catch (e) { toast('無法存取剪貼簿，請改用輸出圖片', 3000); }
});
$('#repExportCsv').addEventListener('click', () => {
  const s = buildReportStats(repFrom, repTo, repProject);
  if (!s.data.length) { toast('這段期間沒有記帳資料'); return; }
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['日期', '類型', '金額', '分類', '付款方式', '專案', '說明']].concat(
    s.data.map(e => [e.date, e.kind, e.amount, e.category, e.payment, e.project || '', e.note || ''])
  );
  const csv = '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = '橘貓收支報表' + (s.project ? '_' + s.project : '') + '_' + s.from + '_' + s.to + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('✅ 已匯出 CSV');
});

/* ================= 啟動 ================= */
function renderLocal() {
  renderHome();
  if (currentView === 'ledger') renderLedger();
  if (currentView === 'subs') renderSubs();
  if (currentView === 'projects') renderProjects();
  if (currentView === 'transfers') renderTransfers();
  if (currentView === 'report') renderReport();
  if (currentView === 'loans') renderLoans();
  renderProjectsSummary();
  renderTransfersSummary();
  renderLoansSummary();
  updateBadge();
}
function loadOnline() {
  loadHomeOnline();
  if (currentView === 'notes') { if (noteSeg === 'cal') loadCalendar(); else loadTodos(); }
}

document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => showView(b.dataset.goto)));
$('#todaySpentBtn').addEventListener('click', () => {
  ledgerPeriod = 'day'; ledgerDate = new Date(); ledgerTab = 'list'; ledgerCat = null;
  showView('ledger');
});
$('#badge').addEventListener('click', () => {
  if (isDemo()) { showView('settings'); return; }
  syncNow({ loud: true });
  flushPending();
});
$('#micBtn').addEventListener('click', toggleMic);
const heroMascot = $('#heroMascot');
if (heroMascot) heroMascot.addEventListener('click', cheerHero);
$('#micCancelBtn').addEventListener('click', cancelMic);
$('#sendBtn').addEventListener('click', () => submitInput({ text: $('#textInput').value.trim() }));
$('#textInput').addEventListener('focus', warmBackend);
window.addEventListener('online', () => { syncNow(); flushPending(); });
window.addEventListener('pagehide', () => persist(true));
let lastVisibleSync = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    persist(true);
    if (vaultUnlocked) { vaultUnlocked = false; if (currentView === 'loans') showView('home'); }
    return;
  }
  warmBackend();
  generateSubCharges();
  renderLocal();
  if (Date.now() - lastVisibleSync > 60000) { lastVisibleSync = Date.now(); syncNow(); loadOnline(); }
});

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');

// 鎖定整站防雙指縮放與連點放大
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('touchstart', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

/* ================= 返回手勢（螢幕邊緣滑動／返回鍵 → 回上一層） =================
 * 層級：跳出框 → 語音輸入 → 底部面板 → 訂閱編輯 → 訂閱頁回記帳 → 其他分頁回首頁
 *      → 首頁未存的確認卡片（先問）→ 首頁再滑一次才離開 App */
let backArmed = false, exitTimer = null;
function armBack() {
  if (backArmed) return;
  try { history.pushState({ vnBack: 1 }, ''); backArmed = true; } catch (e) { /* 不支援就算了 */ }
}
/* ===== 漢堡選單（私人項目藏在這裡） ===== */
function openMenu() { $('#sideMenu').hidden = false; $('#menuScrim').hidden = false; }
function closeMenu() { $('#sideMenu').hidden = true; $('#menuScrim').hidden = true; }
$('#menuBtn').addEventListener('click', () => { $('#sideMenu').hidden ? openMenu() : closeMenu(); });
$('#menuScrim').addEventListener('click', closeMenu);
document.querySelectorAll('[data-menu]').forEach(b => b.addEventListener('click', () => { closeMenu(); showView(b.dataset.menu); }));
$('#loansBack').addEventListener('click', () => showView(loansFrom || 'settings'));
$('#reportBack').addEventListener('click', () => showView(reportFrom || 'home'));

function goBack() {
  const dlg = [...document.querySelectorAll('.dialog:not(.closing)')].pop();
  if (dlg && dlg._cancel) { dlg._cancel(); return true; }
  if (sr || rec) { cancelMic(); return true; }
  if (!$('#receiptModal').hidden) { closeReceiptModal(); return true; }
  if (!$('#sheet').hidden) { closeSheet(); return true; }
  if (!$('#transferSheet').hidden) { closeTransferSheet(); return true; }
  if (!$('#eventSheet').hidden) { closeEventSheet(); return true; }
  if (!$('#todoSheet').hidden) { closeTodoSheet(); return true; }
  if (!$('#repaySheet').hidden) { closeRepaySheet(); return true; }
  if (!$('#loanSheet').hidden) { closeLoanSheet(); return true; }
  if (!$('#reportPreview').hidden) { closeReportPreview(); return true; }
  if (!$('#sideMenu').hidden) { closeMenu(); return true; }
  if (currentView === 'loans') { showView(loansFrom || 'settings'); return true; }
  if (currentView === 'report') { showView(reportFrom || 'home'); return true; }
  if (currentView === 'subs') {
    if (subEditing) { subEditing = null; renderSubs(); } else showView('ledger');
    return true;
  }
  if (currentView === 'projects') {
    if (activeProject) { activeProject = null; renderProjects(); } else showView(projectsFrom || 'home');
    return true;
  }
  if (currentView === 'transfers') { showView('ledger'); return true; }
  if (currentView !== 'home') { showView('home'); return true; }
  if (drafts.length || unknownParts.length) {
    const n = drafts.length;
    ask({ title: '放棄這些內容？', message: n ? '還有 ' + n + ' 筆沒有儲存，放棄後就不會記錄。' : '剛剛說的內容還沒處理。', ok: '放棄', cancel: '繼續編輯', danger: true })
      .then(yes => { if (yes) { drafts = []; unknownParts = []; heardText = ''; renderDrafts(); } });
    return true;
  }
  return false;
}
window.addEventListener('popstate', () => {
  backArmed = false;
  clearTimeout(exitTimer);
  if (goBack()) { armBack(); return; }
  toast('再滑一次就會離開 App', 2000);
  exitTimer = setTimeout(armBack, 2000); // 兩秒內再滑一次才真的離開
});
// 使用者一碰畫面就補上返回點（Chrome 規定要有互動才算數）
['pointerdown', 'keydown'].forEach(t => document.addEventListener(t, armBack, { capture: true, passive: true }));

(async function start() {
  document.querySelectorAll('.app-version').forEach(el => { el.textContent = APP_VERSION; });
  const d = new Date(), h = d.getHours();
  $('#greet').textContent = (h < 11 ? '早安' : h < 18 ? '午安' : '晚安') + '，' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 星期' + WEEK[d.getDay()];
  $('#todayDate').textContent = (d.getMonth() + 1) + '/' + d.getDate();
  if (todoData.length) renderTodosEverywhere();
  await loadDB();
  generateSubCharges();
  renderLocal();
  // 處理 PWA 捷徑與網址參數
  const params = new URLSearchParams(location.search);
  const action = params.get('action'), view = params.get('view');
  if (view && TITLES[view]) showView(view);
  if (action === 'add') { showView('ledger'); openSheet(null); }
  else if (action === 'mic') { showView('home'); setTimeout(toggleMic, 150); }
  if (action || view) history.replaceState(null, '', location.pathname + location.hash);
  armBack();

  loadHomeOnline().then(prefetchCalendar);
  syncNow();
  flushPending();
  syncCategories();
  syncPrefs();
  loadAiConfig();
})();
