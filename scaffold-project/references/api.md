# API: Hono on Workers with an OpenAPI document

`apps/api` is the only Worker that holds the D1 binding and the auth secret. It serves the REST routes, Better Auth, and the OpenAPI document.

## Setup

- Scaffold with `pnpm create hono@latest apps/api` (template `cloudflare-workers`), or `pnpm create cloudflare@latest` with the Hono framework option.
- Add `@hono/zod-openapi` and `zod` (v4).
- `wrangler.jsonc` needs a current `compatibility_date`, the D1 binding (`DB`), and `observability.enabled: true`. Run `wrangler types` after every binding change.

## Routes

Define every route with `createRoute` and register it with `app.openapi(route, handler)`, so nothing reaches the document by hand:

```ts
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";

const app = new OpenAPIHono<{ Bindings: Env; Variables: { user: User } }>();

const getProject = createRoute({
  method: "get",
  path: "/v1/projects/{id}",
  operationId: "getProject",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "The project", content: { "application/json": { schema: Project } } },
    404: { description: "Not found", content: { "application/json": { schema: ApiError } } },
  },
});

const routes = app.openapi(getProject, async (c) => { /* ... */ });

app.doc31("/openapi.json", { openapi: "3.1.0", info: { title: "<Name> API", version: "1.0.0" } });

export type AppType = typeof routes;
export default app;
```

Conventions that pay off in the generated clients:

- **Set `operationId` on every route.** It becomes the Swift method name and a readable MCP tool name. Without it the Swift client gets names derived from the path.
- **Name the schemas** (`Project.openapi("Project")`), so Swift gets `Components.Schemas.Project` and not an anonymous inline type per route.
- **Return every status explicitly** with `c.json(body, 404)`. `c.notFound()` and thrown errors are invisible to the `hc` client's types.
- **One error shape** (`{ error: { code, message } }`) for all non-2xx responses.
- **Version the path** (`/v1/...`). The iOS app in users' hands can't be redeployed, so breaking changes need a new version, not an edit.
- **Chain the route registrations** into one value (`const routes = app.openapi(...).openapi(...)`) or export per-resource sub-apps and combine them with `app.route()`. `AppType` only carries routes that are part of the chained type.
- Dates are ISO strings and IDs are strings. D1 through Reylo already returns instants as ISO strings, and integers past 2^53 don't survive JSON.

Mount Better Auth before the versioned routes (see `auth-db.md`), and put `requireUser` on `/v1/*`.

## `packages/api-client`

Two exports, no runtime dependency on `apps/api`:

```ts
import { hc } from "hono/client";
import type { AppType } from "../../apps/api/src/index"; // type-only import

export const createClient = (baseUrl: string, init?: Parameters<typeof hc>[1]) => hc<AppType>(baseUrl, init);
```

- Keep the import `import type`, so no server code is bundled into a client.
- Add a script that writes the OpenAPI document to `packages/api-client/openapi.json` (call `app.getOpenAPI31Document(...)` from a small Node script, or `curl` the dev server). Commit the file. The Swift app and a separately hosted MCP server read this file, and its diff in a PR shows contract changes.
- All packages must resolve the same `hono` version, and every `tsconfig.json` needs `strict: true`, or the client types fall back to `unknown`.
- With many routes the inferred `AppType` slows the editor. If that happens, build the API's declarations with `tsc` and import the compiled type.

## Calling the API from another Worker

Give the calling Worker a service binding to `apps/api` and pass its fetcher to the client, so the request never leaves Cloudflare:

```ts
const api = createClient("https://api.internal", { fetch: env.API.fetch.bind(env.API) });
```

Forward the user's `Authorization` header on each call. Don't give other Workers the D1 binding as a shortcut.

## CORS and rate limits

- Only the web app calls the API from a browser. Allow exactly `env.APP_URL` in Hono's `cors()` with `credentials: true`. The marketing site doesn't call the API from the browser, so it isn't an allowed origin.
- The web app and the API must share a registrable domain (`app.<domain>` and `api.<domain>`) for the session cookie to work. See `auth-db.md`.
- The iOS app and MCP server send bearer tokens and need no CORS.
- Add a Workers rate limiting binding on the auth routes and any expensive route before launch.
