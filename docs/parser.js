/* 本機規則解析：把一句話變成記帳／行程／待辦／訂閱，不經過 AI，瞬間完成。
 * localParse(text, ctx) → { items: [...], unknown: [看不懂的片段] }
 * ctx = { now: Date, cats: { expense: [], income: [] }, payments: [] }
 */
(function (root) {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };

  /* ---------- 中文數字 ---------- */
  const DIG = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 倆: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const UNIT = { 十: 10, 百: 100, 千: 1000 };
  /** 「一百五」=150、「兩千三」=2300、「三萬五」=35000、「十二」=12、「一千零五十」=1050 */
  function cnToNum(s) {
    if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
    let total = 0, section = 0, num = 0, lastUnit = 0, sawZero = false;
    for (const ch of s) {
      if (ch in DIG) { num = DIG[ch]; if (ch === '零' || ch === '〇') sawZero = true; }
      else if (ch in UNIT) { section += (num || (UNIT[ch] === 10 ? 1 : 0)) * UNIT[ch]; lastUnit = UNIT[ch]; num = 0; sawZero = false; }
      else if (ch === '萬') { total += (section + num) * 10000; section = 0; num = 0; lastUnit = 10000; sawZero = false; }
      else return NaN;
    }
    // 口語省略：「一百五」的五是 50、「兩千三」的三是 300、「三萬五」的五是 5000
    if (num && lastUnit >= 10 && !sawZero) num *= lastUnit / 10;
    return total + section + num;
  }
  const CN = '[零〇一二兩倆三四五六七八九十百千萬]';
  const NUM = '(?:\\d+(?:\\.\\d+)?|' + CN + '+)';

  /** 把文字裡「像金額」的中文數字換成阿拉伯數字（不動「一起」「三明治」這類詞） */
  function convertAmounts(t) {
    t = t.replace(/(\d+(?:\.\d+)?)\s*萬/g, (m, n) => String(Math.round(Number(n) * 10000)));
    return t.replace(new RegExp(CN + '+', 'g'), (m, off, str) => {
      const after = str.slice(off + m.length);
      const multi = m.length >= 2 && /[十百千萬]/.test(m);
      const money = /^\s*(元|塊|圓|塊錢|元整|dollars?)/.test(after);
      if (!multi && !money) return m;
      const n = cnToNum(m);
      return isNaN(n) ? m : String(n);
    });
  }

  /* ---------- 時間 ---------- */
  const PERIOD = '(早上|上午|中午|下午|晚上|傍晚|凌晨|半夜|清晨|今晚)';
  const TIME_RE = new RegExp(PERIOD + '?\\s*(' + NUM + ')\\s*(?:點|時|:|：)\\s*(半|' + NUM + ')?\\s*分?', 'g');
  function toHour(period, h) {
    if (/下午|晚上|傍晚|今晚/.test(period || '') && h < 12) return h + 12;
    if (/中午/.test(period || '') && h < 6) return h + 12;
    if (/凌晨|半夜/.test(period || '') && h === 12) return 0;
    if (!period && h >= 1 && h <= 6) return h + 12; // 「三點開會」通常指下午
    return h;
  }
  function findTimes(t) {
    const out = [];
    let m;
    TIME_RE.lastIndex = 0;
    while ((m = TIME_RE.exec(t))) {
      const h = cnToNum(m[2]);
      if (isNaN(h) || h > 24) continue;
      const min = !m[3] ? 0 : m[3] === '半' ? 30 : cnToNum(m[3]);
      if (isNaN(min) || min > 59) continue;
      out.push({ text: m[0], period: m[1] || '', h: h, min: min, index: m.index });
    }
    // 第二個時間沒寫上下午就沿用第一個：「下午三點到五點」
    out.forEach((x, i) => { if (!x.period && i > 0) x.period = out[i - 1].period; x.hhmm = pad(toHour(x.period, x.h) % 24) + ':' + pad(x.min); });
    return out;
  }

  /* ---------- 日期 ---------- */
  const WD = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  function findDate(t, now) {
    const rules = [
      [/大後天/, () => addDays(now, 3)], [/後天/, () => addDays(now, 2)], [/明天|明日|明早|明晚/, () => addDays(now, 1)],
      [/今天|今日|今晚|今早/, () => addDays(now, 0)], [/大前天/, () => addDays(now, -3)], [/前天/, () => addDays(now, -2)],
      [/昨天|昨日|昨晚/, () => addDays(now, -1)],
      [/(下下|下|這|本|上)?(?:個)?(?:週|周|禮拜|星期)([一二三四五六日天])/, m => {
        const target = WD[m[2]], cur = now.getDay(), mon = (cur + 6) % 7; // 以週一為一週開始
        const monday = addDays(now, -mon), offset = (target + 6) % 7;
        const wk = { 下下: 2, 下: 1, 上: -1 }[m[1]] || 0;
        if (m[1]) return addDays(monday, wk * 7 + offset);
        let d = addDays(monday, offset);
        if (d < addDays(now, 0)) d = addDays(d, 7); // 沒說哪週：指最近的下一個
        return d;
      }, true],
      [new RegExp('(' + NUM + ')\\s*月\\s*(' + NUM + ')\\s*(?:日|號)?'), m => {
        const mo = cnToNum(m[1]), da = cnToNum(m[2]);
        return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? new Date(now.getFullYear(), mo - 1, da) : null;
      }],
      [/(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/, m => {
        const mo = Number(m[1]), da = Number(m[2]);
        return mo >= 1 && mo <= 12 && da >= 1 && da <= 31 ? new Date(now.getFullYear(), mo - 1, da) : null;
      }],
      [new RegExp('(' + NUM + ')\\s*(?:號|日)(?!本|式|文)'), m => {
        const da = cnToNum(m[1]);
        if (!(da >= 1 && da <= 31)) return null;
        let d = new Date(now.getFullYear(), now.getMonth(), da);
        if (d < addDays(now, 0)) d = new Date(now.getFullYear(), now.getMonth() + 1, da); // 已過就指下個月
        return d;
      }, true]
    ];
    for (const [re, fn, future] of rules) {
      const m = t.match(re);
      if (!m) continue;
      const d = fn(m);
      if (d) return { text: m[0], date: ymd(d), relativeFuture: !!future };
    }
    return null;
  }

  /* ---------- 關鍵字 ---------- */
  const CAT_WORDS = {
    餐飲: '早餐|午餐|晚餐|宵夜|消夜|早午餐|下午茶|餐|飯|麵|粥|便當|吃|喝|飲料|咖啡|茶|奶茶|火鍋|燒肉|小吃|點心|零食|水果|甜點|蛋糕|麵包|披薩|漢堡|壽司|拉麵|滷味|雞排|鹹酥雞|麥當勞|肯德基|摩斯|星巴克|路易莎|手搖|五十嵐|50嵐|清心|可不可|迷客夏|珍奶|聚餐|外送|食材|菜錢|買菜',
    交通: '捷運|公車|計程車|小黃|uber|高鐵|台鐵|火車|客運|加油|油錢|汽油|停車|機票|車票|車資|車錢|過路費|etag|ubike|youbike|悠遊卡加值|機車|修車|保養',
    購物: '買|衣服|褲子|鞋|包包|網購|蝦皮|momo|淘寶|日用品|衛生紙|超市|全聯|家樂福|好市多|costco|大創|無印|uniqlo|3c|手機殼|耳機|化妝品|保養品',
    娛樂: '電影|ktv|唱歌|遊戲|課金|旅遊|旅行|住宿|飯店|門票|展覽|演唱會|netflix|spotify|youtube|disney|健身|按摩|書',
    居家: '房租|租金|水費|電費|瓦斯|網路費|電話費|手機費|電信|管理費|家具|家電|清潔|洗衣|修繕',
    醫療: '看醫生|看診|掛號|藥|診所|醫院|牙醫|健保|保健|維他命|眼科|復健'
  };
  const INCOME_WORDS = { 薪水: '薪水|薪資|月薪|工資|發薪', 獎金: '獎金|年終|紅包|分紅|中獎' };
  const INCOME_RE = /薪水|薪資|月薪|工資|發薪|獎金|年終|收入|進帳|入帳|收到|領到|賺|退款|退費|退稅|利息|股利|中獎|撿到/;
  const EVENT_RE = /開會|會議|約|聚餐|吃飯|見面|碰面|面試|看醫生|看診|看牙|牙醫|回診|上課|課|演講|活動|聚會|派對|婚禮|喜宴|生日|出差|拜訪|報告|簡報|比賽|考試|電影|演唱會|旅遊|出發|接機|接送|剪頭髮|洗牙|健身|運動|打球|值班|上班|下班/;
  const TODO_RE = /^(請)?(提醒我|提醒|記得|別忘了|不要忘記|不要忘了|待辦|要記得)|提醒我|記得要|別忘了|待辦/;
  const SUB_RE = /訂閱|月費|年費|每個?月扣|每月付|每年扣|自動續訂|續訂|會員費/;
  const FILLER = /(我|今天|剛剛|剛才|花了|花|付了|付|共|總共|一共|大概|左右|元整|塊錢|元|塊|圓|錢|的|了|啊|喔|欸|耶|嗯)/g;

  function pickCategory(text, kind, cats) {
    const list = (kind === '收入' ? cats.income : cats.expense) || [];
    const lower = text.toLowerCase();
    const direct = list.find(c => c && lower.indexOf(c.toLowerCase()) >= 0);
    if (direct) return direct;
    const words = kind === '收入' ? INCOME_WORDS : CAT_WORDS;
    for (const name of Object.keys(words)) {
      if (list.indexOf(name) >= 0 && new RegExp(words[name], 'i').test(text)) return name;
    }
    return list.find(c => /其他/.test(c)) || list[list.length - 1] || '';
  }
  function pickPayment(text, payments, dflt) {
    let p = dflt;
    if (/刷卡|信用卡|卡費/.test(text)) p = '信用卡';
    else if (/line\s*pay|街口|apple\s*pay|google\s*pay|全支付|悠遊付|行動支付|一卡通|悠遊卡|台灣pay|pi錢包/i.test(text)) p = '行動支付';
    else if (/現金/.test(text)) p = '現金';
    return payments.indexOf(p) >= 0 ? p : payments[0];
  }
  const PAY_WORDS = /(用)?(刷卡|信用卡|line\s*pay|街口|apple\s*pay|google\s*pay|全支付|悠遊付|行動支付|一卡通|悠遊卡|現金)(付款|支付|付)?/gi;

  /** 從文字裡找金額：優先「XX元／塊」，否則最後一個數字 */
  function findAmount(t) {
    const withUnit = t.match(/(\d+(?:\.\d+)?)\s*(?:元|塊|圓|塊錢|dollars?)/);
    if (withUnit) return { text: withUnit[0], value: Number(withUnit[1]) };
    const all = [...t.matchAll(/(?:NT\$?|\$)?\s*(\d+(?:\.\d+)?)/gi)];
    if (!all.length) return null;
    const last = all[all.length - 1];
    return { text: last[0], value: Number(last[1]) };
  }
  /** 從還沒轉換的原文裡拿掉金額（保留「五十嵐」這類店名原字） */
  function stripAmount(raw, value) {
    const re = new RegExp('(?:NT\\$?|\\$)?\\s*(\\d+(?:\\.\\d+)?\\s*萬?|' + CN + '+)\\s*(?:元|塊錢|塊|圓|dollars?)?', 'gi');
    const hits = [...raw.matchAll(re)].filter(m => {
      const v = /萬/.test(m[1]) && /\d/.test(m[1]) ? Number(m[1].replace(/萬|\s/g, '')) * 10000 : cnToNum(m[1].trim());
      return Math.round(v) === Math.round(value);
    });
    if (!hits.length) return raw;
    const h = hits[hits.length - 1];
    return raw.slice(0, h.index) + ' ' + raw.slice(h.index + h[0].length);
  }
  const clean = s => s.replace(/\s+/g, ' ').replace(/^[\s,，、。:：-]+|[\s,，、。:：-]+$/g, '').trim();

  /* ---------- 單句解析 ---------- */
  function parseOne(seg, ctx) {
    const now = ctx.now, today = ymd(now);
    let t = seg.trim();
    if (!t) return null;

    const times = findTimes(t);
    let rest = t;
    times.forEach(x => { rest = rest.replace(x.text, ' '); });
    rest = rest.replace(/(?:到|至|~|-)\s*$/, ' ').replace(/\s(?:到|至)\s/g, ' ');
    const dateHit = findDate(rest, now);
    if (dateHit) rest = rest.replace(dateHit.text, ' ');
    rest = rest.replace(/(早上|上午|中午|下午|晚上|傍晚|凌晨|半夜|今晚)/g, ' ');
    const restRaw = rest;
    rest = convertAmounts(rest);

    // 訂閱
    if (SUB_RE.test(t)) {
      const amt = findAmount(rest);
      if (!amt) return null;
      const yearly = /年費|每年|一年/.test(t);
      const dayM = t.match(new RegExp('(?:每月|每個月)?\\s*(' + NUM + ')\\s*(?:號|日)'));
      const day = dayM ? cnToNum(dayM[1]) : now.getDate();
      const name = clean(rest.replace(amt.text, ' ').replace(SUB_RE, ' ').replace(PAY_WORDS, ' ').replace(/(每個?月|每年|一個月|一年|扣款|扣|號|日)/g, ' ').replace(FILLER, ' ')) || '訂閱';
      return {
        type: 'subscription', name: name, amount: amt.value, cycle: yearly ? '年' : '月',
        day: Math.min(31, Math.max(1, day || now.getDate())), month: yearly ? now.getMonth() + 1 : null,
        category: pickCategory(t, '支出', ctx.cats), payment: pickPayment(t, ctx.payments, '信用卡')
      };
    }

    const amt = TODO_RE.test(t) ? null : findAmount(rest);

    // 記帳：有金額
    if (amt && amt.value > 0) {
      const kind = INCOME_RE.test(t) ? '收入' : '支出';
      let date = dateHit ? dateHit.date : today;
      if (dateHit && dateHit.relativeFuture && date > today) { // 「週五吃飯 300」是指已經過去的週五
        const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() - 7); date = ymd(d);
      }
      const note = clean(stripAmount(restRaw, amt.value).replace(PAY_WORDS, ' ').replace(FILLER, ' ').replace(/NT\$?|\$/gi, ' '));
      return {
        type: 'expense', kind: kind, amount: amt.value, category: pickCategory(t, kind, ctx.cats),
        payment: pickPayment(t, ctx.payments, '現金'), date: date, note: note
      };
    }

    // 待辦
    if (TODO_RE.test(t) || (!times.length && !EVENT_RE.test(t) && dateHit && /繳|付|交|買|寄|領|拿|訂|預約|回覆|回電|打給|打電話|處理|準備|完成|整理|申請|報名|換|修|洗|倒/.test(t))) {
      const title = clean(rest.replace(/^(請)?(提醒我|提醒|記得要|記得|別忘了|不要忘記|不要忘了|待辦|要記得)/, ' ').replace(/(提醒我|記得要|記得|別忘了|待辦)/g, ' ').replace(/^(我|要|去|得)+/, ''));
      if (!title) return null;
      const dueTime = times[0] ? times[0].hhmm : '';
      return { type: 'todo', title: title, due: dateHit ? dateHit.date : (dueTime ? today : ''), dueTime: dueTime, note: '' };
    }

    // 行程：有時間或日期，或是明顯的約會類字眼
    if (times.length || dateHit || EVENT_RE.test(t)) {
      let title = clean(rest.replace(/^(我|要|得|會)+/, '').replace(/(要|得)(去)?/g, ''));
      let location = '';
      const loc = title.match(/^(?:去|到|在)?(.{2,12}?)(?:去|那邊|那裡)?(開會|吃飯|聚餐|見面|碰面|看醫生|看診|看牙|洗牙|上課|面試|拜訪|報到|看電影|看)(.*)$/);
      if (loc && /(?:去|到|在)/.test(title.slice(0, 1)) || (loc && /(醫院|診所|餐廳|公司|大樓|中心|學校|車站|機場|飯店|咖啡|百貨|館|店)/.test(loc[1]))) {
        location = loc[1].replace(/^(去|到|在)/, '');
        title = clean(loc[2] + (loc[3] || '')) || title;
      }
      title = title.replace(/^(去|到|在)/, '');
      const reminder = t.match(new RegExp('(?:提前|前)\\s*(' + NUM + ')\\s*(分鐘|分|小時|天)'));
      let reminderMinutes = null;
      if (reminder) { const n = cnToNum(reminder[1]); reminderMinutes = n * ({ 分鐘: 1, 分: 1, 小時: 60, 天: 1440 }[reminder[2]]); }
      if (!title || title.length < 1) return null;
      const start = times[0] ? times[0].hhmm : '';
      let end = times[1] ? times[1].hhmm : '';
      if (start && !end) { const [h, m] = start.split(':').map(Number); end = pad(Math.min(h + 1, 23)) + ':' + pad(h + 1 > 23 ? 59 : m); }
      return {
        type: 'event', title: title, date: dateHit ? dateHit.date : today, allDay: !start, start: start, end: start ? end : '',
        location: location, reminderMinutes: reminderMinutes, note: ''
      };
    }
    return null;
  }

  function localParse(text, ctx) {
    const src = String(text || '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/，/g, ',').trim();
    if (!src) return { items: [], unknown: [] };
    const segs = src.split(/[,;；。\n]|還有|然後|另外|以及/).map(s => s.trim()).filter(Boolean);
    const items = [], unknown = [];
    // 「、」分隔多筆記帳：午餐150、晚餐200
    segs.forEach(seg => {
      const parts = /、/.test(seg) && (seg.match(/\d|[十百千]/g) || []).length > 1 ? seg.split('、') : [seg];
      parts.forEach(p => {
        const it = parseOne(p, ctx);
        if (it) items.push(it); else unknown.push(p);
      });
    });
    return { items: items, unknown: unknown };
  }

  root.localParse = localParse;
  root.cnToNum = cnToNum;
  if (typeof module !== 'undefined') module.exports = { localParse: localParse, cnToNum: cnToNum };
})(typeof window !== 'undefined' ? window : globalThis);
