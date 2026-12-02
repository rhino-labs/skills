# AI features: Cloudflare AI Gateway

Read this only if the product calls a language model. If it doesn't, build nothing here.

When it does, every model call goes through Cloudflare AI Gateway. Don't add another gateway or router (Vercel AI Gateway, OpenRouter, a self-hosted proxy), and don't call a provider's API directly from a Worker. The gateway gives one place for provider keys, logs, cost, caching, rate limits and fallbacks, and it needs no extra service.

Check the current docs first: `https://developers.cloudflare.com/ai-gateway/llms.txt`. Model IDs and the SDK wiring change often, so take them from the docs and the gateway's model catalog, not from memory.

## Where the calls live

Only `apps/api` calls models. The web app, iOS app and MCP server reach AI features through API routes like any other feature, so prompts, keys and limits stay on the server and every client gets the same behavior.

## Setup

1. Create a gateway named after the project (dashboard: AI → AI Gateway → Create Gateway, or the API). Use one gateway per environment (`<slug>-dev`, `<slug>-prod`) so dev traffic stays out of production logs and budgets.
2. Add the AI binding to `apps/api/wrangler.jsonc` and put the gateway ID in `vars`:

```jsonc
{ "ai": { "binding": "AI" }, "vars": { "AI_GATEWAY_ID": "<slug>-dev" } }
```

3. Call through the binding. Binding calls are already authenticated, so the Worker holds no gateway token.

```ts
const result = await env.AI.run(
  "<provider>/<model>",
  { messages: [{ role: "user", content: prompt }] },
  { gateway: { id: env.AI_GATEWAY_ID, metadata: { userId: user.id } } },
);
```

With the Vercel AI SDK (streaming, tools, structured output), use `createAI` from `agents/models/ai-sdk` with `{ binding: env.AI, id: env.AI_GATEWAY_ID }`. The older `ai-gateway-provider` package is deprecated.

Always pass `metadata.userId`. It makes logs searchable per user and lets spend limits apply per user.

## Provider keys

Store provider keys in the gateway (Provider Keys → Add API Key, kept in Secrets Store), not in Worker secrets. The Worker then never sees a provider key, and rotating one needs no deploy.

The gateway picks credentials in this order: a key sent on the request, then a stored key, then Unified Billing (Cloudflare's prepaid credits). If the user wants their own provider accounts billed, turn on "Require provider credentials" so a missing key fails loudly and doesn't silently spend credits. Ask the user which they want.

## Settings to decide before launch

| Setting | Guidance |
| --- | --- |
| Spend limits | Set a dollar budget per gateway, and per user through metadata. This is the protection against a runaway loop or an abusive account. |
| Rate limiting | Set a gateway limit as a backstop. Enforce per-user limits in the API route, where you can return a useful error. |
| Fallback | Give each call a second model on another provider (`fallback` in `createAI`, or a dynamic route). |
| Caching | Off by default, and exact-match only. Turn it on per request (`cacheTtl`) for calls whose prompt repeats exactly. Never cache a response that depends on one user's private data unless the cache key includes the user. |
| Logging | On by default, and it stores prompts and responses. If prompts can contain personal data, log metadata only (`cf-aig-collect-log-payload: false`) and say what is stored in the privacy policy. |
| Guardrails | Optional. On gateway endpoints they buffer streamed responses into one payload, so test streaming with them on before relying on both. |

## In the product

- Stream long responses to the client.
- Handle 429 from the gateway (rate or spend limit) as a normal, user-visible state.
- Record token usage per user in D1 if the product has plans or quotas.
- If the iOS app shows generated content, App Review expects a way to report it.
