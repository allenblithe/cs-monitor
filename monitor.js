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

async function getItem(q, match) {
  const s = await post('/v1/market/facade/wiki/skin_search', { name: q });
  const list = (s && s.data && s.data.list) || [];
  const it = match ? list.find((x) => match.test(x.name)) : list[0];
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
  { q: 'Tec-9 屠杀者 崭新出厂', label: '屠杀者' },
  { q: 'G2 Esports 2024年上海 全息', match: /全息/, label: 'G2全息' },
  { q: 'AK-47 水栽竹 崭新出厂', label: '水栽竹(FN)' },
  { q: 'M4A4 合纵 崭新出厂', label: '合纵(FN)' },
  { q: '运动手套 树篱迷宫 久经沙场', label: '树篱迷宫' },
  { q: 'AK-47 抽象派 1337 崭新出厂', label: '抽象派' },
];

// 触发表：命中即给出操作
const INDEX_TRIGGERS = [
  { key: 'pull_750', test: (c) => c.idx <= 750, op: () => `750 支撑测试：已到 750 一带，观察是否跌破；不提前接，接回从 730 开始`, why: (c) => `指数 ${c.idx} ≤ 750` },
  { key: 'pull_730', test: (c) => c.idx <= 730, op: () => `回踩 730：进入接回观察区——等缩量 + 2-3 日不创新低 + 收回关键位，再分批`, why: (c) => `指数 ${c.idx} ≤ 730` },
  { key: 'pull_720', test: (c) => c.idx <= 720, op: () => `回踩 720：可开始分批接回（从选品候选池，单品种 ≤ 总资产 20%）`, why: (c) => `指数 ${c.idx} ≤ 720` },
  { key: 'reclaim_725', test: (c) => c.idx >= 725, op: () => `收回 720 上方（≥725）：企稳第一步——若 2-3 日不创新低，可试第一笔（15-20% 仓位）`, why: (c) => `指数 ${c.idx} ≥ 725` },
  { key: 'reclaim_735', test: (c) => c.idx >= 735, op: () => `收回 730 上方（≥735）：企稳增强——第二笔（20-30%）`, why: (c) => `指数 ${c.idx} ≥ 735` },
  { key: 'reclaim_755', test: (c) => c.idx >= 755, op: () => `收回 750（≥755）：修复确认——加仓上限 40-50%`, why: (c) => `指数 ${c.idx} ≥ 755` },
  { key: 'pull_700', test: (c) => c.idx <= 700, op: () => `回踩 700：第二档接回位，确认企稳再加`, why: (c) => `指数 ${c.idx} ≤ 700` },
  { key: 'pull_680', test: (c) => c.idx <= 680, op: () => `回踩 680：第三档接回位（仍需企稳确认）`, why: (c) => `指数 ${c.idx} ≤ 680` },
  { key: 'idx_lt_660', test: (c) => c.idx < 660, op: () => `跌破 660：趋势破坏，不接，空仓等修复`, why: (c) => `指数 ${c.idx} < 660` },
  { key: 'idx_lt_611', test: (c) => c.idx < 611, op: () => `跌破 611（12 月前低）：新低确认，不抄底`, why: (c) => `指数 ${c.idx} < 611` },
  { key: 'idx_ge_780', test: (c) => c.idx >= 780, op: () => `站上 780：不回踩就不追；持仓（屠杀者/G2）按各自计划处理`, why: (c) => `指数 ${c.idx} ≥ 780` },
];

const ITEM_TRIGGERS = [
  { key: 'shashou_ge_700', item: '屠杀者', test: (p) => p >= 700, op: () => `屠杀者到 700：可考虑卖出`, why: (p) => `屠杀者 ${p} ≥ 700` },
  { key: 'shashou_lt_600', item: '屠杀者', test: (p) => p < 600, op: () => `屠杀者跌破 600：重新评估是否止损`, why: (p) => `屠杀者 ${p} < 600` },
  { key: 'g2_ge_47', item: 'G2全息', test: (p) => p >= 47, op: () => `G2 到 47-50 卖出区：卖出 32 张`, why: (p) => `G2全息 ${p} ≥ 47` },
  { key: 'g2_lt_40', item: 'G2全息', test: (p) => p < 40, op: () => `G2 跌破 40：止损 32 张`, why: (p) => `G2全息 ${p} < 40` },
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
    items[it.label] = await getItem(it.q, it.match);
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

  // 数据抓取失败（限流/接口异常）时不要清空 state，否则恢复后会把旧触发当成"新"重复推送
  if (idx == null || ITEMS.some((it) => !items[it.label] || items[it.label].price == null)) {
    console.log(`data incomplete (idx=${idx}) — skip state update`);
    return;
  }

  let state = { active: {}, lastSummaryDate: null };
  if (fs.existsSync(STATE_FILE)) {
    try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_FILE, 'utf8').replace(/^\uFEFF/, ''))); } catch (e) { }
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
  for (const label of ['屠杀者', 'G2全息', '水栽竹(FN)', '合纵(FN)', '树篱迷宫', '抽象派']) {
    if (items[label] && items[label].price != null) snap.push(`${label} ${items[label].price}`);
  }

  if (newly.length || anomNew.length) {
    const lines = [];
    lines.push(`时间(北京): ${bjStr}`);
    if (newly.length) {
      lines.push('【操作清单】');
      newly.forEach((f, i) => lines.push(`${i + 1}. 触发：${f.why}`));
      newly.forEach((f) => lines.push(f.op));
      lines.push('执行：按求购价挂单，触发当天收盘前执行；未列入不操作。');
    }
    if (newly.some((f) => /^reclaim_/.test(f.key))) {
      lines.push('【优先加仓（第一优先）】');
      try {
        const picks = JSON.parse(fs.readFileSync('../data/scan_picks.json', 'utf8'));
        picks.slice(0, 2).forEach((p, i) => {
          lines.push(`${i + 1}. ${p.name} — 买~${p.buy} 止损~${p.stop} 卖~${p.target}（盈亏比 ${p.rr ? p.rr.toFixed(1) : '-'}，板块30日 ${p.sectorD30 == null ? '-' : p.sectorD30.toFixed(0) + '%'}，在售变化 ${p.sellChg == null ? '-' : p.sellChg.toFixed(1) + '%'}）`);
        });
        lines.push('执行：只买首选 1 只（最多 2）；单品种 ≤ 总资产 20%；分两批、跌止损即退。以最近一次选品扫描为准。');
      } catch (e) {
        lines.push('（读取选品扫描失败：先运行 scan_candidates.js 生成 data/scan_picks.json）');
      }
    }
    if (anomNew.length) {
      lines.push('【异动提示】');
      anomNew.forEach((a) => lines.push('· ' + a.note));
    }
    lines.push('— 市场 —');
    lines.push(...snap);
    lines.push(`规则：单品种 ≤ 总资产 20%；在售≥300；枪皮崭新 / 手套略磨久经；回踩企稳再接；不追高、不摊平。`);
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
    sum.push('明天继续盯：回踩接回 730 / 720 / 700 / 680（跌破 660 不接）；持仓：屠杀者 ×1、G2 ×32（约 9% 仓位）。');
    await notify('CS饰品每日操作清单', sum);
    state.lastSummaryDate = today;
  }

  // 记录异动的 active（用于去重），与触发共用 active
  anomalies.forEach((a) => (activeNow[a.key] = true));
  state.active = activeNow;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`idx=${idx} glove=${gloveIdx} fired=${fired.length} new=${newly.length} anom=${anomalies.length} newAnom=${anomNew.length}`);
})();
