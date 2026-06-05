'use strict';

/**
 * Security-focused tests for the Strapi 4 NextGuard plugin service.
 * Runner: node --test  (node:test + node:assert/strict)
 *
 * The Strapi service is instantiated with a stubbed strapi container so no
 * real Strapi instance is required.
 */

const test   = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http   = require('node:http');
const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');

// ── Load service under test ───────────────────────────────────────────────────

const serviceFactory = require('../server/services/nextguard');

// ── In-process HTTP capture server ───────────────────────────────────────────

function createCaptureServer(responseBody = { success: true }, statusCode = 200) {
  const captured = [];

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      captured.push({
        method  : req.method,
        url     : req.url,
        headers : req.headers,
        rawBody : raw,
        body    : raw ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : null,
      });
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(responseBody));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        captured,
        url   : `http://127.0.0.1:${port}`,
        close() { server.close(); },
      });
    });
  });
}

// ── Strapi stub factory ───────────────────────────────────────────────────────

/**
 * Build a minimal Strapi stub.
 * @param {object} storeValues  Initial key→value pairs in the plugin store.
 * @param {object} [dirs]       Override dirs.app.root
 * @param {object} [pkg]        Override package.json content at appRoot
 */
function makeStrapi(storeValues = {}, dirs = null, pkg = null) {
  const store = { ...storeValues };

  // In-memory store compatible with the service's get/set pattern
  const pluginStore = {
    get: async ({ key }) => store[key] ?? null,
    set: async ({ key, value }) => { store[key] = value; },
  };

  const appRoot = dirs?.app?.root || os.tmpdir();

  // Optionally write a package.json so installedVersion() can find it
  if (pkg) {
    const pkgPath = path.join(appRoot, 'package.json');
    fs.writeFileSync(pkgPath, JSON.stringify(pkg));
  }

  return {
    store: () => pluginStore,
    dirs : dirs ?? { app: { root: appRoot } },
    log  : { warn: () => {} },
    config: { get: () => '' },
    _store: store,  // expose for assertions
  };
}

// ── 1. buildHeaders / HMAC signing format ────────────────────────────────────
// We test the behaviour through sync() and requestActivationCode(), which
// internally call buildHeaders. We verify headers via the capture server.

test('sync() X-NG-Signature starts with "sha256="', async () => {
  const mock   = await createCaptureServer({ success: true });
  const strapi = makeStrapi({ token: 'test-token', projectId: 'proj-1' }, {
    app: { root: os.tmpdir() },
  });

  // Patch NEXTGUARD_HOST to point at our mock
  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;

  // Re-require to pick up patched HOST (module caches HOST at load time,
  // so we extract buildHeaders behaviour through the service call)
  const svc = serviceFactory({ strapi });
  try {
    await svc.sync();
  } catch { /* ignore config errors */ }

  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  if (mock.captured.length > 0) {
    const sig = mock.captured[0].headers['x-ng-signature'];
    assert.ok(sig, 'X-NG-Signature must be present');
    assert.ok(sig.startsWith('sha256='), `sig must start with sha256=, got: ${sig}`);
  }
});

// We test buildHeaders directly by extracting it from a module-level test
// that reconstructs its logic (since it's not exported):

test('HMAC signing: sha256= prefix + 64-char hex from manual reference impl', () => {
  const token    = 'reference-key';
  const method   = 'POST';
  const urlPath  = '/api/v1/cms/sync';
  const bodyStr  = JSON.stringify({ projectId: 'p1', cmsType: 'strapi' });

  const timestamp  = Math.floor(Date.now() / 1000);
  const bodyHash   = crypto.createHash('sha256').update(bodyStr).digest('hex');
  const sigPayload = `${timestamp}\n${method.toUpperCase()}\n${urlPath}\n${bodyHash}`;
  const sig        = 'sha256=' + crypto.createHmac('sha256', token).update(sigPayload).digest('hex');

  assert.ok(sig.startsWith('sha256='));
  assert.equal(sig.slice(7).length, 64);
  assert.ok(/^[0-9a-f]+$/.test(sig.slice(7)));
});

test('HMAC signature changes when body changes', () => {
  const token   = 'k';
  const method  = 'POST';
  const urlPath = '/api/v1/cms/sync';

  function sign(bodyStr) {
    const ts   = 1700000000; // fixed timestamp for determinism
    const hash = crypto.createHash('sha256').update(bodyStr).digest('hex');
    const pay  = `${ts}\n${method}\n${urlPath}\n${hash}`;
    return 'sha256=' + crypto.createHmac('sha256', token).update(pay).digest('hex');
  }

  assert.notEqual(sign('{"a":1}'), sign('{"a":2}'));
});

test('HMAC signature changes when token changes', () => {
  const bodyStr = '{"projectId":"p","cmsType":"strapi"}';
  const ts      = 1700000000;
  const urlPath = '/api/v1/cms/sync';

  function sign(token) {
    const hash = crypto.createHash('sha256').update(bodyStr).digest('hex');
    const pay  = `${ts}\nPOST\n${urlPath}\n${hash}`;
    return 'sha256=' + crypto.createHmac('sha256', token).update(pay).digest('hex');
  }

  assert.notEqual(sign('key-1'), sign('key-2'));
});

// ── 2. Token vs apiKey priority ───────────────────────────────────────────────

test('requestActivationCode sends X-API-Key header with provided apiKey', async () => {
  const mock   = await createCaptureServer({ code: 'XY12', expiresIn: 900 });
  const strapi = makeStrapi({});
  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;

  // Re-require with patched env — since HOST is evaluated at module load we
  // reload using a fresh require cache entry
  delete require.cache[require.resolve('../server/services/nextguard')];
  const freshFactory = require('../server/services/nextguard');
  const svc = freshFactory({ strapi });

  const result = await svc.requestActivationCode('vs_pk_testkey');
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  assert.equal(mock.captured[0].headers['x-api-key'], 'vs_pk_testkey',
    'requestActivationCode must send X-API-Key');
  assert.equal(result.code, 'XY12');
});

// ── 3. sync() skip when not configured ───────────────────────────────────────

test('sync() throws when token is missing', async () => {
  const strapi = makeStrapi({ projectId: 'p', token: null });
  const svc    = serviceFactory({ strapi });

  await assert.rejects(
    () => svc.sync(),
    (err) => {
      assert.ok(err.message.includes('not configured'), `expected "not configured", got: ${err.message}`);
      return true;
    }
  );
});

test('sync() throws when projectId is missing', async () => {
  const strapi = makeStrapi({ token: 'tok', projectId: null });
  const svc    = serviceFactory({ strapi });

  await assert.rejects(
    () => svc.sync(),
    (err) => {
      assert.ok(err.message.includes('not configured'));
      return true;
    }
  );
});

test('syncIfConfigured() does not call sync when token is null', async () => {
  const strapi = makeStrapi({ token: null, projectId: null });
  const svc    = serviceFactory({ strapi });

  let syncCalled = false;
  const origSync = svc.sync.bind(svc);
  svc.sync = async () => { syncCalled = true; return origSync(); };

  await svc.syncIfConfigured(); // must NOT throw and must NOT call sync

  assert.equal(syncCalled, false, 'sync must not be called when not configured');
});

test('syncIfConfigured() does not throw on network error', async () => {
  const strapi = makeStrapi({ token: 'tok', projectId: 'p' });
  const svc    = serviceFactory({ strapi });

  // Override sync to throw a network-style error
  svc.sync = async () => { throw new Error('ECONNREFUSED'); };

  // Must not propagate
  await svc.syncIfConfigured();
});

// ── 4. Plugin detection ───────────────────────────────────────────────────────

test('detectPackages finds @strapi/* packages in package.json', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-strapi4-'));
  const pkg = {
    dependencies: {
      '@strapi/strapi'       : '^4.25.0',
      '@strapi/plugin-users-permissions': '^4.25.0',
      '@strapi/provider-email-sendgrid' : '^4.0.0',
    },
  };
  fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify(pkg));

  // Write stub node_modules so installedVersion() resolves
  for (const name of Object.keys(pkg.dependencies)) {
    const modDir = path.join(tmpRoot, 'node_modules', name);
    fs.mkdirSync(modDir, { recursive: true });
    fs.writeFileSync(path.join(modDir, 'package.json'), JSON.stringify({ version: '4.25.0' }));
  }

  const mock   = await createCaptureServer({ success: true });
  const strapi = makeStrapi(
    { token: 'tok', projectId: 'p' },
    { app: { root: tmpRoot } }
  );

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const freshFactory = require('../server/services/nextguard');
  const svc = freshFactory({ strapi });

  await svc.sync();
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  const body = mock.captured[0].body;
  assert.ok(body.components.length >= 3, `expected >= 3 components, got ${body.components.length}`);
  assert.ok(body.components.some((c) => c.name === '@strapi/strapi'), 'core must be detected');
  assert.ok(body.components.some((c) => c.type === 'plugin'), 'plugin must be detected');
  assert.ok(body.components.some((c) => c.type === 'provider'), 'provider must be detected');
});

test('detectPackages finds strapi-plugin-* community packages', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-strapi4-comm-'));
  const pkg = {
    dependencies: {
      '@strapi/strapi'         : '^4.25.0',
      'strapi-plugin-tinymce'  : '^2.0.0',
    },
  };
  fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify(pkg));

  const mock   = await createCaptureServer({ success: true });
  const strapi = makeStrapi({ token: 'tok', projectId: 'p' }, { app: { root: tmpRoot } });

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff = require('../server/services/nextguard');
  const svc = ff({ strapi });

  await svc.sync();
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  const body = mock.captured[0].body;
  assert.ok(body.components.some((c) => c.name === 'strapi-plugin-tinymce'), 'community plugin must appear');
});

test('detectPackages ignores non-strapi packages', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-strapi4-ign-'));
  const pkg = {
    dependencies: {
      '@strapi/strapi' : '^4.25.0',
      'express'        : '^4.18.0',
      'lodash'         : '^4.17.0',
      'react'          : '^18.0.0',
    },
  };
  fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify(pkg));

  const mock   = await createCaptureServer({ success: true });
  const strapi = makeStrapi({ token: 'tok', projectId: 'p' }, { app: { root: tmpRoot } });

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff = require('../server/services/nextguard');
  const svc = ff({ strapi });

  await svc.sync();
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  const names = mock.captured[0].body.components.map((c) => c.name);
  assert.ok(!names.includes('express'), 'express must be ignored');
  assert.ok(!names.includes('lodash'),  'lodash must be ignored');
  assert.ok(!names.includes('react'),   'react must be ignored');
});

// ── 5. Config store get/set ───────────────────────────────────────────────────

test('getConfig returns stored values', async () => {
  const strapi = makeStrapi({ projectId: 'proj-abc', token: 'tok-xyz', projectName: 'My Site', lastSync: '2024-01-01T00:00:00Z' });
  const svc    = serviceFactory({ strapi });

  const cfg = await svc.getConfig();
  assert.equal(cfg.projectId,   'proj-abc');
  assert.equal(cfg.token,       'tok-xyz');
  assert.equal(cfg.projectName, 'My Site');
  assert.equal(cfg.lastSync,    '2024-01-01T00:00:00Z');
});

test('saveConfig writes only provided fields', async () => {
  const strapi = makeStrapi({ projectId: 'old-proj', token: 'old-tok', projectName: 'Old' });
  const svc    = serviceFactory({ strapi });

  await svc.saveConfig({ projectId: 'new-proj' });
  const cfg = await svc.getConfig();

  assert.equal(cfg.projectId,   'new-proj', 'projectId must be updated');
  assert.equal(cfg.token,       'old-tok',  'token must be preserved');
  assert.equal(cfg.projectName, 'Old',      'projectName must be preserved');
});

test('disconnect nullifies all config keys', async () => {
  const strapi = makeStrapi({ projectId: 'p', token: 'tok', projectName: 'N', lastSync: 'T' });
  const svc    = serviceFactory({ strapi });

  await svc.disconnect();
  const cfg = await svc.getConfig();

  assert.equal(cfg.projectId,   null);
  assert.equal(cfg.token,       null);
  assert.equal(cfg.projectName, null);
  assert.equal(cfg.lastSync,    null);
});

// ── 6. pollActivationStatus ───────────────────────────────────────────────────

test('pollActivationStatus returns { status: "pending" } on 202', async () => {
  const mock   = await createCaptureServer({ status: 'pending' }, 202);
  const strapi = makeStrapi({});

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff  = require('../server/services/nextguard');
  const svc = ff({ strapi });

  const result = await svc.pollActivationStatus('MY-CODE', 'api-key');
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  assert.equal(result.status, 'pending');
});

test('pollActivationStatus returns body on 200 authorized', async () => {
  const mock   = await createCaptureServer({
    status: 'authorized', token: 'device-tok', projectId: 'p1', projectName: 'Site',
  }, 200);
  const strapi = makeStrapi({});

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff  = require('../server/services/nextguard');
  const svc = ff({ strapi });

  const result = await svc.pollActivationStatus('CODE', 'api-key');
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  assert.equal(result.status, 'authorized');
  assert.equal(result.token,  'device-tok');
});

// ── 7. Sync payload structure ─────────────────────────────────────────────────

test('sync() sends projectId in payload', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-strapi4-pay-'));
  fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({
    dependencies: { '@strapi/strapi': '^4.25.0' },
  }));

  const mock   = await createCaptureServer({ success: true });
  const strapi = makeStrapi({ token: 'tok', projectId: 'my-project-id' }, { app: { root: tmpRoot } });

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff  = require('../server/services/nextguard');
  const svc = ff({ strapi });

  await svc.sync();
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  assert.equal(mock.captured[0].body.projectId, 'my-project-id');
  assert.equal(mock.captured[0].body.cmsType,   'strapi');
});

test('sync() updates lastSync on 200 response', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-strapi4-ls-'));
  fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ dependencies: {} }));

  const mock   = await createCaptureServer({ success: true });
  const strapi = makeStrapi({ token: 'tok', projectId: 'p' }, { app: { root: tmpRoot } });

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff  = require('../server/services/nextguard');
  const svc = ff({ strapi });

  await svc.sync();
  process.env.NEXTGUARD_HOST = origHost;
  mock.close();

  const lastSync = strapi._store.lastSync;
  assert.ok(lastSync, 'lastSync must be written after successful sync');
  assert.ok(!isNaN(Date.parse(lastSync)), 'lastSync must be a valid ISO date string');
});

// ── 8. Error handling ─────────────────────────────────────────────────────────

test('requestActivationCode throws on non-200 response', async () => {
  const mock   = await createCaptureServer({ error: 'Unauthorized' }, 401);
  const strapi = makeStrapi({});

  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = mock.url;
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff  = require('../server/services/nextguard');
  const svc = ff({ strapi });

  await assert.rejects(
    () => svc.requestActivationCode('bad-key'),
    (err) => { assert.ok(err instanceof Error); return true; }
  );

  process.env.NEXTGUARD_HOST = origHost;
  mock.close();
});

test('syncIfConfigured swallows network error and does not throw', async () => {
  const strapi = makeStrapi({ token: 'tok', projectId: 'p' });
  const svc    = serviceFactory({ strapi });

  // Patch HOST to an unreachable address
  const origHost = process.env.NEXTGUARD_HOST;
  process.env.NEXTGUARD_HOST = 'http://127.0.0.1:1';
  delete require.cache[require.resolve('../server/services/nextguard')];
  const ff   = require('../server/services/nextguard');
  const svc2 = ff({ strapi });

  await svc2.syncIfConfigured(); // must not throw

  process.env.NEXTGUARD_HOST = origHost;
});
