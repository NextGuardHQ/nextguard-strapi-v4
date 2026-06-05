'use strict';

module.exports = ({ strapi }) => ({

  async getSettings(ctx) {
    const svc = strapi.plugin('nextguard').service('nextguard');
    const cfg = await svc.getConfig();
    ctx.body = {
      connected  : !!(cfg.token && cfg.projectId),
      projectId  : cfg.projectId,
      projectName: cfg.projectName,
      lastSync   : cfg.lastSync,
    };
  },

  async requestCode(ctx) {
    const { apiKey } = ctx.request.body;
    if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
      return ctx.badRequest('API key is required');
    }
    try {
      const svc  = strapi.plugin('nextguard').service('nextguard');
      const data = await svc.requestActivationCode(apiKey.trim());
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
