import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classify,
  market,
  n,
  avg,
  statistics,
  enrichHeights,
  themeRank,
  validDate,
  shanghai,
} from '../src/domain.mjs';
import { parseTencent, parseTHS } from '../src/providers.mjs';
import { openDatabase, saveSnapshot, rowsOn } from '../src/db.mjs';
import { tracking } from '../src/analytics.mjs';
import { csv, xlsx } from '../src/export.mjs';
test('actual limit prices, rounding, suspension and unknown bounds', () => {
  const q = { close: 10.03, high: 10.03, upper: 10.03, lower: 8.21, volume: 10 };
  assert.equal(classify(q), '涨停');
  assert.equal(classify({ ...q, close: 10.02 }), '炸板');
  assert.equal(classify({ ...q, close: 8.21 }), '跌停');
  assert.equal(classify({ ...q, volume: 0 }), '停牌/无成交');
  assert.equal(classify({ ...q, upper: null }), '未核定');
  assert.equal(classify({ ...q, close: 10.029999999 }), '涨停');
});
test('market and missing-value semantics', () => {
  assert.equal(market('920799'), '北交所');
  assert.equal(market('688256'), '科创板');
  assert.equal(market('300001'), '创业板');
  assert.equal(n(''), null);
  assert.equal(avg([null, undefined, 0, 10]), 5);
  assert.equal(avg([null]), null);
  assert.equal(validDate('2026-02-30'), false);
  assert.equal(shanghai(new Date('2026-11-27T17:00:00Z')).date, '2026-11-28');
});
test('streaks never cross missing data; reverse needs both prior days', () => {
  const r = { code: '000001', state: '涨停', height: null };
  assert.equal(enrichHeights([r], [], [])[0].height, null);
  assert.equal(enrichHeights([r], [{ ...r, height: 2 }], [])[0].height, 3);
  assert.equal(enrichHeights([r], [{ code: r.code, state: '停牌/无成交' }], [])[0].height, null);
  assert.equal(enrichHeights([r], [{ code: r.code, state: '普通' }], [r])[0].reverse, true);
});
test('deduplicated theme membership and sample coverage', () => {
  const r = {
    code: '1',
    state: '涨停',
    height: 2,
    themes: ['算力', '算力', '芯片'],
    amount: 100,
    market: '主板',
    st: true,
    pct: 10,
    volume: 10,
  };
  const ranks = themeRank([r]);
  assert.equal(ranks.length, 2);
  assert.equal(ranks[0].count, 1);
  const s = statistics([r], false);
  assert.equal(s.advances, null);
  assert.equal(s.amount, null);
  assert.equal(s.up, 1);
  assert.equal(s.st, 1);
  assert.equal(s.seal, 100);
  assert.equal(statistics([], true).seal, null);
});
test('Tencent timestamps prevent assigning latest quotes to historical dates', () => {
  const a = Array(50).fill('');
  a[30] = '20261127153000';
  a[47] = '29.51';
  a[48] = '15.89';
  const text = 'v_bj920799="' + a.join('~') + '";';
  assert.equal(parseTencent(text, '2026-11-27').get('920799').upper, 29.51);
  assert.equal(parseTencent(text, '2026-11-26').size, 0);
});
test('THS rejects mismatched dated reasons', () => {
  const a = {
    code: '000001',
    reason_type: '算力+芯片',
    first_limit_up_time: Date.parse('2026-11-27T07:00:00Z') / 1000,
  };
  assert.equal(parseTHS([a], '2026-11-26').length, 0);
  assert.deepEqual(parseTHS([a], '2026-11-27')[0].themes, ['算力', '芯片']);
});
test('CSV escapes formulas and XLSX encodes strings as inline text', () => {
  const s = csv([['=SUM(A1)', '+cmd', '中文,逗号', 'a"b', -2]]);
  assert.ok(s.includes("'=SUM"));
  assert.ok(s.includes("'+cmd"));
  assert.ok(s.includes('a""b'));
  const b = xlsx(
    [
      ['股票', '涨幅'],
      ['001234', '+10.00%'],
    ],
    [['公式版本', '1.0.0']],
  );
  assert.equal(b.readUInt32LE(0), 0x04034b50);
  assert.ok(b.includes(Buffer.from('001234')));
  assert.ok(b.includes(Buffer.from('inlineStr')));
  assert.equal(b.readUInt32LE(b.length - 22), 0x06054b50);
});
test('transactional snapshots and missing-day cumulative returns', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-page-test-'));
  const db = openDatabase(dir);
  try {
    for (const d of ['2026-11-25', '2026-11-26', '2026-11-27'])
      db.prepare('INSERT INTO calendar VALUES(?)').run(d);
    const r = {
      code: '000001',
      name: '测试',
      market: '主板',
      state: '涨停',
      height: 1,
      volume: 100,
      pct: 10,
      themes: [],
    };
    saveSnapshot(db, '2026-11-25', [r], { full: true });
    saveSnapshot(db, '2026-11-27', [r], { full: true });
    const t = tracking(db, '2026-11-25', new URLSearchParams());
    assert.equal(t.rows[0].values[1].pct, 10);
    assert.equal(t.rows[0].values[1].cumulative, null);
    db.prepare('INSERT INTO histories VALUES(?,?,?)').run(
      r.code,
      new Date().toISOString(),
      JSON.stringify([{ date: '2026-11-26', volume: 100, pct: 5 }]),
    );
    const t2 = tracking(db, '2026-11-25', new URLSearchParams());
    assert.ok(Math.abs(t2.rows[0].values[1].cumulative - 15.5) < 1e-9);
    assert.throws(() => saveSnapshot(db, '2026-11-25', [r, r], { full: true }));
    assert.equal(rowsOn(db, '2026-11-25').length, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true });
  }
});
