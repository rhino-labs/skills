---
name: scaffold-project
description: Scaffold a new product on a fixed stack. The stack is a Cloudflare Workers backend with a Hono REST API and one OpenAPI document for every client, Effect for the logic behind the routes, Better Auth, Reylo for typed SQL on D1, a static Astro marketing site, a TanStack Start web app on its own subdomain, UI SDK components, an xmcp MCP server (Effect UI widgets, skills over MCP, optional Code Mode), a native SwiftUI iOS app, and Cloudflare primitives for background jobs, R2 uploads, APNs push and AI Gateway. It asks which pieces are wanted, builds them in dependency order with a working request through each layer, and leaves an `AGENTS.md` and a launch checklist (favicon, sitemap, OG images, legal pages, App Store and MCP listing items) in the repo. Use when the user asks to scaffold, bootstrap, start, set up or kick off a new project, app, product or monorepo, or asks for "my usual stack".
---

# Scaffold project

Set up a new product on the stack below, one layer at a time, proving each layer with a real request before starting the next. Read a reference only when you reach its step. The stack is fixed: don't swap a piece or add an alternative beside it unless the user asks.

| Piece | Choice | Reference |
| --- | --- | --- |
| Backend | Cloudflare Workers, D1 | [references/api.md](references/api.md) |
| REST API | Hono + `@hono/zod-openapi` | [references/api.md](references/api.md) |
| Backend logic | Effect (services, typed errors, retries) behind the routes, queue consumers and cron handlers | [references/api.md](references/api.md) |
| Auth | Better Auth (mounted in the API Worker) | [references/auth-db.md](references/auth-db.md) |
| Database access | Reylo (typed `.sql` imports) | [references/auth-db.md](references/auth-db.md) |
| Marketing site | Astro, static, on Workers at `<domain>` | [references/site.md](references/site.md) |
| Web app | TanStack Start on Workers, server-rendered, at `app.<domain>` | [references/web.md](references/web.md) |
| UI components | UI SDK (`vercel-labs/ui`): React in the web app, web components on the site | [references/web.md](references/web.md) |
| MCP server | xmcp, MCP Apps UI written in Effect UI, skills over MCP, Code Mode if wanted | [references/mcp.md](references/mcp.md) |
| Mobile app | Native SwiftUI, iOS only | [references/ios.md](references/ios.md) |
| Background work, if any | Cloudflare Queues, Workflows, Cron Triggers | [references/platform.md](references/platform.md) |
| File uploads, if any | R2 with presigned URLs, direct from the client | [references/platform.md](references/platform.md) |
| Push notifications, if any | APNs, called from the API Worker | [references/platform.md](references/platform.md) |
| AI features, if any | Cloudflare AI Gateway, called only from the API | [references/ai.md](references/ai.md) |

## Check the docs

Before writing each layer, fetch its current docs and prefer them over the reference where they disagree:

- Reylo: `https://reylo.dev/llms.txt`
- xmcp: `https://xmcp.dev/llms.txt`
- UI SDK: `https://ui-sdk.dev/docs/react/llms.txt`
- Effect: `node_modules/effect/AGENTS.md` and the `ai-docs/` beside it. Effect 4 renamed much of v3, so don't write it from memory.
- Effect UI: `https://github.com/Effect-TS/ui` (README, and `AGENTS.md` inside the installed package)
- Better Auth: `https://better-auth.com/docs/llms.txt`
- TanStack Start: `https://tanstack.com/start/latest/docs/framework/react/hosting`
- Astro: `https://docs.astro.build` (and the `AGENTS.md` that `create-astro` writes)
- Hono: `https://hono.dev/llms.txt`
- Cloudflare: `https://developers.cloudflare.com/llms.txt`, with `/cf/llms.txt` for the `cf` CLI, `/ai-gateway/llms.txt` and `/agents/llms.txt` (Code Mode)
- Sign in with Claude: `https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude`
- Sign in with ChatGPT: `https://developers.openai.com/siwc/quickstart`

If a `cloudflare`, `cf-cli`, `frameworks-on-cloudflare`, `cloudflare-app-bootstrap`, `workers-development` or `write-swift` skill is installed, use it for that layer's details.

## Step 1: Ask what to build

Ask with `AskUserQuestion` (four questions per call, so two calls; skip anything the user already said):

1. **Name and domain.** The slug for the repo, Worker names, D1 database and bundle ID (`com.<org>.<slug>`), and the production domain with its TLD, or a placeholder if it isn't bought yet.
2. **Pieces.** Marketing site, web app, MCP server, iOS app (multi-select; the API, auth and database are always built).
3. **MCP repo**, if an MCP server was picked: a separate public repo now, or inside the monorepo and split out later.
4. **MCP Code Mode.** Ask every time an MCP server is built, with the trade-offs from [references/mcp.md](references/mcp.md) and a recommendation based on the size of the API.
5. **Sign-in methods.** Sign in with Apple, Google, ChatGPT, Claude, email OTP or magic link, passkeys, or another provider the user names. With an iOS app and any third-party sign-in, App Review requires Sign in with Apple, so include it.
6. **Capabilities needed now** (multi-select): background jobs, file uploads, push notifications, AI features. If AI is picked, also ask whether to bill the user's own provider accounts or Cloudflare's unified billing ([references/ai.md](references/ai.md)).

Also confirm before creating anything in the user's accounts: the Cloudflare account to use, and whether to create the GitHub repo(s) now.

**Provider credentials.** Apple, Google, ChatGPT and Claude sign-in each need a client ID and secret. Ask whether the user has them and give the redirect URI to register: `<API_URL>/api/auth/callback/<provider>`, for the local and the production API URL. Don't wait for them and don't take them in chat; the user sets them with the secret command or a secret prompt tool. If every chosen method needs credentials that aren't there yet, add the development-only password sign-in ([references/auth-db.md](references/auth-db.md)) so the local checks can pass.

## Domains

Each deployable gets its own host under one registrable domain. Use other hosts if the user gives them.

| Host | Local dev | Worker | Notes |
| --- | --- | --- | --- |
| `<domain>` | `localhost:4321` | `apps/site` | Marketing. Public, static, indexed. `www.<domain>` redirects here. |
| `app.<domain>` | `localhost:3000` | `apps/app` | The web app, plus the sign-in and OAuth consent pages. Not indexed. |
| `api.<domain>` | `localhost:8787` | `apps/api` | REST API and Better Auth. |
| `mcp.<domain>` | `localhost:3001` | `apps/mcp` | MCP server, endpoint `/mcp`. |

- **Never write a host into source code.** Each Worker reads `SITE_URL`, `APP_URL`, `API_URL` and `MCP_URL` from its Cloudflare config, per environment. The Astro site reads them at build time from committed `.env.development` and `.env.production` files (public URLs only), and the iOS app from `.xcconfig`.
- Keep all four hosts on one registrable domain; session cookies and universal links depend on it ([references/auth-db.md](references/auth-db.md) covers the exception).
- Attach hosts as Workers custom domains (`routes` with `custom_domain: true` in `wrangler.jsonc`, `domains` in `cloudflare.config.ts`). That does not cover `www` or plain HTTP; see "Domain" in [references/site.md](references/site.md).

## Two Cloudflare CLIs

Some generators write a Wrangler project (`wrangler.jsonc`) and some a `cf` project (`cloudflare.config.ts`; `create-hono` does). Keep what each generator wrote, per Worker: don't convert it, and don't add the other config file beside it.

- `cloudflare.config.ts`: use `cf` (`cf dev`, `cf deploy --mode production`, `cf workers types`). Translate Wrangler commands with `cf cli search "<task>"`, not from memory. Its traps are in [references/api.md](references/api.md).
- `wrangler.jsonc`: use Wrangler. Config snippets in the references are in this form; in a `cf` Worker, declare the same binding in `cloudflare.config.ts`.
- The two keep separate logins (`cf auth whoami`, `wrangler whoami`).
- Secrets never go in config. Local ones go in `.dev.vars` (commit a `.dev.vars.example`); production ones are uploaded with the Worker's CLI.

## Step 2: Lay out the repo

A pnpm workspace: `apps/api`, `apps/site`, `apps/app`, `apps/mcp` (unless it is a separate repo), `apps/ios`, `packages/api-client` (the `hc` client, the generated route types and `openapi.json`) and `packages/ui` (shared design tokens). `AGENTS.md`, `CLAUDE.md` and `LAUNCH.md` sit at the root.

- Only `apps/api` touches the database and the auth secret. Everything else goes through HTTP.
- The other apps depend on the API contract (`packages/api-client` or the OpenAPI document), never on `apps/api` source files, not even as a type import.
- Each deployable is its own Worker with its own config. Worker-to-Worker calls use service bindings.
- The marketing site and the web app share only the design tokens in `packages/ui`. The marketing site has no sign-in and no session.
- Pin one TypeScript for the whole workspace with `overrides` in `pnpm-workspace.yaml`, at the version Reylo needs. A root dependency alone leaves the generators' own ranges in place.

## Step 3: Build in this order

Each step ends with a check. Don't start the next step until the check passes, and show the user the output.

| # | Build | Done when |
| --- | --- | --- |
| 1 | Workspace, `apps/api` Hono Worker with `/health` and `/openapi.json` | `curl localhost:8787/health` returns 200 from the dev server |
| 2 | D1 + Reylo: schema, first migration, one typed query behind a route | The route returns a row from local D1, and `tsc` fails if you misspell a column in the `.sql` file |
| 3 | Better Auth on `/api/auth/*`, its tables in the Reylo schema, a `requireUser` middleware, one protected route | Sign-up then an authenticated call returns the user; the same call without a token returns 401 |
| 4 | `packages/api-client` with the generated route types | A script in another package calls the protected route with full types and no `any`, and that package's type check reads no file under `apps/api` |
| 5 | `apps/app` web app | Sign-in works in the browser under `vite dev` with the API's dev server beside it, and a signed-in page shows data from the protected route |
| 6 | `apps/site` marketing site | The home page renders under `astro dev`, `astro build` writes static HTML and `sitemap-index.xml`, and its sign-in link goes to the web app |
| 7 | MCP server | An MCP client completes the OAuth flow and lists the tools, one tool returns data from the API as the signed-in user, the UI tool returns its widget resource and a text result, `skills/list` returns the bundled skill, and if Code Mode was chosen, `search` and `execute` work against the API |
| 8 | iOS app | The app builds for the simulator, signs in, and shows data from the protected route |
| 9 | Deploy: remote D1 migration, secrets, each Worker with its own CLI (API first; the others bind to it), a custom domain on each, the `www` redirect and forced HTTPS | Production `/health` returns 200, every host answers, `www` and plain HTTP redirect, and a production sign-in works |
| 10 | `AGENTS.md` and `LAUNCH.md` | Copied in, filled in and pruned (Step 4) |

Skip rows for pieces the user didn't pick, with one exception: an MCP server needs sign-in and consent pages in a browser, so if the user wants MCP and no web app, build `apps/app` anyway with only those pages. Commit after each step.

Three checks can't pass from a local agent session. Do what is listed, and report the rest as unproven in the final report and as an unticked `LAUNCH.md` item, never as passing.

- **Production sign-in (step 9)** needs provider credentials. Ask again before deploying. Without them, check that the deployed sign-in page loads and offers no broken provider, and report which credentials are missing and the redirect URI for each.
- **A widget in a real MCP Apps host (step 7).** Read the tool's `ui://` resource through an MCP client to confirm it carries the built widget, and open that HTML in a browser to confirm it mounts without console errors.
- **Client ID Metadata Document registration (step 7)** needs an https client URL. Prove the local flow with development-only dynamic registration, and after the deploy `curl` both metadata documents and the 401 challenge.

Throughout:

- Scaffold with each tool's own generator (`create-xmcp-app`, `create-astro`, the TanStack CLI, `create-hono` or `create-cloudflare`) and then adjust. Don't hand-write what a generator produces.
- Pass every generator answer as a flag (check `--help`), and pipe answers on stdin for prompts that have no flag. Decline each generator's install and git init, then run `pnpm install` once at the root.
- Give every dev server a fixed port (`strictPort`) and, under the Cloudflare Vite plugin, its own `inspectorPort` (9229, 9230, 9231). They all default to 9229, and the second to start fails. Start the API first.
- Add the capabilities picked in Step 1 after the auth step, in `apps/api`, each proven like a layer. For one that wasn't picked, build nothing and add no bindings.
  - **Background jobs:** a route enqueues a job and the consumer's effect is visible, with a dead-letter queue configured.
  - **File uploads:** a file uploaded through a presigned URL is confirmed, readable by its owner, and refused to another user.
  - **Push notifications:** a push sent from the deployed Worker arrives on a real device (after the iOS and deploy steps).
  - **AI features:** a signed-in call returns a model response and the request shows in the gateway's log with the user's ID.
- Write a short root `README.md` with the dev, migrate and deploy commands that worked, and the list of secrets.

## Step 4: Leave `AGENTS.md` and the launch checklist

**`AGENTS.md`.** Copy [assets/AGENTS.md](assets/AGENTS.md) to the repo root of every scaffolded repo, including a separate MCP repo. Then make it true:

- Fill in the name, the one-sentence description, the domain and the bundle ID.
- Replace the commands block with the scripts that exist and were run.
- Delete layout rows, rules and stack rows for pieces that weren't built. Keep the stack rows for capabilities that weren't picked yet.
- Rewrite "Things that will trip you up" for this repo, adding what the scaffold taught (a workaround for a library bug, a pinned version and why).
- For a separate MCP repo, cut it down to that repo: its layout, the "thin client of the API" rule, where the OpenAPI document comes from, and the docs list.
- Add a `CLAUDE.md` beside it containing only `@AGENTS.md`.

**`LAUNCH.md`.** Copy [assets/LAUNCH.md](assets/LAUNCH.md) to the repo root. Delete sections for pieces that weren't built and fill in the domain and bundle ID. Tick only what was verified in production. Where an item is partly done or proven locally only, leave it unticked and say in brackets what is done and what is missing. Don't work through the rest unless asked.

Where another installed skill covers an item, name it next to the item: `favicon` for the icon set, `landing-page` for the home page copy, `optimize-web-fonts` for fonts, `turnstile-spin` for bot protection, and the `asc-*` skills for TestFlight and App Store submission.

## Report

End with: what was built and where, the command that proved each layer, what is deployed (with URLs), what is unproven and what the user must do to prove it, anything that differed from these references, and the open items in `LAUNCH.md`.
