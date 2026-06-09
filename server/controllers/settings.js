'use strict';

module.exports = ({ strapi }) => ({

  async getSettings(ctx) {
    const svc = strapi.plugin('nextguard').service('nextguard');
    const cfg = await svc.getConfig();
    ctx.body = {
      connected     : !!(cfg.token && cfg.projectId),
      projectId     : cfg.projectId,
      projectName   : cfg.projectName,
      lastSync      : cfg.lastSync,
      preview       : cfg.preview || null,
      registerUrl   : cfg.registerUrl || null,
      syncsRemaining: cfg.syncsRemaining ?? null,
      maxSyncs      : cfg.maxSyncs ?? null,
      lastScan      : cfg.lastScan || null,
    };
  },

  async getPlans(ctx) {
    const svc    = strapi.plugin('nextguard').service('nextguard');
    const locale = (ctx.query.locale && String(ctx.query.locale)) || 'en';
    ctx.body     = { plans: await svc.fetchPlans(locale) };
  },

  async requestCode(ctx) {
    const { apiKey } = ctx.request.body;
    if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
      return ctx.badRequest('API key is required');
    }
    const key = apiKey.trim();
    if (!key.startsWith('vs_pk_')) {
      return ctx.badRequest('Invalid API key. Keys must start with vs_pk_');
    }
    try {
      const svc = strapi.plugin('nextguard').service('nextguard');

      // Anonymous keys (vs_pk_anon_) skip the device-authorization flow: there is
      // no account to approve a code in. Sync immediately and return the teaser.
      if (key.startsWith('vs_pk_anon_')) {
        const result = await svc.anonScan(key);
        ctx.body = { anon: true, success: result.success, components: result.components };
        return;
      }

      const data = await svc.requestActivationCode(key);
      ctx.body   = data;
    } catch (err) {
      ctx.badRequest(err.message);
    }
  },

  async pollStatus(ctx) {
    const { code, apiKey } = ctx.query;
    if (!code || !apiKey) return ctx.badRequest('code and apiKey are required');
    try {
      const svc    = strapi.plugin('nextguard').service('nextguard');
      const result = await svc.pollActivationStatus(code, apiKey);
      if (result.status === 'authorized') {
        await svc.saveConfig({
          token      : result.token,
          projectId  : result.projectId,
          projectName: result.projectName,
        });
        // Kick off first sync async
        svc.sync().catch(() => {});
      }
      ctx.body = { status: result.status };
    } catch (err) {
      ctx.badRequest(err.message);
    }
  },

  async manualSync(ctx) {
    try {
      const svc    = strapi.plugin('nextguard').service('nextguard');
      const result = await svc.sync();
      ctx.body     = result;
    } catch (err) {
      ctx.badRequest(err.message);
    }
  },

  async disconnect(ctx) {
    const svc = strapi.plugin('nextguard').service('nextguard');
    await svc.disconnect();
    ctx.body = { success: true };
  },
});
