# Web app: TanStack Start on Workers

`apps/app`, served at `app.<domain>`. The marketing site is a separate Astro Worker (see `site.md`). They share design tokens and nothing else.

| | Marketing site (`apps/site`) | Web app (`apps/app`) |
| --- | --- | --- |
| Framework | Astro | TanStack Start |
| Host | `<domain>` | `app.<domain>` |
| Rendering | Static, built to HTML | Server-rendered per request |
| Auth | None. No session, no API calls from the browser | Better Auth session cookie |
| Search engines | Indexed, has the sitemap | `noindex`, disallowed in `robots.txt` |
| Talks to the API | No (or at build time only) | Yes, through a service binding on the server and `API_URL` in the browser |

Keeping them apart means a marketing deploy can't break the product, the marketing pages stay static and fast, and the app's cookies and scripts never load on public pages.

Links between them use the configured URLs (`APP_URL`, `SITE_URL`), never a hardcoded host. The marketing site's "Sign in" and "Get started" buttons are plain links to the web app.

## Setup

- Scaffold with `npx @tanstack/cli@latest create` (or `pnpm create cloudflare@latest` with the TanStack Start option, which adds the Cloudflare pieces for you).
- If adding Cloudflare by hand: `pnpm add -D @cloudflare/vite-plugin wrangler`, then

```ts
// vite.config.ts
plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart(), viteReact()]
```

```jsonc
// wrangler.jsonc
{
  "main": "@tanstack/react-start/server-entry",
  "compatibility_date": "<today>",
  "compatibility_flags": ["nodejs_compat"],
  "vars": { "SITE_URL": "http://localhost:4321", "APP_URL": "http://localhost:3000", "API_URL": "http://localhost:8787" },
  "env": { "production": { "routes": [{ "pattern": "<host>", "custom_domain": true }], "vars": { /* real URLs */ } } }
}
```

- Read bindings with `import { env } from "cloudflare:workers"`.

## UI components: UI SDK

The web app uses UI SDK (`https://github.com/vercel-labs/ui`, docs at `https://ui-sdk.dev`) for interactive components: dialogs, menus, selects, comboboxes, toasts, drawers, tabs and the rest. Don't add Radix, Base UI, React Aria, Headless UI or shadcn/ui alongside it, and don't hand-build a component it already has.

UI SDK is a headless behavior library, not a copy-in registry. It handles keyboard, focus, dismissal and ARIA; the look is yours. It is in beta, so pin exact versions and read its docs before use: `https://ui-sdk.dev/docs/react/llms.txt`, or `node_modules/@ui-sdk/react/docs/llms.txt` once installed. Its own skill is worth installing in the new project: `npx skills@latest add vercel-labs/ui --skill ui-sdk`.

```bash
pnpm add @ui-sdk/react @ui-sdk/core   # needs React 19+
```

- There is no init command and no `components.json`. Import per component: `import { Dialog, DialogContent } from "@ui-sdk/react/dialog"`. There is no root import.
- With Tailwind v4, set up the global stylesheet in this order:

```css
@layer ui-sdk;
@import "tailwindcss";
@import "@ui-sdk/core/web.css" layer(components);
```

- **Theme with its tokens** on `:root` (`--ui-background`, `--ui-foreground`, `--ui-primary`, `--ui-border`, `--ui-radius`, `--ui-font-sans` and the rest). Define the project's colors, radius and fonts there once, and point Tailwind's theme at the same variables so custom markup and UI SDK components match.
- Dark mode follows the system through `color-scheme: light dark` and `light-dark()`. If the app has a theme switch, use its `Preferences` component and put `suppressHydrationWarning` on `<html>`.
- Style states with the data attributes the components set (`data-open`, `data-pressed`), for example `data-pressed:bg-neutral-100`.
- **Server rendering.** Behavior CSS is injected on mount, so server HTML lacks it until hydration. Closed content relies on the `hidden` attribute, which Tailwind's base styles respect. Load a page with a closed dialog and JavaScript throttled to confirm nothing flashes open.
- TanStack Start and Workers aren't mentioned in its docs. Vite is. Prove one component (a dialog) under SSR and in a deployed Worker before building screens on it.
- Wrap each component the project uses in `packages/ui` (or `src/components/ui` while there is one consumer) with the project's classes applied, and import from there. A beta API change then touches one file.

Keep the `--ui-*` tokens in one CSS file in `packages/ui` and import it here and in the marketing site, so the two look like one product. The marketing site uses UI SDK's web components, not React (see `site.md`). MCP widgets don't use UI SDK; they use `@effect/ui-kit` (see `mcp.md`).

## Routes and data

- No prerender. Every route renders on the server with the visitor's session.
- **Session on the server.** In a root `beforeLoad` (or a server function it calls), forward the request's `cookie` header to the API's session endpoint over the service binding. Put the user in router context. Routes under an `_authed` layout redirect to `/sign-in?redirect=<path>` when there is no user. This only works with the cross-subdomain cookie described in `auth-db.md`.
- **Data.** Use `packages/api-client`. On the server, pass the service binding's fetcher and the forwarded cookie. In the browser, call `API_URL` with `credentials: "include"`.
- **Auth pages live here:** `/sign-in`, `/sign-up`, and when there is an MCP server, the OAuth `/consent` page. They use Better Auth's browser client pointed at `API_URL`.
- **Keep it out of search.** Send `X-Robots-Tag: noindex` on every response and serve a `robots.txt` with `Disallow: /`.
- Its own favicon, `title` and `theme-color`. No OG images or sitemap needed.
- If there is an iOS app, serve `/.well-known/apple-app-site-association` here as JSON, with no file extension and no redirect. Universal links should point at product content, which lives on this host.

If the user picked an MCP server and no web app, this Worker still exists with only the sign-in and consent pages.
