// CS 饰品市场监控 — 数据源 FirePulse（无第三方依赖，Node 18+）
// 运行方式：node monitor.js
// 环境变量（任选其一作为推送通道）：
//   PUSHPLUS_TOKEN      pushplus.plus 的 token
//   FEISHU_WEBHOOK      飞书机器人 webhook https://open.feishu.cn/open-apis/bot/v2/hook/xxx
//   DINGTALK_WEBHOOK    钉钉机器人 webhook（需自定义关键词，建议设为"CS"或"饰品"）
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

// ---------- 采集 ----------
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

// ---------- 触发规则 ----------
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

const INDEX_TRIGGERS = [
  { key: 'idx_lt_650', test: (c) => c.idx < 650, text: (c) => `饰品指数 ${c.idx} < 650 → 卖 100 个手套箱（按求购价）` },
  { key: 'idx_lt_646_76', test: (c) => c.idx < 646.76, text: (c) => `饰品指数 ${c.idx} < 646.76 → 再卖剩余 76 个` },
  { key: 'idx_lt_643_85', test: (c) => c.idx < 643.85, text: (c) => `饰品指数 ${c.idx} < 643.85 → 清仓` },
  { key: 'idx_ge_655', test: (c) => c.idx >= 655, text: (c) => `饰品指数 ${c.idx} ≥ 655 → 卖 50 个手套箱 + 驾驶手套` },
  { key: 'idx_ge_660', test: (c) => c.idx >= 660, text: (c) => `饰品指数 ${c.idx} ≥ 660 → 卖 60 个` },
  { key: 'idx_ge_665', test: (c) => c.idx >= 665, text: (c) => `饰品指数 ${c.idx} ≥ 665 → 卖 45 个，留 21 个` },
  { key: 'glove_idx_lt_212048', test: (c) => c.gloveIdx != null && c.gloveIdx < 212048, text: (c) => `一代手套指数 ${c.gloveIdx} < 212,048 → 手套箱全清` },
  { key: 'buy_watch_660', test: (c) => c.idx >= 660, text: (c) => `饰品指数 ${c.idx} ≥ 660 → 进入买入观察：连续 3 日站稳后可试仓 10%（约 2,100），只从候选池买` },
  { key: 'buy_watch_680', test: (c) => c.idx >= 680, text: (c) => `饰品指数 ${c.idx} ≥ 680 → 可加仓 10%` },
  { key: 'buy_watch_700', test: (c) => c.idx >= 700, text: (c) => `饰品指数 ${c.idx} ≥ 700 → 可加仓 10%` },
];

const ITEM_TRIGGERS = [
  { key: 'box_ge_53', item: '手套武器箱', test: (p) => p >= 53, text: (p) => `手套箱 ${p} ≥ 53 → 卖 50 个` },
  { key: 'box_ge_54', item: '手套武器箱', test: (p) => p >= 54, text: (p) => `手套箱 ${p} ≥ 54 → 卖 60 个` },
  { key: 'box_lt_50', item: '手套武器箱', test: (p) => p < 50, text: (p) => `手套箱 ${p} < 50 → 卖 100 个` },
  { key: 'glove_ge_3350', item: '驾驶手套', test: (p) => p >= 3350, text: (p) => `驾驶手套 ${p} ≥ 3350 → 卖出` },
  { key: 'glove_lt_3100', item: '驾驶手套', test: (p) => p < 3100, text: (p) => `驾驶手套 ${p} < 3100 → 止损` },
  { key: 'he_ge_650', item: '合纵(战痕)', test: (p) => p >= 650, text: (p) => `合纵(战痕) ${p} ≥ 650 → 卖出` },
  { key: 'he_lt_600', item: '合纵(战痕)', test: (p) => p < 600, text: (p) => `合纵(战痕) ${p} < 600 → 止损` },
  { key: 'fire_lt_700', item: 'AWP野火', test: (p) => p < 700, text: (p) => `AWP野火 ${p} < 700 → 止损卖 2` },
];

// ---------- 推送 ----------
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

// ---------- 主流程 ----------
(async () => {
  const cat = {};
  for (const [id, name] of CATS) {
    cat[id] = await getCategory(id);
    await sleep(200);
  }
  const idx = cat[11] ? cat[11].now : null;
  const gloveIdx = cat[7] ? cat[7].now : null;

  const items = {};
  for (const it of ITEMS) {
    items[it.label] = await getItem(it.q);
    await sleep(250);
  }

  // 触发评估
  const ctx = { idx, gloveIdx };
  const fired = [];
  for (const t of INDEX_TRIGGERS) {
    if (idx != null && t.test(ctx)) fired.push({ key: t.key, text: t.text(ctx) });
  }
  for (const t of ITEM_TRIGGERS) {
    const it = items[t.item];
    if (it && it.price != null && t.test(it.price)) fired.push({ key: t.key, text: t.text(it.price) });
  }

  // 状态去重
  let state = { active: {}, lastSummaryDate: null };
  if (fs.existsSync(STATE_FILE)) {
    try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))); } catch (e) { }
  }
  const activeNow = {};
  fired.forEach((f) => (activeNow[f.key] = true));
  const newly = fired.filter((f) => !state.active[f.key]);

  const bj = new Date(Date.now() + 8 * 3600 * 1000).toISOString(); // 北京时间
  const today = bj.slice(0, 10);
  const hhmm = bj.slice(11, 16);

  const lines = [];
  lines.push(`时间(北京): ${bj.slice(0, 16).replace('T', ' ')}`);
  lines.push('— 板块 —');
  for (const [id, name] of CATS) {
    const c = cat[id];
    if (c) lines.push(`${name}: ${c.now} (${c.day > 0 ? '+' : ''}${c.day}%)`);
  }
  lines.push('— 持仓 —');
  for (const it of ITEMS) {
    const d = items[it.label];
    if (d) lines.push(`${it.label}: ${d.price} (今 ${d.today}% / 周 ${d.week}%)`);
  }

  if (newly.length) {
    lines.push('— 新触发 —');
    newly.forEach((f) => lines.push('• ' + f.text));
    await notify('CS饰品触发提醒', lines);
  }

  // 手动测试：workflow_dispatch 勾选 test 后发送一条测试消息
  if (['1', 'true'].includes(String(process.env.TEST_NOTIFY))) {
    await notify('CS饰品监控测试', [
      `时间: ${bj.slice(0, 16).replace('T', ' ')}`,
      `饰品指数: ${idx}｜一代手套: ${gloveIdx}`,
      '这是一条手动测试消息，说明云端 → 钉钉通道已打通。',
    ]);
  }

  // 每日 23:30（北京时间）摘要：无论是否触发都推送一次
  if (hhmm >= '23:30' && hhmm <= '23:59' && state.lastSummaryDate !== today) {
    const sum = [];
    sum.push(`今日 ${today} 收盘概况`);
    sum.push(`饰品指数 ${idx} (${cat[11] ? cat[11].day : '?'}%)｜一代手套 ${gloveIdx}`);
    if (items['手套武器箱']) sum.push(`手套箱 ${items['手套武器箱'].price}`);
    if (fired.length) {
      sum.push('当前生效触发：');
      fired.forEach((f) => sum.push('• ' + f.text));
    } else {
      sum.push('今日无触发 → 不操作。');
    }
    await notify('CS饰品每日操作清单', sum);
    state.lastSummaryDate = today;
  }

  state.active = activeNow;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`idx=${idx} glove=${gloveIdx} fired=${fired.length} new=${newly.length}`);
})();
