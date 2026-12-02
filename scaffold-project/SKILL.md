---
name: scaffold-project
description: Scaffold a new product on a fixed stack. The stack is a Cloudflare Workers backend, a Hono REST API with an OpenAPI document shared by every client, Better Auth, Reylo for typesafe SQL on D1, a TanStack Start marketing site and a separate TanStack Start web app on its own subdomain, UI SDK components, an xmcp MCP server (with MCP Apps UI written in Effect UI, and skills served over MCP), a native SwiftUI iOS app, and Cloudflare AI Gateway for any AI features. It asks which pieces are wanted and whether the MCP server is a separate public repo, builds them in dependency order with a working request through each layer, and leaves a launch checklist (favicon, sitemap, OG images, legal pages, App Store and MCP listing items) in the repo. Use when the user asks to scaffold, bootstrap, start, set up or kick off a new project, app, product or monorepo, or asks for "my usual stack".
---

# Scaffold project

Set up a new product on the stack below, one layer at a time, proving each layer with a real request before starting the next.

| Piece | Choice | Reference |
| --- | --- | --- |
| Backend | Cloudflare Workers, D1 | [references/api.md](references/api.md) |
| REST API | Hono + `@hono/zod-openapi` | [references/api.md](references/api.md) |
| Auth | Better Auth (mounted in the API Worker) | [references/auth-db.md](references/auth-db.md) |
| Database access | Reylo (typed `.sql` imports) | [references/auth-db.md](references/auth-db.md) |
| Marketing site | TanStack Start on Workers, prerendered, at `<domain>` | [references/web.md](references/web.md) |
| Web app | TanStack Start on Workers, server-rendered, at `app.<domain>` | [references/web.md](references/web.md) |
| UI components | UI SDK (`vercel-labs/ui`) in both React apps | [references/web.md](references/web.md) |
| MCP server | xmcp, MCP Apps UI written in Effect UI, skills over MCP | [references/mcp.md](references/mcp.md) |
| Mobile app | Native SwiftUI, iOS only | [references/ios.md](references/ios.md) |
| AI features, if any | Cloudflare AI Gateway, called only from the API | [references/ai.md](references/ai.md) |

Read a reference only when you reach its step.

## Why Hono and not tRPC

The API has three consumers: the web app, the MCP server and a Swift app. tRPC's types stop at TypeScript, so the Swift app would need a hand-written client. Hono with `@hono/zod-openapi` gives one route definition that produces both:

- a typed TypeScript client (`hc<AppType>`) for the web app and the MCP server, and
- an OpenAPI document that `swift-openapi-generator` turns into the Swift client.

Don't reopen this choice unless the user says the project will never have a non-TypeScript client.

## Versions move, so check the docs

Several pieces are young (Reylo is pre-1.0 and needs a beta TypeScript; Effect UI is a preview installed from commit snapshots; UI SDK is in beta; xmcp and Better Auth's MCP plugin change often). The references record what was true when they were written, including traps the docs don't make obvious. Before writing each layer, fetch its current docs and prefer them over the reference where they disagree:

- Reylo: `https://reylo.dev/llms.txt` (and `npx skills add reylosql/reylo --skill reylo` if the user wants its own skill)
- xmcp: `https://xmcp.dev/llms.txt` (repo `https://github.com/basementstudio/xmcp`, with examples under `examples/`)
- UI SDK: `https://ui-sdk.dev/docs/react/llms.txt`
- AI Gateway: `https://developers.cloudflare.com/ai-gateway/llms.txt`
- Effect UI: `https://github.com/Effect-TS/ui` (README, and `AGENTS.md` inside the installed package)
- Better Auth: `https://better-auth.com/docs/llms.txt`
- TanStack Start: `https://tanstack.com/start/latest/docs/framework/react/hosting`
- Hono: `https://hono.dev/llms.txt`

If a `cloudflare`, `frameworks-on-cloudflare`, `cloudflare-app-bootstrap` or `write-swift` skill is installed, use it for that layer's details.

## Step 1: Ask what to build

Ask in one `AskUserQuestion` call (skip anything the user already said):

1. **Name and domain.** The slug used for the repo, Worker names, D1 database and bundle ID (`com.<org>.<slug>`), and the production domain if known. Ask for the full domain with its TLD; it is often not `.com`. If it isn't bought yet, carry on with a placeholder (see "Domains" below).
2. **Pieces.** Marketing site, web app, MCP server, iOS app (multi-select; the API, auth and database are always built).
3. **MCP repo.** A separate public repo now, or inside the monorepo for now and split out later. See [references/mcp.md](references/mcp.md) for what each choice changes. Ask only if the MCP server was picked.
4. **Sign-in methods.** Sign in with Apple, Google, email OTP or magic link, passkeys. If there is an iOS app and any third-party social sign-in, Sign in with Apple is required by App Review, so include it.
5. **AI features.** Whether the product calls a language model. If yes, it goes through Cloudflare AI Gateway ([references/ai.md](references/ai.md)); ask whether to bill the user's own provider accounts or Cloudflare's unified billing. If no, set up nothing for AI.

Also confirm before creating anything in the user's accounts: the Cloudflare account to use, and whether to create the GitHub repo(s) now.

## Domains

Each deployable gets its own host under one registrable domain:

| Host | Worker | Notes |
| --- | --- | --- |
| `<domain>` | `apps/site` | Marketing. Public, prerendered, indexed. `www.<domain>` redirects here. |
| `app.<domain>` | `apps/app` | The product's web app, plus the sign-in and OAuth consent pages. Not indexed. |
| `api.<domain>` | `apps/api` | REST API and Better Auth. |
| `mcp.<domain>` | `apps/mcp` | MCP server. |

These are the defaults. The user may want something else, for example when the `.com` is taken and the product lives on `get<name>.com`, `<name>.app` or `<name>.io`, or when the app sits on a different domain from the marketing site. Use whatever hosts they give.

- **Never write a host into source code.** Each Worker reads its own and its neighbours' URLs from `vars` in `wrangler.jsonc`, with a `env.production` block for the real hosts and localhost ports for dev (`SITE_URL`, `APP_URL`, `API_URL`, `MCP_URL`). The iOS app reads the API URL from `.xcconfig`. A domain change is then a config edit.
- Keep all four hosts on the same registrable domain if at all possible. Session cookies and universal links depend on it; see [references/auth-db.md](references/auth-db.md) for what changes if they can't be.
- Attach hosts as Workers custom domains (`routes` with `custom_domain: true`), which also creates the DNS records.

## Step 2: Lay out the repo

A pnpm workspace:

```
<slug>/
├── apps/
│   ├── api/      Hono Worker: REST routes, Better Auth, D1 through Reylo
│   ├── site/     TanStack Start marketing site (<domain>)
│   ├── app/      TanStack Start web app (app.<domain>)
│   ├── mcp/      xmcp server (omit if it is a separate repo)
│   └── ios/      Xcode project
├── packages/
│   └── api-client/   exports the `hc` client and the generated openapi.json
├── LAUNCH.md
├── pnpm-workspace.yaml
└── package.json
```

Rules that keep the pieces separable:

- Only `apps/api` touches the database and the auth secret. Everything else goes through HTTP.
- `apps/site`, `apps/app`, `apps/mcp` and `apps/ios` depend on the API contract (`packages/api-client` or the OpenAPI document), never on `apps/api` source files.
- Each deployable is its own Worker with its own `wrangler.jsonc`. Worker-to-Worker calls use service bindings.

- The marketing site and the web app are separate Workers on separate hosts and share no code except `packages/*`. The marketing site has no sign-in and no session.

Pin one TypeScript version at the workspace root. Reylo needs a newer TypeScript than the stable release (see the reference), and mixed versions across packages break the shared types.

## Step 3: Build in this order

Each step ends with a check. Don't start the next step until the check passes, and show the user the output.

| # | Build | Done when |
| --- | --- | --- |
| 1 | Workspace, `apps/api` Hono Worker with `/health` and `/openapi.json` | `curl localhost:8787/health` returns 200 under `wrangler dev` |
| 2 | D1 + Reylo: schema, first migration, one typed query behind a route | The route returns a row from local D1, and `tsc` fails if you misspell a column in the `.sql` file |
| 3 | Better Auth on `/api/auth/*`, its tables in the Reylo schema, a `requireUser` middleware, one protected route | Sign-up then an authenticated call returns the user; the same call without a token returns 401 |
| 4 | `packages/api-client` | A script in another package calls the protected route with full types and no `any` |
| 5 | `apps/app` web app | Sign-in works in the browser under `vite dev`, and a signed-in page shows data from the protected route |
| 6 | `apps/site` marketing site | The home page renders under `vite dev`, the build prerenders it, and its sign-in link goes to the web app |
| 7 | MCP server | An MCP client lists the tools, one tool returns data from the API as the signed-in user, one Effect UI widget renders in a real host, and `skills/list` returns the bundled skill |
| 8 | iOS app | The app builds for the simulator, signs in, and shows data from the protected route |
| 9 | Deploy: remote D1 migration, secrets, `wrangler deploy` per Worker, a custom domain on each | The production `/health` returns 200 and a production sign-in works |
| 10 | `LAUNCH.md` | Copied in and pruned (Step 4) |

Skip rows for pieces the user didn't pick, with one exception: an MCP server needs sign-in and consent pages in a browser, so if the user wants MCP and no web app, build `apps/app` anyway with only those pages. Commit after each step so a broken layer is easy to find.

Things to hold to throughout:

- Scaffold with each tool's own generator (`create-xmcp-app`, the TanStack CLI, `create-hono` or `create-cloudflare`) and then adjust. Don't hand-write what a generator produces; the generators track version changes and these notes don't.
- Use `wrangler.jsonc`, generate binding types with `wrangler types`, and never put secrets in `vars`. Local secrets go in `.dev.vars`; production secrets go in with `wrangler secret put`.
- If the product has AI features, add them after the auth step as ordinary API routes, following [references/ai.md](references/ai.md). Done when a signed-in call returns a model response and the request shows in the gateway's log with the user's ID.
- Write a short root `README.md` with the dev, migrate and deploy commands that actually worked.

## Step 4: Leave the launch checklist

Copy [assets/LAUNCH.md](assets/LAUNCH.md) to the repo root. Delete sections for pieces that weren't built, fill in the domain and bundle ID, and tick anything the scaffold already did (for example the sitemap, if the marketing site step configured it). Don't work through the rest now unless asked; the list exists so launch day has no surprises.

Where another installed skill covers an item, name it next to the item: `favicon` for the icon set, `landing-page` for the home page copy, `optimize-web-fonts` for fonts, `turnstile-spin` for bot protection, and the `asc-*` skills for TestFlight and App Store submission.

## Report

End with: what was built and where, the command that proved each layer, what is deployed (with URLs), anything that differed from these references because the docs had changed, and the open items in `LAUNCH.md`.
