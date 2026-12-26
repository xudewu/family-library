'use strict';

/**
 * 手机扫码录入服务：
 * - 桌面软件监听 0.0.0.0，手机在同一局域网用浏览器打开 /mobile.html
 * - 6 位配对码仅本机可读取/修改；局域网请求必须携带配对码且仅限录入白名单接口
 * - 所有数据仍保存在家庭电脑本地，不经过任何云端
 */

const os = require('node:os');
const crypto = require('node:crypto');
const { getSetting, setSetting } = require('./db.cjs');

const MOBILE_ENABLED_KEY = 'mobile_enabled';
const MOBILE_PAIR_CODE_KEY = 'mobile_pair_code';

function generatePairCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function ensureMobileSettings(db) {
  let enabled = getSetting(db, MOBILE_ENABLED_KEY, '');
  if (enabled !== '0' && enabled !== '1') {
    enabled = '1';
    setSetting(db, MOBILE_ENABLED_KEY, enabled);
  }
  let code = getSetting(db, MOBILE_PAIR_CODE_KEY, '');
  if (!/^\d{6}$/.test(code)) {
    code = generatePairCode();
    setSetting(db, MOBILE_PAIR_CODE_KEY, code);
  }
  return { enabled: enabled === '1', pairCode: code };
}

function getLanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const ni of list || []) {
      if (ni.family !== 'IPv4' || ni.internal) continue;
      const ip = ni.address;
      if (/^169\.254\./.test(ip)) continue;
      let rank = 3;
      if (/^192\.168\./.test(ip)) rank = 1;
      else if (/^10\./.test(ip)) rank = 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) rank = 2;
      out.push({ ip, name: ni.name || '', rank });
    }
  }
  out.sort((a, b) => a.rank - b.rank || a.ip.localeCompare(b.ip));
  return out.map((x) => x.ip);
}

function lanUrlFor(port, ipOverride) {
  const ip = ipOverride || getLanAddresses()[0];
  return ip ? `http://${ip}:${port}/mobile.html` : '';
}

function isLoopback(req) {
  const ip = String(req.socket?.remoteAddress || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.');
}

/** 局域网手机端允许访问的接口白名单（方法 + 相对 /api 的路径，不含写危险操作）。 */
const MOBILE_ALLOWLIST = [
  { method: 'GET', re: /^\/health$/ },
  { method: 'GET', re: /^\/settings$/ },
  { method: 'GET', re: /^\/readers$/ },
  { method: 'GET', re: /^\/books$/ },
  { method: 'GET', re: /^\/books\/check-isbn$/ },
  { method: 'GET', re: /^\/books\/\d+$/ },
  { method: 'GET', re: /^\/books\/\d+\/cover$/ },
  { method: 'POST', re: /^\/books$/ },
  { method: 'PUT', re: /^\/books\/\d+$/ },
  { method: 'GET', re: /^\/metadata\/isbn\/[^/]+$/ },
  { method: 'GET', re: /^\/metadata\/search$/ },
  { method: 'GET', re: /^\/metadata\/author-hint$/ },
  { method: 'GET', re: /^\/taxonomy$/ },
  { method: 'GET', re: /^\/custom-categories$/ },
  { method: 'GET', re: /^\/custom-fields$/ },
  { method: 'POST', re: /^\/mobile\/pair$/ },
  { method: 'GET', re: /^\/mobile\/ping$/ },
];

function mobileAccessMiddleware(db, loopbackCheck = isLoopback) {
  return (req, res, next) => {
    // 本机（桌面窗口、单元测试、standalone）完全放行
    if (loopbackCheck(req)) return next();
    const cfg = ensureMobileSettings(db);
    if (!cfg.enabled) {
      return res.status(403).json({ error: '手机录入已在电脑上关闭，请先在「设置」中开启', code: 'MOBILE_DISABLED' });
    }
    const path = req.path || '';
    // 配对码与配置只允许本机读取，局域网一律拒绝
    if (/^\/mobile\/config$/.test(path)) {
      return res.status(403).json({ error: '仅本机电脑可读取手机录入配置', code: 'LOCAL_ONLY' });
    }
    const allowed = MOBILE_ALLOWLIST.some((r) => r.method === req.method && r.re.test(path));
    if (!allowed) {
      return res.status(403).json({ error: '该操作仅限在电脑本机使用', code: 'LOCAL_ONLY' });
    }
    // 配对请求本身尚未持有配对码，由路由内部校验 body.code
    if (req.method === 'POST' && path === '/mobile/pair') return next();
    const code = String(req.get('x-pair-code') || req.query.code || '').trim();
    if (!code || code !== cfg.pairCode) {
      return res.status(401).json({ error: '配对码不正确或已更换，请重新查看电脑上的配对码', code: 'PAIR_REQUIRED' });
    }
    return next();
  };
}

function registerMobileRoutes(api, { db, app, loopbackCheck = isLoopback }) {
  function configPayload(req) {
    const cfg = ensureMobileSettings(db);
    const ips = getLanAddresses();
    const port = app?.locals?.mobilePort || Number(String(req.get('host') || '').split(':').pop()) || 0;
    return {
      enabled: cfg.enabled,
      pairCode: cfg.pairCode,
      port,
      lanIps: ips,
      lanUrl: cfg.enabled ? lanUrlFor(port) : '',
      lanUrls: cfg.enabled ? ips.map((ip) => `http://${ip}:${port}/mobile.html`) : [],
    };
  }

  api.get('/mobile/config', (req, res) => {
    if (!loopbackCheck(req)) return res.status(403).json({ error: '仅本机电脑可读取手机录入配置', code: 'LOCAL_ONLY' });
    res.json(configPayload(req));
  });

  api.post('/mobile/config', (req, res) => {
    if (!loopbackCheck(req)) return res.status(403).json({ error: '仅本机电脑可修改手机录入配置', code: 'LOCAL_ONLY' });
    const body = req.body || {};
    if (Object.prototype.hasOwnProperty.call(body, 'enabled')) {
      setSetting(db, MOBILE_ENABLED_KEY, body.enabled ? '1' : '0');
    }
    if (body.regenerateCode) setSetting(db, MOBILE_PAIR_CODE_KEY, generatePairCode());
    res.json(configPayload(req));
  });

  api.get('/mobile/ping', (req, res) => {
    res.json({ ok: true, enabled: getSetting(db, MOBILE_ENABLED_KEY, '1') === '1' });
  });

  api.post('/mobile/pair', (req, res) => {
    const cfg = ensureMobileSettings(db);
    const code = String(req.body?.code || '').trim();
    if (!cfg.enabled) return res.status(403).json({ error: '手机录入已在电脑上关闭', code: 'MOBILE_DISABLED' });
    if (code !== cfg.pairCode) return res.status(401).json({ error: '配对码不正确，请核对电脑屏幕上显示的 6 位数字', code: 'PAIR_REQUIRED' });
    res.json({ ok: true, familyName: getSetting(db, 'family_name', '我们的家') });
  });
}

module.exports = {
  generatePairCode,
  ensureMobileSettings,
  getLanAddresses,
  lanUrlFor,
  isLoopback,
  mobileAccessMiddleware,
  registerMobileRoutes,
};
