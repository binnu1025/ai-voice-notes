/* 本機規則解析：把一句話變成記帳／行程／待辦／訂閱，不經過 AI，瞬間完成。
 * localParse(text, ctx) → { items: [...], unknown: [看不懂的片段], suspect: '' }
 * ctx = { now: Date, cats: { expense: [], income: [] }, payments: [], defaultPayment?: string, learned?: { [keyword]: category } }
 */
(function (root) {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
  function makeValidDate(yr, mo, da) {
    if (!(mo >= 1 && mo <= 12 && da >= 1 && da <= 31)) return null;
    const d = new Date(yr, mo - 1, da);
    if (d.getFullYear() !== yr || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
    return d;
  }
  function daysInMonth(yr, mo) { return new Date(yr, mo, 0).getDate(); }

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
    // 第二個時間沒寫上下午就沿用第一個：「下午三點到五點」；若沿用後反而小於第一個時間（如「晚上十一點到一點」）則跨午夜不加 12
    out.forEach((x, i) => {
      let hr;
      if (!x.period && i > 0) {
        const prev = out[i - 1];
        const prevMins = prev.hour * 60 + prev.min;
        const inherited = toHour(prev.period, x.h) % 24;
        if (inherited * 60 + x.min < prevMins) {
          if (prev.hour >= 12) hr = x.h === 12 ? 0 : x.h;
          else hr = x.h < 12 ? x.h + 12 : x.h;
        } else {
          x.period = prev.period;
          hr = inherited;
        }
      } else {
        hr = toHour(x.period, x.h) % 24;
      }
      x.hour = hr % 24;
      x.hhmm = pad(x.hour) + ':' + pad(x.min);
    });
    return out;
  }

  /* ---------- 日期 ---------- */
  const WD = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  function findDate(t, now) {
    const rules = [
      { re: /大後天/, fn: () => addDays(now, 3) },
      { re: /後天/, fn: () => addDays(now, 2) },
      { re: /明天|明日|明早|明晚/, fn: () => addDays(now, 1) },
      { re: /今天|今日|今晚|今早/, fn: () => addDays(now, 0) },
      { re: /大前天/, fn: () => addDays(now, -3) },
      { re: /前天/, fn: () => addDays(now, -2) },
      { re: /昨天|昨日|昨晚/, fn: () => addDays(now, -1) },
      {
        re: /(\d{4})\s*[\/\-]\s*(\d{1,2})\s*[\/\-]\s*(\d{1,2})(?!\d)/,
        strict: true,
        fn: m => makeValidDate(Number(m[1]), Number(m[2]), Number(m[3]))
      },
      {
        re: new RegExp('(\\d{4})\\s*年\\s*(' + NUM + ')\\s*月\\s*(' + NUM + ')\\s*(?:日|號)?'),
        strict: true,
        fn: m => makeValidDate(Number(m[1]), cnToNum(m[2]), cnToNum(m[3]))
      },
      {
        re: /(下下|下|這|本|上)?(?:個)?(?:週|周|禮拜|星期)([一二三四五六日天])/,
        fn: m => {
          const target = WD[m[2]], cur = now.getDay(), mon = (cur + 6) % 7; // 以週一為一週開始
          const monday = addDays(now, -mon), offset = (target + 6) % 7;
          const wk = { 下下: 2, 下: 1, 上: -1 }[m[1]] || 0;
          if (m[1]) return addDays(monday, wk * 7 + offset);
          let d = addDays(monday, offset);
          if (d < addDays(now, 0)) d = addDays(d, 7); // 沒說哪週：指最近的下一個
          return d;
        },
        flags: m => ({ relativeWeek: !m[1] })
      },
      {
        re: new RegExp('(' + NUM + ')\\s*月\\s*(' + NUM + ')\\s*(?:日|號)?'),
        strict: true,
        fn: m => makeValidDate(now.getFullYear(), cnToNum(m[1]), cnToNum(m[2])),
        flags: () => ({ monthDay: true })
      },
      {
        re: /(?:^|[^\d\/\-])(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/,
        strict: true,
        fn: m => makeValidDate(now.getFullYear(), Number(m[1]), Number(m[2])),
        textOf: m => m[1] + '/' + m[2],
        flags: () => ({ monthDay: true })
      },
      {
        re: new RegExp('(' + NUM + ')\\s*(?:號|日)(?!本|式|文)'),
        fn: m => {
          const da = cnToNum(m[1]);
          if (!(da >= 1 && da <= 31)) return null;
          let yr = now.getFullYear(), mo = now.getMonth();
          let d = new Date(yr, mo, Math.min(da, daysInMonth(yr, mo + 1)));
          if (d < addDays(now, 0)) {
            mo += 1;
            if (mo > 11) { mo = 0; yr += 1; }
            d = new Date(yr, mo, Math.min(da, daysInMonth(yr, mo + 1))); // 已過就指下個月
          }
          return d;
        },
        flags: m => ({ relativeDayOfMonth: true, dayOfMonth: cnToNum(m[1]) })
      }
    ];
    for (const r of rules) {
      const m = t.match(r.re);
      if (!m) continue;
      const matchedText = r.textOf ? r.textOf(m) : m[0];
      const d = r.fn(m);
      if (!d) {
        if (r.strict) return { text: matchedText, date: '', invalid: true };
        continue;
      }
      const extra = r.flags ? r.flags(m) : {};
      return Object.assign({ text: matchedText, date: ymd(d), invalid: false }, extra);
    }
    return null;
  }

  /** 對行程與待辦，若 X月X日 已過去超過 30 天，自動推到下一年 */
  function resolveFutureDate(dateHit, now) {
    if (!dateHit || !dateHit.date) return '';
    if (!dateHit.monthDay) return dateHit.date;
    const d = new Date(dateHit.date + 'T00:00:00');
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if ((todayStart - d) / 86400000 > 30) {
      const nextYr = makeValidDate(d.getFullYear() + 1, d.getMonth() + 1, d.getDate());
      if (nextYr) return ymd(nextYr);
    }
    return dateHit.date;
  }

  /* ---------- 關鍵字 ---------- */
  // 購物放最後，避免單字「買」搶走娛樂（買書）、交通（買車）、醫療（買藥）、居家（買家具）
  const CAT_WORDS = {
    餐飲: '早餐|午餐|晚餐|宵夜|消夜|早午餐|下午茶|餐|飯|麵|粥|便當|吃|喝|飲料|咖啡|茶|奶茶|火鍋|燒肉|小吃|點心|零食|水果|甜點|蛋糕|麵包|披薩|漢堡|壽司|拉麵|滷味|雞排|鹹酥雞|麥當勞|肯德基|摩斯|星巴克|路易莎|手搖|五十嵐|50嵐|清心|可不可|迷客夏|珍奶|聚餐|外送|食材|菜錢|買菜',
    交通: '捷運|公車|計程車|小黃|uber|高鐵|台鐵|火車|客運|加油|油錢|汽油|停車|機票|車票|車資|車錢|過路費|etag|ubike|youbike|悠遊卡加值|機車|汽車|買車|修車|保養|單車|腳踏車',
    娛樂: '電影|ktv|錢櫃|好樂迪|唱歌|遊戲|課金|旅遊|旅行|住宿|飯店|門票|展覽|演唱會|netflix|spotify|youtube|disney|健身|按摩|書',
    居家: '房租|租金|水費|電費|瓦斯|網路費|電話費|手機費|電信|管理費|家具|家電|清潔|洗衣|修繕',
    醫療: '看醫生|看診|掛號|藥|診所|醫院|牙醫|健保|保健|維他命|眼科|復健',
    購物: '衣服|褲子|鞋|包包|網購|蝦皮|momo|淘寶|日用品|衛生紙|超市|全聯|家樂福|好市多|costco|大創|無印|uniqlo|3c|手機殼|耳機|化妝品|保養品|買'
  };
  const INCOME_WORDS = { 薪水: '薪水|薪資|月薪|工資|發薪', 獎金: '獎金|年終|紅包|分紅|中獎' };
  const INCOME_RE = /薪水|薪資|月薪|工資|發薪|獎金|年終|收入|進帳|入帳|收到|領到|賺|退款|退費|退稅|利息|股利|中獎|撿到/;
  const EVENT_RE = /開會|會議|約|聚餐|吃飯|見面|碰面|面試|看醫生|看診|看牙|牙醫|回診|上課|[\u4e00-\u9fff]課(?!金|稅)|演講|活動|聚會|派對|婚禮|喜宴|生日|出差|拜訪|報告|簡報|比賽|考試|電影|演唱會|旅遊|出發|接機|接送|剪頭髮|洗牙|健身|運動|打球|值班|上班|下班/;
  const TODO_RE = /^(請)?(提醒我|提醒|記得|別忘了|不要忘記|不要忘了|待辦|要記得)|提醒我|記得要|別忘了|待辦/;
  const SUB_RE = /訂閱|月費|年費|每個?月.{0,6}(?:扣款|扣|付|繳)|每年.{0,8}(?:扣款|扣|付|繳|續訂)|自動續訂|續訂|會員費/;
  const REMINDER_RE = new RegExp('(?:提前|提早|前)\\s*(' + NUM + ')\\s*(分鐘|分|小時|天)(?:提醒|通知)?');
  const FUTURE_RE = /明天|明日|明早|明晚|後天|大後天|下下?(?:個)?(?:週|周|禮拜|星期)|下個?月/;
  // FILLER 不誤刪單字「花」「元」「塊」「圓」「錢」「付」，保護「買花」「元氣」「錢櫃」「雞塊」「湯圓」等詞
  const FILLER = /(今天|剛剛|剛才|花了|花掉|花費|付了|共付|總共|一共|大概|大約|左右|元整|塊錢|啊|喔|欸|耶|嗯)/g;
  const EDGE_FILLER_START = /^(?:我|共)\s*/;
  const PARTICLE_RE = /([買吃喝搭坐看去點叫寄繳給])了/g;

  function stripFillers(s) {
    return s
      .replace(FILLER, ' ')
      .replace(PARTICLE_RE, '$1')
      .replace(/(?:^|\s)(?:我|共|的|了)(?=\s|$)/g, ' ')
      .replace(/的$/, '')
      .replace(EDGE_FILLER_START, '');
  }

  function pickCategory(text, kind, cats, learned) {
    const list = (kind === '收入' ? (cats && cats.income) : (cats && cats.expense)) || [];
    const lower = text.toLowerCase();
    // 1. 精準匹配分類名
    const direct = list.find(c => c && lower.indexOf(c.toLowerCase()) >= 0);
    if (direct) return direct;
    // 2. 本機個人詞典（比對最長命中的關鍵字，且對應分類仍存在於 list 中）
    if (learned && typeof learned === 'object') {
      let bestKey = '', bestCat = '';
      for (const k of Object.keys(learned)) {
        if (!k) continue;
        const cat = learned[k];
        if (list.indexOf(cat) < 0) continue;
        if (lower.indexOf(k.toLowerCase()) >= 0 && k.length > bestKey.length) {
          bestKey = k;
          bestCat = cat;
        }
      }
      if (bestCat) return bestCat;
    }
    // 3. 內建關鍵字
    const words = kind === '收入' ? INCOME_WORDS : CAT_WORDS;
    for (const name of Object.keys(words)) {
      if (list.indexOf(name) >= 0 && new RegExp(words[name], 'i').test(text)) return name;
    }
    return list.find(c => /其他/.test(c)) || list[list.length - 1] || '';
  }

  function pickPayment(text, payments, dflt) {
    const list = payments || [];
    let p = dflt || '現金';
    if (/刷卡|信用卡|卡費/.test(text)) p = '信用卡';
    else if (/line\s*pay|街口|apple\s*pay|google\s*pay|全支付|悠遊付|行動支付|一卡通|悠遊卡|台灣pay|pi錢包/i.test(text)) p = '行動支付';
    else if (/現金/.test(text)) p = '現金';
    return list.indexOf(p) >= 0 ? p : (list[0] || p);
  }
  const PAY_WORDS = /(用)?(刷卡|信用卡|line\s*pay|街口|apple\s*pay|google\s*pay|全支付|悠遊付|行動支付|一卡通|悠遊卡|現金)(付款|支付|付)?/gi;

  /** 遮蔽非金額的店名／編號／樓層／量詞，避免誤判為金額（不影響原始備註與標題） */
  function maskNonAmounts(t) {
    return t
      .replace(/7\s*-\s*11/g, ' ')
      .replace(/50\s*嵐|85\s*度\s*[cC]?|3[cC]\b|B\d+/gi, ' ')
      .replace(/(?:台北|去|到|在)\s*101(?!\s*[元塊圓])|101\s*(?:大樓|觀景台|美食街|購物中心)/g, ' ')
      .replace(/第\s*\d+(?:\.\d+)?\s*(?:次|屆|名|位|個|章|集|課|天|週|周|月|年|號|條|項|場|局|輪|季|版|樓)?/g, ' ')
      .replace(/\d+(?:\.\d+)?\s*(?:樓|F|f|室|房|號房|棟|巷|弄|段|出口|月台|車廂|號線|公尺|公里|公分|mm|cm|km|kg|ml|cc|%|％|度|歲|人|位|名|個|份|件|杯|碗|盤|顆|張|支|瓶|盒|包|袋|箱|組|套|台|輛|班|堂|節|場|次|回|遍|分鐘|小時|秒)(?!\s*(?:元|塊|圓))/g, ' ');
  }

  /** 從文字裡找金額：優先有單位「XX元／塊／$」，否則最後一個數字 */
  function findAmount(t) {
    const masked = maskNonAmounts(t);
    const withSuffix = masked.match(/(\d+(?:\.\d+)?)\s*(?:元|塊錢|塊|圓|dollars?)/i);
    if (withSuffix) return { text: withSuffix[0], value: Number(withSuffix[1]), hasUnit: true };
    const withPrefix = masked.match(/(?:NT\$?|\$)\s*(\d+(?:\.\d+)?)/i);
    if (withPrefix) return { text: withPrefix[0], value: Number(withPrefix[1]), hasUnit: true };
    const all = [...masked.matchAll(/(\d+(?:\.\d+)?)/g)];
    if (!all.length) return null;
    const last = all[all.length - 1];
    return { text: last[0], value: Number(last[1]), hasUnit: false };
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
    const defaultPayment = ctx.defaultPayment || '現金';
    let t = seg.trim();
    if (!t) return null;

    // 抽離 #專案 標籤（例如「#日本旅遊 拉麵 350」或「拉麵 350 #日本2026」），避免標籤內數字被誤判成金額
    let project = '';
    const projM = t.match(/#([^\s#,，、;；。]{1,20})/);
    if (projM) {
      project = projM[1].trim().slice(0, 20);
      t = t.replace(projM[0], ' ').replace(/\s+/g, ' ').trim();
      if (!t) return null;
    }

    const times = findTimes(t);
    let rest = t;
    times.forEach(x => { rest = rest.replace(x.text, ' '); });
    rest = rest.replace(/(?:到|至|~|-)\s*$/, ' ').replace(/\s(?:到|至)\s/g, ' ');
    const dateHit = findDate(rest, now);
    if (dateHit && dateHit.invalid) return null;
    if (dateHit) rest = rest.replace(dateHit.text, ' ');

    // 在 findAmount 之前抽離「提前/前 X 分鐘/小時/天」，保留給行程 reminderMinutes
    let reminderMinutes = null;
    const reminder = rest.match(REMINDER_RE);
    if (reminder) {
      const n = cnToNum(reminder[1]);
      if (!isNaN(n)) reminderMinutes = n * ({ 分鐘: 1, 分: 1, 小時: 60, 天: 1440 }[reminder[2]]);
      rest = rest.replace(reminder[0], ' ');
    }

    rest = rest.replace(/(早上|上午|中午|下午|晚上|傍晚|凌晨|半夜|今晚)/g, ' ');
    const restRaw = rest;
    rest = convertAmounts(rest);

    const remainingNums = maskNonAmounts(rest).match(/\d+(?:\.\d+)?/g) || [];
    const multiNumSuspect = remainingNums.length >= 2 ? '單句含多個數字但只拆出一筆，若判錯可按交給 AI 重判' : '';

    // 訂閱
    if (SUB_RE.test(t) && findAmount(rest)) { // 沒有金額的「每月 5 號繳電費」交給下面的週期待辦
      const amt = findAmount(rest);
      const yearly = /年費|每年|一年/.test(t);
      const dayM = t.match(new RegExp('(?:每月|每個月|月)?\\s*(' + NUM + ')\\s*(?:號|日)'));
      let day = dayM ? cnToNum(dayM[1]) : (dateHit && dateHit.date ? Number(dateHit.date.slice(8, 10)) : now.getDate());
      let subMonth = null;
      if (yearly) {
        const moM = t.match(new RegExp('(' + NUM + ')\\s*月'));
        const moVal = moM ? cnToNum(moM[1]) : NaN;
        if (moVal >= 1 && moVal <= 12) subMonth = moVal;
        else if (dateHit && dateHit.date && !dateHit.relativeDayOfMonth && !dateHit.relativeWeek) subMonth = Number(dateHit.date.slice(5, 7));
        else subMonth = now.getMonth() + 1;
      }
      const subReGlobal = new RegExp(SUB_RE.source, 'g');
      const name = clean(stripFillers(
        rest.replace(amt.text, ' ').replace(subReGlobal, ' ').replace(PAY_WORDS, ' ').replace(/(每個?月|每年|一個月|一年|扣款|扣|號|日)/g, ' ')
      )) || '訂閱';
      return {
        item: {
          type: 'subscription', name: name, amount: amt.value, cycle: yearly ? '年' : '月',
          day: Math.min(31, Math.max(1, day || now.getDate())), month: subMonth,
          category: pickCategory(t, '支出', ctx.cats, ctx.learned), payment: pickPayment(t, ctx.payments, '信用卡')
        },
        suspect: multiNumSuspect
      };
    }

    let amt = TODO_RE.test(t) ? null : findAmount(rest);
    // 若句中有明確時間或符合 EVENT_RE，且找到的數字沒有金額單位，不要硬判成記帳
    if (amt && !amt.hasUnit && (times.length > 0 || EVENT_RE.test(t))) {
      amt = null;
    }

    // 記帳：有金額
    if (amt && amt.value > 0) {
      const kind = INCOME_RE.test(t) ? '收入' : '支出';
      let date = dateHit ? dateHit.date : today;
      if (dateHit && dateHit.relativeWeek && date > today) { // 「週五買便當 120」指已經過去的週五
        const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() - 7); date = ymd(d);
      } else if (dateHit && dateHit.relativeDayOfMonth && date > today) { // 「10號繳房租 15000」回推上個月同日
        const d = new Date(date + 'T00:00:00');
        let yr = d.getFullYear(), mo = d.getMonth() - 1;
        if (mo < 0) { mo = 11; yr -= 1; }
        const targetDay = dateHit.dayOfMonth || d.getDate();
        date = ymd(new Date(yr, mo, Math.min(targetDay, daysInMonth(yr, mo + 1))));
      }
      const note = clean(stripFillers(stripAmount(restRaw, amt.value).replace(PAY_WORDS, ' ').replace(/NT\$?|\$/gi, ' ')));
      let suspect = '';
      if (FUTURE_RE.test(t)) suspect = '記帳句含未來時間詞，若判錯可按交給 AI 重判';
      else if (multiNumSuspect) suspect = multiNumSuspect;
      return {
        item: {
          type: 'expense', kind: kind, amount: amt.value, category: pickCategory(t, kind, ctx.cats, ctx.learned),
          payment: pickPayment(t, ctx.payments, defaultPayment), date: date, note: note, project: project
        },
        suspect: suspect
      };
    }

    // 週期：每天／每週X／每月N號／每年
    const repeat = /每天|每日|天天/.test(t) ? 'day' : /每(?:個)?(?:週|周|星期|禮拜)/.test(t) ? 'week' : /每(?:個)?月/.test(t) ? 'month' : /每年/.test(t) ? 'year' : '';

    // 待辦
    if (TODO_RE.test(t) || (repeat && !amt) || (!times.length && !EVENT_RE.test(t) && dateHit && /繳|付|交|買|寄|領|拿|訂|預約|回覆|回電|打給|打電話|處理|準備|完成|整理|申請|報名|換|修|洗|倒/.test(t))) {
      const title = clean(rest.replace(/^(請)?(提醒我|提醒|記得要|記得|別忘了|不要忘記|不要忘了|待辦|要記得)/, ' ').replace(/(提醒我|記得要|記得|別忘了|待辦)/g, ' ')
        .replace(/每(?:個)?(?:週|周|星期|禮拜)|每(?:個)?月|每天|每日|天天|每年|每(?=\s)|每$/g, ' ').replace(/^\s*(我|要|去|得)+/, ''));
      if (!title) return null;
      const dueTime = times[0] ? times[0].hhmm : '';
      const due = dateHit ? resolveFutureDate(dateHit, now) : ((dueTime || repeat) ? today : '');
      return {
        item: { type: 'todo', title: title, due: due, dueTime: dueTime, note: '', repeat: repeat },
        suspect: multiNumSuspect
      };
    }

    // 行程：有時間或日期，或是明顯的約會類字眼
    if (times.length || dateHit || EVENT_RE.test(t)) {
      let title = clean(restRaw.replace(/^(我|要|得|會)+/, '').replace(/(要|得)(去)?/g, ''));
      let location = '';
      const loc = title.match(/^(?:去|到|在)?(.{2,12}?)(?:去|那邊|那裡)?(開會|吃飯|聚餐|見面|碰面|看醫生|看診|看牙|洗牙|上課|面試|拜訪|報到|看電影|看)(.*)$/);
      if (loc && (/(?:去|到|在)/.test(title.slice(0, 1)) || /(醫院|診所|餐廳|公司|大樓|中心|學校|車站|機場|飯店|咖啡|百貨|館|店)/.test(loc[1]))) {
        location = loc[1].replace(/^(去|到|在)/, '');
        title = clean(loc[2] + (loc[3] || '')) || title;
      }
      title = title.replace(/^(去|到|在)/, '');
      if (!title || title.length < 1) return null;
      const start = times[0] ? times[0].hhmm : '';
      let end = times[1] ? times[1].hhmm : '';
      if (start && !end) { const [h, m] = start.split(':').map(Number); end = pad(Math.min(h + 1, 23)) + ':' + pad(h + 1 > 23 ? 59 : m); }
      return {
        item: {
          type: 'event', title: title, date: dateHit ? resolveFutureDate(dateHit, now) : today, allDay: !start, start: start, end: start ? end : '',
          location: location, reminderMinutes: reminderMinutes, note: ''
        },
        suspect: multiNumSuspect
      };
    }
    return null;
  }

  /** 無標點多筆自動切分：當空白分隔的片段各自包含「文字+數字」時自動拆成多筆 */
  function splitSpaceMulti(seg, now) {
    if (SUB_RE.test(seg) || !/\s/.test(seg)) return [seg];
    const rawTokens = seg.split(/\s+/).filter(Boolean);
    if (rawTokens.length < 2) return [seg];
    // 先把獨立金額 token 併回前一個純文字 token（支援「午餐 150元 晚餐 200元」）
    const pureAmtRe = /^(?:NT\$?|\$)?\s*\d+(?:\.\d+)?\s*(?:元|塊錢|塊|圓|dollars?)?$/i;
    const merged = [];
    for (const tok of rawTokens) {
      if (merged.length && pureAmtRe.test(tok) && !/\d/.test(merged[merged.length - 1])) {
        merged[merged.length - 1] += ' ' + tok;
      } else {
        merged.push(tok);
      }
    }
    if (merged.length < 2) return [seg];
    const allHaveTextAndAmt = merged.every(chunk => {
      if (/^#/.test(chunk.trim())) return false;
      if (findTimes(chunk).length) return false;
      const dh = findDate(chunk, now);
      const body = dh ? chunk.replace(dh.text, ' ') : chunk;
      const converted = convertAmounts(body);
      const amt = findAmount(converted);
      if (!amt || !(amt.value > 0)) return false;
      const textOnly = body.replace(amt.text, ' ').replace(/(?:NT\$?|\$|元|塊錢|塊|圓|dollars?|\d+(?:\.\d+)?)/gi, '');
      return /[\u4e00-\u9fffA-Za-z]/.test(textOnly);
    });
    return allHaveTextAndAmt ? merged : [seg];
  }

  function localParse(text, ctx) {
    const src = String(text || '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/，/g, ',').trim();
    if (!src) return { items: [], unknown: [], suspect: '' };
    const segs = src.split(/[,;；。\n]|還有|然後|另外|以及/).map(s => s.trim()).filter(Boolean);
    const items = [], unknown = [];
    let suspect = '';
    segs.forEach(seg => {
      // 「、」分隔多筆記帳：午餐150、晚餐200
      const baseParts = /、/.test(seg) && (seg.match(/\d|[十百千]/g) || []).length > 1 ? seg.split('、') : [seg];
      const parts = [];
      baseParts.forEach(bp => {
        splitSpaceMulti(bp.trim(), ctx.now).forEach(sp => { if (sp) parts.push(sp); });
      });
      parts.forEach(p => {
        const res = parseOne(p, ctx);
        if (res && res.item) {
          items.push(res.item);
          if (!suspect && res.suspect) suspect = res.suspect;
        } else {
          unknown.push(p);
        }
      });
    });
    return { items: items, unknown: unknown, suspect: suspect };
  }

  root.localParse = localParse;
  root.cnToNum = cnToNum;
  if (typeof module !== 'undefined') module.exports = { localParse: localParse, cnToNum: cnToNum };
})(typeof window !== 'undefined' ? window : globalThis);
