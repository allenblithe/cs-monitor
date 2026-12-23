// CS 饰品市场监控 — 数据源 FirePulse（无第三方依赖，Node 18+）
// 运行方式：node monitor.js
// 环境变量（任选其一作为推送通道）：
//   PUSHPLUS_TOKEN      pushplus.plus 的 token
//   FEISHU_WEBHOOK      飞书机器人 webhook
//   DINGTALK_WEBHOOK    钉钉机器人 webhook（需关键词 CS）
//   SERVERCHAN_KEY      Server酱 SendKey
const fs = require('fs');

const FP = 'https://api.firepulse.com.cn';
const STATE_FILE = 'state.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body) {
  try {
    const r = await fetch(FP + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const t = await r.text();
    if (!t.trim()) return null;
    return JSON.parse(t);
  } catch (e) {
    return null;
  }
}

async function getCategory(id) {
  const j = await post('/v1/market/facade/category/info', { category_id: id });
  if (!j || !j.data) return null;
  const b = j.data.index_basic_info;
  return { now: b.current_index, day: b.change_index_percent, high: b.max_index, low: b.min_index, prev: b.previous_day_index };
}

async function getItem(q) {
  const s = await post('/v1/market/facade/wiki/skin_search', { name: q });
  const it = s && s.data && s.data.list && s.data.list[0];
  if (!it) return null;
  const c = await post('/v1/market/facade/quote/detail_price_compare', { id: it.id });
  const d = c && c.data;
  const y = d && d.sell && (d.sell.find((x) => x.name === '悠悠有品') || d.sell[0]);
  return {
    name: it.name,
    price: y ? y.price : it.price,
    today: d ? d.today_ratio : null,
    week: d ? d.week_ratio : null,
    month: d ? d.month_ratio : null,
  };
}

const CATS = [
  [11, '饰品指数'],
  [7, '一代手套'],
  [37, '手套'],
  [43, '武器箱'],
  [2, '千元主战'],
  [123, '中端收藏品'],
  [45, '印花'],
  [44, '探员'],
];

const ITEMS = [
  { q: '手套武器箱', label: '手套武器箱' },
  { q: '驾驶手套 护卫 久经沙场', label: '驾驶手套' },
  { q: 'M4A4 合纵 战痕累累', label: '合纵(战痕)' },
  { q: 'AWP 野火 崭新出厂', label: 'AWP野火' },
  { q: '格洛克 18 型 核子花园 崭新出厂', label: '核子花园' },
  { q: 'AK-47 水栽竹 崭新出厂', label: '水栽竹(FN)' },
  { q: 'M4A4 合纵 崭新出厂', label: '合纵(FN)' },
  { q: '运动手套 树篱迷宫 久经沙场', label: '树篱迷宫' },
  { q: 'AK-47 抽象派 1337 崭新出厂', label: '抽象派' },
];

// 触发表：命中即给出操作
const INDEX_TRIGGERS = [
  { key: 'idx_lt_700', test: (c) => c.idx < 700, op: () => `跌破 700：反弹受阻，先减仓一半`, why: (c) => `指数 ${c.idx} < 700` },
  { key: 'idx_lt_690', test: (c) => c.idx < 690, op: () => `跌破 690：修复失败预警，继续减仓`, why: (c) => `指数 ${c.idx} < 690` },
  { key: 'idx_lt_680', test: (c) => c.idx < 680, op: () => `跌破 680：趋势转弱，清仓`, why: (c) => `指数 ${c.idx} < 680` },
  { key: 'idx_lt_660', test: (c) => c.idx < 660, op: () => `跌破 660：重回弱势，清仓`, why: (c) => `指数 ${c.idx} < 660` },
  { key: 'idx_lt_650', test: (c) => c.idx < 650, op: (c) => `卖 100 个手套箱（按求购价）`, why: (c) => `指数 ${c.idx} < 650` },
  { key: 'idx_lt_646_76', test: (c) => c.idx < 646.76, op: (c) => `再卖剩余 76 个手套箱`, why: (c) => `指数 ${c.idx} < 646.76` },
  { key: 'idx_lt_643_85', test: (c) => c.idx < 643.85, op: (c) => `清仓（剩余全部卖出）`, why: (c) => `指数 ${c.idx} < 643.85` },
  { key: 'idx_lt_630', test: (c) => c.idx < 630, op: () => `下跌延续：若仍有持仓全部清掉，不抄底`, why: (c) => `指数 ${c.idx} < 630` },
  { key: 'idx_lt_611', test: (c) => c.idx < 611, op: () => `跌破 12 月前低（611 一带），新低确认：空仓等待，不抄底`, why: (c) => `指数 ${c.idx} < 611` },
  { key: 'idx_ge_655', test: (c) => c.idx >= 655, op: (c) => `卖 50 个手套箱 + 驾驶手套`, why: (c) => `指数 ${c.idx} ≥ 655` },
  { key: 'idx_ge_660', test: (c) => c.idx >= 660, op: (c) => `卖 60 个手套箱`, why: (c) => `指数 ${c.idx} ≥ 660` },
  { key: 'idx_ge_665', test: (c) => c.idx >= 665, op: (c) => `卖 45 个手套箱，留 21 个`, why: (c) => `指数 ${c.idx} ≥ 665` },
  { key: 'glove_idx_lt_212048', test: (c) => c.gloveIdx != null && c.gloveIdx < 212048, op: () => `手套箱全部清掉`, why: (c) => `一代手套指数 ${c.gloveIdx} < 212,048` },
  { key: 'buy_watch_660', test: (c) => c.idx >= 660, op: () => `进入买入观察：连续 3 日站稳 660 后试仓 10%（约 2,100），只从候选池买`, why: (c) => `指数 ${c.idx} ≥ 660` },
  { key: 'buy_watch_680', test: (c) => c.idx >= 680, op: () => `可加仓 10%`, why: (c) => `指数 ${c.idx} ≥ 680` },
  { key: 'buy_watch_700', test: (c) => c.idx >= 700, op: () => `可加仓 10%`, why: (c) => `指数 ${c.idx} ≥ 700` },
  { key: 'buy_watch_720', test: (c) => c.idx >= 720, op: () => `站上 720：强势延续，可加仓 10%（仅限空仓/轻仓）`, why: (c) => `指数 ${c.idx} ≥ 720` },
  { key: 'buy_watch_750', test: (c) => c.idx >= 750, op: () => `站上 750：轻仓可加 10%；已重仓则按止盈档卖 14 个箱`, why: (c) => `指数 ${c.idx} ≥ 750` },
  { key: 'tp_idx_750', test: (c) => c.idx >= 750, op: () => `止盈：卖 14 个手套箱（1/3）`, why: (c) => `指数 ${c.idx} ≥ 750` },
  { key: 'tp_idx_780', test: (c) => c.idx >= 780, op: () => `止盈：再卖 14 个手套箱`, why: (c) => `指数 ${c.idx} ≥ 780` },
  { key: 'tp_idx_800', test: (c) => c.idx >= 800, op: () => `止盈：清掉剩余手套箱 + 弱势品（G2 等）`, why: (c) => `指数 ${c.idx} ≥ 800` },
];

const ITEM_TRIGGERS = [
  { key: 'box_ge_53', item: '手套武器箱', test: (p) => p >= 53, op: () => `卖 50 个手套箱`, why: (p) => `手套箱 ${p} ≥ 53` },
  { key: 'box_ge_54', item: '手套武器箱', test: (p) => p >= 54, op: () => `卖 60 个手套箱`, why: (p) => `手套箱 ${p} ≥ 54` },
  { key: 'box_ge_60', item: '手套武器箱', test: (p) => p >= 60, op: () => `止盈：卖 14 个手套箱`, why: (p) => `手套箱 ${p} ≥ 60` },
  { key: 'box_ge_62', item: '手套武器箱', test: (p) => p >= 62, op: () => `止盈：再卖 14 个手套箱`, why: (p) => `手套箱 ${p} ≥ 62` },
  { key: 'box_ge_65', item: '手套武器箱', test: (p) => p >= 65, op: () => `止盈：卖剩余 14 个手套箱`, why: (p) => `手套箱 ${p} ≥ 65` },
  { key: 'box_lt_50', item: '手套武器箱', test: (p) => p < 50, op: () => `卖 100 个手套箱`, why: (p) => `手套箱 ${p} < 50` },
  { key: 'glove_ge_3350', item: '驾驶手套', test: (p) => p >= 3350, op: () => `卖出驾驶手套`, why: (p) => `驾驶手套 ${p} ≥ 3350` },
  { key: 'glove_lt_3100', item: '驾驶手套', test: (p) => p < 3100, op: () => `止损卖出驾驶手套`, why: (p) => `驾驶手套 ${p} < 3100` },
  { key: 'glove_box_60', item: '驾驶手套', test: (p, items) => items['手套武器箱'] && items['手套武器箱'].price != null && items['手套武器箱'].price >= 60, op: () => `手套箱到 60：同步卖出驾驶手套`, why: (p, items) => `手套箱 ${items['手套武器箱'].price} ≥ 60（与驾驶手套绑定）` },
  { key: 'he_ge_650', item: '合纵(战痕)', test: (p) => p >= 650, op: () => `卖出合纵(战痕)`, why: (p) => `合纵(战痕) ${p} ≥ 650` },
  { key: 'he_lt_600', item: '合纵(战痕)', test: (p) => p < 600, op: () => `止损卖出合纵(战痕)`, why: (p) => `合纵(战痕) ${p} < 600` },
  { key: 'fire_lt_700', item: 'AWP野火', test: (p) => p < 700, op: () => `止损卖出 AWP野火 2 把`, why: (p) => `AWP野火 ${p} < 700` },
];

// 异动监测（不直接对应操作，提示检查）
const ANOMALY_TRIGGERS = [
  { key: 'anom_idx_up', test: (c) => c.idxDay != null && c.idxDay >= 3, note: (c) => `饰品指数单日 +${c.idxDay}%` },
  { key: 'anom_idx_down', test: (c) => c.idxDay != null && c.idxDay <= -3, note: (c) => `饰品指数单日 ${c.idxDay}%` },
  { key: 'anom_glove_up', test: (c) => c.gloveDay != null && c.gloveDay >= 5, note: (c) => `一代手套单日 +${c.gloveDay}%` },
  { key: 'anom_glove_down', test: (c) => c.gloveDay != null && c.gloveDay <= -5, note: (c) => `一代手套单日 ${c.gloveDay}%` },
];

async function notify(title, lines) {
  const text = [title, ...lines].join('\n');
  const out = [];
  const j = { 'Content-Type': 'application/json' };
  if (process.env.PUSHPLUS_TOKEN) {
    try {
      const r = await fetch('http://www.pushplus.plus/send', {
        method: 'POST', headers: j,
        body: JSON.stringify({ token: process.env.PUSHPLUS_TOKEN, title, content: lines.join('<br>'), template: 'html' }),
        signal: AbortSignal.timeout(15000),
      });
      out.push('pushplus ' + r.status);
    } catch (e) { out.push('pushplus ERR'); }
  }
  if (process.env.FEISHU_WEBHOOK) {
    try {
      const r = await fetch(process.env.FEISHU_WEBHOOK, { method: 'POST', headers: j, body: JSON.stringify({ msg_type: 'text', content: { text } }), signal: AbortSignal.timeout(15000) });
      out.push('feishu ' + r.status);
    } catch (e) { out.push('feishu ERR'); }
  }
  if (process.env.DINGTALK_WEBHOOK) {
    try {
      const r = await fetch(process.env.DINGTALK_WEBHOOK, { method: 'POST', headers: j, body: JSON.stringify({ msgtype: 'text', text: { content: text } }), signal: AbortSignal.timeout(15000) });
      out.push('dingtalk ' + r.status);
    } catch (e) { out.push('dingtalk ERR'); }
  }
  if (process.env.SERVERCHAN_KEY) {
    try {
      const r = await fetch(`https://sctapi.ftqq.com/${process.env.SERVERCHAN_KEY}.send`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ title, desp: lines.join('\n\n') }), signal: AbortSignal.timeout(15000),
      });
      out.push('serverchan ' + r.status);
    } catch (e) { out.push('serverchan ERR'); }
  }
  console.log('[notify]', out.join(', ') || 'no channel configured');
}

(async () => {
  const cat = {};
  for (const [id, name] of CATS) {
    cat[id] = await getCategory(id);
    await sleep(200);
  }
  const idx = cat[11] ? cat[11].now : null;
  const idxDay = cat[11] ? cat[11].day : null;
  const gloveIdx = cat[7] ? cat[7].now : null;
  const gloveDay = cat[7] ? cat[7].day : null;

  const items = {};
  for (const it of ITEMS) {
    items[it.label] = await getItem(it.q);
    await sleep(250);
  }

  const ctx = { idx, idxDay, gloveIdx, gloveDay };
  const fired = [];
  for (const t of INDEX_TRIGGERS) {
    if (idx != null && t.test(ctx)) fired.push({ key: t.key, op: '【操作】' + t.op(ctx), why: t.why(ctx) });
  }
  for (const t of ITEM_TRIGGERS) {
    const it = items[t.item];
    if (it && it.price != null && t.test(it.price, items)) fired.push({ key: t.key, op: '【操作】' + t.op(it.price, items), why: t.why(it.price, items) });
  }
  const anomalies = [];
  for (const t of ANOMALY_TRIGGERS) {
    if (t.test(ctx)) anomalies.push({ key: t.key, note: t.note(ctx) });
  }
  for (const it of ITEMS) {
    const d = items[it.label];
    if (d && d.today != null && Math.abs(d.today) >= 8) {
      anomalies.push({ key: 'anom_item_' + it.label, note: `${it.label} 单日 ${d.today >= 0 ? '+' : ''}${d.today}%` });
    }
  }

  let state = { active: {}, lastSummaryDate: null };
  if (fs.existsSync(STATE_FILE)) {
    try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))); } catch (e) { }
  }
  const activeNow = {};
  fired.forEach((f) => (activeNow[f.key] = true));
  const newly = fired.filter((f) => !state.active[f.key]);
  const anomNew = anomalies.filter((a) => !state.active[a.key]);

  const bj = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
  const today = bj.slice(0, 10);
  const hhmm = bj.slice(11, 16);
  const bjStr = bj.slice(0, 16).replace('T', ' ');

  const snap = [];
  snap.push(`饰品指数 ${idx} (${idxDay}%)｜一代手套 ${gloveIdx} (${gloveDay}%)`);
  if (items['手套武器箱']) snap.push(`手套箱 ${items['手套武器箱'].price}`);
  if (items['驾驶手套']) snap.push(`驾驶手套 ${items['驾驶手套'].price}`);
  if (items['手套武器箱'] && items['驾驶手套'] && items['手套武器箱'].price) snap.push(`手套/箱比价 ${(items['驾驶手套'].price / items['手套武器箱'].price).toFixed(1)}×`);
  if (items['合纵(战痕)']) snap.push(`合纵(战痕) ${items['合纵(战痕)'].price}`);

  if (newly.length || anomNew.length) {
    const lines = [];
    lines.push(`时间(北京): ${bjStr}`);
    if (newly.length) {
      lines.push('【操作清单】');
      newly.forEach((f, i) => lines.push(`${i + 1}. 触发：${f.why}`));
      newly.forEach((f) => lines.push(f.op));
      lines.push('执行：按求购价挂单，触发当天收盘前执行；未列入不操作。');
    }
    if (anomNew.length) {
      lines.push('【异动提示】');
      anomNew.forEach((a) => lines.push('· ' + a.note));
    }
    lines.push('— 市场 —');
    lines.push(...snap);
    lines.push(`总仓位目标：下跌趋势 20-30%；只买龙头+低磨损+在售≥500，止损 -15% 减半 / -25% 清仓。`);
    await notify('CS饰品触发·操作清单', lines);
  }

  if (['1', 'true'].includes(String(process.env.TEST_NOTIFY))) {
    await notify('CS饰品监控测试', [
      `时间: ${bjStr}`,
      ...snap,
      '这是一条手动测试消息：云端 → 钉钉通道已打通。',
    ]);
  }

  if (hhmm >= '23:30' && hhmm <= '23:59' && state.lastSummaryDate !== today) {
    const sum = [];
    sum.push(`今日 ${today} 收盘概况`);
    sum.push(...snap);
    if (fired.length) {
      sum.push('【当前生效触发】');
      fired.forEach((f) => sum.push('· ' + f.why + ' → ' + f.op.replace('【操作】', '')));
    } else {
      sum.push('今日无触发 → 不操作。');
    }
    if (anomalies.length) {
      sum.push('【异动】' + anomalies.map((a) => a.note).join('；'));
    }
    sum.push('明天继续盯：指数 650 / 655 / 660，一代手套 212,048，手套箱 50 / 53 / 54。');
    await notify('CS饰品每日操作清单', sum);
    state.lastSummaryDate = today;
  }

  // 记录异动的 active（用于去重），与触发共用 active
  anomalies.forEach((a) => (activeNow[a.key] = true));
  state.active = activeNow;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`idx=${idx} glove=${gloveIdx} fired=${fired.length} new=${newly.length} anom=${anomalies.length} newAnom=${anomNew.length}`);
})();
