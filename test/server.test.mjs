import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { ROOT } from '../src/db.mjs';
test('local HTTP API, source protection, settings and downloadable workbook', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-page-http-'));
  const p = spawn(process.execPath, ['src/server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, STOCK_DATA_DIR: dir, PORT: '18765' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      p.stdout.once('data', resolve);
      p.once('error', reject);
      p.once('exit', (code) => reject(new Error('server exited ' + code)));
    });
    const base = 'http://127.0.0.1:18765';
    let r = await fetch(base + '/api/bootstrap');
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.version, '0.1.1');
    assert.deepEqual(b.dates, []);
    assert.equal(
      (
        await fetch(base + '/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
      403,
    );
    const post = async (url, data) =>
      fetch(base + url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Stock-Token': b.token },
        body: JSON.stringify(data),
      });
    assert.equal((await post('/api/settings', { auto: false, time: '18:05' })).status, 200);
    assert.equal((await post('/api/settings', { auto: true, time: '09:00' })).status, 400);
    r = await post('/api/export', {
      columns: ['股票', '代码'],
      rows: [['测试', '000001']],
      format: 'xlsx',
      title: '测试',
    });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /spreadsheetml/);
    assert.equal(Buffer.from(await r.arrayBuffer()).readUInt32LE(0), 0x04034b50);
    const html = await (await fetch(base)).text();
    assert.ok(html.includes('盘后笔记'));
    assert.equal((await fetch(base + '/api/no-such-route')).status, 404);
  } finally {
    p.kill();
    await once(p, 'exit');
    fs.rmSync(dir, { recursive: true });
  }
});
