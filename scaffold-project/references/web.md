# Web app: TanStack Start on Workers

`apps/app`, served at `app.<domain>`, server-rendered per request and never indexed. It shares design tokens with the marketing site (`site.md`) and nothing else. Links between the two use `APP_URL` and `SITE_URL`.

## Setup

- Scaffold with `npx @tanstack/cli@latest create` (or `pnpm create cloudflare@latest` with the TanStack Start option, which adds the Cloudflare pieces).
- If adding Cloudflare by hand: `pnpm add -D @cloudflare/vite-plugin wrangler`, then

```ts
// vite.config.ts
plugins: [cloudflare({ viteEnvironment: { name: "ssr" }, inspectorPort: 9230 }), tanstackStart(), viteReact()]
```

```jsonc
// wrangler.jsonc, plus name, compatibility_date and "compatibility_flags": ["nodejs_compat"]
{
  "main": "@tanstack/react-start/server-entry",
  "vars": { "SITE_URL": "http://localhost:4321", "APP_URL": "http://localhost:3000", "API_URL": "http://localhost:8787" },
  "services": [{ "binding": "API", "service": "<slug>-api" }],
  "env": { "production": { "name": "<slug>-app", "routes": [{ "pattern": "<host>", "custom_domain": true }], "vars": { /* real URLs */ }, "services": [ /* same */ ] } }
}
```

- `vars` and `services` are not inherited by an environment, so repeat them in `env.production`. Repeat `name` too, or the Worker deploys as `<slug>-app-production`.
- Dev: `vite dev --port 3000 --strictPort`. Deploy: `CLOUDFLARE_ENV=production vite build && wrangler deploy`.
- Read bindings with `import { env } from "cloudflare:workers"`.

## UI components: UI SDK

Use UI SDK (`https://ui-sdk.dev`) for every interactive component: dialogs, menus, selects, comboboxes, toasts, drawers, tabs. Don't add Radix, Base UI, React Aria, Headless UI or shadcn/ui alongside it, and don't hand-build a component it already has.

It is headless and in beta: pin exact versions and read `node_modules/@ui-sdk/react/docs/llms.txt` before use. Its own skill: `npx skills@latest add vercel-labs/ui --skill ui-sdk`.

```bash
pnpm add @ui-sdk/react @ui-sdk/core   # needs React 19+
```

- There is no init command, no `components.json` and no root import. Import per component: `import { Dialog, DialogContent } from "@ui-sdk/react/dialog"`.
- With Tailwind v4, the global stylesheet in this order:

```css
@import "@ui-sdk/core/layer.css";
@import "tailwindcss";
@import "@ui-sdk/core/web.css" layer(components);
@import "@<slug>/ui/tokens.css";
```

- **Theme with its tokens** on `:root` (`--ui-background`, `--ui-foreground`, `--ui-primary`, `--ui-border`, `--ui-radius`, `--ui-font-sans` and the rest), in `packages/ui/tokens.css`, imported here and by the marketing site. Point Tailwind's theme at the same variables with `@theme inline`.
- Dark mode follows the system through `color-scheme: light dark` and `light-dark()`. For a theme switch, use its `Preferences` component and put `suppressHydrationWarning` on `<html>`.
- **Server rendering.** Behavior CSS is injected on mount, so closed content relies on the `hidden` attribute until hydration. Load a page with a closed dialog and JavaScript throttled to confirm nothing flashes open, under SSR and in a deployed Worker, before building screens on it.
- Wrap each component the project uses in `src/components/ui` (or `packages/ui` once there is a second consumer) with the project's classes applied, and import from there.

The marketing site uses UI SDK's web components, not React (`site.md`). MCP widgets use Effect UI, not UI SDK (`mcp.md`).

## Routes and data

- No prerender. Every route renders on the server with the visitor's session.
- **Session on the server.** The root route's `beforeLoad` calls a server function that asks the API who the user is, and puts the user and the configured URLs in router context. Routes under an `_authed` layout redirect to `/sign-in?redirect=<path>` when there is no user. This depends on the cross-subdomain cookie in `auth-db.md`.
- **Data.** Use `packages/api-client`. On the server, over the service binding with the `cookie` header forwarded (`api.md`, "Calling the API from another Worker"). In the browser, call `API_URL` with `credentials: "include"`.
- **Auth pages live here:** `/sign-in`, and when there is an MCP server, `/consent`. They use Better Auth's browser client pointed at `API_URL`. Accept only same-site paths as the post-sign-in destination.
- **With an MCP server,** add `oauthProviderClient()` from `@better-auth/oauth-provider/client` to the auth client; it carries an authorization request through sign-in and consent. Two things it doesn't do:
  - A sign-in through `genericOAuth` (ChatGPT, Claude) ends on `callbackURL` and does not resume the authorization. During an authorization (the URL carries a signed query, `sig`), pass the current page URL as `callbackURL`, and when the sign-in page loads with a user and a signed query, call `authClient.oauth2.continue({ postLogin: true })`. For the same reason, don't redirect a signed-in user away from `/sign-in` while the signed query is present.
  - The consent page shows the client's name from `authClient.oauth2.publicClient` as the application's own claim, and posts the choice with `authClient.oauth2.consent({ accept })`.
- **Keep it out of search.** Send `X-Robots-Tag: noindex` on every response and serve a `robots.txt` with `Disallow: /`.
- Its own favicon, `title` and `theme-color`. No OG images or sitemap.
- If there is an iOS app, serve `/.well-known/apple-app-site-association` here as JSON, with no file extension and no redirect.

If the user picked an MCP server and no web app, this Worker still exists with only the sign-in and consent pages.
