'use strict';

const crypto = require('crypto');
const https  = require('https');
const http   = require('http');
const path   = require('path');
const fs     = require('fs');

const HOST          = process.env.NEXTGUARD_HOST || 'https://nextguardhq.com';
const SYNC_PATH     = '/api/v1/cms/sync';
const ACTIVATE_PATH = '/api/v1/auth/activate';

// ─── HTTP (no external deps, always sends body as raw string) ─────────────────

function request(method, urlStr, extraHeaders, bodyStr) {
  return new Promise((resolve, reject) => {
    const url     = new URL(urlStr);
    const lib     = url.protocol === 'https:' ? https : http;
    const bodyBuf = bodyStr ? Buffer.from(bodyStr, 'utf8') : null;

    const req = lib.request(
      {
        hostname: url.hostname,
        port    : url.port || (url.protocol === 'https:' ? 443 : 80),
        path    : url.pathname + url.search,
        method,
        headers : {
          'Content-Type': 'application/json',
          ...extraHeaders,
          ...(bodyBuf ? { 'Content-Length': String(bodyBuf.length) } : {}),
        },
        timeout: 15000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      }
    );

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('NextGuard request timeout')); });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

// ─── HMAC-SHA256 signing (same algo as WP/Drupal plugins) ────────────────────

function buildHeaders(method, urlPath, bodyStr, token) {
  const timestamp  = Math.floor(Date.now() / 1000);
  const bodyHash   = crypto.createHash('sha256').update(bodyStr).digest('hex');
  const sigPayload = `${timestamp}\n${method.toUpperCase()}\n${urlPath}\n${bodyHash}`;
  return {
    'X-API-Key'     : token,
    'X-NG-Timestamp': String(timestamp),
    'X-NG-Signature': 'sha256=' + crypto.createHmac('sha256', token).update(sigPayload).digest('hex'),
  };
}

// ─── Package detection ────────────────────────────────────────────────────────

function installedVersion(appRoot, pkgName) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(appRoot, 'node_modules', pkgName, 'package.json'), 'utf8')
    ).version;
  } catch { return null; }
}

function detectPackages(strapiInstance) {
  const appRoot = strapiInstance.dirs?.app?.root || process.cwd();
  let deps = {};
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
    deps = { ...pkg.dependencies, ...pkg.devDependencies };
  } catch { return []; }

  const components = [];
  for (const [name, specifier] of Object.entries(deps)) {
    if (!name.startsWith('@strapi/') && !name.startsWith('strapi-plugin-') && name !== 'strapi') continue;

    let type = 'module';
    if (name === '@strapi/strapi' || name === 'strapi') type = 'core';
    else if (name.startsWith('@strapi/plugin-') || name.startsWith('strapi-plugin-')) type = 'plugin';
    else if (name.startsWith('@strapi/provider-')) type = 'provider';

    components.push({
      name,
      slug   : name,
      version: installedVersion(appRoot, name) || specifier.replace(/^[^0-9]*/, ''),
      type,
      active : true,
    });
  }
  return components;
}

// ─── Strapi store helper ──────────────────────────────────────────────────────

const store = (s) => s.store({ type: 'plugin', name: 'nextguard' });
const get   = async (s, key)        => (await store(s)).get({ key });
const set   = async (s, key, value) => (await store(s)).set({ key, value });

// ─── Service ─────────────────────────────────────────────────────────────────

module.exports = ({ strapi }) => ({

  async getConfig() {
    return {
      projectId  : (await get(strapi, 'projectId'))   || null,
      projectName: (await get(strapi, 'projectName')) || null,
      token      : (await get(strapi, 'token'))       || null,
      lastSync   : (await get(strapi, 'lastSync'))    || null,
    };
  },

  async saveConfig({ projectId, projectName, token } = {}) {
    if (projectId   !== undefined) await set(strapi, 'projectId',   projectId);
    if (projectName !== undefined) await set(strapi, 'projectName', projectName);
    if (token       !== undefined) await set(strapi, 'token',       token);
  },

  async disconnect() {
    for (const key of ['projectId', 'projectName', 'token', 'lastSync']) {
      await set(strapi, key, null);
    }
  },

  async requestActivationCode(apiKey) {
    const res = await request('POST', `${HOST}${ACTIVATE_PATH}`, { 'X-API-Key': apiKey }, '{}');
    if (res.status !== 200) throw new Error(res.body?.error || 'Could not request activation code');
    return res.body; // { code, expiresIn }
  },

  async pollActivationStatus(code, apiKey) {
    const res = await request(
      'GET',
      `${HOST}${ACTIVATE_PATH}?code=${encodeURIComponent(code)}`,
      { 'X-API-Key': apiKey },
      null
    );
    if (res.status === 200)  return res.body; // { status: 'authorized', token, projectId, projectName }
    if (res.status === 202)  return { status: 'pending' };
    throw new Error(res.body?.error || 'Poll failed');
  },

  async sync() {
    const cfg = await this.getConfig();
    if (!cfg.token || !cfg.projectId) throw new Error('NextGuard: not configured');

    const appRoot = strapi.dirs?.app?.root || process.cwd();
    const payload = {
      projectId  : cfg.projectId,
      cmsType    : 'strapi',
      cmsVersion : installedVersion(appRoot, '@strapi/strapi') || installedVersion(appRoot, 'strapi') || 'unknown',
      nodeVersion: process.version.replace('v', ''),
      siteUrl    : strapi.config.get('server.url', '') || '',
      components : detectPackages(strapi),
    };

    const bodyStr = JSON.stringify(payload);
    const headers = buildHeaders('POST', SYNC_PATH, bodyStr, cfg.token);
    const res     = await request('POST', `${HOST}${SYNC_PATH}`, headers, bodyStr);

    if (res.status === 200) {
      await set(strapi, 'lastSync', new Date().toISOString());
    }

    return { success: res.status === 200, components: payload.components.length };
  },

  async syncIfConfigured() {
    try {
      const cfg = await this.getConfig();
      if (cfg.token && cfg.projectId) await this.sync();
    } catch (err) {
      strapi.log.warn('[nextguard] Sync failed:', err.message);
    }
  },
});
