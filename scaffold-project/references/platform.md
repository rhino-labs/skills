# Background work, file uploads, push notifications

Build each of these only when the product needs it. When it does, use the Cloudflare primitive named here and nothing else: no Inngest, Trigger.dev, BullMQ or external cron for background work; no S3, UploadThing or uploads proxied through the Worker for files; no Firebase, OneSignal or Expo push service for notifications.

All three live in `apps/api`. Check current config syntax in the Cloudflare docs before writing it.

## Background work

| Need | Use |
| --- | --- |
| One step, off the request path (send an email or push, process an upload, call a webhook) | **Queues** |
| Several steps that depend on each other, or waits of minutes to days (onboarding sequence, export, multi-call AI job) | **Workflows** |
| On a schedule (cleanup, digests, syncs) | **Cron Triggers** |
| A timer for one specific object (expire this invite, remind about this document) | **Durable Object alarm** |

Cloudflare's rule: Queues to decouple a producer from a consumer, Workflows when steps depend on each other. They combine well: a queue consumer or cron handler can start a Workflow.

`ctx.waitUntil` is only for work that may be lost (logging, cache warming). Anything that must happen goes on a queue.

The API Worker exports the handlers next to Hono:

```ts
export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<Job>, env: Env) { /* msg.ack() / msg.retry() */ },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) { /* switch on controller.cron */ },
};
export class ExportWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const rows = await step.do("load rows", async () => { /* ... */ });
    await step.do("write file", async () => { /* ... */ });
  }
}
```

```jsonc
"queues": {
  "producers": [{ "queue": "<slug>-jobs", "binding": "JOBS" }],
  "consumers": [{ "queue": "<slug>-jobs", "max_retries": 5, "dead_letter_queue": "<slug>-jobs-dlq" }]
},
"workflows": [{ "name": "<slug>-export", "binding": "EXPORT", "class_name": "ExportWorkflow" }],
"triggers": { "crons": ["0 8 * * *"] }
```

- **One queue, typed messages.** Make `Job` a discriminated union (`{ type: "send-push", ... } | { type: "process-upload", ... }`) and switch on `type`. Add a second queue only when a job type needs different batching or retries.
- **Handlers must be safe to run twice.** Queues and alarms deliver at least once. Key writes on a job ID, or check state before acting.
- **Always set a dead-letter queue**, and alert on it. Without one, a message that keeps failing is dropped after its retries.
- **Workflow steps** are retried and their results stored, so put each side effect in its own `step.do` and return only small serialisable values.
- **Cron times are UTC**, and changes take several minutes to propagate. Keep the cron handler thin: enqueue jobs or start a Workflow.
- Give each environment its own queue and workflow names.

## File uploads: R2 with presigned URLs

Files go from the client straight to R2. They never pass through the Worker.

1. **Client asks for a slot:** `POST /v1/uploads` with `contentType` and `size`. The API checks the user, the type against an allowlist and the size against a limit, picks the object key itself (`u/<userId>/<uuid>`, never a client-supplied name), inserts an `uploads` row with status `pending`, and returns the row ID and a presigned `PUT` URL that expires in a few minutes.
2. **Client uploads** with `PUT` to that URL, sending the same `Content-Type`.
3. **Client confirms:** `POST /v1/uploads/{id}/complete`. The API calls `env.BUCKET.head(key)`, checks the real size and type, and marks the row `ready`. If the object is too large or missing, it deletes it and fails the request.

Signing, with `aws4fetch` (the R2 binding can't presign):

```ts
const r2 = new AwsClient({ service: "s3", region: "auto", accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY });
const url = new URL(`https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}/${key}`);
url.searchParams.set("X-Amz-Expires", "300");
const signed = await r2.sign(new Request(url, { method: "PUT", headers: { "Content-Type": contentType } }), {
  aws: { signQuery: true, allHeaders: true },
});
```

- **Credentials:** an R2 API token scoped to this one bucket with object read and write, stored as Worker secrets. Use the bucket binding for everything else (`head`, `delete`, server-side reads).
- **`Content-Type` is enforced** because it is signed; a mismatch fails. **Size is not enforced** by a presigned `PUT`, which is why step 3 checks it. Don't treat a file as usable until it is `ready`.
- **Presigned URLs only work on the `r2.cloudflarestorage.com` endpoint**, not on a custom domain.
- **CORS** on the bucket for the web app origin only: methods `PUT` and `GET`, allowed header `Content-Type`. The iOS app needs no CORS.
- **Downloads.** Private files: a short-lived presigned `GET`, issued by an API route that checks ownership. Truly public files (avatars, marketing media): a separate public bucket on a custom domain. Don't mix private and public objects in one bucket.
- **Cleanup.** A daily cron deletes `pending` rows older than a day and their objects. When a user deletes their account, delete their prefix.
- **iOS:** upload with a background `URLSession` upload task so large files survive the app being suspended.
- Heavy processing after upload (thumbnails, transcription) is a `process-upload` job on the queue, started from step 3.

## Push notifications: APNs from the API Worker

The API talks to Apple's push service directly over HTTP. No push provider sits in between.

**Storage.** A `device_tokens` table: `user_id`, `token` (unique), `environment` (`sandbox` or `production`), `updated_at`. Routes: `PUT /v1/devices/{token}` to register after sign-in, `DELETE` on sign-out.

**Auth.** Token-based, with an APNs key (`.p8`) from the Apple Developer account. Secrets: `APNS_KEY` (the key contents), `APNS_KEY_ID`, `APNS_TEAM_ID`. Sign a JWT with ES256: header `kid` = key ID, claims `iss` = team ID and `iat`. Apple requires the token to be reused: refresh it no more often than every 20 minutes and at least every 60. Cache it (KV with a 45-minute TTL works) and never sign one per request.

**Sending** always happens in a queue consumer, never inline in a request:

```ts
const host = device.environment === "sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
const res = await fetch(`https://${host}/3/device/${device.token}`, {
  method: "POST",
  headers: {
    authorization: `bearer ${jwt}`,
    "apns-topic": env.IOS_BUNDLE_ID,
    "apns-push-type": "alert",
    "apns-priority": "10",
  },
  body: JSON.stringify({ aps: { alert: { title, body }, sound: "default" }, ...data }),
});
```

- **Environment matters.** Debug builds get sandbox tokens and App Store and TestFlight builds get production tokens. The app sends which one it is when registering; a token sent to the wrong host fails with `BadDeviceToken`.
- **Responses.** `410` (`Unregistered`, `ExpiredToken`) and `BadDeviceToken`: delete the token, don't retry. `429` and `5xx`: `msg.retry()` with a delay. `403 ExpiredProviderToken`: refresh the JWT and retry once.
- Use `apns-collapse-id` for notifications that replace each other, and `apns-expiration` for ones that are worthless later.
- Keep payloads small and free of sensitive text; send an ID and let the app fetch details.

Cloudflare doesn't document calling APNs from a Worker. A community APNs client for Workers does it with plain `fetch`, so it is expected to work, but prove it first: before building any notification feature, send one push to a real device from a deployed Worker.

**iOS side:** add the Push Notifications capability; ask for permission at a moment the user understands why, not at launch; call `registerForRemoteNotifications()`; send the hex token and environment to the API after sign-in and whenever it changes; delete it on sign-out.
