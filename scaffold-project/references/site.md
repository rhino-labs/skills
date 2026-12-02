# Marketing site: Astro on Workers

`apps/site`, served at `<domain>`. It is a static site: every page is built to HTML and served as Worker static assets. It has no sign-in, no session, and makes no API calls from the browser. The product's web app is a separate Worker (see `web.md`).

Check current docs first: `https://docs.astro.build/llms.txt` and Cloudflare's Astro guide.

## Setup

```bash
pnpm create astro@latest apps/site   # or: pnpm create cloudflare@latest apps/site --framework=astro
```

- Keep it fully static. A static Astro site needs no adapter; don't add `@astrojs/cloudflare` unless a page truly needs a server (a form handler is better as an API route).

```jsonc
// wrangler.jsonc
{
  "name": "<slug>-site",
  "compatibility_date": "<today>",
  "assets": { "directory": "./dist", "not_found_handling": "404-page" },
  "env": { "production": { "routes": [{ "pattern": "<domain>", "custom_domain": true }] } }
}
```

- Deploy with `astro build && wrangler deploy`.
- Tailwind v4: `pnpm astro add tailwind`, then `@import "tailwindcss";` in `src/styles/global.css`, imported from the base layout.
- **URLs come from config.** Set `site` in `astro.config.mjs` from an environment variable, and declare `APP_URL` with `astro:env` (`envField.string({ context: "client", access: "public" })`). "Sign in" and "Get started" are plain links to `APP_URL`. They are read at build time, so CI must set them for production builds.

```js
// astro.config.mjs
import { defineConfig, envField } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: process.env.SITE_URL,
  integrations: [sitemap()],
  env: { schema: { APP_URL: envField.string({ context: "client", access: "public" }) } },
});
```

## Sitemap, robots, feeds

- `pnpm astro add sitemap`. It needs `site`, and writes `sitemap-index.xml` (not `sitemap.xml`). Point `public/robots.txt` at that file name.
- Every built page is listed. Exclude anything that shouldn't be (a thank-you page) with the integration's `filter`.
- If there is a blog or changelog, add `@astrojs/rss` with `src/pages/rss.xml.js`.

## Content

Blog posts, changelog entries and docs are content collections, defined in `src/content.config.ts` with the `glob` loader and a Zod schema. Give every collection `title`, `description` and `pubDate` so head tags, the feed and OG images can be generated from the same fields.

## Head tags

One `BaseHead.astro` component used by every layout, taking `title`, `description` and `image` props:

- `title`, `meta description`, `link rel="canonical"` (built from `Astro.site` and the path)
- Open Graph: `og:title`, `og:description`, `og:url`, `og:type`, `og:image` (absolute URL, 1200×630), `og:image:alt`
- `twitter:card` = `summary_large_image`
- `theme-color` for light and dark
- Icons and `site.webmanifest` (files in `public/`)

Start with one static OG image at `public/og.png`. For per-page images (blog posts), add a static endpoint (`src/pages/og/[slug].png.ts`) that renders at build time. Astro's docs don't name a renderer; Satori with resvg is the usual choice, and because it runs in Node during the build, none of the Workers WASM limits apply.

## Interactive bits

Most of the site needs no JavaScript. For the few components that do (mobile menu, accordion, dialog), use UI SDK's web components, so the site ships no React:

```bash
pnpm add @ui-sdk/web @ui-sdk/core
```

Register each one in a `<script>` in the layout (`import "@ui-sdk/web/dialog"`), and use the `ui-*` tags in markup. Read `https://ui-sdk.dev/docs/web-components/llms.txt` first; its docs have no Astro page, so confirm one component works after `astro build` before using more.

Share the look with the web app through the same `--ui-*` tokens: keep them in one CSS file in `packages/ui` and import it in both apps.

Add `<ClientRouter />` (from `astro:transitions`) only if page transitions are wanted.

## Pages every project needs

`/`, `/privacy`, `/terms`, `/support` (App Store Connect requires a support URL and a privacy policy URL), and `src/pages/404.astro`. Redirect `www.<domain>` to the apex.

Set security and cache headers for static assets in `public/_headers`.
