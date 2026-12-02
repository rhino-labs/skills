# MCP server: xmcp on Workers

xmcp is basement studio's TypeScript MCP framework: `https://github.com/basementstudio/xmcp`, docs at `https://xmcp.dev`. The npm package is `xmcp`.

The MCP server is a thin client of the REST API. It holds no database binding and no auth secret; each tool calls the API as the signed-in user. That is what makes it safe to publish.

## Separate public repo, now or later

Ask the user. What each answer means:

| | In the monorepo for now | Separate public repo now |
| --- | --- | --- |
| Location | `apps/mcp` | Its own repo, created alongside |
| API types | `packages/api-client` (workspace dependency) | Generated from the published `openapi.json` (for example with `openapi-typescript` + `openapi-fetch`), or a published `api-client` package |
| Calls the API through | A service binding | The public API URL |
| Good when | The API is still changing daily | The server is a distribution channel: users read the source, file issues, and install from a registry |

Whichever is chosen, write the server as if it were already public, so the later split is a copy and not a rewrite:

- Import nothing from `apps/api` or any private package except the API client.
- Keep all secrets out of it. It verifies tokens with the API's public JWKS.
- Read the API base URL from config.
- Keep product logic in the API. A tool that needs something the API doesn't offer means a new API route.

To split later: copy `apps/mcp` to a new repo (use `git subtree split -P apps/mcp` to keep history), swap the workspace client for the generated one, and swap the service binding for the public URL.

Before making a repo public, check its history for secrets and internal hostnames, add a license, and confirm with the user. Publishing can't be undone.

## Setup

```bash
npx create-xmcp-app@latest apps/mcp --cloudflare
```

- HTTP transport. Build with `xmcp build --cf`, deploy with `wrangler deploy`. The build writes `worker.js`, and creates `wrangler.jsonc` only if there isn't one.
- Files are discovered by path: `src/tools/`, `src/prompts/`, `src/resources/`, `src/skills/`, `src/middleware.ts`, and `xmcp.config.ts`.

A tool:

```ts
import { z } from "zod";
import type { InferSchema } from "xmcp";

export const schema = { id: z.string().describe("Project ID") };
export const metadata = { name: "get_project", description: "Fetch one project by ID" };

export default async function getProject({ id }: InferSchema<typeof schema>) {
  const res = await api().v1.projects[":id"].$get({ param: { id } });
  return res.ok ? await res.json() : `Not found: ${id}`;
}
```

Write tools for what a person would ask an agent to do, not one tool per REST route. A handful of well-described tools beats a mirror of the API. Set the read-only and destructive annotations honestly; clients use them to decide when to ask the user.

## Auth

Better Auth in `apps/api` is the OAuth authorization server. The MCP server is the resource server.

On the API side (verify each of these against the current Better Auth MCP plugin page, which changes often):

- Use `mcp()` from `@better-auth/mcp`. It is built on the OAuth 2.1 provider, so don't also register `oauthProvider()`.
- It needs `jwt({ disableSettingJwtHeader: true })` and `disabledPaths: ["/token"]`.
- Configure `mcp({ loginPage, consentPage, resource })`, where `resource` is the MCP server's public URL. The login and consent pages live in the web app (`apps/app`, at `app.<domain>`), never on the marketing site.
- Client registration is by Client ID Metadata Documents (`@better-auth/cimd`); dynamic client registration is off by default. The bundled CIMD fetch transport is Node-only, so on Workers supply your own, and make it SSRF-safe (https only, no private or loopback addresses, a size and time limit).
- The plugin adds tables. Add them to `reylo/schema.sql` the way `auth-db.md` describes.

On the MCP side:

- xmcp's `@xmcp-dev/better-auth` plugin is documented with a Postgres pool, which doesn't work at module scope on Workers. Check whether it supports Workers today. If it doesn't, write `src/middleware.ts` yourself: read the bearer token, verify the JWT against the API's JWKS with `jose` (check issuer, audience equal to this server's URL, and expiry), and on failure return 401 with a `WWW-Authenticate` header pointing at the protected resource metadata.
- Serve `/.well-known/oauth-protected-resource` naming the API as the authorization server.
- Pass the user's token through to the API on every tool call. The API enforces what the user may see.

Test the full flow with the MCP Inspector and at least one real client before calling this step done. Discovery mistakes only show up end to end.

## UI: MCP Apps built with Effect UI

Widgets are written in Effect UI (`https://ui.effect.website`, repo `Effect-TS/ui`), not React. Effect UI is a frontend library on Effect and the Elm Architecture: each component has a Schema-typed model, tagged messages, an `update` and a `view`, and it renders with its own DOM host. It has no React dependency.

It is in public preview and changes quickly, so read its README and the `AGENTS.md` shipped inside the package before writing a widget.

- **Install** from pkg.pr.new snapshots (it is not on npm yet). Pin every `@effect/ui*` package to the same commit SHA, never `@main`, and install them in one command:

```bash
pnpm add effect \
  @effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@<sha> \
  @effect/ui-kit@https://pkg.pr.new/Effect-TS/ui/@effect/ui-kit@<sha>
```

- `tsconfig.json` needs `"strict": true` and `"exactOptionalPropertyTypes": true`.
- `@effect/ui-kit` is unstyled. Styling is your own classes or inline styles; there is no theme to import.
- Once it is published to npm, switch to the npm versions.

### How a widget reaches the host

xmcp only bundles browser code for React `.tsx` tools, so an Effect UI widget is built separately and handed to xmcp as HTML. xmcp turns a tool into an MCP App when its handler returns an HTML string and its metadata has `_meta.ui`; it registers the `ui://app/<tool-name>.html` resource itself.

```
apps/mcp/
├── widgets/<name>/
│   ├── Widget.ts      the Effect UI component
│   └── main.ts        mounts it and connects the host bridge
├── widgets/dist/<name>.js   one self-contained script per widget (build output)
└── src/tools/<name>.ts      returns the HTML that inlines it
```

1. **Build each widget to one file** with Vite in library mode (IIFE, everything bundled, CSS inlined, no code splitting). Don't use `Component.lazy`, and leave the Effect UI DevTools layer out; both produce extra chunks or dev-only code. Run this build before `xmcp build --cf`.
2. **Mount and bridge** in `main.ts`:

```ts
import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { createMcpHostBridge } from "xmcp/host-bridge";
import { Widget } from "./Widget.ts";

export const bridge = createMcpHostBridge(); // tool input and result, host theme, callTool
Layer.launch(BrowserHost.mount(Widget, {}, document.getElementById("app")!)).pipe(Effect.runFork);
```

   Feed bridge state into the component as messages (a subscription that dispatches `HostContextChanged`, `ToolResultReceived`), and call back into the server with `bridge.callTool` from an Effect in `update`. Keep the bridge behind a small Effect service so the component can be tested without a host.

3. **Return it from the tool:**

```ts
import widget from "../../widgets/dist/project-card.js?raw"; // or however the bundler imports text

export const metadata: ToolMetadata = {
  name: "show_project",
  description: "Show a project as a card",
  _meta: { ui: { csp: { connectDomains: [] }, prefersBorder: true } },
};

export default async function showProject() {
  return `<div id="app"></div><script>${widget}</script>`;
}
```

This combination is not documented by either project. xmcp documents the HTML-string handler with CDN scripts, not with an inlined bundle, and doesn't say whether `xmcp/host-bridge` can be imported into a separately built script. So build one small widget first and get it rendering in a real host (and under `xmcp build --cf`) before writing any others. Things that may need adjusting: how the tool file imports the built script as text (xmcp uses rspack; extend it with `bundler` in `xmcp.config.ts`), and whether the bridge must come from xmcp or from the MCP Apps SDK directly. If it can't be made to work, stop and tell the user; don't silently fall back to React.

### Rules for every widget

- The widget runs in a sandboxed iframe. Inline everything, and declare any outside host it must reach in `_meta.ui.csp` (`connectDomains`, `resourceDomains`). No web fonts or CDN assets unless declared.
- A widget gets its data from the tool result and from `bridge.callTool`. It doesn't call the REST API directly, so it needs no token.
- Follow the host's light or dark theme from the bridge's host context.
- Every UI tool must also return useful text or structured content, since many clients show no UI.
- Watch the bundle size: each widget carries the Effect runtime (about 50 kB compressed for a small app). Keep one widget per job and avoid pulling in unused `effect` modules.
- Start with one widget for the product's main object. Add more after seeing it in a real host.

## Skills over MCP

The MCP Skills extension (`io.modelcontextprotocol/skills`) lets the server hand agents a `SKILL.md` that teaches them how to use the product well. xmcp implements it:

```
src/skills/<skill-name>/
├── SKILL.md       frontmatter `name` must equal the directory name
└── references/…
```

xmcp validates skills at build time, bundles them (so they work on Workers), declares the extension, and serves `skills/list`, `skills/get` and `skill://<skill-name>/<path>` resources.

Ship one skill at first, named after the product, covering what the tools are for, which to call in what order for the common jobs, and the mistakes to avoid. Client support for the extension is still partial, so keep each tool's description good enough to stand alone.
