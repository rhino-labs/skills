# MCP server: xmcp on Workers

The MCP server is a thin client of the REST API. It holds no database binding and no secret; each tool calls the API as the signed-in user.

## Separate public repo, now or later

Ask the user. In the monorepo, it uses `packages/api-client` and a service binding; good while the API changes daily. As a separate public repo, it generates its types from the published `openapi.json` (`openapi-typescript` + `openapi-fetch`) and calls the public API URL; good when users will read the source and install from a registry.

Either way, write it so a later split is a copy: import nothing private except the API client, hold no secrets, read the API base URL from config, and add an API route when a tool needs something the API doesn't offer. To split: `git subtree split -P apps/mcp`, swap the workspace client for the generated one and the service binding for the public URL.

Before making a repo public, check its history for secrets and internal hostnames, add a license, and confirm with the user.

## Setup

```bash
npx create-xmcp-app@latest apps/mcp --cloudflare
```

Then switch it to xmcp's Hono adapter, so a Hono app owns the Worker and checks the token in front of the MCP endpoint:

```ts
// xmcp.config.ts: experimental: { adapter: "hono" }, typescript: { skipTypeCheck: true }
// src/index.ts
import { xmcpHandler } from "../.xmcp/adapter/index.js";

app.all("/mcp", async (c) => {
  const verified = await verifyAccessToken(c.req.header("authorization"));
  if (!verified) return unauthorized(c); // 401 with WWW-Authenticate, see "Auth"
  return xmcpHandler(c.req.raw, { authInfo: { token: verified.token, clientId: verified.clientId, scopes: verified.scopes } });
});
```

- **Run the Worker under Vite with the Cloudflare plugin, not `wrangler dev`.** Under `wrangler dev` the service binding to the API's dev server shows "not connected". `vite.config.ts`: `cloudflare({ inspectorPort: 9231 })`, `server: { port: 3001, strictPort: true }`. `wrangler.jsonc` has `main: "src/index.ts"`, `nodejs_compat`, the URL `vars` and the `API` service binding, repeated in `env.production` (see `web.md`).
- Every script builds the widgets, then runs `xmcp build --cf`, then the host. Dev: `… && (xmcp dev --cf & vite dev)`. Deploy: `… && CLOUDFLARE_ENV=production vite build && wrangler deploy`. Type check: `… && wrangler types && tsc --noEmit`.
- Gitignore `.xmcp`, `xmcp-env.d.ts`, `worker-configuration.d.ts` and `src/generated`.

Tools:

- Each tool builds the typed client per call (`api.md`, "Calling the API from another Worker"), with `authorization: Bearer <token>` from `getRequestContext().authInfo.token` (from `xmcp`).
- Return `content` (text) and `structuredContent`, or `isError: true` with a message.
- Write tools for what a person would ask an agent to do, not one tool per REST route.
- Set `readOnlyHint`, `destructiveHint` and `idempotentHint` honestly; clients use them to decide when to ask the user.

## Code Mode

Ask the user every time whether this server should offer Code Mode. Don't decide for them.

Code Mode offers two tools, `search` and `execute`: the model searches the OpenAPI document, writes a short script against it, and the server runs that script in a sandbox (`@cloudflare/codemode`). Tell the user:

- It suits chaining many calls, loops, filtering and a large API, and it reaches every route the signed-in user may call. Curated tools suit a few well-defined jobs and UI widgets.
- It needs the Workers Paid plan (Dynamic Workers), and the package is marked experimental.
- Inside `execute` there is no per-call approval.

Recommend it when the API has more than a couple of dozen operations or users will ask for multi-step work. Recommend against it for a small API, or when the user should approve every action.

If yes, read `https://developers.cloudflare.com/agents/llms.txt` (Code Mode and "build a Code Mode MCP server") and then:

- **Keep the curated server.** Code Mode is a second route on the same Hono app, `/code/mcp` next to `/mcp`, behind the same token check: `openApiMcpServer({ spec, executor: new DynamicWorkerExecutor({ loader: env.LOADER }), request })` from `@cloudflare/codemode/mcp`, served with `createLegacyMcpHandler` from `agents/mcp`. It needs a `worker_loaders` binding (`LOADER`).
- **The `request` callback is the only exit from the sandbox.** `DynamicWorkerExecutor` blocks `fetch` by default; leave it. The callback checks that `path` is a `/v1` route and calls the API as the user. The user's token never enters the sandbox, and no secret goes in the spec or in API responses, since generated code can read both.
- **The API is the security boundary.** Generated code can call anything the user can. Strip routes that shouldn't be reachable this way (account deletion, billing) from the spec, and reject them in `request` as well.
- This pairing with xmcp has not been run. Prove `search` and `execute` end to end before relying on it. If the two can't share a Worker, put Code Mode in its own Worker (`apps/mcp-code`) with the same auth.
- Mention the Code Mode endpoint in the bundled skill and the setup docs.

## Auth

Better Auth in `apps/api` is the OAuth authorization server and the MCP server is the resource server. Both sides must use the same resource (the tokens' `aud`), `${MCP_URL}/mcp`, and issuer, `${API_URL}/api/auth`.

On the API side (check the current Better Auth MCP and OAuth provider pages first):

- Install `@better-auth/mcp`, `@better-auth/cimd` and `@better-auth/oauth-provider`. The last one must be a direct dependency of the API (and of the web app, for its client plugin); pnpm doesn't expose it transitively.
- Plugins: `jwt({ disableSettingJwtHeader: true })`, `mcp({ loginPage, consentPage, resource })`, `cimd({ fetchClientMetadataResource, metadataProfile })`, with `disabledPaths: ["/token"]` in the options. Don't also register `oauthProvider()`. The login and consent pages are web app URLs (`web.md`).
- **Add the authorization server metadata route by hand.** Clients look for it at the root of the host, outside Better Auth's base path:

```ts
app.get("/.well-known/oauth-authorization-server/api/auth", (c) =>
  oauthProviderAuthServerMetadata(createAuth(c.env), { headers: { "Access-Control-Allow-Origin": "*" } })(c.req.raw));
```

- **Client registration.** Production clients register by Client ID Metadata Document. The bundled CIMD fetch is Node-only, so write the Workers one: https on the default port only, no IP-literal, `localhost`, `.local` or `.internal` hosts, `redirect: "error"`, a time limit, and a size limit enforced while reading the body. CIMD needs an https client URL, so for local work turn on dynamic registration behind a development-only variable (`allowDynamicClientRegistration`, `allowUnauthenticatedClientRegistration`, `clientRegistrationDefaultApplicationType: "infer"`).
- **`requireUser` must also accept the MCP access token** the server forwards. Verify it in-process with `oauthProviderResourceClient(auth)` from `@better-auth/oauth-provider/resource-client` (`verifyAccessTokenRequest` with the issuer, the audience, `typ: "at+jwt"` and `requiredClaims: ["azp"]`), then load the user by `sub`.
- The plugins add tables. Add them to `reylo/schema.sql` the way `auth-db.md` describes.
- A sign-in through ChatGPT or Claude doesn't resume the authorization by itself; the sign-in page does it (`web.md`).

On the MCP side, written by hand with `jose` (xmcp's `@xmcp-dev/better-auth` plugin expects a Postgres pool):

- Fetch the key set over the service binding, `env.API.fetch(`${issuer}/jwks`)`, cache it for a few minutes, and refetch once when a token names an unknown key.
- `jwtVerify` with the issuer, the audience, `typ: "at+jwt"` and `requiredClaims: ["sub", "azp", "exp"]`.
- On failure return 401 with `WWW-Authenticate: Bearer resource_metadata="${MCP_URL}/.well-known/oauth-protected-resource/mcp"` and expose that header to CORS.
- Serve the protected resource metadata (`resource`, `authorization_servers: [issuer]`, `bearer_methods_supported`, `scopes_supported`) at `/.well-known/oauth-protected-resource` and at `/.well-known/oauth-protected-resource/mcp`, readable from any origin.

Test the full flow (discovery, registration, sign-in, consent, token, a tool call) with the MCP Inspector or another real client.

## UI: MCP Apps built with Effect UI

Widgets are written in Effect UI (`https://ui.effect.website`), not React. If one can't be made to work, stop and tell the user; don't fall back to React. Read the `AGENTS.md` inside the package before writing one.

- Install from pkg.pr.new until it is on npm, every `@effect/ui*` package pinned to the same commit SHA, never `@main`:

```bash
pnpm add -D effect @effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@<sha>
```

- Widgets get their own `widgets/tsconfig.json` with `"strict": true`, `"exactOptionalPropertyTypes": true` and the DOM libs.
- Add `@effect/ui-kit` (same SHA) only if its components are needed. It is unstyled.

### How a widget reaches the host

xmcp only bundles browser code for React tools, so each widget is built separately and handed to xmcp as an HTML string. A tool whose handler returns HTML and whose metadata has `_meta.ui` becomes an MCP App; xmcp registers its `ui://app/<tool-name>.html` resource.

1. **Source** in `widgets/<name>/`: `Widget.ts` (the component), `Bridge.ts` (the host bridge behind an Effect service, so the component can be tested without a host) and `main.ts` (mounts it with `BrowserHost.mount`).
2. **`widgets/build.ts`** calls Vite's `build()` per widget with `write: false`, `lib: { entry: "main.ts", formats: ["iife"] }`, `cssCodeSplit: false` and `define: { "process.env.NODE_ENV": '"production"' }`. It fails if more than one chunk comes out, then writes `src/generated/<name>-widget.ts` (gitignored), a module whose default export is the string `<style>…</style><div id="app"></div><script>…</script>`, with `</script` escaped inside the bundle. Don't use `Component.lazy` or the Effect UI DevTools layer; both split chunks.
3. **Keep `build.target` and `build.cssTarget` at `esnext`.** An older target rewrites `light-dark()` to follow the system theme, and the widget stops following the host's.
4. **Bridge.** `createMcpHostBridge()` from `xmcp/host-bridge`. Set `document.documentElement.style.colorScheme` from `bridge.getHostContext()?.theme` and again in `bridge.subscribe`. Get data with `bridge.callTool("<data tool>")` and decode `structuredContent` with a Schema.
5. **The tool** returns the imported string and sets `_meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } }`.
6. **Give the UI tool a real result in middleware.** A tool that returns HTML comes back from `tools/call` with empty text. In `src/middleware.ts`, export `mcp = [middleware]`; the middleware awaits `next()` and, for `tools/call` on each UI tool, merges in the `content` and `structuredContent` the matching data tool returns. Every new UI tool needs a case there and a name in `widgets/build.ts`.

### Rules for every widget

- It runs in a sandboxed iframe: inline everything, and declare any outside host in `_meta.ui.csp`.
- It gets its data from the host bridge, never from the REST API.
- A one-card widget measured 97 kB gzipped, most of it the Effect runtime. One widget per job.
- Start with one widget for the product's main object. `SKILL.md` says what to check locally and what to report as unproven.

## Skills over MCP

xmcp implements the MCP Skills extension (`io.modelcontextprotocol/skills`): it validates and bundles `src/skills/<skill-name>/SKILL.md` (frontmatter `name` must equal the directory name) and serves `skills/list`, `skills/get` and `skill://` resources.

Ship one skill, named after the product: what the tools are for, which to call in what order, and the mistakes to avoid. Client support is partial, so each tool's description must still stand alone.
