import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { DATA } from './db.mjs';
import { initializeNetwork, networkError } from './network.mjs';
import { n, market, exchange, compactDate, shanghai, classify } from './domain.mjs';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function parallel(items, fn, limit = 3) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}
export async function request(url, { encoding = 'utf-8', rawDir, label = 'response' } = {}) {
  initializeNetwork();
  let error;
  for (let i = 0; i < 2; i++)
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': UA,
          Referer: new URL(url).origin + '/',
          Accept: 'application/json,text/plain,*/*',
        },
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 20e6) throw new Error('数据响应异常过大');
      const text = new TextDecoder(encoding).decode(bytes);
      if (rawDir) {
        fs.mkdirSync(rawDir, { recursive: true });
        fs.writeFileSync(path.join(rawDir, label + '.gz'), gzipSync(bytes));
      }
      return text;
    } catch (e) {
      error = e;
      if (i === 0) await sleep(500);
    }
  throw new Error(new URL(url).hostname + ': ' + networkError(error));
}
async function json(url, opt) {
  try {
    return JSON.parse(await request(url, opt));
  } catch (e) {
    throw new Error('数据源返回失败：' + e.message);
  }
}
export const makeUrl = (base, params) => base + '?' + new URLSearchParams(params).toString();
export async function calendar(year) {
  const url = makeUrl('https://push2his.eastmoney.com/api/qt/stock/kline/get', {
    secid: '1.000001',
    klt: 101,
    fqt: 0,
    beg: `${year - 1}0101`,
    end: compactDate(shanghai().date),
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
  });
  const j = await json(url);
  if (!Array.isArray(j.data?.klines) || !j.data.klines.length)
    throw new Error('交易日历未返回有效数据');
  return j.data.klines.map((s) => s.split(',')[0]);
}
export function normalizePool(p, state) {
  return {
    code: String(p.c),
    name: p.n,
    market: market(String(p.c)),
    st: /ST/i.test(p.n),
    close: n(p.p) === null ? null : p.p / 1000,
    pct: n(p.zdp),
    amount: n(p.amount),
    turnover: n(p.hs),
    floatValue: n(p.ltsz),
    height: state === '涨停' ? n(p.lbc) : 0,
    state,
    industry: p.hybk || null,
    reason: null,
    themes: [],
    firstTime: p.fbt ? String(p.fbt).padStart(6, '0') : null,
    lastTime: p.lbt ? String(p.lbt).padStart(6, '0') : null,
    breaks: n(p.zbc),
    source: '东方财富股票池',
    volume: null,
    high: null,
    low: null,
    open: null,
    prevClose: null,
    upper: null,
    lower: null,
  };
}
export async function pool(date, state, rawDir) {
  const route = { 涨停: 'getTopicZTPool', 炸板: 'getTopicZBPool', 跌停: 'getTopicDTPool' }[state];
  const j = await json(
    makeUrl('https://push2ex.eastmoney.com/' + route, {
      ut: '7eea3edcaed734bea9cbfc24409ed989',
      dpt: 'wz.ztzt',
      Pageindex: 0,
      pagesize: 10000,
      sort: state === '跌停' ? 'fund:asc' : 'fbt:asc',
      date: compactDate(date),
    }),
    { rawDir, label: state },
  );
  if (j.rc !== 0 || !Array.isArray(j.data?.pool) || String(j.data.qdate) < compactDate(date))
    throw new Error(state + '池未提供 ' + date + ' 的有效快照');
  return j.data.pool.map((p) => normalizePool(p, state));
}
export function parseTHS(info, date) {
  return info
    .filter(
      (p) =>
        p.code &&
        (!p.first_limit_up_time ||
          shanghai(new Date(Number(p.first_limit_up_time) * 1000)).date === date),
    )
    .map((p) => ({
      code: String(p.code),
      name: p.name,
      reason: p.reason_type || null,
      themes: (p.reason_type || '')
        .split(/[+＋]/)
        .map((s) => s.trim())
        .filter(Boolean),
      reasonSource: '同花顺涨停揭秘',
      reasonDate: date,
    }));
}
export async function ths(date, rawDir) {
  const out = [];
  let total = Infinity;
  for (let page = 1; page <= 30 && out.length < total; page++) {
    const j = await json(
      makeUrl('https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool', {
        page,
        limit: 200,
        field:
          '199112,10,9001,330323,330324,330325,9002,330329,133971,133970,1968584,3475914,9003,9004',
        filter: 'HS,GEM2STAR',
        order_field: 330324,
        order_type: 0,
        date: compactDate(date),
      }),
      { rawDir, label: 'ths-' + page },
    );
    if (j.status_code !== 0 || !Array.isArray(j.data?.info)) throw new Error('同花顺题材不可用');
    total = Number(j.data.page?.total ?? j.data.info.length);
    out.push(...j.data.info);
    if (!j.data.info.length) break;
    await sleep(100);
  }
  if (out.length < total) throw new Error('同花顺题材分页不完整');
  return parseTHS(out, date);
}
export function normalizeSpot(p, date) {
  return {
    code: p.f12,
    name: p.f14,
    market: market(p.f12),
    st: /ST/i.test(p.f14),
    close: n(p.f2),
    pct: n(p.f3),
    volume: n(p.f5),
    amount: n(p.f6),
    turnover: n(p.f8),
    high: n(p.f15),
    low: n(p.f16),
    open: n(p.f17),
    prevClose: n(p.f18),
    floatValue: n(p.f21),
    quoteDate: p.f124 ? shanghai(new Date(p.f124 * 1000)).date : null,
    upper: null,
    lower: null,
    height: null,
    state: '未核定',
    reason: null,
    themes: [],
    source: '东方财富全市场行情',
  };
}
export async function spot(date, rawDir, onProgress) {
  const base = 'https://82.push2.eastmoney.com/api/qt/clist/get';
  const params = {
    pz: 100,
    po: 1,
    np: 1,
    fltt: 2,
    invt: 2,
    fid: 'f12',
    fs: 'm:0 t:6,m:0 t:80,m:1 t:2,m:1 t:23,m:0 t:81 s:2048',
    fields: 'f2,f3,f5,f6,f8,f12,f13,f14,f15,f16,f17,f18,f21,f124',
  };
  const first = await json(makeUrl(base, { ...params, pn: 1 }), { rawDir, label: 'spot-1' });
  if (!first.data?.total || !Array.isArray(first.data.diff)) throw new Error('全市场行情为空');
  const total = first.data.total,
    pageCount = Math.ceil(total / 100);
  if (pageCount > 150) throw new Error('全市场分页异常');
  let done = 1;
  const other = await parallel(
    Array.from({ length: pageCount - 1 }, (_, i) => i + 2),
    async (page) => {
      await sleep(80);
      const j = await json(makeUrl(base, { ...params, pn: page }), {
        rawDir,
        label: 'spot-' + page,
      });
      if (!Array.isArray(j.data?.diff)) throw new Error('行情第 ' + page + ' 页缺失');
      onProgress?.(`读取全市场行情 ${++done}/${pageCount}`);
      return j.data.diff;
    },
  );
  const raw = [...first.data.diff, ...other.flat()];
  const byCode = new Map(raw.map((p) => [p.f12, normalizeSpot(p, date)]));
  if (byCode.size !== total) throw new Error('全市场分页发生遗漏或重复，请重试');
  const rows = [...byCode.values()];
  const active = rows.filter((r) => r.volume > 0);
  if (active.filter((r) => r.quoteDate === date).length < active.length * 0.98)
    throw new Error('实时行情不属于所选交易日，拒绝写入历史');
  return rows.map((row) => row.quoteDate === date ? row : {
    ...row, volume: 0, amount: 0, pct: null, high: null, low: null, open: null,
  });
}
export function parseTencent(text, date) {
  const out = new Map();
  for (const match of text.matchAll(/v_(?:sh|sz|bj)(\d{6})="([^"]*)"/g)) {
    const a = match[2].split('~');
    if (a.length < 49 || a[30]?.slice(0, 8) !== compactDate(date)) continue;
    out.set(match[1], { upper: n(a[47]), lower: n(a[48]), quoteDate: date });
  }
  return out;
}
export async function limits(rows, date, rawDir, onProgress) {
  const batches = [];
  for (let i = 0; i < rows.length; i += 80) batches.push(rows.slice(i, i + 80));
  let done = 0;
  const maps = await parallel(batches, async (batch, i) => {
    await sleep(80);
    const text = await request(
      'https://qt.gtimg.cn/q=' + batch.map((r) => exchange(r.code) + r.code).join(','),
      { encoding: 'gb18030', rawDir, label: 'limits-' + i },
    );
    onProgress?.(`核对逐股涨跌停价 ${++done}/${batches.length}`);
    return parseTencent(text, date);
  });
  const all = new Map(maps.flatMap((m) => [...m]));
  return rows.map((r) => {
    const q = { ...r, ...all.get(r.code), source: r.source + ' / 腾讯限价' };
    q.state = classify(q);
    return q;
  });
}
export async function history(code, from, to) {
  const secid = (exchange(code) === 'sh' ? '1.' : '0.') + code;
  const j = await json(
    makeUrl('https://push2his.eastmoney.com/api/qt/stock/kline/get', {
      secid,
      klt: 101,
      fqt: 1,
      beg: compactDate(from),
      end: compactDate(to),
      fields1: 'f1,f2,f3,f4,f5,f6',
      fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
    }),
  );
  if (!Array.isArray(j.data?.klines)) throw new Error('个股历史行情暂不可用');
  return j.data.klines.map((line) => {
    const a = line.split(',');
    return {
      date: a[0],
      open: n(a[1]),
      close: n(a[2]),
      high: n(a[3]),
      low: n(a[4]),
      volume: n(a[5]),
      amount: n(a[6]),
      pct: n(a[8]),
      turnover: n(a[10]),
      source: '东方财富前复权日线',
    };
  });
}
export function rawDirectory(job, date) {
  return path.join(DATA, 'raw', job, date);
}
