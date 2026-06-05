import { prefixPluginTranslations } from '@strapi/helper-plugin';

const PLUGIN_ID = 'nextguard';

export default {
  register(app) {
    app.addSettingsLink('global', {
      intlLabel: {
        id          : `${PLUGIN_ID}.plugin.name`,
        defaultMessage: 'NextGuard',
      },
      id       : PLUGIN_ID,
      to       : `/settings/${PLUGIN_ID}`,
      Component: async () => {
        const { default: Settings } = await import('./pages/Settings');
        return { default: Settings };
      },
      permissions: [],
    });
  },

  async registerTrads({ locales }) {
    const imported = await Promise.all(
      locales.map((locale) =>
        import(`./translations/${locale}.json`)
          .then(({ default: data }) => ({ data, locale }))
          .catch(() => ({ data: {}, locale }))
      )
    );
    return imported.reduce((acc, { data, locale }) => {
      if (data) return [...acc, { data: prefixPluginTranslations(data, PLUGIN_ID), locale }];
      return acc;
    }, []);
  },
};
