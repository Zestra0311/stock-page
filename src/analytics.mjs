import { rowsOn, previousDays, metaOn } from './db.mjs';
import { avg, filterRows, statistics } from './domain.mjs';
export function summary(db, date) {
  const current = metaOn(db, date);
  if (!current) return null;
  const p = previousDays(db, date, 3),
    rows = rowsOn(db, date),
    map = new Map(rows.map((r) => [r.code, r]));
  const previous = rowsOn(db, p[0] || '').filter((r) => r.state === '涨停');
  const valid = previous
    .map((r) => map.get(r.code))
    .filter((r) => r && r.pct !== null && r.volume > 0);
  const chains = previous
    .filter((r) => r.height >= 2)
    .map((r) => map.get(r.code))
    .filter((r) => r && r.volume > 0 && r.state !== '未核定');
  const recent = [date, ...p.slice(0, 2)].map((d) => metaOn(db, d));
  const comparable =
    recent.length === 3 &&
    recent.every(
      (r) =>
        r &&
        r.full === current.full &&
        JSON.stringify(r.poolAvailability) === JSON.stringify(current.poolAvailability),
    );
  const ma3 = comparable ? avg(recent.map((r) => r.stats.up)) : null;
  const breaks = [date, ...p].slice(0, 4).map((onset) => {
    const before = previousDays(db, onset, 1)[0],
      prior = rowsOn(db, before || '').filter((r) => r.state === '涨停' && r.height >= 2),
      atOnset = new Map(rowsOn(db, onset).map((r) => [r.code, r]));
    const broken = prior.filter((r) =>
      ['普通', '炸板', '跌停'].includes(atOnset.get(r.code)?.state),
    );
    const returns = broken
      .map((r) => map.get(r.code))
      .filter((r) => r?.volume > 0 && r.pct !== null);
    return { onset, average: avg(returns.map((r) => r.pct)), samples: returns.length };
  });
  return {
    ...current,
    previousReturn: avg(valid.map((r) => r.pct)),
    previousOpenReturn: avg(
      valid.filter((r) => r.open > 0).map((r) => (r.close / r.open - 1) * 100),
    ),
    previousSamples: valid.length,
    previousTotal: previous.length,
    breakRate: chains.length
      ? (100 * chains.filter((r) => r.state !== '涨停').length) / chains.length
      : null,
    breakSamples: chains.length,
    breaks,
    ma3,
    deviation: ma3 ? 100 * (current.stats.up / ma3 - 1) : null,
  };
}
export function tracking(db, date, params) {
  const group = filterRows(
    rowsOn(db, date).filter((r) => r.state === '涨停'),
    params,
  );
  const days = db
    .prepare('SELECT date FROM calendar WHERE date>? ORDER BY date LIMIT 10')
    .all(date)
    .map((r) => r.date);
  const maps = new Map(days.map((d) => [d, new Map(rowsOn(db, d).map((r) => [r.code, r]))]));
  return {
    days,
    rows: group.map((r) => {
      const cached = db.prepare('SELECT payload FROM histories WHERE code=?').get(r.code);
      const histories = new Map((cached ? JSON.parse(cached.payload) : []).map((h) => [h.date, h]));
      let cumulative = 1,
        complete = true;
      const values = days.map((d) => {
        const snap = maps.get(d)?.get(r.code);
        const q = snap?.volume > 0 ? snap : histories.get(d);
        const valid = q?.pct !== null && q?.pct !== undefined && q?.volume > 0;
        if (!valid) complete = false;
        if (valid) cumulative *= 1 + q.pct / 100;
        return {
          date: d,
          pct: valid ? q.pct : null,
          cumulative: complete ? (cumulative - 1) * 100 : null,
          height: snap?.height ?? null,
          state: snap?.state ?? '未获取',
        };
      });
      return { ...r, values };
    }),
  };
}
