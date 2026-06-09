'use strict';

const crypto = require('crypto');
const https  = require('https');
const http   = require('http');
const path   = require('path');
const fs     = require('fs');

const HOST          = process.env.NEXTGUARD_HOST || 'https://nextguardhq.com';
const SYNC_PATH     = '/api/v1/cms/sync';
const ACTIVATE_PATH = '/api/v1/auth/activate';
const PLANS_PATH    = '/api/public/plans';
const REGISTER_URL  = 'https://nextguardhq.com/register';

// Static plan fallback — used only when /api/public/plans is unreachable.
// Single source of truth shared with the website pricing and the WP/Drupal plugins.
function fallbackPlans() {
  const base = HOST.replace(/\/+$/, '');
  return [
    {
      key: 'free', name: 'Free', priceDisplay: '$0', period: '',
      href: `${base}/register`, cta: 'Create free account', highlighted: false,
      features: [
        'Full vulnerability report (no blur)',
        '1 monitored project',
        'CVE database access',
      ],
    },
    {
      key: 'monitoring', name: 'Monitoring', priceDisplay: '$3', period: '/mo',
      href: `${base}/checkout/monitoring`, cta: 'Get Monitoring', highlighted: true,
      features: [
        'Continuous automatic re-scans',
        'Email alerts on new CVEs',
        'Unlimited scans, no expiry',
      ],
    },
    {
      key: 'starter', name: 'Starter', priceDisplay: '$7', period: '/mo',
      href: `${base}/checkout/starter`, cta: 'Get Starter', highlighted: false,
      features: [
        'Everything in Monitoring',
        'Multiple projects & environments',
        'Scan history & auto-patching',
      ],
    },
  ];
}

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
      apiKey         : (await get(strapi, 'apiKey'))         || null,
      projectId      : (await get(strapi, 'projectId'))      || null,
      projectName    : (await get(strapi, 'projectName'))    || null,
      token          : (await get(strapi, 'token'))          || null,
      lastSync       : (await get(strapi, 'lastSync'))       || null,
      preview        : (await get(strapi, 'preview'))        || null,
      registerUrl    : (await get(strapi, 'registerUrl'))    || null,
      syncsRemaining : (await get(strapi, 'syncsRemaining')),
      maxSyncs       : (await get(strapi, 'maxSyncs')),
      lastScan       : (await get(strapi, 'lastScan'))       || null,
      planLinks      : (await get(strapi, 'planLinks'))      || null,
    };
  },

  async saveConfig({ apiKey, projectId, projectName, token } = {}) {
    if (apiKey      !== undefined) await set(strapi, 'apiKey',      apiKey);
    if (projectId   !== undefined) await set(strapi, 'projectId',   projectId);
    if (projectName !== undefined) await set(strapi, 'projectName', projectName);
    if (token       !== undefined) await set(strapi, 'token',       token);
  },

  async disconnect() {
    for (const key of [
      'apiKey', 'projectId', 'projectName', 'token', 'lastSync',
      'preview', 'registerUrl', 'syncsRemaining', 'maxSyncs', 'lastScan', 'planLinks',
    ]) {
      await set(strapi, key, null);
    }
  },

  // ─── Live plan catalog (cached 1h), with a static fallback ──────────────────
  // Mirrors the WP/Drupal plugins: prices/benefits stay in sync with the website.
  async fetchPlans(locale = 'en') {
    const cacheKey = `plansCache_${locale}`;
    const cached   = await get(strapi, cacheKey);
    if (cached && cached.t && (Date.now() - cached.t) < 3600000 && Array.isArray(cached.plans) && cached.plans.length) {
      return cached.plans;
    }

    try {
      const url = `${HOST}${PLANS_PATH}?keys=free,monitoring,starter&locale=${encodeURIComponent(locale)}`;
      const res = await request('GET', url, { 'ngrok-skip-browser-warning': '1' }, null);
      const plans = res.body && res.body.plans;
      if (res.status === 200 && Array.isArray(plans) && plans.length) {
        await set(strapi, cacheKey, { t: Date.now(), plans });
        return plans;
      }
    } catch (err) {
      strapi.log.warn('[nextguard] Plans fetch failed:', err.message);
    }
    return fallbackPlans();
  },

  async requestActivationCode(apiKey) {
    // Persist the account key so we can sign future requests once authorized.
    await set(strapi, 'apiKey', apiKey);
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

  // Low-level sync. Signs with `authKey` (device token for account keys, or the
  // anonymous key itself). Captures the teaser preview the server returns for
  // anonymous keys so the admin page can render the vulnerability table + CTA.
  async doSync(authKey, projectId) {
    const isAnon  = authKey.startsWith('vs_pk_anon_');
    const appRoot = strapi.dirs?.app?.root || process.cwd();
    const payload = {
      projectId  : projectId || '',
      cmsType    : 'strapi',
      cmsVersion : installedVersion(appRoot, '@strapi/strapi') || installedVersion(appRoot, 'strapi') || 'unknown',
      nodeVersion: process.version.replace('v', ''),
      siteUrl    : strapi.config.get('server.url', '') || '',
      components : detectPackages(strapi),
    };

    const bodyStr = JSON.stringify(payload);
    const headers = buildHeaders('POST', SYNC_PATH, bodyStr, authKey);
    const res     = await request('POST', `${HOST}${SYNC_PATH}`, headers, bodyStr);

    if (res.status === 200) {
      await set(strapi, 'lastSync', new Date().toISOString());

      // Anonymous keys return a teaser preview — persist it for the admin UI.
      if (isAnon && res.body && typeof res.body === 'object' && res.body.preview) {
        await set(strapi, 'preview',        res.body.preview);
        await set(strapi, 'registerUrl',    res.body.registerUrl || REGISTER_URL);
        await set(strapi, 'syncsRemaining', res.body.syncsRemaining ?? null);
        await set(strapi, 'maxSyncs',       res.body.maxSyncs ?? null);
        await set(strapi, 'lastScan',       res.body.scannedAt || new Date().toISOString());
        if (Array.isArray(res.body.plans) && res.body.plans.length) {
          await set(strapi, 'planLinks', res.body.plans);
        }
      }
    }

    return { success: res.status === 200, components: payload.components.length, body: res.body };
  },

  async sync() {
    const cfg = await this.getConfig();
    if (!cfg.token || !cfg.projectId) throw new Error('NextGuard: not configured');
    const res = await this.doSync(cfg.token, cfg.projectId);
    return { success: res.success, components: res.components };
  },

  // Free anonymous scan with a vs_pk_anon_ key: store the key and sync
  // immediately (no device authorization), capturing the teaser preview.
  async anonScan(anonKey) {
    await this.saveConfig({ apiKey: anonKey, token: null, projectId: null, projectName: null });
    const res = await this.doSync(anonKey, '');
    if (!res.success) throw new Error('Scan failed. Check your key and try again.');
    return { success: true, components: res.components };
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
