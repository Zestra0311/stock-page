import { randomUUID } from 'node:crypto';
import * as provider from './providers.mjs';
import {
  dates,
  metaOn,
  rowsOn,
  saveSnapshot,
  previousDays,
  recoverJobs,
  getSettings,
  setSettings,
  listJobs,
} from './db.mjs';
import { shanghai, validDate, enrichHeights } from './domain.mjs';
export async function refreshCalendar(db, year) {
  const days = await provider.calendar(year);
  const insert = db.prepare('INSERT OR IGNORE INTO calendar VALUES(?)');
  for (const day of days) insert.run(day);
  return days;
}
export function createJob(db, request = {}) {
  recoverJobs(db);
  const running = db.prepare("SELECT id FROM jobs WHERE status='running'").get();
  if (running) return { id: running.id, existing: true };
  const id = randomUUID();
  db.prepare('INSERT INTO jobs(id,status,started,progress) VALUES(?,?,?,?)').run(
    id,
    'running',
    new Date().toISOString(),
    JSON.stringify({ message: '准备更新', request, completed: 0, total: 0, errors: [] }),
  );
  return { id, existing: false };
}
async function syncTracking(db, cohorts, progress, cancelled, errors) {
  const now = shanghai().date;
  const codes = [
    ...new Set(
      cohorts.flatMap((d) =>
        rowsOn(db, d)
          .filter((r) => r.state === '涨停')
          .map((r) => r.code),
      ),
    ),
  ];
  let done = 0;
  await provider.parallel(
    codes,
    async (code) => {
      if (cancelled()) return;
      try {
        const cached = db.prepare('SELECT updated FROM histories WHERE code=?').get(code);
        if (!cached || shanghai(new Date(cached.updated)).date !== now) {
          const rows = await provider.history(code, `${Number(now.slice(0, 4)) - 1}-01-01`, now);
          if (!rows.length) throw new Error('未返回历史 K 线');
          db.prepare('INSERT OR REPLACE INTO histories VALUES(?,?,?)').run(
            code,
            new Date().toISOString(),
            JSON.stringify(rows),
          );
        }
      } catch (e) {
        errors.push({ code, message: e.message });
      }
      progress(`补齐跟踪行情 ${++done}/${codes.length}`);
    },
    2,
  );
  return done;
}
export async function runJob(db, id, request = {}) {
  const errors = [];
  let completed = 0,
    total = 0;
  const progress = (message) =>
    db
      .prepare('UPDATE jobs SET progress=? WHERE id=?')
      .run(JSON.stringify({ message, completed, total, errors, request }), id);
  const cancelled = () => db.prepare('SELECT cancel FROM jobs WHERE id=?').get(id)?.cancel;
  try {
    const now = shanghai();
    let year = Number((request.from || request.date || now.date).slice(0, 4));
    const days = await refreshCalendar(db, year);
    const available = days.filter((d) => d < now.date || now.time >= '15:30');
    const latest = available.at(-1);
    if (!latest) throw new Error('尚无已收盘的交易日');
    if (request.trackingDate) {
      if (!validDate(request.trackingDate) || !metaOn(db, request.trackingDate))
        throw new Error('跟踪日期没有有效快照');
      const cohorts = [
        ...new Set([...(getSettings(db).trackingDates || []), request.trackingDate]),
      ];
      setSettings(db, { trackingDates: cohorts });
      total = 1;
      await syncTracking(db, [request.trackingDate], progress, cancelled, errors);
      completed = 1;
      db.prepare('UPDATE jobs SET status=?,finished=? WHERE id=?').run(
        cancelled() ? 'cancelled' : errors.length ? 'partial' : 'success',
        new Date().toISOString(),
        id,
      );
      progress('跟踪行情补齐完成；缺失项见记录');
      return listJobs(db).find((j) => j.id === id);
    }
    let selected;
    if (request.from || request.to) {
      if (
        !validDate(request.from) ||
        !validDate(request.to) ||
        request.to < request.from ||
        request.to.slice(0, 4) !== request.from.slice(0, 4)
      )
        throw new Error('历史区间须在同一年内且起止日期有效');
      selected = available.filter((d) => d >= request.from && d <= request.to);
    } else if (request.date) {
      if (!available.includes(request.date)) throw new Error('所选日期不是已收盘交易日');
      selected = [request.date];
    } else selected = available.slice(-3);
    if (!selected.length) throw new Error('所选区间没有已收盘交易日');
    total = selected.length;
    for (const date of selected) {
      if (cancelled()) break;
      const old = metaOn(db, date);
      if (old?.full && date !== latest && !request.force) {
        completed++;
        continue;
      }
      progress('正在更新 ' + date);
      const rawDir = provider.rawDirectory(id, date),
        warnings = [];
      try {
        const results = await Promise.allSettled([
          provider.pool(date, '涨停', rawDir),
          provider.pool(date, '炸板', rawDir),
          provider.pool(date, '跌停', rawDir),
          provider.ths(date, rawDir),
        ]);
        results.forEach((r, i) => {
          if (r.status === 'rejected')
            warnings.push(
              ['涨停池', '炸板池', '跌停池', '同花顺题材'][i] + '：' + r.reason.message,
            );
        });
        const events = results
          .slice(0, 3)
          .flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
        let rows = events,
          full = false;
        if (date === latest) {
          try {
            rows = await provider.spot(date, rawDir, progress);
            rows = await provider.limits(rows, date, rawDir, progress);
            full = true;
            const eventMap = new Map(events.map((r) => [r.code, r]));
            rows = rows.map((r) => {
              const p = eventMap.get(r.code);
              return p
                ? {
                    ...p,
                    ...r,
                    height: r.state === '涨停' ? p.height : null,
                    industry: p.industry,
                    firstTime: p.firstTime,
                    lastTime: p.lastTime,
                    breaks: p.breaks,
                    state: r.state === '未核定' ? p.state : r.state,
                  }
                : r;
            });
          } catch (e) {
            warnings.push('全市场核验失败：' + e.message);
            rows = events;
          }
        }
        if (!rows.length) throw new Error('数据源未提供可保存的数据；没有用空结果覆盖历史');
        if (!full && results[0].status === 'rejected')
          throw new Error('涨停池不可用，保留已有快照');
        if (old?.full && !full) throw new Error('本次只有部分数据，保留已有完整快照');
        const reasons = new Map(
          (results[3].status === 'fulfilled' ? results[3].value : []).map((r) => [r.code, r]),
        );
        rows = rows.map((r) => ({ ...r, ...reasons.get(r.code) }));
        const previous = previousDays(db, date);
        rows = enrichHeights(rows, rowsOn(db, previous[0] || ''), rowsOn(db, previous[1] || ''));
        const dedup = [...new Map(rows.map((r) => [r.code, r])).values()];
        const sourceWarnings = [...warnings];
        if (!full)
          warnings.push(
            '历史股票池非全市场，北交所/ST/科创板及部分新股可能不完整；全市场统计留空。',
          );
        saveSnapshot(db, date, dedup, {
          full,
          updated: new Date().toISOString(),
          coverage: full ? '沪深京 A 股行情；逐股核验涨跌停价' : '历史涨跌停/炸板池（部分覆盖）',
          sources: [
            '东方财富',
            ...(full ? ['腾讯行情限价'] : []),
            ...(reasons.size ? ['同花顺涨停原因'] : []),
          ],
          reasonCount: reasons.size,
          warnings,
          poolAvailability: results.slice(0, 3).map((r) => r.status === 'fulfilled'),
          rawPath: 'data/raw/' + id + '/' + date,
        });
        if (sourceWarnings.length) errors.push({ date, message: sourceWarnings.join('；') });
        completed++;
        progress(date + ' 已保存 ' + dedup.length + ' 条');
      } catch (e) {
        errors.push({ date, message: e.message });
        progress(date + ' 更新失败');
      }
    }
    if (completed && !cancelled() && getSettings(db).trackingDates?.length)
      await syncTracking(db, getSettings(db).trackingDates, progress, cancelled, errors);
    const status = cancelled()
      ? 'cancelled'
      : completed === 0
        ? 'failed'
        : errors.length
          ? 'partial'
          : 'success';
    db.prepare('UPDATE jobs SET status=?,finished=? WHERE id=?').run(
      status,
      new Date().toISOString(),
      id,
    );
    progress(
      status === 'success'
        ? '更新完成'
        : status === 'cancelled'
          ? '已取消；已完成的数据保留'
          : '更新结束，请查看失败详情',
    );
  } catch (e) {
    errors.push({ message: e.message });
    db.prepare("UPDATE jobs SET status='failed',finished=? WHERE id=?").run(
      new Date().toISOString(),
      id,
    );
    progress('更新失败：' + e.message);
  }
  return listJobs(db).find((j) => j.id === id);
}
export async function autoUpdate(db) {
  const { auto, time } = getSettings(db);
  const now = shanghai();
  if (!auto) return;
  const recent = listJobs(db).find((j) => j.progress.request?.automatic);
  if (recent && Date.now() - Date.parse(recent.started) < 30 * 60000) return;
  const days = await refreshCalendar(db, Number(now.date.slice(0, 4)));
  const available = days.filter((d) => d < now.date || (d === now.date && now.time >= time)),
    latest = available.at(-1);
  if (!latest) return;
  const meta = metaOn(db, latest);
  if (meta?.full) return;
  const saved = dates(db)[0];
  const from =
    saved && saved < latest && saved.slice(0, 4) === latest.slice(0, 4)
      ? saved
      : available.slice(-3)[0];
  const request = {
    from: from.slice(0, 4) === latest.slice(0, 4) ? from : latest,
    to: latest,
    automatic: true,
  };
  const job = createJob(db, request);
  if (!job.existing) return runJob(db, job.id, request);
}
