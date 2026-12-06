/* 語音記事 PWA 前端 */
'use strict';

const DEFAULT_CATS = { expense: ['餐飲', '交通', '購物', '娛樂', '居家', '醫療', '其他'], income: ['薪水', '獎金', '其他收入'] };
const PAYMENTS = ['現金', '信用卡', '行動支付'];
const CAT_COLORS = {
  '餐飲': '#b5653d', '交通': '#6f6d4a', '購物': '#c9a26b', '娛樂': '#8a5a44', '居家': '#9a8f7f', '醫療': '#5f7a4f', '其他': '#cbbfae',
  '薪水': '#5f7a4f', '獎金': '#7f9a6a', '其他收入': '#a8b892'
};
/* 自訂分類用的大地色盤：依分類名稱固定挑一個顏色 */
const EARTH = ['#b5653d', '#6f6d4a', '#c9a26b', '#8a5a44', '#5f7a4f', '#9a8f7f', '#a8763e', '#7d8b6a', '#b98b73', '#665446', '#d0a77f', '#87765f'];
const catColor = c => CAT_COLORS[c] || EARTH[[...String(c)].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) >>> 0, 7) % EARTH.length];
const icon = (id, cls) => '<svg' + (cls ? ' class="' + cls + '"' : '') + '><use href="#i-' + id + '"/></svg>';

const $ = s => document.querySelector(s);
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem('vn.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => localStorage.setItem('vn.' + k, JSON.stringify(v))
};

/* ---------- 記帳分類（存在後端，電腦和手機共用；這裡留一份在手機上以便離線顯示） ---------- */
let categories = LS.get('cats', DEFAULT_CATS);
const catsFor = kind => kind === '收入' ? categories.income : categories.expense;
/** 下拉選單的分類：已刪除的分類若是這筆資料原本的分類，仍然列出來 */
const catOptions = (kind, current) => { const l = catsFor(kind).slice(); if (current && l.indexOf(current) < 0) l.push(current); return l; };
const firstCat = kind => catsFor(kind)[0];

/* ---------- 小工具 ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const ym = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const money = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('zh-TW');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const dayLabel = s => { const d = new Date(s + 'T00:00:00'); return (d.getMonth() + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）'; };

let toastTimer;
function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms || 2600);
}

/* ---------- API ---------- */
const settings = () => LS.get('settings', { url: '', token: '' });
const isDemo = () => !settings().url;

class NetworkError extends Error {}

async function api(action, payload) {
  if (isDemo()) return demoApi(action, payload || {});
  const s = settings();
  let res;
  try {
    res = await fetch(s.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action: action, token: s.token }, payload || {}))
    });
  } catch (e) {
    throw new NetworkError('網路連線失敗');
  }
  let out;
  try { out = await res.json(); } catch (e) { throw new Error('後端回應不是正確格式，請確認後端網址'); }
  if (!out.ok) throw new Error(out.error || '發生錯誤');
  return out.data;
}

/* 預先喚醒後端：Apps Script 閒置後第一次呼叫較慢，先送一個輕量請求 */
let lastWarm = 0;
function warmBackend() {
  if (isDemo() || Date.now() - lastWarm < 4 * 60 * 1000) return;
  lastWarm = Date.now();
  api('warm').catch(() => { lastWarm = 0; });
}

/* ---------- 試用模式（沒有後端時，資料存在手機） ---------- */
function demoApi(action, p) {
  const exps = LS.get('demo.expenses', []);
  const evs = LS.get('demo.events', []);
  const newId = () => 'D' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  switch (action) {
    case 'ping': return { hasKey: false, calendar: '試用模式', sheetUrl: '' };
    case 'parse': {
      const text = p.text;
      const m = text.match(/(?<![\d.:：])(\d+(?:\.\d+)?)(?![\d.]*\s*(點|時|:|：|號|月|日|分))\s*(元|塊)?/);
      if (m) {
        const cat = /餐|飯|麵|飲|咖啡|吃|早餐|午餐|晚餐/.test(text) ? '餐飲' : /車|油|捷運|公車|高鐵|計程/.test(text) ? '交通' : '其他';
        return { text: text, items: [{ type: 'expense', kind: '支出', amount: Number(m[1]), category: cat, payment: '現金', date: today(), note: text.replace(m[0], '').trim() }], message: '' };
      }
      return { text: text, items: [{ type: 'event', title: text, date: today(), allDay: true, start: '', end: '', location: '', reminderMinutes: null, note: '' }], message: '' };
    }
    case 'save': return p.items.map(it => {
      const saved = Object.assign({}, it, { id: newId() });
      delete saved.source;
      if (it.type === 'expense') exps.push(saved); else evs.push(saved);
      LS.set('demo.expenses', exps); LS.set('demo.events', evs);
      return saved;
    });
    case 'expenses': return exps.filter(e => e.date.slice(0, 7) === p.month).sort((a, b) => b.date.localeCompare(a.date));
    case 'updateExpense': { const i = exps.findIndex(e => e.id === p.item.id); exps[i] = Object.assign(exps[i], p.item); LS.set('demo.expenses', exps); return exps[i]; }
    case 'deleteExpense': LS.set('demo.expenses', exps.filter(e => e.id !== p.id)); return { id: p.id };
    case 'events': return evs.filter(e => e.date >= p.start && e.date < p.end).map(e => ({
      id: e.id, title: e.title, allDay: e.allDay, location: e.location, fromApp: true,
      start: e.date + 'T' + (e.allDay ? '00:00' : e.start), end: (e.allDay ? addDays(e.date, 1) : e.date) + 'T' + (e.allDay ? '00:00' : e.end)
    }));
    case 'deleteEvent': LS.set('demo.events', evs.filter(e => e.id !== p.id)); return { id: p.id };
    case 'setKey': return { hasKey: false };
  }
  throw new Error('試用模式不支援：' + action);
}

/* ---------- 未同步暫存 ---------- */
function updateBadge() {
  const n = LS.get('pending', []).reduce((s, b) => s + b.length, 0);
  const b = $('#badge');
  b.hidden = !n && !isDemo();
  b.textContent = n ? n + ' 筆待同步' : '試用模式';
  $('#demoNotice').hidden = !isDemo();
}

async function flushPending() {
  let q = LS.get('pending', []);
  if (!q.length || isDemo()) return updateBadge();
  while (q.length) {
    try { await api('save', { items: q[0] }); } catch (e) { break; }
    q.shift(); LS.set('pending', q);
  }
  updateBadge();
  if (!q.length) { toast('暫存資料已同步完成'); refreshAll(); }
}

/* ---------- 分頁切換 ---------- */
let currentView = 'home';
function showView(v) {
  currentView = v;
  document.querySelectorAll('.view').forEach(el => el.classList.toggle('active', el.id === 'view-' + v));
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $('#title').textContent = { home: '語音記事', ledger: '收支總覽', cal: '行事曆', settings: '設定' }[v];
  if (v === 'ledger') loadLedger();
  if (v === 'cal') loadCalendar();
  if (v === 'settings') fillSettings();
  window.scrollTo(0, 0);
}

/* ---------- 語音輸入 ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;

function setListening(on, hint) {
  listening = on;
  $('#micBtn').classList.toggle('listening', on);
  $('#micHint').textContent = hint || (on ? '聆聽中…說完會自動停止' : '點麥克風開始說話');
}

function startMic() {
  if (!SR) { toast('這個瀏覽器不支援語音辨識，請用 Chrome，或直接打字'); return; }
  if (listening) { rec.stop(); return; }
  warmBackend();
  rec = new SR();
  rec.lang = 'zh-TW';
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = '', failed = false;
  rec.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    $('#textInput').value = finalText + interim;
  };
  rec.onerror = e => {
    failed = true;
    const msg = { 'not-allowed': '請允許麥克風權限', 'no-speech': '沒有聽到聲音，再試一次', 'network': '語音辨識需要網路', 'audio-capture': '找不到麥克風' }[e.error] || ('語音辨識錯誤：' + e.error);
    setListening(false, msg);
  };
  rec.onend = () => {
    if (!failed) setListening(false);
    const t = $('#textInput').value.trim();
    if (t && !failed) submitText(t);
  };
  $('#textInput').value = '';
  rec.start();
  setListening(true);
}

/* ---------- 解析與確認卡片 ---------- */
let drafts = [];
let heardText = '';
let heardMeta = '';

async function submitText(text) {
  text = (text || '').trim();
  if (!text) { toast('請先說話或輸入文字'); return; }
  $('#sendBtn').disabled = true;
  $('#micHint').textContent = 'AI 解析中…';
  const t0 = performance.now();
  try {
    const res = await api('parse', { text: text });
    const sec = ms => (ms / 1000).toFixed(1) + ' 秒';
    heardMeta = '總共 ' + sec(performance.now() - t0) + (res.aiMs != null ? '｜AI ' + sec(res.aiMs) : '');
    if (!res.items.length) { toast(res.message || '聽不太懂，可以換個說法嗎？', 3500); return; }
    heardText = text;
    drafts = res.items;
    $('#textInput').value = '';
    renderDrafts();
  } catch (e) {
    toast(e instanceof NetworkError ? '沒有網路，暫時無法解析，請稍後再試' : e.message, 4000);
  } finally {
    $('#sendBtn').disabled = false;
    if (!listening) setListening(false);
  }
}

function options(list, val) {
  return list.map(o => '<option' + (o === val ? ' selected' : '') + '>' + esc(o) + '</option>').join('');
}

function expenseFields(it, k) {
  const cats = catOptions(it.kind, it.category);
  return '<div class="grid2">' +
    '<label>類型<select data-k="' + k + '" data-f="kind">' + options(['支出', '收入'], it.kind) + '</select></label>' +
    '<label>金額<input data-k="' + k + '" data-f="amount" type="number" inputmode="decimal" value="' + esc(it.amount) + '"></label>' +
    '<label>分類<select data-k="' + k + '" data-f="category">' + options(cats, it.category) + '</select></label>' +
    '<label>付款方式<select data-k="' + k + '" data-f="payment">' + options(PAYMENTS, it.payment) + '</select></label>' +
    '<label>日期<input data-k="' + k + '" data-f="date" type="date" value="' + esc(it.date) + '"></label>' +
    '<label>說明<input data-k="' + k + '" data-f="note" value="' + esc(it.note) + '"></label>' +
    '</div>';
}

function eventFields(it, k) {
  return '<label>標題<input data-k="' + k + '" data-f="title" value="' + esc(it.title) + '"></label>' +
    '<div class="grid2">' +
    '<label>日期<input data-k="' + k + '" data-f="date" type="date" value="' + esc(it.date) + '"></label>' +
    '<label class="check" style="margin-top:28px"><input data-k="' + k + '" data-f="allDay" type="checkbox"' + (it.allDay ? ' checked' : '') + '>整天</label>' +
    (it.allDay ? '' :
      '<label>開始<input data-k="' + k + '" data-f="start" type="time" value="' + esc(it.start) + '"></label>' +
      '<label>結束<input data-k="' + k + '" data-f="end" type="time" value="' + esc(it.end) + '"></label>') +
    '<label>地點<input data-k="' + k + '" data-f="location" value="' + esc(it.location) + '"></label>' +
    '<label>提前提醒（分鐘）<input data-k="' + k + '" data-f="reminderMinutes" type="number" inputmode="numeric" placeholder="用日曆預設" value="' + esc(it.reminderMinutes || '') + '"></label>' +
    '</div>' +
    '<label>備註<input data-k="' + k + '" data-f="note" value="' + esc(it.note) + '"></label>';
}

function renderDrafts() {
  const box = $('#drafts');
  if (!drafts.length) { box.innerHTML = ''; return; }
  box.innerHTML =
    (heardText ? '<p class="heard">聽到：「' + esc(heardText) + '」' + (heardMeta ? '<span class="meta">' + esc(heardMeta) + '</span>' : '') + '</p>' : '') +
    drafts.map((it, i) => '<div class="card">' +
      '<div class="card-title"><span class="kind">' + (it.type === 'expense' ? icon('wallet') + '記帳' : icon('cal') + '行程') + '</span>' +
      '<span><button class="btn small" data-switch="' + i + '">改成' + (it.type === 'expense' ? '行程' : '記帳') + '</button> ' +
      '<button class="btn small danger" data-drop="' + i + '">移除</button></span></div>' +
      (it.type === 'expense' ? expenseFields(it, 'd' + i) : eventFields(it, 'd' + i)) +
      '</div>').join('') +
    '<div class="actions"><button class="btn" id="cancelDrafts">取消</button>' +
    '<button class="btn primary" id="saveDrafts">確認儲存' + (drafts.length > 1 ? '（' + drafts.length + ' 筆）' : '') + '</button></div>';
}

function readField(el) {
  const f = el.dataset.f;
  if (el.type === 'checkbox') return el.checked;
  if (f === 'amount') return Number(el.value) || 0;
  if (f === 'reminderMinutes') return Number(el.value) || null;
  return el.value;
}

$('#drafts').addEventListener('change', e => {
  const el = e.target;
  if (!el.dataset.k) return;
  const it = drafts[Number(el.dataset.k.slice(1))];
  it[el.dataset.f] = readField(el);
  if (el.dataset.f === 'kind') { it.category = firstCat(it.kind); renderDrafts(); }
  if (el.dataset.f === 'allDay') {
    if (!it.allDay && !it.start) { it.start = '09:00'; it.end = '10:00'; }
    renderDrafts();
  }
});
$('#drafts').addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.k && el.type !== 'checkbox') drafts[Number(el.dataset.k.slice(1))][el.dataset.f] = readField(el);
});
$('#drafts').addEventListener('click', e => {
  const t = e.target;
  if (t.dataset.drop != null) { drafts.splice(Number(t.dataset.drop), 1); if (!drafts.length) heardText = ''; renderDrafts(); }
  if (t.dataset.switch != null) {
    const i = Number(t.dataset.switch), old = drafts[i];
    drafts[i] = old.type === 'expense'
      ? { type: 'event', title: old.note || heardText || '新行程', date: old.date, allDay: true, start: '', end: '', location: '', reminderMinutes: null, note: '' }
      : { type: 'expense', kind: '支出', amount: 0, category: catsFor('支出').indexOf('其他') >= 0 ? '其他' : firstCat('支出'), payment: '現金', date: old.date, note: old.title };
    renderDrafts();
  }
  if (t.id === 'cancelDrafts') { drafts = []; heardText = ''; renderDrafts(); }
  if (t.id === 'saveDrafts') saveDrafts();
});

function validateDrafts() {
  for (const it of drafts) {
    if (it.type === 'expense' && !(it.amount > 0)) return '請填寫金額';
    if (!it.date) return '請填寫日期';
    if (it.type === 'event' && !it.title.trim()) return '請填寫行程標題';
    if (it.type === 'event' && !it.allDay && !it.start) return '請填寫開始時間，或勾選整天';
  }
  return '';
}

async function saveDrafts() {
  const err = validateDrafts();
  if (err) { toast(err); return; }
  const items = drafts.map(it => Object.assign({}, it, { source: heardText }));
  const btn = $('#saveDrafts'); btn.disabled = true;
  try {
    await api('save', { items: items });
    toast('✅ 已儲存 ' + items.length + ' 筆');
  } catch (e) {
    if (!(e instanceof NetworkError)) { toast(e.message, 4000); btn.disabled = false; return; }
    const q = LS.get('pending', []); q.push(items); LS.set('pending', q);
    toast('沒有網路，已先暫存，連上網路會自動同步', 3500);
    updateBadge();
  }
  drafts = []; heardText = '';
  renderDrafts();
  refreshAll();
}

/* ---------- 本機快取：先顯示上次的資料，背景再向後端拿最新的 ---------- */
const CACHE_MAX = 24;
let dataCache = LS.get('cache', {});

function cacheSet(key, value) {
  delete dataCache[key];
  dataCache[key] = value;
  const keys = Object.keys(dataCache);
  keys.slice(0, Math.max(0, keys.length - CACHE_MAX)).forEach(k => delete dataCache[k]);
  try { LS.set('cache', dataCache); } catch (e) { dataCache = {}; }
}

/**
 * 有快取就立刻用快取呼叫 onData，接著向後端拿最新資料，內容有變才再呼叫一次。
 * 有快取時，背景更新失敗不會報錯（畫面維持舊資料）。
 */
async function cachedApi(key, action, payload, onData) {
  if (isDemo()) { onData(await api(action, payload)); return; }
  const cached = dataCache[key];
  if (cached !== undefined) onData(cached);
  let fresh;
  try { fresh = await api(action, payload); } catch (e) { if (cached !== undefined) return; throw e; }
  if (JSON.stringify(fresh) !== JSON.stringify(cached)) { cacheSet(key, fresh); onData(fresh); }
}

const loadErr = e => esc(e instanceof NetworkError ? '離線中，無法讀取資料' : e.message);

/* ---------- 首頁 ---------- */
async function loadHome() {
  const t = today(), month = ym(new Date());
  try {
    await Promise.all([
      cachedApi('exp:' + month, 'expenses', { month: month }, list => {
        const out = list.filter(e => e.kind === '支出');
        $('#todaySpent').textContent = money(out.filter(e => e.date === t).reduce((s, e) => s + e.amount, 0));
        $('#monthSpent').textContent = money(out.reduce((s, e) => s + e.amount, 0));
        $('#monthIncome').textContent = money(list.filter(e => e.kind === '收入').reduce((s, e) => s + e.amount, 0));
      }),
      cachedApi('ev:' + t, 'events', { start: t, end: addDays(t, 1) }, evs => {
        renderEventList($('#todayEvents'), evs.slice(), '今天沒有行程');
      })
    ]);
  } catch (e) {
    $('#todayEvents').innerHTML = '<li class="empty">' + loadErr(e) + '</li>';
  }
}

/* 背景先把行事曆這個月的資料讀好，切過去時就不用等 */
function prefetchCalendar() {
  if (isDemo()) return;
  const g = calGrid(calMonth);
  api('events', { start: g.start, end: g.end }).then(evs => cacheSet('cal:' + g.start, evs)).catch(() => {});
}

function renderEventList(ul, evs, emptyText) {
  if (!evs.length) { ul.innerHTML = '<li class="empty">' + emptyText + '</li>'; return; }
  evs.sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
  ul.innerHTML = evs.map(ev => '<li>' +
    '<div class="time-box">' + (ev.allDay ? '<b>整天</b>' : '<b>' + ev.start.slice(11) + '</b><span>' + ev.end.slice(11) + '</span>') + '</div>' +
    '<div class="main"><div class="t">' + esc(ev.title) + '</div>' +
    (ev.location ? '<div class="sub"><a class="map-link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' +
      encodeURIComponent(ev.location) + '">' + icon('pin') + esc(ev.location) + '</a></div>' : '') + '</div>' +
    (ev.fromApp ? '<span class="tag">語音</span><button class="btn small danger" data-del-ev="' + esc(ev.id) + '">刪除</button>' : '') +
    '</li>').join('');
}

document.addEventListener('click', async e => {
  const id = e.target.dataset && e.target.dataset.delEv;
  if (!id) return;
  if (!confirm('確定要從 Google 日曆刪除這個行程？')) return;
  try { await api('deleteEvent', { id: id }); toast('已刪除'); refreshAll(); } catch (err) { toast(err.message, 4000); }
});

/* ---------- 記帳頁 ---------- */
let ledgerMonth = new Date(); ledgerMonth.setDate(1);
let ledgerData = [];
let editingId = null;

async function loadLedger() {
  const month = ym(ledgerMonth);
  $('#ledgerMonth').textContent = ledgerMonth.getFullYear() + ' 年 ' + (ledgerMonth.getMonth() + 1) + ' 月';
  if (dataCache['exp:' + month] === undefined) $('#ledgerList').innerHTML = '<p class="empty">讀取中…</p>';
  try {
    await cachedApi('exp:' + month, 'expenses', { month: month }, list => {
      if (ym(ledgerMonth) !== month) return; // 已經切到別的月份
      ledgerData = list;
      if (!editingId) renderLedger(); // 正在編輯時不要蓋掉輸入中的內容
    });
  } catch (e) {
    if (ym(ledgerMonth) === month) $('#ledgerList').innerHTML = '<p class="empty">' + loadErr(e) + '</p>';
  }
}

function renderLedger() {
  const out = ledgerData.filter(e => e.kind === '支出'), inc = ledgerData.filter(e => e.kind === '收入');
  const sumOut = out.reduce((s, e) => s + e.amount, 0), sumIn = inc.reduce((s, e) => s + e.amount, 0);
  $('#mExpense').textContent = money(sumOut);
  $('#mIncome').textContent = money(sumIn);
  $('#mBalance').textContent = money(sumIn - sumOut);
  $('#mBalance').className = sumIn - sumOut < 0 ? 'neg' : '';
  $('#mCount').textContent = ledgerData.length;

  const byCat = {};
  out.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
  const cats = Object.keys(byCat).sort((a, b) => byCat[b] - byCat[a]);
  renderDonut(cats.map(c => ({ v: byCat[c], color: catColor(c) })));
  $('#catLegend').innerHTML = cats.length
    ? cats.map(c => '<li><i style="background:' + catColor(c) + '"></i><span class="n">' + esc(c) + '</span>' +
        '<span class="p">' + Math.round(byCat[c] / sumOut * 100) + '%</span></li>').join('')
    : '<li class="p">本月尚無支出</li>';

  if (!ledgerData.length) { $('#ledgerList').innerHTML = '<p class="empty">這個月還沒有記帳</p>'; return; }
  let html = '', last = '';
  ledgerData.forEach(e => {
    if (e.date !== last) { html += '<div class="date-head">' + dayLabel(e.date) + '</div>'; last = e.date; }
    if (e.id === editingId) {
      html += '<div class="card">' + expenseFields(e, 'e') +
        '<div class="actions"><button class="btn small danger" data-ledger-del>刪除</button>' +
        '<button class="btn small" data-ledger-cancel>取消</button>' +
        '<button class="btn small primary" data-ledger-save>儲存</button></div></div>';
    } else {
      html += '<div class="row" data-edit="' + esc(e.id) + '">' +
        '<span class="ico" style="background:' + catColor(e.category) + '">' + esc(String(e.category).slice(0, 1)) + '</span>' +
        '<div class="main"><div class="t">' + esc(e.note || e.category) + '</div>' +
        '<div class="sub">' + esc(e.category) + ' · ' + esc(e.payment) + '</div></div>' +
        '<span class="' + (e.kind === '收入' ? 'amt-in">+' : 'amt-out">-') + money(e.amount) + '</span></div>';
    }
  });
  $('#ledgerList').innerHTML = html;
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

$('#ledgerList').addEventListener('click', async e => {
  const row = e.target.closest('[data-edit]');
  if (row) { editingId = row.dataset.edit; renderLedger(); return; }
  const t = e.target;
  if (t.dataset.ledgerCancel != null) { editingId = null; renderLedger(); }
  if (t.dataset.ledgerSave != null) {
    const item = Object.assign({}, ledgerData.find(x => x.id === editingId));
    $('#ledgerList').querySelectorAll('[data-k="e"]').forEach(el => { item[el.dataset.f] = readField(el); });
    if (!(item.amount > 0)) { toast('請填寫金額'); return; }
    try { await api('updateExpense', { item: item }); editingId = null; toast('已更新'); loadLedger(); loadHome(); } catch (err) { toast(err.message, 4000); }
  }
  if (t.dataset.ledgerDel != null) {
    if (!confirm('確定刪除這筆記帳？')) return;
    try { await api('deleteExpense', { id: editingId }); editingId = null; toast('已刪除'); loadLedger(); loadHome(); } catch (err) { toast(err.message, 4000); }
  }
});
$('#ledgerList').addEventListener('change', e => {
  if (e.target.dataset.f !== 'kind') return;
  const item = ledgerData.find(x => x.id === editingId);
  $('#ledgerList').querySelectorAll('[data-k="e"]').forEach(el => { item[el.dataset.f] = readField(el); });
  item.category = firstCat(item.kind);
  renderLedger();
});

document.querySelectorAll('[data-ledger-nav]').forEach(b => b.addEventListener('click', () => {
  ledgerMonth.setMonth(ledgerMonth.getMonth() + Number(b.dataset.ledgerNav));
  editingId = null;
  loadLedger();
}));

$('#addManual').addEventListener('click', () => {
  heardText = '';
  drafts = [{ type: 'expense', kind: '支出', amount: 0, category: firstCat('支出'), payment: '現金', date: today(), note: '' }];
  showView('home');
  renderDrafts();
});

/* ---------- 行事曆頁 ---------- */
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
      if (calGrid(calMonth).start !== g.start) return; // 已經切到別的月份
      calEvents = {};
      evs.forEach(ev => {
        let d = ev.start.slice(0, 10);
        const endDay = ev.allDay ? addDays(ev.end.slice(0, 10), -1) : ev.end.slice(0, 10);
        do { (calEvents[d] = calEvents[d] || []).push(ev); d = addDays(d, 1); } while (d <= endDay && d < g.end);
      });
      renderCalGrid(g.start);
    });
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

$('#calGrid').addEventListener('click', e => {
  const b = e.target.closest('[data-day]');
  if (!b) return;
  calSelected = b.dataset.day;
  const first = new Date(calMonth); first.setDate(1 - first.getDay());
  renderCalGrid(ymd(first));
});
document.querySelectorAll('[data-cal-nav]').forEach(b => b.addEventListener('click', () => {
  calMonth.setMonth(calMonth.getMonth() + Number(b.dataset.calNav));
  calEvents = {};
  loadCalendar();
}));

/* ---------- 設定頁 ---------- */
function fillSettings() {
  const s = settings();
  $('#setUrl').value = s.url;
  $('#setToken').value = s.token;
  renderCatEditor();
  refreshKeyStatus();
  syncCategories();
}

function showKeyStatus(hasKey) {
  const el = $('#keyStatus');
  el.className = 'key-status ' + (hasKey ? 'ok' : 'bad');
  el.textContent = hasKey ? '✅ 已設定（後端已保存金鑰）' : '尚未設定，請貼上金鑰後按「送出金鑰」';
}

async function refreshKeyStatus() {
  const el = $('#keyStatus');
  if (isDemo()) { el.className = 'key-status'; el.textContent = '請先完成上方的連線設定'; return; }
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
  if (url !== settings().url) { dataCache = {}; LS.set('cache', {}); } // 換了後端就清掉舊資料
  LS.set('settings', { url: url, token: token });
  updateBadge();
  if (!url) { $('#connStatus').textContent = '已切換為試用模式'; refreshAll(); return; }
  $('#connStatus').textContent = '測試連線中…';
  try {
    const r = await api('ping');
    showKeyStatus(r.hasKey);
    $('#connStatus').innerHTML = '✅ 連線成功｜日曆：' + esc(r.calendar) + '｜Gemini 金鑰：' + (r.hasKey ? '已設定' : '<b>尚未設定</b>') +
      (r.sheetUrl ? '<br><a href="' + esc(r.sheetUrl) + '" target="_blank" rel="noopener">開啟記帳試算表</a>' : '');
    flushPending();
    refreshAll();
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
  } catch (e) { toast(e.message, 4000); }
});

/* ---------- 分類管理 ---------- */
function renderCatEditor() {
  const chips = list => list.map(c => '<span class="chip"><i style="background:' + catColor(c) + '"></i>' + esc(c) +
    '<button data-del-cat="' + esc(c) + '" aria-label="刪除' + esc(c) + '">×</button></span>').join('');
  $('#catsExpense').innerHTML = chips(categories.expense);
  $('#catsIncome').innerHTML = chips(categories.income);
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
  try {
    const c = await api('categories');
    if (JSON.stringify(c) !== JSON.stringify(categories)) applyCategories(c);
  } catch (e) { /* 離線時沿用手機上的分類 */ }
}

$('#view-settings').addEventListener('click', async e => {
  const del = e.target.closest('[data-del-cat]');
  if (del) {
    const name = del.dataset.delCat;
    const kind = categories.expense.indexOf(name) >= 0 ? 'expense' : 'income';
    if (categories[kind].length <= 1) { toast('每種至少要保留一個分類'); return; }
    if (!confirm('刪除分類「' + name + '」？已經記好的帳不受影響。')) return;
    const next = { expense: categories.expense.slice(), income: categories.income.slice() };
    next[kind] = next[kind].filter(c => c !== name);
    if (await saveCategories(next)) toast('已刪除「' + name + '」');
    return;
  }
  const add = e.target.closest('[data-add-cat]');
  if (add) {
    const kindName = add.dataset.addCat, kind = kindName === '收入' ? 'income' : 'expense';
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

$('#clearPending').addEventListener('click', () => {
  if (!LS.get('pending', []).length) { toast('沒有暫存資料'); return; }
  if (!confirm('確定清除尚未同步的資料？清除後無法復原。')) return;
  LS.set('pending', []); updateBadge(); toast('已清除');
});

/* ---------- 啟動 ---------- */
function refreshAll() {
  loadHome();
  if (currentView === 'ledger') loadLedger();
  if (currentView === 'cal') loadCalendar();
}

document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => showView(b.dataset.goto)));
$('#micBtn').addEventListener('click', startMic);
$('#sendBtn').addEventListener('click', () => submitText($('#textInput').value));
$('#textInput').addEventListener('focus', warmBackend);
document.addEventListener('visibilitychange', () => { if (!document.hidden) warmBackend(); });
window.addEventListener('online', flushPending);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js');
}

(function greet() {
  const d = new Date(), h = d.getHours();
  $('#greet').textContent = (h < 11 ? '早安' : h < 18 ? '午安' : '晚安') + '，' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 星期' + WEEK[d.getDay()];
  $('#todayDate').textContent = (d.getMonth() + 1) + '/' + d.getDate();
})();

updateBadge();
loadHome().then(prefetchCalendar);
syncCategories();
flushPending();
