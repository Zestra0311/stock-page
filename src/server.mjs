import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ROOT,
  DATA,
  openDatabase,
  getSettings,
  setSettings,
  dates,
  snapshot,
  rowsOn,
  listJobs,
  metaOn,
  backupDatabase,
} from './db.mjs';
import {
  VERSION,
  FORMULA_VERSION,
  METRICS,
  shanghai,
  validDate,
  filterRows,
  themeRank,
} from './domain.mjs';
import { createJob, runJob, autoUpdate } from './update.mjs';
import { history } from './providers.mjs';
import { summary, tracking } from './analytics.mjs';
import { csv, xlsx } from './export.mjs';
const db = openDatabase(),
  token = randomBytes(32).toString('hex'),
  port = Number(process.env.PORT || 8765);
const runFile = promisify(execFile);
function json(res, obj, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}
async function body(req) {
  let chunks = [],
    size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16e6) throw new Error('请求内容过大');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
const fileTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) {
      res.writeHead(403);
      return res.end('Forbidden host');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    const url = new URL(req.url, 'http://' + host),
      p = url.pathname;
    if (
      req.method !== 'GET' &&
      (req.headers['x-stock-token'] !== token ||
        (req.headers.origin &&
          !['http://localhost:' + port, 'http://127.0.0.1:' + port].includes(req.headers.origin)))
    )
      return json(res, { error: '请求来源校验失败，请刷新页面' }, 403);
    if (p === '/api/bootstrap')
      return json(res, {
        version: VERSION,
        formulaVersion: FORMULA_VERSION,
        token,
        dates: dates(db),
        settings: getSettings(db),
        jobs: listJobs(db),
        now: shanghai(),
        metrics: METRICS,
        platform: process.platform,
      });
    if (p === '/api/snapshot') {
      const date = url.searchParams.get('date') || dates(db)[0];
      const s = snapshot(db, date || '');
      return json(
        res,
        s
          ? {
              ...s,
              rows: filterRows(s.rows, url.searchParams).sort(
                (a, b) => (b.height || 0) - (a.height || 0) || (b.pct || 0) - (a.pct || 0),
              ),
              summary: summary(db, date),
            }
          : null,
      );
    }
    if (p === '/api/timeline') {
      const from = url.searchParams.get('from') || shanghai().date.slice(0, 4) + '-01-01',
        to = url.searchParams.get('to') || shanghai().date;
      return json(
        res,
        dates(db)
          .filter((d) => d >= from && d <= to)
          .sort()
          .map((d) => ({
            date: d,
            summary: summary(db, d),
            themes: themeRank(rowsOn(db, d)).slice(0, 5),
            leaders: rowsOn(db, d)
              .filter((r) => r.state === '涨停' && r.height >= 2)
              .sort((a, b) => b.height - a.height),
          })),
      );
    }
    if (p === '/api/tracking')
      return json(res, tracking(db, url.searchParams.get('date'), url.searchParams));
    if (p === '/api/jobs') return json(res, listJobs(db));
    if (p === '/api/update' && req.method === 'POST') {
      const data = await body(req);
      for (const key of ['date', 'from', 'to'])
        if (data[key] && !validDate(data[key])) throw new Error('日期格式应为 YYYY-MM-DD');
      const job = createJob(db, data);
      json(res, job, 202);
      if (!job.existing) void runJob(db, job.id, data).catch(console.error);
      return;
    }
    if (p === '/api/cancel' && req.method === 'POST') {
      const data = await body(req);
      db.prepare("UPDATE jobs SET cancel=1 WHERE id=? AND status='running'").run(data.id);
      return json(res, { ok: true });
    }
    if (p === '/api/settings' && req.method === 'POST') {
      const data = await body(req);
      if (
        typeof data.auto !== 'boolean' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time) ||
        data.time < '15:30'
      )
        throw new Error('自动更新时间须在 15:30 之后');
      return json(res, setSettings(db, { auto: data.auto, time: data.time }));
    }
    if (p === '/api/scheduler/install' && req.method === 'POST') {
      if (process.platform !== 'win32')
        throw new Error('该入口仅支持 Windows；其他系统可运行 node scripts/update.mjs');
      const settings = getSettings(db);
      const result = await runFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(ROOT, 'scripts', 'schedule.ps1'),
          '-NodePath',
          process.execPath,
          '-Time',
          settings.time,
          ...(!settings.auto ? ['-Disable'] : []),
        ],
        { windowsHide: true, timeout: 30000 },
      );
      return json(res, { ok: true, message: result.stdout.trim() });
    }
    if (p === '/api/backup' && req.method === 'POST') {
      await body(req);
      const name = await backupDatabase(db);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="' + name + '"',
      });
      return fs.createReadStream(path.join(DATA, 'backups', name)).pipe(res);
    }
    if (p === '/api/history') {
      const code = url.searchParams.get('code');
      if (!/^\d{6}$/.test(code)) throw new Error('股票代码格式错误');
      const now = shanghai().date,
        cached = db.prepare('SELECT * FROM histories WHERE code=?').get(code);
      if (cached && shanghai(new Date(cached.updated)).date === now)
        return json(res, JSON.parse(cached.payload));
      const data = await history(code, `${Number(now.slice(0, 4)) - 1}-01-01`, now);
      db.prepare('INSERT OR REPLACE INTO histories VALUES(?,?,?)').run(
        code,
        new Date().toISOString(),
        JSON.stringify(data),
      );
      return json(res, data);
    }
    if (p === '/api/export' && req.method === 'POST') {
      const data = await body(req);
      if (
        !Array.isArray(data.columns) ||
        !Array.isArray(data.rows) ||
        data.rows.length > 50000 ||
        data.columns.length > 100 ||
        data.rows.some(
          (r) =>
            !Array.isArray(r) ||
            r.length > 100 ||
            r.some((v) => !['string', 'number'].includes(typeof v) && v !== null),
        )
      )
        throw new Error('导出数据格式无效');
      const meta = metaOn(db, data.date || '');
      const notes = [
        ['模块', String(data.title || '复盘')],
        ['数据日期', data.date || ''],
        ['导出区间', data.range || data.date || ''],
        ['数据覆盖', meta?.coverage || '详见各日快照'],
        ['数据源', (meta?.sources || []).join(' / ')],
        ['公式版本', FORMULA_VERSION],
        ['应用版本', VERSION],
        ['导出时间', new Date().toISOString()],
        ['题材排名', '同花顺标签、本站聚合，非官方强度'],
        ['后续表现', '缺失和停牌不以 0 填充'],
      ];
      const rows = [data.columns, ...data.rows],
        isCsv = data.format === 'csv',
        bytes = isCsv
          ? Buffer.from(csv([...rows, [], ['口径与来源'], ...notes]))
          : xlsx(rows, notes);
      res.writeHead(200, {
        'Content-Type': isCsv
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition':
          'attachment; filename="stock-review-' +
          (data.date || 'export') +
          '.' +
          (isCsv ? 'csv' : 'xlsx') +
          '"',
      });
      return res.end(bytes);
    }
    if (p.startsWith('/api/')) return json(res, { error: '接口不存在' }, 404);
    const filename = path.join(ROOT, 'public', p === '/' ? 'index.html' : p);
    if (
      !filename.startsWith(path.join(ROOT, 'public') + path.sep) ||
      !fs.existsSync(filename) ||
      !fs.statSync(filename).isFile()
    )
      return json(res, { error: '文件不存在' }, 404);
    res.writeHead(200, {
      'Content-Type': fileTypes[path.extname(filename)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filename).pipe(res);
  } catch (e) {
    if (!res.headersSent) json(res, { error: e.message }, 400);
    else res.end();
  }
});
server.listen(port, '127.0.0.1', () =>
  console.log(`盘后笔记 v${VERSION} http://127.0.0.1:${port}`),
);
let ticking = false;
const tick = async () => {
  if (ticking) return;
  ticking = true;
  try {
    await autoUpdate(db);
  } catch (e) {
    console.error('自动更新检查失败:', e.message);
  } finally {
    ticking = false;
  }
};
const timer = setInterval(tick, 60000);
timer.unref();
setTimeout(tick, 3000).unref();
process.on('SIGINT', () => {
  clearInterval(timer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
