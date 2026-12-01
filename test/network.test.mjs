import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { windowsProxy, proxyOptions, networkError } from '../src/network.mjs';
import { ROOT } from '../src/db.mjs';

test('Windows shared and per-protocol proxies; environment precedence and loopback bypass', () => {
  assert.deepEqual(windowsProxy({ ProxyEnable: 0, ProxyServer: 'localhost:7890' }), {});
  assert.equal(windowsProxy({ ProxyEnable: 1, ProxyServer: 'localhost:7890' }).https_proxy, 'http://localhost:7890');
  const split = windowsProxy({ ProxyEnable: 1, ProxyServer: 'http=a:80;https=b:81;socks=c:82' });
  assert.equal(split.http_proxy, 'http://a:80');
  assert.equal(split.https_proxy, 'http://b:81');
  const config = proxyOptions({ HTTPS_PROXY: 'http://explicit:80', NO_PROXY: '.example.com' }, { ProxyEnable: 1, ProxyServer: 'system:81' });
  assert.equal(config.https_proxy, 'http://explicit:80');
  assert.equal(config.http_proxy, undefined);
  assert.equal(config.no_proxy, '.example.com,localhost,127.0.0.1,::1');
});

test('connection diagnostics include cause and network mode without sensitive socket details', () => {
  const error = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED', message: 'secret proxy URL' } });
  assert.match(networkError(error, true), /ECONNREFUSED.*已使用代理/);
  assert.doesNotMatch(networkError(error, true), /secret/);
  assert.match(networkError(error, false), /当前为直连/);
  assert.equal(networkError(new Error('HTTP 403')), 'HTTP 403');
});

test('provider requests use configured proxy, while localhost bypasses it', async () => {
  const sockets = new Set();
  let tunnels = 0;
  const target = http.createServer((req, res) => res.end('verified'));
  const proxy = http.createServer();
  for (const server of [target, proxy]) server.on('connection', (socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((r) => target.listen(0, '127.0.0.1', r));
  proxy.on('connect', (req, socket, head) => {
    tunnels++;
    const upstream = net.connect(target.address().port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream); upstream.pipe(socket);
    });
    sockets.add(upstream);
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  try {
    const env = { ...process.env };
    for (const key of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'no_proxy', 'NO_PROXY', 'STOCK_NETWORK_DIRECT']) delete env[key];
    env.HTTP_PROXY = `http://127.0.0.1:${proxy.address().port}`;
    const script = `import {request} from './src/providers.mjs'; console.log(await request('http://provider.invalid/data')); console.log(await request('http://127.0.0.1:${target.address().port}/data'));`;
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, env, timeout: 15000 });
    assert.equal(stdout.trim(), 'verified\nverified');
    assert.equal(tunnels, 1);
  } finally {
    for (const socket of sockets) socket.destroy();
    await Promise.all([target, proxy].map((s) => new Promise((r) => s.close(r))));
  }
});
