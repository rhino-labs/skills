# iOS app: native SwiftUI

## Project

Define the project as text: XcodeGen (`brew install xcodegen`) with a `project.yml` in `apps/ios`, then `xcodegen generate`. If the user would rather create the project in Xcode themselves, continue once the `.xcodeproj` exists.

- Bundle ID `com.<org>.<slug>`, iOS only, deployment target the current major version minus one unless told otherwise.
- Swift 6 language mode with strict concurrency on from the first commit.
- Capabilities: Sign in with Apple, and Associated Domains if universal links are wanted: `applinks:` for the web app host (`app.<domain>`), where links to product content live, and `webcredentials:` for the same host if passwords or passkeys are used. Add the marketing host too only if marketing links should open the app.
- Per-configuration API base URL in `.xcconfig` files: Debug points at `http://localhost:8787`, Release at production. Read it from `Info.plist`.

Build check: `xcodebuild -scheme <Scheme> -destination 'platform=iOS Simulator,name=<an installed iPhone>' build`. List simulators with `xcrun simctl list devices available`.

## API client from the OpenAPI document

Use Apple's `swift-openapi-generator`. Package dependencies: `swift-openapi-generator` (build plugin), `swift-openapi-runtime`, `swift-openapi-urlsession`.

In the target's source folder:

- `openapi.json`, copied from `packages/api-client/openapi.json`. The plugin looks for a file named `openapi.json` or `openapi.yaml` in the target. Add a script (`pnpm sync:ios`) that copies it, and commit the copy so the app builds without Node.
- `openapi-generator-config.yaml`:

```yaml
generate:
  - types
  - client
accessModifier: internal
```

The client is generated at build time; nothing generated is committed. Method names come from each route's `operationId` and types from the named schemas.

```swift
let client = Client(
    serverURL: Config.apiBaseURL,
    transport: URLSessionTransport(),
    middlewares: [AuthMiddleware(tokens: tokenStore)]
)
```

`AuthMiddleware` is a `ClientMiddleware` that adds `Authorization: Bearer <token>` and, on a 401, clears the session so the UI returns to sign-in.

## Auth

Better Auth has no official Swift SDK. Write the flow directly against its REST endpoints; don't add a community wrapper unless the user asks:

1. **Sign in with Apple.** Use `SignInWithAppleButton`. Generate a random nonce, set its SHA-256 on the request, and on success post the identity token and the raw nonce to Better Auth's social sign-in endpoint as `{ provider: "apple", idToken: { token, nonce } }`. Confirm the exact path and body against the current Better Auth docs.
2. **Keep the session.** The response carries a `set-auth-token` header (from the `bearer()` plugin). Store it in the Keychain, never in `UserDefaults`.

The auth endpoints aren't in the OpenAPI document, so call them with a small hand-written `URLSession` client.

Apple gives the user's name and email only on the first authorization. Send them to the server in that first request if the profile needs them.

Requirements from App Review that shape the first version:

- If the app offers any third-party sign-in, it must offer Sign in with Apple.
- If accounts can be created in the app, they must be deletable in the app. Add a delete-account route to the API and a button in settings now.

## Uploads and push

See `platform.md`: uploads go to R2 with a presigned URL from the API (a background `URLSession` upload task), and the app registers its APNs device token and environment with the API after sign-in.

## Structure

`App/` (`@main`, root navigation), `Features/` (one folder per screen group: a View and an `@Observable` model), `Services/` (API client setup, `AuthService`, Keychain `TokenStore`), `Resources/` (asset catalog).

- `@Observable` models on the main actor, `async`/`await` throughout, no Combine in new code.
- Networking goes through the generated client. Don't hand-write request types the generator already provides.
- Add a Swift Testing target with one test of the auth token storage, so the test scheme works from day one.
