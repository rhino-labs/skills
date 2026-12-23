# Database and auth: Reylo on D1, Better Auth

## Reylo

Queries are `.sql` files imported into TypeScript; Reylo infers their types from a local dev database, and its CLI owns the schema and migrations.

- It needs TypeScript 7.1 or newer and Node 24+. Pin that TypeScript for the whole workspace (`overrides` in `pnpm-workspace.yaml`).
- `tsconfig.json`: `"contentMappers": [{ "package": "reylo" }]`. Type-check with `tsc --noEmit --runExternalCode`. A Node script that imports a `.sql` file runs with `node --import reylo/register`.

Inside `apps/api`: `reylo/schema.sql` (the whole schema), `reylo/migrations/` (written by `reylo migrate new`), `reylo/reylo.lock`, `.reylo.yaml` (`direct_url: sqlite:./dev.sqlite`) and `src/queries/*.sql`.

Commands: `reylo migrate new <name>`, `reylo migrate dev`, `reylo migrate status`, `reylo db push`.

```ts
import getProject from "./queries/get_project.sql"; // select id, name from projects where id = :id
const project = await getProject.run(c.env.DB, { id });
```

A schema change must reach two local databases: `dev.sqlite` (read by the type check, updated by `reylo migrate dev`; gitignore it) and local D1 (read by the dev server, updated by the Cloudflare CLI).

- Put the dev database URL in `.reylo.yaml`, not `.env`, which is loaded into the Worker as secrets.
- Add `reylo()` from `reylo/vite` before `cloudflare()` in `vite.config.ts`, or `.sql` imports become text modules.
- Reylo writes the migrations and the Cloudflare CLI applies them to D1. Wrangler: `"migrations_dir": "reylo/migrations"` on the D1 binding, then `wrangler d1 migrations apply DB --local` and `--remote`. `cf`: `cf d1 migrations apply <database-id> --dir reylo/migrations`, with `--local` for local (see `api.md`).
- Import `.sql` files by relative path only.
- D1 has no interactive transactions. Use `env.DB.batch([...])` for writes that must land together.
- 64-bit integers come back as `bigint`, and nothing comes back as a `Date`.
- If Vitest runs in the Workers pool, add a `rules` entry that claims only `**/*.txt` and `**/*.html` as `Text`, leaving `.sql` to Reylo.
- In a Durable Object, use `query.runSync(this.ctx.storage.sql, params)` and call `migrate(ctx.storage)` from `"reylo"` in the constructor.

## Better Auth

Keep the options in a function of plain values, separate from the instance; the schema script below builds them without a Worker:

```ts
// src/auth/options.ts
export const authOptions = (env: AuthEnv) =>
  ({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.API_URL,
    trustedOrigins: [env.APP_URL],
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      crossSubDomainCookies: env.COOKIE_DOMAIN ? { enabled: true, domain: env.COOKIE_DOMAIN } : { enabled: false },
    },
    plugins: [bearer() /* genericOAuth(), and jwt(), mcp(), cimd() when there is an MCP server */],
  }) satisfies BetterAuthOptions;

// src/auth/index.ts
export const createAuth = (env: Env) => betterAuth({ ...authOptions(env), database: env.DB });

// src/index.ts
app.on(["GET", "POST"], "/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));
```

- Create the instance per request. Nothing may hold a connection at module scope.
- Use `c.executionCtx.waitUntil` for work after the response (sending email).
- KV is not suitable as `secondaryStorage`.
- `requireUser` middleware: `auth.api.getSession({ headers: c.req.raw.headers })`; return the shared error shape with 401 if null, else `c.set("user", session.user)`. With an MCP server it must also accept an OAuth access token (`mcp.md`).

### Sign-in providers

- **Register a provider only when both its values are set.** A public route (for example `GET /auth-methods`) lists the configured providers, and the sign-in page renders from it.
- **Redirect URI** to register with every provider, built in or generic: `<API_URL>/api/auth/callback/<providerId>`, for the local and the production API URL.
- **Google, Apple** and the other built-ins go in `socialProviders`.
- **Sign in with ChatGPT and Sign in with Claude** are OpenID Connect providers, added through `genericOAuth` from `better-auth/plugins` with a `discoveryUrl`, `requireIdTokenVerification: true` and scopes `openid profile email`:

| | `providerId` | `discoveryUrl` | Notes |
| --- | --- | --- | --- |
| ChatGPT | `openai` | `https://auth.openai.com/.well-known/openid-configuration` | A limited trial; the user needs access from OpenAI. Use the token endpoint auth method OpenAI provisioned for the client. |
| Claude | `claude` | `https://identity.anthropic.com/users/.well-known/openid-configuration` | Needs `tokenEndpointAuth: { method: "client_secret_post" }`; HTTP Basic is refused. A new app only admits its test users until Anthropic reviews it. |

- The browser starts every provider the same way: `authClient.signIn.social({ provider, callbackURL })`. The callback lands on the API host, so `callbackURL` must be an absolute web app URL.
- **When every chosen method needs provider credentials, nothing works locally.** Add `emailAndPassword: { enabled: env.DEV_PASSWORD_SIGN_IN === "true" }`, set that variable in the development config only, and report it from the auth-methods route so the sign-in page shows the form.

### Who owns the auth tables

Better Auth talks to the D1 binding directly and wants to create its own tables. Reylo is the only tool that migrates:

1. Add a script (`auth:schema`) that builds `betterAuth({ ...authOptions(<placeholder values>), database: new DatabaseSync(":memory:") })`, calls `getMigrations(auth.options)` from `better-auth/db/migration`, and prints `compileMigrations()`.
2. Paste new tables and columns into `reylo/schema.sql` under a comment naming the Better Auth version and plugins, then `reylo migrate new <name>` and apply to both local databases.
3. Never call Better Auth's `runMigrations()`.

Repeat whenever a plugin is added or Better Auth is upgraded across a minor version.

### Cookies across `app.<domain>` and `api.<domain>`

By default the session cookie is set for the API host only, and the web app's server never sees it. `crossSubDomainCookies` sets it on the parent domain.

- `COOKIE_DOMAIN` is the registrable domain with its real TLD. Leave it unset in local dev, where cookies ignore the port.
- The cookie also reaches the marketing site, which must not read it. `trustedOrigins` lists the web app only.
- If the web app and API can't share a registrable domain, serve the API under the web app's host instead (a Worker route for `app.<host>/api/*` pointing at `apps/api`), and keep `api.<domain>` for the iOS app and MCP server.

### Clients

The web app uses cookie sessions (`web.md`), iOS the `bearer()` plugin's `set-auth-token` header (`ios.md`), and MCP OAuth 2.1 through the `mcp()` plugin (`mcp.md`).

### Sign in with Apple, for a native app

- Configure the Apple provider with `appBundleIdentifier` set to the iOS bundle ID. Without it, ID tokens from the native flow fail with `JWTClaimValidationFailed: unexpected "aud"`.
- The app posts the Apple ID token (and the raw nonce) to the social sign-in endpoint with `provider: "apple"` and `idToken: { token, nonce }`. No browser redirect is involved.
