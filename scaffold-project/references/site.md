# Marketing site: Astro on Workers

`apps/site`, served at `<domain>`. Every page is built to HTML and served as Worker static assets. It has no sign-in, no session, and makes no API calls from the browser. The product's web app is a separate Worker (see `web.md`).

## Setup

```bash
pnpm create astro@latest apps/site   # or: pnpm create cloudflare@latest apps/site --framework=astro
```

- No adapter. Don't add `@astrojs/cloudflare`; a form handler is an API route.

```jsonc
// wrangler.jsonc
{
  "name": "<slug>-site",
  "compatibility_date": "<today>",
  "assets": { "directory": "./dist", "not_found_handling": "404-page" },
  "env": { "production": { "name": "<slug>-site", "routes": [{ "pattern": "<domain>", "custom_domain": true }] } }
}
```

- Deploy with `astro build && wrangler deploy --env production`.
- Tailwind v4: `pnpm astro add tailwind`, then `@import "tailwindcss";` in `src/styles/global.css`, imported from the base layout.
- **URLs come from config.** `SITE_URL` and `APP_URL` live in `.env.development` and `.env.production`, both committed (public URLs only; un-ignore `.env.production` for this app). "Sign in" and "Get started" are plain links to `APP_URL`.
- `astro.config.mjs` can't import from `vite` to load those files. Parse them with `node:util`:

```js
// astro.config.mjs
import { defineConfig, envField } from "astro/config";
import sitemap from "@astrojs/sitemap";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const mode = process.env.NODE_ENV === "production" ? "production" : "development";
const env = { ...parseEnv(readFileSync(new URL(`./.env.${mode}`, import.meta.url), "utf8")), ...process.env };

export default defineConfig({
  site: env.SITE_URL,
  server: { port: 4321 },
  integrations: [sitemap()],
  env: { schema: { APP_URL: envField.string({ context: "client", access: "public" }) } },
});
```

- **Type check.** `astro check` failed on the TypeScript 7 that Reylo pins for the workspace. Use `@astrojs/ts-content-mapper` instead: add `"contentMappers": [{ "package": "@astrojs/ts-content-mapper", "extensions": [".astro"] }]` to `tsconfig.json`, and make the script `astro sync && tsc --noEmit --runExternalCode`.

## Sitemap, robots, feeds

- `pnpm astro add sitemap`. It needs `site`, and writes `sitemap-index.xml` (not `sitemap.xml`).
- Serve `robots.txt` from `src/pages/robots.txt.ts`, building the `Sitemap:` line from `site`. A file in `public/` would hardcode the host.
- Every built page is listed. Exclude anything that shouldn't be (draft legal pages, a thank-you page) with the integration's `filter`, and mark those pages `noindex`.
- If there is a blog or changelog, add `@astrojs/rss` with `src/pages/rss.xml.js`.

## IndexNow (if needed)

Add it only when the site publishes or updates pages regularly (blog, changelog, docs, programmatic pages). Google does not support IndexNow, so the sitemap and Search Console are still needed.

- Generate a key (`openssl rand -hex 16`) and commit `public/<key>.txt` containing only the key.
- After a production deploy, from CI or a deploy script, `POST` the changed URLs (or those in `dist/sitemap-0.xml`, up to 10,000) to `https://api.indexnow.org/indexnow` as `{ host, key, keyLocation: "https://<domain>/<key>.txt", urlList }`, all derived from `SITE_URL`.
- Never submit preview or `*.workers.dev` URLs, and don't ping from a Worker at runtime (shared egress IPs hit `429`).
- Confirm the key URL returns `200` `text/plain` with the raw key first, or IndexNow returns `403`.
- Without code: Cloudflare Crawler Hints (Caching → Configuration). It is zone-wide, so keep `X-Robots-Tag: noindex` on the web app, and it is driven by cache misses, not deploys.

## Content

Blog posts, changelog entries and docs are content collections, defined in `src/content.config.ts` with the `glob` loader and a Zod schema. Give every collection `title`, `description` and `pubDate`; head tags, the feed and OG images are generated from them.

## Head tags

One `BaseHead.astro` component used by every layout, taking `title`, `description` and `image` props:

- `title`, `meta description`, `link rel="canonical"` (built from `Astro.site` and the path)
- `og:title`, `og:description`, `og:url`, `og:type`, `og:image` (absolute URL, 1200×630), `og:image:alt`, and `twitter:card` = `summary_large_image`
- `theme-color` for light and dark, icons and `site.webmanifest`

Start with one static OG image at `public/og.png`. For per-page images (blog posts), add a static endpoint (`src/pages/og/[slug].png.ts`) that renders at build time with Satori and resvg.

## Interactive bits

For the few components that need JavaScript (mobile menu, accordion, dialog), use UI SDK's web components, not React. Install them when the first one is needed:

```bash
pnpm add @ui-sdk/web @ui-sdk/core
```

Register each one in a `<script>` in the layout (`import "@ui-sdk/web/dialog"`), and use the `ui-*` tags in markup. Read `https://ui-sdk.dev/docs/web-components/llms.txt` first, and confirm one component works after `astro build` before using more.

Import the shared `--ui-*` tokens from `packages/ui` in `global.css`, as the web app does.

Add `<ClientRouter />` (from `astro:transitions`) only if page transitions are wanted.

## Pages every project needs

`/`, `/privacy`, `/terms`, `/support` (App Store Connect requires a support URL and a privacy policy URL), and `src/pages/404.astro`.

Set security headers, and a long immutable cache for `/_astro/*`, in `public/_headers`.

## Domain

A custom domain on the Worker covers the apex over HTTPS and nothing else: `www.<domain>` doesn't resolve, and plain HTTP answers 200. Both are zone settings, made with the `cf` CLI or the dashboard once the user has agreed to changes in the zone:

- **`www`.** Add a proxied DNS record for `www` with no origin (`AAAA` `100::`, or `A` `192.0.2.1`), and a Single Redirect rule from `https://www.*` to `https://${1}`, status 301, query string preserved.
- **HTTPS.** Turn on Always Use HTTPS for the zone (setting `always_use_https`). It covers every host on the domain.

Check with `curl -sI https://www.<domain>/` and `curl -sI http://<domain>/`: both answer 301. If the zone can't be changed in this session, leave both items open in `LAUNCH.md` with what remains.
