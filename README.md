# NextGuard — Strapi 4 Plugin

Monitors your installed Strapi packages for CVEs and security advisories.
Syncs daily to [nextguardhq.com](https://nextguardhq.com) automatically.

## Requirements

- Strapi **4.x**
- Node.js 14+
- NextGuard Starter plan (or higher)

## Installation

### Option A — npm package

```bash
npm install nextguard-strapi-plugin
```

Enable the plugin in `config/plugins.js`:

```js
module.exports = {
  nextguard: { enabled: true },
};
```

### Option B — local plugin

Copy the `nextguard-strapi-plugin/` folder to `src/plugins/nextguard/` in your Strapi project.

Enable in `config/plugins.js`:

```js
module.exports = {
  nextguard: {
    enabled : true,
    resolve : './src/plugins/nextguard',
  },
};
```

## Configuration

All configuration is done through the admin panel — no `.env` file needed.

1. Go to **Settings → NextGuard** in the Strapi admin panel.
2. Enter your API key from [nextguardhq.com → Account → API Keys](https://nextguardhq.com/account).
3. Click **Get activation code**.
4. Open [nextguardhq.com → Account → Connected Devices](https://nextguardhq.com/account) and enter the 6-character code.
5. The plugin connects automatically and runs the first sync.

## What gets synced

The plugin reads your project's `package.json` and reports:

| Package type | Example |
|---|---|
| Strapi core | `@strapi/strapi` |
| Official plugins | `@strapi/plugin-users-permissions`, `@strapi/plugin-i18n` |
| Community plugins | `strapi-plugin-io`, `strapi-plugin-seo` |
| Providers | `@strapi/provider-upload-aws-s3` |

Reported fields per package: `name`, `slug`, `version` (from `node_modules`), `type`, `active: true`.

## Sync schedule

- **Automatic**: daily at 02:00 UTC (via Strapi's built-in cron)
- **On boot**: first sync runs 10 seconds after Strapi starts
- **Manual**: click **Sync now** in Settings

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `NEXTGUARD_HOST` | `https://nextguardhq.com` | Override API host (for self-hosted) |

## Data sent to NextGuard API

```json
{
  "projectId"  : "uuid",
  "cmsType"    : "strapi",
  "cmsVersion" : "4.15.0",
  "nodeVersion": "20.11.0",
  "siteUrl"    : "https://my-site.com",
  "components" : [
    { "name": "@strapi/strapi", "slug": "@strapi/strapi", "version": "4.15.0", "type": "core",   "active": true },
    { "name": "@strapi/plugin-i18n", "slug": "@strapi/plugin-i18n", "version": "4.15.0", "type": "plugin", "active": true }
  ]
}
```

Signed with HMAC-SHA256 (`X-NG-Signature` header). The device token is stored in Strapi's database
(`plugin_store` table) — never in files or environment variables.

## License

MIT
