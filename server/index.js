'use strict';

module.exports = {
  controllers: require('./controllers'),
  routes     : { admin: require('./routes/admin') },
  services   : require('./services'),

  async bootstrap({ strapi }) {
    // Daily cron — fire at 02:00 UTC
    strapi.cron.add({
      '0 2 * * *': async () => {
        await strapi.plugin('nextguard').service('nextguard').syncIfConfigured();
      },
    });

    // First sync 10 s after boot (non-blocking)
    setTimeout(() => {
      strapi.plugin('nextguard').service('nextguard').syncIfConfigured();
    }, 10_000);
  },
};
