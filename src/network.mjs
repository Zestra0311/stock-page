import http from 'node:http';
import dns from 'node:dns';
import { execFileSync } from 'node:child_process';

// Read only the current user's static proxy. Never change Windows or Git settings.
export function windowsProxy(settings = {}) {
  if (!settings.ProxyEnable || !settings.ProxyServer) return {};
  const entries = String(settings.ProxyServer).split(';').map((s) => s.trim()).filter(Boolean);
  const normalize = (s) => /^[a-z]+:\/\//i.test(s) ? s : 'http://' + s;
  let httpProxy, httpsProxy;
  if (entries.length === 1 && !entries[0].includes('=')) {
    httpProxy = httpsProxy = normalize(entries[0]);
  } else {
    for (const entry of entries) {
      const match = /^(https?)=(.+)$/i.exec(entry);
      if (match?.[1].toLowerCase() === 'http') httpProxy = normalize(match[2]);
      if (match?.[1].toLowerCase() === 'https') httpsProxy = normalize(match[2]);
    }
  }
  return { http_proxy: httpProxy, https_proxy: httpsProxy,
    no_proxy: String(settings.ProxyOverride || '').split(';').filter((s) => s && s !== '<local>').join(',') };
}

export function proxyOptions(env, settings = {}) {
  const explicit = env.https_proxy || env.HTTPS_PROXY || env.http_proxy || env.HTTP_PROXY;
  const config = explicit ? {
    http_proxy: env.http_proxy || env.HTTP_PROXY,
    https_proxy: env.https_proxy || env.HTTPS_PROXY,
    no_proxy: env.no_proxy || env.NO_PROXY,
  } : windowsProxy(settings);
  return { ...config, no_proxy: [config.no_proxy, 'localhost', '127.0.0.1', '::1'].filter(Boolean).join(',') };
}

let initialized = false;
let usingProxy = false;
export function initializeNetwork() {
  if (initialized) return;
  // Some quote hosts advertise IPv6 addresses that close TLS/HTTP connections.
  // Prefer IPv4 while keeping IPv6 available for hosts without IPv4 records.
  dns.setDefaultResultOrder('ipv4first');
  let settings = {};
  if (process.platform === 'win32' && process.env.STOCK_USE_SYSTEM_PROXY === '1' && process.env.STOCK_NETWORK_DIRECT !== '1' &&
      !['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY'].some((k) => process.env[k])) {
    try {
      settings = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' | Select-Object ProxyEnable,ProxyServer,ProxyOverride | ConvertTo-Json -Compress"],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 }));
    } catch { /* No readable static system proxy: use a direct connection. */ }
  }
  const options = proxyOptions(process.env.STOCK_NETWORK_DIRECT === '1' ? {} : process.env, settings);
  usingProxy = Boolean(options.http_proxy || options.https_proxy);
  if (usingProxy) {
    if (typeof http.setGlobalProxyFromEnv !== 'function')
      throw new Error('使用系统代理需要 Node.js 24.14 或更高版本，请升级后重启网站');
    http.setGlobalProxyFromEnv(options);
  }
  initialized = true;
}

export function networkError(error, proxied = usingProxy) {
  const code = error.cause?.code || error.code || error.name;
  const messages = {
    UND_ERR_SOCKET: '连接被对方关闭', ECONNRESET: '连接被重置',
    ECONNREFUSED: '连接被拒绝', ENOTFOUND: '域名解析失败', EAI_AGAIN: '域名解析暂时失败',
    UND_ERR_CONNECT_TIMEOUT: '连接超时', ETIMEDOUT: '连接超时', TimeoutError: '请求超时',
    CERT_HAS_EXPIRED: '数据源证书已过期', UNABLE_TO_VERIFY_LEAF_SIGNATURE: '数据源证书校验失败',
  };
  if (!messages[code] && error.message !== 'fetch failed') return error.message;
  return `${messages[code] || '网络请求失败'}（${code || 'UNKNOWN'}；${proxied ? '已使用代理，请检查代理连接或稍后重试' : '当前为直连，请检查网络或系统代理后重启网站'}）`;
}
