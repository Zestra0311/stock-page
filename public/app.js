const $ = (s) => document.querySelector(s),
  escape = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
const pages = [
  ['overview', '市场总览', '从市场情绪，到题材与个股。'],
  ['limits', '涨停复盘', '涨停、连板、反包与炸板，逐项核对。'],
  ['themes', '题材梯队', '每日前五题材，沿交易日观察梯队变化。'],
  ['height', '连板高度', '晋级、断板与市场高度的演变。'],
  ['tracking', '个股跟踪', '按涨停入选日，持续观察后续交易日表现。'],
  ['ranking', '板块排行', '同花顺涨停原因标签 · 本站聚合排名。'],
  ['data', '数据管理', '更新计划、历史补全、任务记录与备份。'],
  ['docs', '指标说明', '来源、定义、公式与版本，都有据可查。'],
];
const state = {
  page: localStorage.getItem('page') || 'overview',
  date: '',
  year: '',
  market: '全部',
  type: '涨停',
  query: '',
  sort: 'height',
  measure: 'daily',
  boot: null,
  snap: null,
  timeline: [],
  grid: null,
  job: null,
  loading: false,
};
if (!pages.some((p) => p[0] === state.page)) state.page = 'overview';
let loadSeq = 0;
const num = (v, d = 2) =>
  v === null || v === undefined || !Number.isFinite(Number(v))
    ? '—'
    : Number(v).toLocaleString('zh-CN', { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (v) =>
  v === null || v === undefined
    ? '—'
    : `<span class="${v >= 0 ? 'up' : 'down'}">${v > 0 ? '+' : ''}${num(v)}%</span>`;
const plainPct = (v) =>
  v === null || v === undefined ? null : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%';
const message = (text, error = false) => {
  $('#feedback').textContent = text;
  $('#feedback').classList.toggle('error', error);
};
async function api(url, data) {
  const res = await fetch(
    url,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Stock-Token': state.boot?.token || '' },
          body: JSON.stringify(data),
        },
  );
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || '请求失败');
  return result;
}
function panel(title, body, extra = '') {
  return `<section class="panel"><div class="panelhead"><h2>${title}</h2>${extra}</div>${body}</section>`;
}
function table(columns, rows, cls = '') {
  return `<div class="tablewrap"><table class="${cls}"><thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map((row) => '<tr>' + row.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') : `<tr><td colspan="${columns.length}" class="empty">没有符合条件的数据</td></tr>`}</tbody></table></div>`;
}
function stock(r) {
  return `<button class="link" data-stock="${escape(r.code)}">${escape(r.name)}<span class="stockcode">${escape(r.code)} · ${escape(r.market)}${r.st ? ' · ST' : ''}</span></button>`;
}
function saveGrid(columns, rows, title) {
  state.grid = {
    columns,
    rows,
    title,
    date: state.date,
    range: state.from && state.to ? state.from + ' 至 ' + state.to : state.year + '年度',
  };
}
const button = (text, action, primary = false) =>
  `<button class="button ${primary ? 'primary' : ''}" data-action="${action}">${text}</button>`;
function filterBar() {
  return `<div class="history-row"><input class="control" id="search" aria-label="搜索股票" placeholder="搜索股票、代码、题材" value="${escape(state.query)}"><select class="control" id="market" aria-label="市场筛选">${['全部', '主板', '创业板', '科创板', '北交所', 'ST'].map((s) => `<option ${state.market === s ? 'selected' : ''}>${s}</option>`).join('')}</select><span class="spacer"></span><select class="control" id="sort" aria-label="排序"><option value="height" ${state.sort === 'height' ? 'selected' : ''}>连板高度优先</option><option value="turnover" ${state.sort === 'turnover' ? 'selected' : ''}>换手率从高到低</option><option value="pct" ${state.sort === 'pct' ? 'selected' : ''}>涨幅从高到低</option></select></div>`;
}
function selectedRows() {
  const p = state.query.toLowerCase();
  return (state.snap?.rows || [])
    .filter(
      (r) =>
        (state.market === '全部' || (state.market === 'ST' && r.st) || r.market === state.market) &&
        (!p || `${r.code} ${r.name} ${r.reason || ''}`.toLowerCase().includes(p)),
    )
    .sort((a, b) => (b[state.sort] ?? -Infinity) - (a[state.sort] ?? -Infinity));
}
function overview() {
  const s = state.snap.stats,
    x = state.snap.summary;
  const columns = [
    '交易日',
    '覆盖',
    '成交额/亿元',
    '上涨',
    '下跌',
    '涨停',
    '跌停',
    '炸板',
    '封板率',
    '连板',
    '最高板',
    '昨日涨停表现',
    '有效样本',
    '断板率',
    'MA3',
    '偏离度',
    '大涨≥5%',
    '大跌≤-5%',
    '低点回升≥5%',
    '高点回撤≥5%',
    '首板',
    '2板',
    '3板',
    '4板+',
    '开盘至收盘均值',
    '断板第1日均值',
    '断板第2日均值',
    '断板第3日均值',
    '断板第4日均值',
  ];
  const plain = state.timeline
    .map((t) => {
      const a = t.summary,
        b = a.stats;
      return [
        t.date,
        a.full ? '全市场' : '部分',
        b.amount === null ? null : Math.round(b.amount / 1e6) / 100,
        b.advances,
        b.declines,
        b.up,
        b.down,
        b.broken,
        plainPct(b.seal),
        b.chain,
        b.max,
        plainPct(a.previousReturn),
        a.previousSamples,
        plainPct(a.breakRate),
        a.ma3 === null ? null : +a.ma3.toFixed(2),
        plainPct(a.deviation),
        b.bigUp,
        b.bigDown,
        b.rebound,
        b.retreat,
        b.first,
        b.h2,
        b.h3,
        b.h4,
        plainPct(a.previousOpenReturn),
        ...Array.from({ length: 4 }, (_, i) => plainPct(a.breaks?.[i]?.average)),
      ];
    })
    .reverse();
  saveGrid(columns, plain, '市场总览');
  const recent = state.timeline.slice(-10);
  const max = Math.max(1, ...recent.map((t) => t.summary.stats.up || 0));
  return `<div class="metrics">${[
    [
      '两市成交额',
      s.amount === null ? '—' : num(s.amount / 1e8),
      '亿元',
      s.amount === null ? '历史仅有股票池' : '沪深 A 股，不含北交所',
    ],
    ['涨停家数', s.up ?? '—', '家', `已知连板 ${s.chain} · 高度未核定 ${s.unknownHeight}`],
    ['封板率', num(s.seal), '%', `炸板 ${s.broken ?? '—'} 家`],
    ['最高连板', s.max || '—', '板', '仅统计可核定高度'],
  ]
    .map(
      (v, i) =>
        `<section class="metric"><div class="label">${v[0]}</div><div class="value ${i === 1 ? 'up' : ''}">${v[1]}<small>${v[2]}</small></div><div class="muted">${v[3]}</div></section>`,
    )
    .join(
      '',
    )}</div><div class="panels">${panel('涨停家数 · 最近快照', `<div class="panelbody"><div class="chartbars" role="img" aria-label="最近交易日涨停家数">${recent.map((t) => `<div class="barcol"><span>${t.summary.stats.up ?? '—'}</span><i style="height:${(100 * (t.summary.stats.up || 0)) / max}px"></i><small>${t.date.slice(5)}</small></div>`).join('')}</div><div class="foot">单位：家 · 不同覆盖范围的快照不可直接比较</div></div>`)}${panel(
    '题材 TOP 5',
    `<div class="panelbody">${
      state.snap.themes
        .slice(0, 5)
        .map(
          (t, i) =>
            `<div class="minirow"><button class="link" data-theme="${escape(t.name)}">${escape(t.name)}</button><div class="track"><span style="width:${(100 * t.count) / (state.snap.themes[0]?.count || 1)}%"></span></div><span>${t.count}</span></div>`,
        )
        .join('') || '<div class="empty">题材数据未获取</div>'
    }<div class="muted">同花顺标签 · 本站按涨停家数聚合</div></div>`,
  )}</div>${panel('昨日涨停与市场情绪', `<div class="detailgrid panelbody"><div><span class="muted">昨日涨停股今日平均表现</span><h2>${pct(x.previousReturn)}</h2><small>有效 ${x.previousSamples} / 昨日 ${x.previousTotal} 只</small></div><div><span class="muted">昨日连板股断板率</span><h2>${num(x.breakRate)}%</h2><small>可评估 ${x.breakSamples} 只</small></div><div><span class="muted">20cm 涨停 / 2板 / 3板 / 4板+</span><h2>${s.twenty} / ${s.h2} / ${s.h3} / ${s.h4}</h2></div></div>`)}${panel(
    '市场情绪 · 逐日复盘',
    table(
      columns,
      plain.map((r) => r.map((v) => (v === null ? '—' : escape(v)))),
    ),
    `<span class="muted">${state.timeline.length} 个快照 · 支持横向滚动</span>`,
  )}`;
}
function limits() {
  let rows = selectedRows().filter(
    (r) =>
      state.type === '全部' ||
      (state.type === '连板' && r.state === '涨停' && r.height >= 2) ||
      (state.type === '首板' && r.state === '涨停' && r.height === 1) ||
      (state.type === '反包' && r.reverse) ||
      r.state === state.type,
  );
  const c = [
    '股票',
    '代码',
    '市场',
    'ST',
    '高度',
    '涨停原因/题材',
    '收盘价',
    '涨跌幅',
    '换手率',
    '流通值/亿元',
    '状态',
    '首次封板',
    '数据源',
  ];
  saveGrid(
    c,
    rows.map((r) => [
      r.name,
      r.code,
      r.market,
      r.st ? '是' : '否',
      r.height,
      r.reason,
      r.close,
      plainPct(r.pct),
      r.turnover,
      r.floatValue === null ? null : +(r.floatValue / 1e8).toFixed(2),
      r.state,
      r.firstTime,
      r.source,
    ]),
    '涨停复盘',
  );
  return `<div class="tabs">${['涨停', '连板', '首板', '反包', '炸板', '跌停', '全部'].map((t) => `<button data-type="${t}" aria-pressed="${state.type === t}">${t}</button>`).join('')}</div>${filterBar()}${panel(
    '当日股票明细',
    table(
      ['股票 / 代码', '高度', '涨停原因 / 题材', '收盘价', '涨跌幅', '换手率', '流通值/亿', '状态'],
      rows.map((r) => [
        stock(r),
        r.height === null ? '未核定' : r.height ? `<span class="pill">${r.height}板</span>` : '—',
        `<span class="reason">${escape(r.reason || r.industry || '未提供')}</span>`,
        num(r.close),
        pct(r.pct),
        num(r.turnover) + '%',
        num(r.floatValue === null ? null : r.floatValue / 1e8),
        escape(r.reverse ? '反包' : r.state),
      ]),
    ),
    `<span class="muted">${rows.length} 只 · 点击股票查看详情</span>`,
  )}`;
}
function themesPage() {
  const days = state.timeline.slice(-15);
  const c = ['交易日', '排名', '题材', '涨停家数', '最高板', '股票', '代码', '连板高度'];
  saveGrid(
    c,
    days.flatMap((d) =>
      d.themes.flatMap((t) =>
        t.stocks.map((r) => [d.date, t.rank, t.name, t.count, t.max, r.name, r.code, r.height]),
      ),
    ),
    '题材梯队',
  );
  const rows = ['A', 'B', 'C', 'D', 'E'].map((name, i) => [
    name,
    ...days.map((d) => {
      const t = d.themes[i];
      return t
        ? `<button class="link" data-theme="${escape(t.name)}" data-date="${d.date}">${escape(t.name)}</button> <span class="badge">${t.count} 家</span>${t.stocks
            .slice(0, 6)
            .map(
              (r) =>
                `<div class="tile ${r.height >= 3 ? 'leader' : ''}"><button class="link" data-stock="${r.code}" data-date="${d.date}">${escape(r.name)}</button><b>${r.height ?? '?'}板</b></div>`,
            )
            .join(
              '',
            )}${t.stocks.length > 6 ? '<small class="muted">另 ' + (t.stocks.length - 6) + ' 只，点击题材查看</small>' : ''}`
        : '—';
    }),
  ]);
  return panel(
    '每日前五题材 · 横向对照',
    table(['排名', ...days.map((d) => d.date)], rows, 'compare'),
    '<span class="muted">同花顺标签 · 本站排名 · 最近15个已存快照</span>',
  );
}
function heightPage() {
  const days = state.timeline.slice(-20),
    max = Math.min(40, Math.max(5, ...days.map((d) => d.summary.stats.max)));
  const rows = Array.from({ length: max }, (_, i) => max - i).map((h) => [
    h + '板',
    ...days.map((d) => {
      const found = d.leaders.filter((r) => r.height === h);
      return (
        found
          .map(
            (r) =>
              `<button class="link step" data-stock="${r.code}" data-date="${d.date}">${escape(r.name)}</button>`,
          )
          .join('<br>') || '—'
      );
    }),
  ]);
  saveGrid(
    ['交易日', '股票', '代码', '连板高度', '题材'],
    days.flatMap((d) => d.leaders.map((r) => [d.date, r.name, r.code, r.height, r.reason])),
    '连板高度',
  );
  return panel(
    '连板高度演变',
    table(['高度', ...days.map((d) => d.date)], rows, 'flowtable'),
    '<span class="muted">2板及以上 · 同高度全部列出</span>',
  );
}
function trackingPage() {
  const t = state.tracking || { days: [], rows: [] };
  const cols = ['股票', '代码', '题材', ...t.days];
  saveGrid(
    cols,
    t.rows.map((r) => [
      r.name,
      r.code,
      r.reason,
      ...r.values.map((v) => plainPct(state.measure === 'daily' ? v.pct : v.cumulative)),
    ]),
    '个股跟踪',
  );
  return `${filterBar()}<div class="history-row"><span class="pill">${state.date} 涨停组 · ${t.rows.length} 只</span><span class="spacer"></span><select class="control" id="measure" aria-label="收益口径"><option value="daily" ${state.measure === 'daily' ? 'selected' : ''}>每日涨跌幅</option><option value="cumulative" ${state.measure === 'cumulative' ? 'selected' : ''}>累计涨跌幅</option></select>${button('补齐跟踪行情', 'tracking-refresh')}</div>${panel(
    '入选后的表现',
    table(
      ['股票', '题材', ...t.days],
      t.rows.map((r) => [
        stock(r),
        `<span class="reason">${escape(r.reason || '未提供')}</span>`,
        ...r.values.map((v) => {
          const n = state.measure === 'daily' ? v.pct : v.cumulative;
          return `<span class="${n === null ? 'muted' : n >= 0 ? 'heatup' : 'heatdown'}" style="display:block;padding:8px">${pct(n)}</span>`;
        }),
      ]),
    ),
    `<span class="muted">未来、缺失或停牌显示“—”，不顺延</span>`,
  )}`;
}
function ranking() {
  const rows = state.snap.themes;
  saveGrid(
    ['排名', '题材', '涨停数', '连板数', '最高连板', '涨停股成交额/亿元', '来源'],
    rows.map((t) => [
      t.rank,
      t.name,
      t.count,
      t.chain,
      t.max,
      +(t.amount / 1e8).toFixed(2),
      t.source,
    ]),
    '板块排行',
  );
  return panel(
    '题材热度排行',
    table(
      ['排名 / 题材', '涨停家数', '连板家数', '最高连板', '涨停股成交额/亿'],
      rows.map((t) => [
        `<span class="rank">${t.rank}</span><button class="link" data-theme="${escape(t.name)}">${escape(t.name)}</button>`,
        t.count,
        t.chain,
        t.max || '未核定',
        num(t.amount / 1e8),
      ]),
    ),
    '<span class="badge">同花顺题材 · 本站聚合，非官方强度</span>',
  );
}
function dataPage() {
  const s = state.boot.settings;
  return (
    panel(
      '自动更新计划',
      `<form id="settings-form" class="settings"><label class="setting"><span>收盘后自动更新<small>服务运行期间定时检查；安装 Windows 任务后浏览器关闭也能更新。</small></span><input id="auto" type="checkbox" ${s.auto ? 'checked' : ''}></label><label class="setting"><span>执行时间<small>北京时间 · 交易日 · 电脑需开机且未休眠</small></span><input class="control" id="time" type="time" min="15:30" value="${escape(s.time)}" required></label><div class="setting"><span>Windows 定时任务<small>设置修改后点击应用，以同步系统任务。</small></span><span>${button('保存设置', 'save-settings')} ${button('应用到 Windows', 'install-task')}</span></div></form>`,
    ) +
    panel(
      '历史、导出与备份',
      `<div class="setting"><span>补全指定交易日区间<small>免费历史来源覆盖有限；接口无数据时保留空缺。</small></span>${button('选择日期区间', 'history')}</div><div class="setting"><span>备份本机数据库<small>采用 SQLite 在线一致性备份，包含快照、设置和更新记录。</small></span>${button('下载数据库备份', 'backup')}</div>`,
    ) +
    panel(
      '数据覆盖与来源',
      table(
        ['数据项', '来源', '说明'],
        [
          ['基础行情', '东方财富', '沪深京 A 股，含 ST；最新交易日快照'],
          ['涨跌停价', '腾讯行情', '逐股真实限价，按快照日期校验'],
          ['历史事件', '东方财富股票池', '部分市场/股票不完整，页面明确标注'],
          ['题材标签', '同花顺涨停揭秘', '按当日原因分组，不倒填历史归属'],
          ['强度排名', '本站聚合', '非同花顺官方强度'],
          ['交易日历', '上证指数日线', '只接受来源中已存在且收盘的交易日'],
        ],
      ),
    ) +
    panel(
      '最近更新记录',
      table(
        ['开始时间', '状态', '进度 / 失败原因'],
        state.boot.jobs.map((j) => [
          escape(new Date(j.started).toLocaleString('zh-CN')),
          escape(j.status),
          `<span class="reason">${escape(j.progress.message)}${j.progress.errors?.length ? '<br>' + j.progress.errors.map((e) => escape((e.date || '') + ' ' + e.message)).join('<br>') : ''}</span>`,
        ]),
      ),
    )
  );
}
function docs() {
  saveGrid(['指标', '说明'], state.boot.metrics, '指标说明');
  return panel(
    '指标与公式说明',
    state.boot.metrics
      .map(
        ([name, description]) =>
          `<details><summary>${escape(name)}</summary><p>${escape(description)}</p></details>`,
      )
      .join(''),
    `<span class="badge">公式 v${state.boot.formulaVersion}</span>`,
  );
}
function render() {
  const p = pages.find((p) => p[0] === state.page);
  $('#title').textContent = p[1];
  $('#subtitle').textContent = p[2];
  $('nav').innerHTML = pages
    .map(
      (p, i) =>
        (i === 6 ? '<div class="navlabel">工作台设置</div>' : '') +
        `<button data-page="${p[0]}" ${state.page === p[0] ? 'aria-current="page"' : ''}>${p[1]}</button>`,
    )
    .join('');
  $('#version').textContent = 'v' + state.boot.version;
  $('#formula-version').textContent = '公式 v' + state.boot.formulaVersion;
  $('#coverage').innerHTML = state.snap
    ? `<span class="badge">${state.snap.full ? '全市场快照' : '部分覆盖'}</span><span>${escape(state.snap.coverage)}</span><span class="spacer"></span><span>${escape(new Date(state.snap.updated).toLocaleString('zh-CN'))}</span>`
    : '暂无行情 · 点击“一键更新”获取最近 3 个交易日';
  state.grid = null;
  const warning = state.snap?.warnings?.length
    ? `<details class="warnings"><summary>数据说明 · ${state.snap.warnings.length} 项</summary><p>${state.snap.warnings.map(escape).join('<br>')}</p></details>`
    : '';
  $('#content').innerHTML =
    state.page === 'data'
      ? dataPage()
      : state.page === 'docs'
        ? docs()
        : !state.snap
          ? `<section class="welcome"><span class="pill">盘后笔记 · v${state.boot.version}</span><h2>你的复盘，从今天开始。</h2><p>一键获取最近 3 个交易日的涨跌停与题材数据，<br>并为最新交易日核对全市场行情。</p>${button('获取首批真实数据', 'update', true)}<p class="muted">免费来源 · 数据存本机 · 不需要登录</p></section>`
          : warning +
            {
              overview,
              limits,
              themes: themesPage,
              height: heightPage,
              tracking: trackingPage,
              ranking,
            }[state.page]();
}
async function boot() {
  state.boot = await api('/api/bootstrap');
  const years = [
    ...new Set(
      [
        state.boot.now.date.slice(0, 4),
        state.year,
        ...state.boot.dates.map((d) => d.slice(0, 4)),
      ].filter(Boolean),
    ),
  ]
    .sort()
    .reverse();
  if (!state.year) state.year = years[0];
  $('#year').innerHTML = years
    .map((y) => `<option ${y === state.year ? 'selected' : ''}>${y}</option>`)
    .join('');
  let ds = state.boot.dates.filter(
    (d) =>
      d.startsWith(state.year) && (!state.from || d >= state.from) && (!state.to || d <= state.to),
  );
  if (!ds.includes(state.date)) state.date = ds[0] || '';
  $('#date').innerHTML =
    ds.map((d) => `<option ${d === state.date ? 'selected' : ''}>${d}</option>`).join('') ||
    '<option value="">暂无快照</option>';
  await load();
}
async function load() {
  const seq = ++loadSeq;
  state.loading = true;
  $('[data-action="export"]').disabled = true;
  $('#detail').hidden = true;
  try {
    const query = new URLSearchParams({ date: state.date, market: state.market, q: state.query });
    const [snap, timeline, track] = await Promise.all([
      state.date ? api('/api/snapshot?date=' + state.date) : null,
      api(
        '/api/timeline?' +
          new URLSearchParams({
            from: state.from || state.year + '-01-01',
            to: state.to || state.year + '-12-31',
          }),
      ),
      state.page === 'tracking' && state.date ? api('/api/tracking?' + query) : null,
    ]);
    if (seq !== loadSeq) return;
    state.snap = snap;
    state.timeline = timeline.filter((t) => !state.date || t.date <= state.date);
    state.tracking = track;
    render();
  } finally {
    if (seq === loadSeq) {
      state.loading = false;
      $('[data-action="export"]').disabled = false;
    }
  }
}
function detail(title, body) {
  $('#detail').hidden = false;
  $('#detail').innerHTML =
    `<div class="detailhead"><h2>${escape(title)}</h2>${button('收起', 'close')}</div>${body}`;
  $('#detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function showHistory() {
  detail(
    '历史数据与展示区间',
    `<div class="history-row"><label>开始 <input class="control" id="from" type="date" value="${state.from || state.year + '-01-01'}"></label><label>结束 <input class="control" id="to" type="date" value="${state.to || state.boot.now.date}"></label>${button('筛选已存数据', 'range')}${button('从数据源补全', 'backfill', true)}</div><p class="muted">单次选择同一年内的区间。只有成功获取的交易日才入库，失败记录保留在更新日志中。</p>`,
  );
}
async function download(url, data, fallback) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stock-Token': state.boot.token },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error((await r.json()).error);
  const blob = await r.blob(),
    a = document.createElement('a'),
    u = URL.createObjectURL(blob);
  a.href = u;
  a.download = fallback;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 10000);
}
async function update(request = {}) {
  const job = await api('/api/update', request);
  state.job = job.id;
  message(job.existing ? '已有更新任务，正在显示进度。' : '任务已启动，可以继续浏览已有数据。');
  await poll();
}
async function poll() {
  try {
    const jobs = await api('/api/jobs');
    state.boot.jobs = jobs;
    const running = jobs.find((j) => j.status === 'running');
    if (running) {
      state.job = running.id;
      $('#jobbar').innerHTML =
        `<div class="job"><span>${escape(running.progress.message)} · ${running.progress.completed}/${running.progress.total} 日</span>${button('取消更新', 'cancel')}</div>`;
    } else {
      $('#jobbar').innerHTML = '';
      if (state.job) {
        const result = jobs.find((j) => j.id === state.job);
        state.job = null;
        message(result?.progress.message || '更新结束', result?.status === 'failed');
        await boot();
      }
    }
  } catch (e) {
    message(e.message, true);
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.page) {
      state.page = b.dataset.page;
      localStorage.setItem('page', state.page);
      $('#detail').hidden = true;
      message('');
      await load();
    }
    if (b.dataset.type) {
      state.type = b.dataset.type;
      render();
    }
    if (b.dataset.stock) {
      const date = b.dataset.date || state.date;
      const snap = date === state.date ? state.snap : await api('/api/snapshot?date=' + date);
      const r = snap?.rows.find((r) => r.code === b.dataset.stock);
      if (!r) return;
      detail(
        r.name + ' · ' + r.code,
        `<div class="detailgrid"><div class="kv">收盘价<b>${num(r.close)}</b></div><div class="kv">当日涨跌幅<b>${pct(r.pct)}</b></div><div class="kv">高度 / 状态<b>${r.height === null ? '未核定' : r.height + '板'} / ${escape(r.state)}</b></div></div><p>${escape(r.reason || '该日未获取涨停原因')}</p><p class="muted">${date} · ${escape(r.source)}${r.reasonSource ? ' / ' + escape(r.reasonSource) : ''}</p><div class="history-row">${button('查看历史日线', 'stock-history')}<input id="detail-code" type="hidden" value="${r.code}"></div><div id="stock-history"></div>`,
      );
    }
    if (b.dataset.theme) {
      const date = b.dataset.date || state.date;
      const snap = date === state.date ? state.snap : await api('/api/snapshot?date=' + date);
      const t = snap.themes.find((t) => t.name === b.dataset.theme);
      if (t)
        detail(
          t.name + ' · ' + date,
          table(
            ['股票', '高度', '收盘价', '涨停原因'],
            t.stocks.map((r) => [
              stock(r),
              r.height ?? '未核定',
              num(r.close),
              `<span class="reason">${escape(r.reason)}</span>`,
            ]),
          ),
        );
    }
    const action = b.dataset.action;
    if (action === 'close') $('#detail').hidden = true;
    if (action === 'history') showHistory();
    if (action === 'update') await update();
    if (action === 'cancel') {
      await api('/api/cancel', { id: state.job });
      message('已请求取消，当前接口请求完成后停止。');
    }
    if (action === 'range' || action === 'backfill') {
      const from = $('#from').value,
        to = $('#to').value;
      if (!from || !to || from > to || from.slice(0, 4) !== to.slice(0, 4))
        throw new Error('请选择同一年内的有效起止日期');
      if (action === 'backfill') await update({ from, to });
      else {
        state.from = from;
        state.to = to;
        state.year = from.slice(0, 4);
        state.date = state.boot.dates.filter((d) => d >= from && d <= to)[0] || '';
        $('#detail').hidden = true;
        await boot();
      }
    }
    if (action === 'export') {
      if (!state.grid) throw new Error('当前页面没有可下载的数据表');
      detail(
        '下载 · ' + state.grid.title,
        `<p class="muted">导出当前筛选结果（${state.grid.rows.length} 条），包含数据来源与公式版本。</p><div class="history-row">${button('下载 Excel', 'xlsx', true)}${button('下载 CSV', 'csv')}</div>`,
      );
    }
    if (action === 'xlsx' || action === 'csv') {
      await download(
        '/api/export',
        { ...state.grid, format: action },
        state.grid.title + '-' + state.date + '.' + action,
      );
      message('下载已生成。');
    }
    if (action === 'save-settings') {
      state.boot.settings = await api('/api/settings', {
        auto: $('#auto').checked,
        time: $('#time').value,
      });
      message('设置已保存；如已安装 Windows 任务，请点击“应用到 Windows”同步。');
    }
    if (action === 'install-task') {
      state.boot.settings = await api('/api/settings', {
        auto: $('#auto').checked,
        time: $('#time').value,
      });
      b.disabled = true;
      const r = await api('/api/scheduler/install', {});
      message(r.message || 'Windows 任务已更新');
    }
    if (action === 'backup')
      await download('/api/backup', {}, '盘后笔记备份-' + state.boot.now.date + '.sqlite');
    if (action === 'stock-history') {
      const rows = await api('/api/history?code=' + $('#detail-code').value);
      $('#stock-history').innerHTML = table(
        ['日期', '开盘', '收盘', '涨跌幅', '成交额/亿'],
        rows
          .slice(-20)
          .reverse()
          .map((r) => [r.date, num(r.open), num(r.close), pct(r.pct), num(r.amount / 1e8)]),
      );
    }
    if (action === 'tracking-refresh') await update({ trackingDate: state.date });
  } catch (error) {
    message(error.message, true);
  } finally {
    b.disabled = false;
  }
});
document.addEventListener('submit', (e) => e.preventDefault());
document.addEventListener('change', async (e) => {
  try {
    const id = e.target.id;
    if (id === 'year') {
      state.year = e.target.value;
      state.from = null;
      state.to = null;
      state.date = '';
      await boot();
    }
    if (id === 'date') {
      state.date = e.target.value;
      await load();
    }
    if (id === 'market') {
      state.market = e.target.value;
      await load();
    }
    if (id === 'sort') {
      state.sort = e.target.value;
      render();
    }
    if (id === 'measure') {
      state.measure = e.target.value;
      render();
    }
  } catch (e) {
    message(e.message, true);
  }
});
let searchTimer;
document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    state.query = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const pos = $('#search')?.selectionStart;
      try {
        await load();
        $('#search')?.focus();
        $('#search')?.setSelectionRange(pos, pos);
      } catch (e) {
        message(e.message, true);
      }
    }, 350);
  }
});
try {
  await boot();
  await poll();
  setInterval(poll, 2500);
} catch (e) {
  message('启动失败：' + e.message, true);
}
