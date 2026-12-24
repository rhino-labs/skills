# API: Hono on Workers with an OpenAPI document

`apps/api` is the only Worker that holds the D1 binding and the auth secret. It serves the REST routes, Better Auth, and the OpenAPI document.

## Setup

- Scaffold with `pnpm create hono@latest apps/api --template cloudflare-workers --pm pnpm`. It has no flag to skip the install prompt, so answer on stdin.
- Add `@hono/zod-openapi` and `zod` (v4).
- Config needs a current compatibility date, the D1 binding (`DB`), observability on, and the four `*_URL` values. Regenerate binding types after every binding change.
- `vite.config.ts`: `server: { port: 8787, strictPort: true, cors: false }`. Without `cors: false`, Vite answers preflights before the Worker and without `Access-Control-Allow-Credentials`, and browser sign-in fails.

## When the generator writes a `cf` project

`create-hono` 0.20 writes `cloudflare.config.ts`, `cf` scripts and Hono 5. What differs from Wrangler:

- **URLs and flags** are `bindings.text(...)` values chosen by `mode` in `defineConfig(({ mode }) => ...)`. A binding set to `undefined` is left out; use that for development-only flags. The custom domain goes in `worker.domains`, in production mode only.
- **Types:** `cf workers types` writes `.cloudflare/types`; name that directory in `tsconfig.json` `include` (wildcards skip dot directories). Gitignore `.cloudflare/` and the emitted `cloudflare.config.d.ts`.
- **Every secret declared with `bindings.secret()` is required at deploy.** Upload a provider's missing credentials as empty strings (`cf deploy --secrets-file <file>`) and have the code treat empty as off.
- **One secret later:** `cf workers secrets update <NAME> --worker <worker>`, or `npx wrangler secret put <NAME> --name <worker>` (Wrangler doesn't read `cloudflare.config.ts`, so it needs the name).
- **D1 migrations take the database ID, even with `--local`:** `cf d1 migrations apply <database-id> --local --dir reylo/migrations`. Create the remote database in step 2, before the first local migration.

## Routes

Define every route with `createRoute` and register it with `app.openapi(route, handler)`:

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

- **Set `operationId` on every route.** It becomes the Swift method name and the MCP tool name.
- **Name the schemas** (`Project.openapi("Project")`), or Swift gets an anonymous inline type per route.
- **Return every status explicitly** with `c.json(body, 404)`. `c.notFound()` and thrown errors are invisible to the `hc` client's types.
- **One error shape** (`{ error: { code, message } }`) for all non-2xx responses, including `app.notFound` and `app.onError`.
- **Version the path** (`/v1/...`). Shipped iOS builds can't be redeployed, so a breaking change is a new version.
- **Chain the route registrations** into one value: one sub-app per resource, combined with `app.route("/", health).route("/", projects)`. `AppType` only carries routes that are part of the chained type.
- Dates are ISO strings and IDs are strings.

Mount Better Auth before the versioned routes (see `auth-db.md`), and put `requireUser` on `/v1/*`.

## Effect behind the routes

Write everything a handler, queue consumer, cron handler or Workflow step does as Effect (`effect` v4) services in `src/services`. Hono, zod and the route definitions stay as above: the OpenAPI document and the `hc` types come from them. Better Auth and the Reylo query files stay plain too. Effect UI is only for MCP widgets (`mcp.md`).

```ts
// src/services/Projects.ts
import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";

export class WorkerEnv extends Context.Service<WorkerEnv, Env>()("api/WorkerEnv") {}

export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()("ProjectNotFound", { id: Schema.String }) {}

export class Projects extends Context.Service<Projects, {
  get(id: string, userId: string): Effect.Effect<Project, ProjectNotFound>;
}>()("api/Projects") {
  static readonly layer = Layer.effect(Projects, Effect.gen(function* () {
    const env = yield* WorkerEnv;
    const get = Effect.fn("Projects.get")(function* (id: string, userId: string) {
      const row = yield* Effect.promise(() => /* Reylo query on env.DB */);
      if (!row) return yield* new ProjectNotFound({ id });
      return row;
    });
    return Projects.of({ get });
  }));
}

// src/runtime.ts
const AppLayer = Layer.mergeAll(Projects.layer);
let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<typeof AppLayer>, never> | undefined;
export const runtimeFor = (env: Env) =>
  (runtime ??= ManagedRuntime.make(AppLayer.pipe(Layer.provide(Layer.succeed(WorkerEnv, env)))));

// the handler
app.openapi(getProject, (c) =>
  runtimeFor(c.env).runPromise(
    Projects.use((p) => p.get(c.req.valid("param").id, c.var.user.id)).pipe(
      Effect.match({
        onSuccess: (project) => c.json(project, 200),
        onFailure: () => c.json({ error: { code: "not_found", message: "No such project" } }, 404),
      }),
    ),
  ),
);
```

- **Bindings reach services through `WorkerEnv`**, built from the first request's `env`. Don't import `env` from `cloudflare:workers`: `scripts/contract.ts` loads the app in Node.
- **One tagged error per failure the client can act on**, matched to a status in the handler. `Effect.match` must handle every one, and each branch returns `c.json(body, status)` so the status reaches the `hc` types.
- **Wrap Reylo and other must-succeed promises in `Effect.promise`.** A rejection becomes a defect, `runPromise` rejects, and `app.onError` answers 500.
- **Calls to another service** (APNs, AI Gateway, webhooks) use `Effect.tryPromise` with a tagged error, `Effect.timeout`, and `Effect.retry` with a `Schedule`.
- **Queue, cron and Workflow handlers** run the same services with `runtimeFor(env).runPromise(...)`. Queues and Workflows already retry, so don't add `Effect.retry` around a whole job.
- Request and response schemas stay zod. Don't add a second `Schema` copy of a route's shape.
- One `effect` version across the workspace (`apps/mcp` uses it for Effect UI).

## `packages/api-client`

The client's types are generated and committed. Don't import `AppType` from the API's source, even as a type: it drags the API's binding types and Reylo `.sql` types into every consumer's type check.

In `apps/api`:

- `tsconfig.types.json` extends the main config with `noEmit: false`, `declaration: true`, `emitDeclarationOnly: true`, `rootDir: "src"` and a gitignored `outDir`.
- `scripts/contract.ts` copies the emitted `index.d.ts` to `packages/api-client/src/app-type.d.ts`, throws if it contains a relative import, and writes `app.getOpenAPI31Document(...)` to `packages/api-client/openapi.json`.
- Script `build:contract`: `tsc -p tsconfig.types.json --runExternalCode && node --import reylo/register scripts/contract.ts`.

In `packages/api-client`:

```ts
import { hc } from "hono/client";
import type { AppType } from "./app-type.d.ts";

export const createClient = (baseUrl: string, init?: Parameters<typeof hc>[1]) => hc<AppType>(baseUrl, init);
```

- It depends on `hono` and `@hono/zod-openapi` (the generated types import both).
- Run `pnpm build:contract` after every route change and commit both files. Other packages don't see the change until then.
- All packages must resolve the same `hono` version, and every `tsconfig.json` needs `strict: true`, or the client types fall back to `unknown`.

## Calling the API from another Worker

Give the calling Worker a service binding to `apps/api` and pass its fetcher to the client:

```ts
const api = createClient(env.API_URL, { fetch: env.API.fetch.bind(env.API) });
```

The base URL must be the API's real URL. Vite's dev server refuses a made-up host such as `api.internal` ("Blocked request").

Forward the user's `cookie` or `Authorization` header on each call. Don't give other Workers the D1 binding.

## CORS and rate limits

- Allow exactly `env.APP_URL` in Hono's `cors()` with `credentials: true`. No other client needs CORS.
- The web app and the API must share a registrable domain for the session cookie to work. See `auth-db.md`.
- Add a Workers rate limiting binding on the auth routes and any expensive route before launch.
