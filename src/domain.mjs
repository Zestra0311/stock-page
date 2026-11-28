export const VERSION = '0.1.0';
export const FORMULA_VERSION = '1.0.0';
export const n = (v) =>
  v === null || v === undefined || v === '' || v === '-' || !Number.isFinite(Number(v))
    ? null
    : Number(v);
export function shanghai(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}
export function validDate(s) {
  return (
    typeof s === 'string' &&
    /^20\d{2}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export const compactDate = (s) => s.replaceAll('-', '');
export function market(code) {
  return /^(4|8|92)/.test(code)
    ? '北交所'
    : /^(688|689)/.test(code)
      ? '科创板'
      : /^(300|301)/.test(code)
        ? '创业板'
        : '主板';
}
export function exchange(code) {
  return market(code) === '北交所' ? 'bj' : code.startsWith('6') ? 'sh' : 'sz';
}
export const moneyEqual = (a, b) =>
  n(a) !== null && n(b) !== null && Math.round(a * 100) === Math.round(b * 100);
export function classify(q) {
  if (!(q.close > 0 && q.volume > 0)) return '停牌/无成交';
  if (!(q.upper > 0 && q.lower > 0 && q.upper > q.lower)) return '未核定';
  if (moneyEqual(q.close, q.upper)) return '涨停';
  if (moneyEqual(q.close, q.lower)) return '跌停';
  if (q.high >= q.upper - 0.004) return '炸板';
  return '普通';
}
export const avg = (xs) => {
  const v = xs.filter((x) => n(x) !== null);
  return v.length ? v.reduce((a, b) => a + Number(b), 0) / v.length : null;
};
export function statistics(rows, full = false) {
  const count = (s) => rows.filter((r) => r.state === s).length,
    up = count('涨停'),
    broken = count('炸板');
  const unknown = rows.filter((r) => r.state === '未核定').length;
  const traded = rows.filter((r) => r.volume > 0);
  return {
    up,
    down: count('跌停'),
    broken,
    seal: up + broken ? (100 * up) / (up + broken) : null,
    chain: rows.filter((r) => r.state === '涨停' && r.height >= 2).length,
    first: rows.filter((r) => r.state === '涨停' && r.height === 1).length,
    unknownHeight: rows.filter((r) => r.state === '涨停' && r.height === null).length,
    max: Math.max(0, ...rows.filter((r) => r.state === '涨停').map((r) => r.height || 0)),
    unknown,
    advances: full ? traded.filter((r) => r.pct > 0).length : null,
    declines: full ? traded.filter((r) => r.pct < 0).length : null,
    flat: full ? traded.filter((r) => r.pct === 0).length : null,
    amount: full
      ? rows.filter((r) => r.market !== '北交所').reduce((a, r) => a + (r.amount || 0), 0)
      : null,
    bigUp: full ? traded.filter((r) => r.pct >= 5).length : null,
    bigDown: full ? traded.filter((r) => r.pct <= -5).length : null,
    rebound: full ? traded.filter((r) => r.low > 0 && r.close / r.low - 1 >= 0.05).length : null,
    retreat: full ? traded.filter((r) => r.high > 0 && r.close / r.high - 1 <= -0.05).length : null,
    twenty: rows.filter((r) => r.state === '涨停' && ['创业板', '科创板'].includes(r.market))
      .length,
    h2: rows.filter((r) => r.state === '涨停' && r.height === 2).length,
    h3: rows.filter((r) => r.state === '涨停' && r.height === 3).length,
    h4: rows.filter((r) => r.state === '涨停' && r.height >= 4).length,
    sampled: rows.length,
    markets: Object.fromEntries(
      ['主板', '创业板', '科创板', '北交所'].map((m) => [
        m,
        rows.filter((r) => r.market === m).length,
      ]),
    ),
    st: rows.filter((r) => r.st).length,
  };
}
export function themeRank(rows) {
  const groups = new Map();
  for (const r of rows.filter((r) => r.state === '涨停'))
    for (const label of [...new Set(r.themes || [])]) {
      if (!label) continue;
      if (!groups.has(label))
        groups.set(label, {
          name: label,
          count: 0,
          chain: 0,
          max: 0,
          amount: 0,
          stocks: [],
          source: '同花顺涨停原因聚合',
          rankType: '本站按涨停家数排序，非同花顺官方强度',
        });
      const g = groups.get(label);
      g.count++;
      g.chain += r.height >= 2 ? 1 : 0;
      g.max = Math.max(g.max, r.height || 0);
      g.amount += r.amount || 0;
      g.stocks.push(r);
    }
  return [...groups.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.max - a.max ||
        b.chain - a.chain ||
        a.name.localeCompare(b.name, 'zh'),
    )
    .map((g, i) => ({
      ...g,
      rank: i + 1,
      stocks: g.stocks.sort(
        (a, b) => (b.height || 0) - (a.height || 0) || a.code.localeCompare(b.code),
      ),
    }));
}
export function enrichHeights(rows, previous, twoAgo) {
  const prev = new Map(previous?.map((r) => [r.code, r])),
    old = new Map(twoAgo?.map((r) => [r.code, r]));
  return rows.map((r) => {
    const p = prev.get(r.code);
    let height = r.height ?? null;
    if (r.state === '涨停' && height === null) {
      if (p?.state === '涨停' && p.height !== null) height = p.height + 1;
      else if (p && ['普通', '炸板', '跌停'].includes(p.state)) height = 1;
    }
    return {
      ...r,
      height: r.state === '涨停' ? height : 0,
      reverse:
        r.state === '涨停' &&
        !!p &&
        ['普通', '炸板', '跌停'].includes(p.state) &&
        old.get(r.code)?.state === '涨停',
    };
  });
}
export function filterRows(rows, params) {
  const marketFilter = params.get('market') || '全部',
    type = params.get('type') || '全部',
    query = (params.get('q') || '').toLowerCase();
  return rows.filter(
    (r) =>
      (marketFilter === '全部' || (marketFilter === 'ST' ? r.st : r.market === marketFilter)) &&
      (!query || `${r.code} ${r.name} ${r.reason || ''}`.toLowerCase().includes(query)) &&
      (type === '全部' ||
        (type === '连板' && r.state === '涨停' && r.height >= 2) ||
        (type === '首板' && r.state === '涨停' && r.height === 1) ||
        (type === '反包' && r.reverse) ||
        r.state === type),
  );
}
export const METRICS = [
  [
    '统计范围',
    '基础行情含沪深京 A 股，包含 ST。ST 是附加标签，不重复计数。历史仅有股票池时标注为部分覆盖，不推算全市场涨跌家数。',
  ],
  [
    '涨停 / 跌停 / 炸板',
    '最新日用来源的实际涨跌停价格逐股比对，精确到分；收盘涨停为涨停，最高价触及涨停但收盘未封住为炸板。无有效限价时标未核定，不用固定 5% / 10% / 20% / 30% 倒推。历史使用当日渠道股票池。',
  ],
  [
    '封板率',
    '涨停家数 ÷（涨停家数＋炸板家数）×100%。分母为零时为空。部分数据覆盖下仅代表已获取的股票池。',
  ],
  [
    '连板与反包',
    '优先采用来源明确的连续涨停天数；N 天 M 板不直接视为 M 连板。补算只沿相邻市场交易日，缺失或停牌不跨越。反包：T−2 涨停、T−1 可评估且未涨停、T 日再次涨停。历史不足显示未核定。',
  ],
  [
    '题材排名',
    '采用同花顺当日涨停原因标签，按涨停数、最高连板、连板数排序。属于本站聚合，不是同花顺官方强度。成交额仅为题材中涨停成分股成交额。一个股票可计入多个题材，全市场去重。A–E 是当天前五名。',
  ],
  [
    '昨日涨停股表现',
    '昨日涨停股票今日涨跌幅的等权平均，缺失和停牌剔除，同时披露有效样本数。开盘至收盘表现＝（收盘÷开盘−1）×100%，是价格统计而非可实现交易收益。',
  ],
  [
    '断板率与断板表现',
    '昨日连板股中今日未继续涨停的数量÷今日可评估的昨日连板股数量。断板日及后续 1～4 个交易日按单日涨跌幅分开统计；不以缺失代替下跌。',
  ],
  [
    'T+1 / T+2 / 累计表现',
    'T+1、T+2 为入选日后市场交易日，停牌显示空值而不顺延。单日涨跌幅采用来源口径；累计表现连乘每日收益率。跨越缺失值时累计值为空。个股历史曲线采用前复权 K 线；历史题材不使用今天的归属倒填。',
  ],
  [
    'MA3 / 偏离度',
    '最近 3 个连续市场交易日涨停数的平均值；偏离度＝当天涨停数÷MA3−1。任一天缺失、覆盖口径不同或 MA3 为零时为空。',
  ],
  [
    '成交额与情绪阈值',
    '两市成交额为沪深 A 股成交额总和（不含北交所）。上涨/下跌按有效当日交易数据统计。大涨/大跌阈值±5%；低点回升＝收盘÷最低−1；高点回撤＝收盘÷最高−1，阈值±5%。',
  ],
  [
    '版本与修订',
    '公式版本 ' +
      FORMULA_VERSION +
      '。每次导出携带数据日期、数据源、覆盖范围和公式版本。原始接口响应落本机 data/raw；修订覆盖同日快照前保留原始响应。代码发布与公式版本分开记录。',
  ],
];
