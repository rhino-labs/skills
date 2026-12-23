# Launch checklist

Marketing: `<domain>` · Web app: `app.<domain>` · API: `api.<domain>` · MCP: `mcp.<domain>` · Bundle ID: `<bundle-id>`

Tick items as they are verified in production, not when the code is written. A partly done item stays unticked, with what is missing in brackets.

## Marketing site

### Found and shared correctly

- [ ] Favicon set: `favicon.ico`, SVG, 180px `apple-touch-icon`, 192 and 512 PNGs, `site.webmanifest`
- [ ] Every page has a unique `<title>` and meta description
- [ ] Canonical URL on every page, absolute, on the one chosen host
- [ ] OG image (1200×630) with `og:image:alt`, plus `og:title`, `og:description`, `og:url`, and `twitter:card` = `summary_large_image`
- [ ] Link previews checked in iMessage, Slack, X and LinkedIn (each caches, so check after the final image is live)
- [ ] `sitemap-index.xml` lists every public page and nothing private
- [ ] `robots.txt` allows crawling and points at the sitemap by its real file name; no leftover `noindex` from staging
- [ ] Structured data on the home page (`Organization`, and `SoftwareApplication` for the app)
- [ ] `llms.txt` describing the product and linking the docs and MCP server
- [ ] Search Console and Bing Webmaster Tools verified, sitemap submitted
- [ ] If the site publishes regularly: IndexNow wired up (`/<key>.txt` live and post-deploy ping to `https://api.indexnow.org/indexnow` returning 200, or Cloudflare Crawler Hints on with `noindex` on private subdomains)

### Pages

- [ ] Privacy policy
- [ ] Terms of service
- [ ] Support or contact page (App Store Connect needs the URL)
- [ ] 404 page, and it returns status 404
- [ ] Account deletion instructions reachable from the web

### Domain and delivery

- [ ] Custom domain on the Worker, and plain HTTP redirects (Always Use HTTPS on for the zone)
- [ ] "Sign in" and "Open app" links go to the web app host
- [ ] `www` resolves and redirects to the apex (or the reverse) with a 301, and old or alternate domains redirect too
- [ ] Security headers: HSTS, `X-Content-Type-Options`, `Referrer-Policy`, a Content Security Policy
- [ ] Every page is static HTML and cached; fonts are subset and preloaded
- [ ] Production build used the production `SITE_URL` and `APP_URL` (check a canonical tag and the sign-in link)
- [ ] Lighthouse run on a phone profile: performance, accessibility, SEO
- [ ] Checked on a real iPhone in Safari, in light and dark mode
- [ ] Analytics installed, and a cookie banner only if the analytics needs one

### If there is an iOS app

- [ ] Smart App Banner meta tag (`apple-itunes-app`) once the app has an App Store ID
- [ ] App Store badge and link on the home page

## Web app

- [ ] Custom domain (`app.<domain>`) on the Worker, HTTPS forced
- [ ] Not indexed: `X-Robots-Tag: noindex` on every response and a `robots.txt` that disallows everything
- [ ] Not in the marketing sitemap
- [ ] Its own favicon set and `<title>`s, so tabs and bookmarks look right
- [ ] Sign-in, sign-out and session expiry work in production, including server-rendered pages after a hard reload
- [ ] The session cookie is `Secure`, `HttpOnly`, and scoped to the production domain
- [ ] Signed-out visitors to a deep link land back on that page after signing in
- [ ] Security headers, with a Content Security Policy that allows the API host
- [ ] 404 and error pages
- [ ] If there is an iOS app: `/.well-known/apple-app-site-association` served as JSON, no redirect, with the right team ID and bundle ID

## API and backend

- [ ] Production D1 created, all migrations applied with `--remote`
- [ ] Every secret set to a real value, none left empty; nothing secret in config or committed
- [ ] The auth base URL, the cookie domain, trusted origins and every `*_URL` value are the production ones
- [ ] Development-only sign-in and dynamic client registration are off in production
- [ ] CORS allows only the web app's production origin
- [ ] Rate limits on auth routes and expensive routes
- [ ] Bot protection (Turnstile) on public forms and sign-up
- [ ] Workers observability on; an alert for error-rate spikes
- [ ] Error tracking wired for the API, site and app
- [ ] D1 restore tested once with Time Travel
- [ ] Auth email works from the real domain: SPF, DKIM and DMARC pass, and the message lands in the inbox
- [ ] Each sign-in provider has production credentials and the redirect URI `https://api.<domain>/api/auth/callback/<provider>` (Sign in with Claude admits only test users until the app passes review)
- [ ] `/openapi.json` is correct, and either public on purpose or blocked
- [ ] A status or uptime check on `/health`

## Background work, uploads, push

- [ ] Production queues, dead-letter queues and workflows exist, with production names
- [ ] An alert on dead-letter queue depth
- [ ] Every queue handler is safe to run twice
- [ ] Cron triggers registered in production, with times checked in UTC
- [ ] Production R2 bucket created, private, with CORS limited to the web app origin
- [ ] R2 API token is scoped to that bucket only
- [ ] Upload type allowlist and size limit enforced on confirm; an oversized upload is rejected and deleted
- [ ] A user can't fetch another user's file
- [ ] Abandoned uploads are cleaned up, and a deleted account's files are removed
- [ ] APNs key, key ID and team ID set as production secrets
- [ ] A push from the production Worker reaches a TestFlight build on a real device
- [ ] Dead device tokens are removed on `410`
- [ ] Tokens are removed on sign-out

## AI features

- [ ] Every model call goes through the production AI Gateway; no provider is called directly
- [ ] Provider keys are stored in the gateway, not in Worker secrets or code
- [ ] Billing source confirmed (own provider keys or unified billing), and "Require provider credentials" set to match
- [ ] Spend limit on the gateway, and a per-user limit
- [ ] Per-user rate limit in the API, with a clear message when it is hit
- [ ] A fallback model on a second provider, tested by forcing the first to fail
- [ ] Log payload setting matches the privacy policy; prompts with personal data aren't stored unless disclosed
- [ ] Caching is off for anything user-specific
- [ ] Privacy policy names the model providers that receive user content
- [ ] A way to report generated content in the iOS app

## MCP server

- [ ] Deployed at a stable URL (for example `mcp.<domain>`)
- [ ] OAuth works from a cold client: both metadata documents, the 401 challenge, Client ID Metadata Document registration, sign-in, consent, token
- [ ] Tested in each target client (Claude, ChatGPT, Cursor, the MCP Inspector), with each widget rendered in a real host
- [ ] Every tool has a clear description and honest read-only and destructive annotations
- [ ] UI tools also return useful text for clients without UI support
- [ ] If Code Mode is on: `search` and `execute` work in a real client, sensitive routes are unreachable through it, and the sandbox has no network access
- [ ] `skills/list` returns the bundled skill, and its instructions match the current tools
- [ ] Listed in the official MCP Registry (`server.json`) and any client directories that matter
- [ ] Setup instructions on the marketing site
- [ ] If the repo is public: license, README, no secrets or internal hostnames anywhere in history

## iOS app

- [ ] App icon (1024px, no alpha) and accent color
- [ ] Launch screen
- [ ] Release build points at the production API
- [ ] Sign in with Apple works on a real device against production
- [ ] Account deletion works in the app
- [ ] Privacy manifest (`PrivacyInfo.xcprivacy`) and required-reason API declarations
- [ ] Usage description strings for every permission the app requests
- [ ] Export compliance answered (`ITSAppUsesNonExemptEncryption`)
- [ ] Dynamic Type, VoiceOver labels and dark mode checked on the main screens
- [ ] Offline and slow-network states handled on the main screens
- [ ] App Store Connect record: name, subtitle, description, keywords, category, age rating
- [ ] Screenshots for the required device sizes
- [ ] App Privacy answers match what the app and its SDKs collect
- [ ] Privacy policy URL and support URL filled in
- [ ] A demo account and notes for App Review
- [ ] A TestFlight round with people outside the team
- [ ] Pricing, availability and release method (manual or automatic) chosen
- [ ] In-app purchases or subscriptions created, attached to the version, and tested in sandbox

## Launch day

- [ ] `AGENTS.md` matches the repo: commands work, layout and rules are current
- [ ] One full pass as a new user: site → web app or download → sign up → first useful action → MCP connect
- [ ] The same pass with a second account, to confirm users can't see each other's data
- [ ] Rollback known for each piece (`wrangler rollback`, the `cf` equivalent, phased release pause)
- [ ] Someone is watching logs and the support inbox for the first day
