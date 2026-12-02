# Database and auth: Reylo on D1, Better Auth

## Reylo

Reylo is not an ORM. You write `.sql` files, import them into TypeScript, and Reylo infers parameter and row types from the dev database. Its CLI owns the schema and migrations.

Requirements to check first, since they affect the whole workspace:

- It needs a TypeScript newer than the stable line (7.1 beta when this was written; install `typescript@next`) and Node 24+. Pin that version at the workspace root.
- `tsconfig.json`: `"contentMappers": [{ "package": "reylo" }]`. Typecheck with `tsc --noEmit --runExternalCode`.

Layout inside `apps/api`:

```
reylo/
├── schema.sql        the whole schema, plain SQL
├── migrations/       written by `reylo migrate new`
└── reylo.lock
.reylo.yaml           direct_url: sqlite:./dev.sqlite
src/queries/*.sql
```

Commands: `reylo migrate new <name>`, `reylo migrate dev`, `reylo migrate status`, `reylo db push`.

Query:

```ts
import getProject from "./queries/get_project.sql"; // select id, name from projects where id = :id
const project = await getProject.run(c.env.DB, { id });
```

D1 specifics:

- Put the dev database URL in `.reylo.yaml`, not `.env`. Wrangler loads `.env` as Worker secrets.
- Add `reylo()` from `reylo/vite` before `cloudflare()` in `vite.config.ts` when the Worker is built with Vite.
- Set `"migrations_dir": "reylo/migrations"` on the D1 binding in `wrangler.jsonc`. Apply with `wrangler d1 migrations apply DB --local` and `--remote`. Reylo writes the migrations; Wrangler applies them to D1.
- Import `.sql` files by relative path only.
- D1 has no interactive transactions. Use `env.DB.batch([...])` for writes that must land together.
- 64-bit integers come back as `bigint`, and nothing comes back as a `Date`.
- If Vitest runs in the Workers pool, add a `rules` entry to `wrangler.jsonc` that claims only `**/*.txt` and `**/*.html` as `Text`, so `.sql` is left to Reylo.
- In a Durable Object, use `query.runSync(this.ctx.storage.sql, params)` and call `migrate(ctx.storage)` from `"reylo"` in the constructor.

## Better Auth

Mount it in `apps/api`:

```ts
import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";

export const createAuth = (env: Env) =>
  betterAuth({
    database: env.DB, // D1 binding, through the built-in Kysely adapter
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.APP_URL],
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      crossSubDomainCookies: { enabled: true, domain: env.COOKIE_DOMAIN }, // "<domain>" in production, unset in dev
    },
    plugins: [bearer() /* mcp(), jwt() when there is an MCP server */],
  });

app.on(["GET", "POST"], "/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));
```

- Create the instance per request from `c.env` (or import `env` from `cloudflare:workers`). Don't open database pools at module scope.
- `BETTER_AUTH_SECRET` goes in `.dev.vars` locally and `wrangler secret put` in production.
- Use `c.executionCtx.waitUntil` for work after the response (sending email).
- KV is not suitable as `secondaryStorage`.
- `requireUser` middleware: `const session = await auth.api.getSession({ headers: c.req.raw.headers })`; return the shared error shape with 401 if null, else `c.set("user", session.user)`.

### Who owns the auth tables

Better Auth has no Reylo adapter, and neither project documents the combination. They share the D1 database: Better Auth talks to the binding directly, and Reylo types the app's own queries. That leaves two tools wanting to create tables, so make Reylo the only one that migrates:

1. Get Better Auth's table SQL for the configured plugins. Either run its CLI's generate command against a local SQLite config, or call `getMigrations(auth.options)` from `better-auth/db/migration` in a throwaway script and print the compiled SQL.
2. Paste that SQL into `reylo/schema.sql` under a comment naming the Better Auth version and plugins, then `reylo migrate new auth`.
3. Never call Better Auth's `runMigrations()` in production.

Repeat this whenever a plugin is added or Better Auth is upgraded across a minor version, because plugins add columns. Put that sentence in the project README. A benefit of this arrangement is that app queries can join `user` with full types.

### Cookies across `app.<domain>` and `api.<domain>`

Better Auth runs on `api.<domain>` and the web app on `app.<domain>`. By default the session cookie is set for the API host only. Browser calls from the web app would still carry it, but the web app's own server would never see it, so server-rendered pages couldn't tell who is signed in. `crossSubDomainCookies` sets the cookie on the parent domain so both hosts receive it.

- `COOKIE_DOMAIN` is the registrable domain with its real TLD (`example.io`, not a hardcoded `.com`). Leave it unset in local dev, where everything is `localhost` on different ports and cookies ignore the port.
- The cookie also reaches the marketing site at `<domain>`. That is harmless, and it must stay unused there: the marketing site is prerendered and has no session logic.
- `trustedOrigins` lists the web app only.
- If the web app and API can't share a registrable domain, cookies won't cross. Serve the API under the web app's host instead (a Worker route for `app.<host>/api/*` pointing at `apps/api`), and keep `api.<domain>` for the iOS app and MCP server.

### Clients

- **Web app.** Cookie sessions. In the browser, use Better Auth's client pointed at `API_URL` with `credentials: "include"`. On the server, forward the incoming request's `cookie` header to the API over the service binding.
- **iOS.** The `bearer()` plugin. Sign-in responses carry a `set-auth-token` header; the app stores it in the Keychain and sends `Authorization: Bearer <token>`. See `ios.md`.
- **MCP.** OAuth 2.1 through the `mcp()` plugin. See `mcp.md`.

### Sign in with Apple, for a native app

- Configure the Apple provider with `appBundleIdentifier` set to the iOS bundle ID. Without it, ID tokens from the native flow fail with `JWTClaimValidationFailed: unexpected "aud"`, because their audience is the bundle ID and not the web Services ID.
- The app posts the Apple ID token (and the raw nonce) to the social sign-in endpoint with `provider: "apple"` and `idToken: { token, nonce }`. No browser redirect is involved.
