# <Name>

<One sentence: what the product is and who it is for.>

Read this before changing anything. It records decisions that are not visible from the code.

## Layout

| Path | What | Host |
| --- | --- | --- |
| `apps/api` | Hono Worker: REST API, Better Auth (also the OAuth server for MCP), D1 through Reylo | `api.<domain>` |
| `apps/app` | TanStack Start web app (server-rendered), with the sign-in and OAuth consent pages | `app.<domain>` |
| `apps/site` | Astro marketing site (static) | `<domain>` |
| `apps/mcp` | xmcp MCP server, endpoint `/mcp` | `mcp.<domain>` |
| `apps/ios` | SwiftUI app, bundle ID `<bundle-id>` | |
| `packages/api-client` | Typed `hc` client, plus the generated `src/app-type.d.ts` and `openapi.json` (both committed) | |
| `packages/ui` | Shared design tokens (`tokens.css`) | |

## Commands

<Fill in with the commands that actually work in this repo.>

```bash
pnpm install
pnpm dev:api             # :8787, start first. Then dev:app (:3000), dev:site (:4321), dev:mcp (:3001)
pnpm typecheck
pnpm build:contract      # regenerate packages/api-client after a route change
pnpm db:new <name>       # write a migration from apps/api/reylo/schema.sql
pnpm db:dev              # apply to dev.sqlite (what the type check reads)
pnpm db:migrate:local    # apply to local D1 (what the dev server reads)
pnpm db:migrate:remote
pnpm deploy:api          # then deploy:app, deploy:mcp, deploy:site
```

## Rules

- **Only `apps/api` touches the database, the auth secret and other secrets.** Every other app goes through the API.
- **Clients depend on the API contract**, through `packages/api-client` or `openapi.json`. Never import from `apps/api/src`, not even a type.
- **Every API route is defined with `createRoute`** and has an `operationId` and named schemas. Chain new sub-apps into `routes` in `apps/api/src/index.ts`, then run `pnpm build:contract` and commit the result; other packages don't see the change until then.
- **Don't break `/v1`.** Shipped iOS builds keep calling it. Add fields or add a new version.
- **No hostnames in source.** URLs (`SITE_URL`, `APP_URL`, `API_URL`, `MCP_URL`) come from each Worker's Cloudflare config, `.env.development` / `.env.production` in `apps/site` (public URLs only, committed), and `.xcconfig` on iOS.
- **Reylo owns every migration**, including Better Auth's tables. After adding a Better Auth plugin or upgrading it across a minor version, run the API's `auth:schema` script, add the new tables or columns to `reylo/schema.sql`, and create a migration. Never run Better Auth's own migrations.
- **Queries are `.sql` files** imported through Reylo by relative path. No query builders, no SQL in strings.
- **Secrets** go in `apps/api/.dev.vars` locally (see `.dev.vars.example`) and are uploaded to production, never in config or git.
- **The marketing site has no auth and no browser API calls.** Sign-in and consent pages live in the web app.
- **The MCP server is a thin client of the API** with no secrets and no database. If a tool needs something new, add an API route.

## Things that will trip you up

<Make this true for this repo, and add what the scaffold taught.>

- **Two Cloudflare CLIs.** `apps/api` uses `cf` with `cloudflare.config.ts`; the other Workers use Wrangler. Never add the other config to an app. Their logins are separate.
- **Every secret declared in `cloudflare.config.ts` is required at deploy.** An unconfigured sign-in provider is deployed empty, which the code treats as off.
- **Sign-in providers:** <list>, each shown only when both its values are set. Redirect URI: `<API_URL>/api/auth/callback/<provider>`.
- **Development only:** email and password sign-in, and dynamic client registration for MCP.
- **The sign-in page resumes an MCP authorization** with `oauth2.continue` after a ChatGPT or Claude sign-in. The resource `${MCP_URL}/mcp` and issuer `${API_URL}/api/auth` must match in the API and in `apps/mcp`.
- **Service bindings keep the API's real host in the URL.** Vite's dev server refuses a made-up one.
- **Dev servers.** Inspector ports: 9229 (API), 9230 (app), 9231 (MCP). The API's Vite config sets `cors: false`. The MCP Worker runs under Vite, not `wrangler dev`.
- **Each new MCP UI tool** needs a widget name in `apps/mcp/widgets/build.ts` and a case in `apps/mcp/src/middleware.ts`. The widget build target stays `esnext`.
- **TypeScript is pinned for the workspace** in `pnpm-workspace.yaml`. Type checks that read `.sql` or `.astro` files pass `--runExternalCode`.

## Stack choices

Use these, and don't add an alternative next to them.

| For | Use |
| --- | --- |
| API | Hono with `@hono/zod-openapi` |
| Backend logic | Effect services in `apps/api/src/services`, run from handlers with `runtimeFor(env)` |
| Auth | Better Auth |
| Database | D1, queried through Reylo |
| Web app | TanStack Start |
| Marketing site | Astro, static |
| Components | UI SDK (`@ui-sdk/react` in the web app, wrapped in `apps/app/src/components/ui`; `@ui-sdk/web` on the site) |
| MCP server | xmcp (Hono adapter); widgets in Effect UI |
| Background work | Cloudflare Queues, Workflows, Cron Triggers, Durable Object alarms |
| File uploads | R2 with presigned URLs, direct from the client |
| Push notifications | APNs called from the API Worker |
| AI model calls | Cloudflare AI Gateway, from `apps/api` only |
| iOS | SwiftUI, Swift 6, client generated by `swift-openapi-generator` |

## Before finishing a change

- `pnpm typecheck` passes, and the tests if there are any.
- If the API changed: `pnpm build:contract` was run and its output committed, and the iOS copy of `openapi.json` is synced.
- If the schema changed: a migration exists and was applied with `pnpm db:dev` and `pnpm db:migrate:local`.
- If a new variable or secret was added: it is in the app's config or `.dev.vars.example`, and listed in the README.

## Docs to read first

Read the current docs, not memory.

- Reylo: `https://reylo.dev/llms.txt`
- Better Auth: `https://better-auth.com/docs/llms.txt`
- Hono: `https://hono.dev/llms.txt`
- xmcp: `https://xmcp.dev/llms.txt` (and `apps/mcp/AGENTS.md`)
- UI SDK: `node_modules/@ui-sdk/react/docs/llms.txt`
- Effect: `node_modules/effect/AGENTS.md` (v4; don't write it from memory)
- Effect UI: `node_modules/@effect/ui/AGENTS.md`
- Astro: `https://docs.astro.build` (and `apps/site/AGENTS.md`)
- Cloudflare: `https://developers.cloudflare.com/llms.txt`; the `cf` CLI: `https://developers.cloudflare.com/cf/llms.txt`
- Sign in with Claude: `https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude`
- Sign in with ChatGPT: `https://developers.openai.com/siwc/quickstart`

## Launch

Open items are in `LAUNCH.md`.
