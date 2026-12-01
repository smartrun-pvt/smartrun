# SECURITY_AND_HACK_LOG.md (Adversarial Red-Team Checklist)

## Threat 1: Welcome Email Flooding / Spool Exhaustion
- **Attack Vector**: An adversary repeatedly calls `/api/auth/send-welcome-email` or triggers repeated app-launch profile synchronizations to exhaust Resend API quota or send spam emails to existing users.
- **Defense**:
  1. Complete removal of email dispatch from profile synchronization endpoint `/api/user-profile`.
  2. Multi-tier database guard in `/api/auth/send-welcome-email`: queries Supabase `user_profiles` and Firebase Firestore. If an account was created more than 5 minutes ago or is already recorded as welcomed in the cloud database, the request is permanently short-circuited with `alreadySent: true`.
  3. Client-side durable storage flags in Capacitor Preferences and localStorage prevent duplicate triggers.

## Threat 2: Credential & Token Resurfacing from Local Storage / IndexedDB
- **Attack Vector**: An attacker gains access to a shared computer or mobile device after a user clicks "Sign Out". The attacker inspects IndexedDB or cached storage to retrieve stale Supabase/Firebase session tokens and impersonate the user.
- **Defense**:
  1. `purgeAllUserCacheAndStorage()` systematically nukes all `localStorage`, `sessionStorage`, all Cache Storage API containers, all IndexedDB databases via `window.indexedDB.databases()`, cookies, and Capacitor Native Preferences.
  2. Cloud Run server terminates the session via `/api/auth/logout`.
  3. UI state is flushed synchronously with `flushSync` and navigated immediately to `/login`.

## Threat 3: R8 Missing Class Halts & Android Build Vulnerabilities
- **Attack Vector**: Building production release APKs with minification enabled crashes due to missing ProGuard rules in third-party plugins.
- **Defense**:
  1. Added `missing_rules.txt` in `android/app/` and root `android/`.
  2. Configured universal `-dontwarn **` and `-ignorewarnings` in `android/app/proguard-rules.pro`.

## Threat 4: Static Test OTP Backdoor & Account Takeover
- **Attack Vector**: An attacker submits any victim's mobile number or admin number (`8777400280`) with `123456` or `582914`, completely bypassing OTP verification and gaining full account and admin control.
- **Defense**:
  1. Removed all static bypass codes in `src/services/firebaseAuthService.ts` and `server.ts`.
  2. In non-production testing, test codes are strictly restricted to an explicit dummy virtual sandbox number (`9999900000`). All real customer phone numbers and the admin number strictly require genuine cryptographic HMAC verification tokens or Firebase Phone Auth.

## Threat 5: Unthrottled Credential Stuffing & Brute-Force Password Guessing
- **Attack Vector**: An attacker scripts automated bot requests against `/api/auth/login` guessing passwords across stolen email/phone dictionaries at high speed.
- **Defense**:
  1. Attached dedicated `loginRateLimiter` (max 15 requests / 15 minutes per IP).
  2. Implemented `failedLoginTracker` with automated account lockout: 5 consecutive failed attempts on an account locks it for 15 minutes.
  3. Injected 300–500ms artificial timing jitter on failed password evaluations to neutralize side-channel timing analysis.

## Threat 6: PII Scraping via Unauthenticated Account Resolution
- **Attack Vector**: An unauthenticated scraper calls `/api/auth/resolve-google-user` with victim email addresses to harvest real names, unmasked phone numbers, and wallet/refund balances.
- **Defense**:
  1. Attached `accountLookupLimiter` (max 25 requests / 10 minutes per IP).
  2. For unauthenticated queries, the server masks phone numbers (`+91 ******3210`) and strips all financial balances and order address history.

## Threat 7: Plaintext Password Exposure on Phone Session Provisioning
- **Attack Vector**: Probing `/api/auth/phone-login-session` returned the internal formulaic password in the response body.
- **Defense**:
  1. Stripped `password` from the JSON response of `/api/auth/phone-login-session`.
  2. Added `phoneResolveLimiter` to the endpoint.

## Threat 8: XSS and XML Entity Injection via Product Titles & Descriptions
- **Attack Vector**: An attacker injecting special characters (`<script>`, quotes, or `&`) into product names or descriptions in the database causes unescaped script execution during SSR micro-prerendering or XML corruption in `/sitemap.xml`.
- **Defense**:
  1. Built strict sanitization helpers `escapeHtml` and `escapeXml` in `src/utils/seoHelper.ts`.
  2. All titles, meta tags, and OpenGraph contents undergo full character entity substitution (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#039;`).
  3. JSON-LD scripts are serialized with standard `JSON.stringify`, preventing breakout attacks before client hydration.
  4. Unit tested against malicious payloads in `src/utils/seoHelper.test.ts`.

## Threat 9: SSR Route Spoofing & Disallowed Route Exposure
- **Attack Vector**: Malicious crawlers or scrapers target private user endpoints (`/delete`, `/account-deletion`, `/personal-info`, `/auth`) or inject wildcard paths into SSR rendering to trigger memory exhaustion or expose unauthenticated interfaces in search indexes.
- **Defense**:
  1. `public/robots.txt` explicitly disallows `/delete`, `/account-deletion`, `/personal-info`, and `/auth` for both prioritized search crawlers (Googlebot, Bingbot, Applebot, AhrefsBot) and generic user-agents.
  2. `public/sitemap.xml` and dynamic sitemap generators strictly purge disallowed and private authentication routes.
  3. Server SSR prerender matchers operate on a strict whitelist of public routes (`/`, `/electrical`, `/construction`, `/technicians`, `/technicians/:id`, `/electrical/product/:id`, `/construction/product/:id`, `/about`, `/faqs`, `/how-to-use`, `/terms`, `/privacy`, `/sitemap`, `/shipping`, `/return`, `/refund-policy`).
  4. Non-matching or private routes bypass SSR metadata injection and fall through to standard index.html.

## Threat 10: Structured Data Spam, Fabricated AggregateRatings & Google Manual Actions
- **Attack Vector**: An adversary or naive implementation injects synthetic 5-star ratings or fabricated reviews into Schema.org JSON-LD without actual user reviews on the page. Google's Search Quality algorithms detect the discrepancy between rendered DOM content and structured data, issuing a Structured Data Manual Action penalty that de-indexes all Rich Results for the domain.
- **Defense**:
  1. Zero hardcoded fake rating fallbacks: `aggregateRating` is conditionally generated strictly when real numerical review data exists (`product.rating > 0 && product.reviewsCount > 0`). If unrated, the node is completely omitted.
  2. Genuine customer reviews (`review` array) are only embedded when real database review entries are present.
  3. Single authoritative JSON-LD instance: `#server-prerender-schema` is wiped on client mount, eliminating conflicting duplicate entity declarations across SSR and CSR.

## Threat 11: Hidden Text, Keyword Stuffing & Spam Penalties
- **Attack Vector**: A naive SEO attempt hides dense keyword lists via CSS (`display: none`, `opacity: 0`, offscreen margins) to game search algorithms, violating Google Search Essentials spam policies and resulting in a site-wide manual penalty.
- **Defense**:
  1. All brand identity statements, product categories, and Kolkata delivery localities are rendered in 100% visible, accessible semantic HTML (`<h1>`, `<h2>`, `<p>`, `<Link>`) inside a clean, styled Brand Authority section.
  2. All company claims match authentic business operations: Kasba Central Depot (PIN 700107), genuine OEM brands (Polycab, RR Kabel, Schneider Electric, UltraTech), and verified West Bengal licensing board credentials.
  3. Zero hidden text or deceptive anchor text across all pages.

## Threat 12: Global Cleartext MITM & Android 12+ App Link Verification Hijack
- **Attack Vector**: 1) Setting `android:usesCleartextTraffic="true"` globally in `AndroidManifest.xml` permits unencrypted HTTP requests in production WebView/network layers, exposing session/payment flows on hostile public Wi-Fi; 2) Mixing legacy unverified domains (`girirajpower.in`) into the same `<intent-filter android:autoVerify="true">` as `smartrun.in` causes Android 12+ Digital Asset Links verification to fail for the entire filter, allowing malicious apps or browsers to intercept `https://www.smartrun.in` links.
- **Defense**:
  1. Created `android/app/src/main/res/xml/network_security_config.xml` enforcing `cleartextTrafficPermitted="false"` globally while allowing localhost/emulator dev hosts (`localhost`, `127.0.0.1`, `10.0.2.2`). Set `cleartext: false` in Capacitor configs.
  2. Isolated `smartrun.in` and `www.smartrun.in` in their own `<intent-filter android:autoVerify="true">` block and separated legacy `girirajpower.in` hosts into a non-`autoVerify` filter.
  3. Added lifecycle guards (`isFinishing() || isDestroyed()`) around `MainActivity.java` `webView.post()` UI evaluation to prevent async crashes.

## Threat 13: SSR Body Shell & JSON-LD Script Tag Breakout XSS
- **Attack Vector**: Injecting `</script><script>alert(1)</script>` or HTML event handlers (`<img onerror=...>`) into dynamic catalog product names, brands, descriptions, or technician profiles breaks out of the SSR `<script id="server-prerender-schema">` or `<main id="ssr-seo-shell">` container during server-side rendering.
- **Defense**:
  1. `injectSeoMetadata` serializes JSON-LD via `JSON.stringify(...).replace(/</g, '\\u003c')`, neutralizing closing `</script>` sequences inside JSON blocks.
  2. `renderSsrBodyShell` passes all product, brand, category, description, and technician fields through `escapeHtml()` before interpolating inside `<main id="ssr-seo-shell">`.
  3. Automated regression check in `src/utils/seoHelper.test.ts` fuzzes `</script><script>alert(1)</script>` payloads.

## Threat 14: AI Retrieval Bot Over-Access to Authenticated / Cart / Payment Endpoints
- **Attack Vector**: Permitting `OAI-SearchBot`, `GPTBot`, `PerplexityBot`, or `ClaudeBot` to index private user routes (`/cart`, `/orders`, `/profile`, `/live-order`, `/api/auth/*`, `/api/orders/*`) could expose user session entrypoints or pollute AI citations with login-wall artifacts.
- **Defense**:
  1. `public/robots.txt` explicitly scopes `Allow:` rules to public storefront, GEO hub, and feed routes (`/electrical`, `/construction`, `/technicians`, `/app`, `/delivery-areas`, `/contact`, `/about`, `/faqs`, `/llms.txt`) while enforcing `Disallow:` on `/login`, `/cart`, `/profile`, `/orders`, `/live-order`, `/personal-info`, `/delete`, `/account-deletion`, and `/api/auth/`, `/api/orders/`, `/api/user-profile` across every AI and search user-agent block.
  2. SSR micro-prerender whitelists exclusively public crawlable routes in `server.ts`.

## Threat 15: WebMCP Untrusted Argument Injection, Prototype/Path Traversal & SSR Mutation
- **Attack Vector**: An AI agent or malicious page script calls WebMCP `search_smartrun_products` or `get_smartrun_product_details` with unbounded `limit` (`100000`), path traversal `productId` (`../../etc/passwd` or `?admin=true`), oversized query strings, hanging network fetches, or write actions (checkout/cart tampering).
- **Defense**:
  1. All 4 registered WebMCP tools (`src/utils/webMcp.ts`) are strictly read-only (`annotations: { readOnlyHint: true }`) — no cart mutation, order creation, or auth state access is exposed.
  2. `get_smartrun_product_details` rejects empty IDs or characters matching `[/?#]`; `search_smartrun_products` clamps `limit` strictly to `[1, 25]` and query strings to `120` chars; `check_kolkata_pincode_delivery` validates exact 6-digit regex `^\d{6}$`.
  3. All network calls in `webMcp.ts` enforce `AbortController` 5s timeouts and idempotent WeakSet guard (`registeredToolsSet`) preventing double registration.

## Threat 16: Cache Poisoning & Unauthenticated Catalog Write Abuse
- **Attack Vector**: 1) A CDN caches a `text/markdown` response under an HTML URL without `Vary: Accept`, serving raw Markdown to human browsers; 2) Unauthenticated page loads invoke `POST /rest/v1/products?on_conflict=id` triggering RLS `400` errors; 3) Failed or empty responses get poisoned into `productFetchCache` for `30s`.
- **Defense**:
  1. Both dev and prod SSR handlers in `server.ts` emit `Vary: Accept` alongside `Link:` discovery headers before returning `text/markdown` or `text/html`.
  2. Removed anonymous client-side `updateOrMigrateDaldaPipeInSupabase` startup/fetch calls from `supabaseService.ts`.
  3. `createInFlightCachedLoader` only caches results passing `isValidResult` (non-empty arrays) and clears in-flight promises cleanly in `finally` on rejection.

## Threat 17: Google Merchant Center Feed XML Injection, `data:` Image URI Policy Disapproval & Price/Variant Mismatch
- **Attack Vector**: 1) Malicious HTML/control characters (`\x00-\x1F`, `<script>`, `]]>`, `&`) inside Supabase product titles, specs, or descriptions corrupt XML structure or cause GMC feed parse rejections; 2) Base64 `data:image/...` or `javascript:` URLs in product `image_urls` trigger immediate Google Merchant policy suspension; 3) Stale hardcoded `49.00 INR` shipping or mismatched base/variant price between GMC `<g:link>?color=...` and rendered `<title>`/JSON-LD/`product:price:amount` causes Google Automatic Item Updates disapproval.
- **Defense**:
  1. `normalizeAbsoluteHttpsUrl` strips `data:`, `blob:`, and `javascript:` URIs, resolves relative paths to `https://www.smartrun.in/...`, and rejects malformed URLs; `stripHtmlAndControlChars` + `escapeXml` sanitize all titles, specs, and descriptions.
  2. Products missing valid IDs or having `price <= 0` are dropped cleanly; item IDs are deduplicated (`seenItemIds`).
  3. `server.ts` passes `?color=` and live `getServerFeePolicy()` rates into SSR `normalizeProductForSeo` and `generateGoogleMerchantFeed`, while `ProductDetailPage.tsx` reads `useSearchParams().get('color')` on mount so CSR JSON-LD, OpenGraph `product:*` tags, and visual UI match the Merchant feed 1:1.

## Threat 18: SMS Pumping, Dual-Gateway Token Confusion & Rate-Limit Retry Storms
- **Attack Vector**: 1) An adversary spams a secondary SMS gateway (`/api/auth/send-phone-otp`) or replays/forges custom HMAC OTP tokens (`/api/auth/verify-phone-otp`) to drain SMS wallet balance or bypass Firebase Phone Auth; 2) Rapid Resend clicks or automatic retries after `auth/too-many-requests` / `auth/quota-exceeded` trigger Firebase account-level SMS lockouts.
- **Defense**:
  1. Completely removed Fast2SMS endpoints (`POST /api/auth/send-phone-otp`, `POST /api/auth/verify-phone-otp`), in-memory OTP stores, and `FAST2SMS_API_KEY` usage from `server.ts` and client services. `POST /api/auth/phone-login-session` strictly requires a valid Firebase Phone Auth ID token verified via `verifyFirebasePhoneIdToken`.
  2. Raised `OTP_RESEND_COOLDOWN_SECONDS` to `60` seconds with a live countdown on the Resend button; Resend always stays on the same Firebase path (fresh reCAPTCHA slot on web, direct native `signInWithPhoneNumber` on APK) with zero provider alternation.
  3. On `auth/too-many-requests` or `auth/quota-exceeded`, both client service and `LoginPage` immediately short-circuit (zero auto-retry, zero visible reCAPTCHA escalation), display `"Too many attempts. Please wait 15-30 minutes and try again, or sign in with Google."`, and enforce a 60s Resend cooldown.

## Threat 19: Malformed POST Error Amplification, Security-Header Bypass & Deep-Nesting Stack Overflow
- **Attack Vector**: 1) Automated scanners (`TsunamiSecurityScanner`) or attackers send malformed JSON, invalid charsets, bad `Content-Encoding`, or corrupt gzip bodies to arbitrary routes, triggering `express.json()` errors that bypassed post-parser security headers (leaking `X-Powered-By: Express`) and triggered HTTP 500 error-log floods; 2) Deeply nested JSON objects (`10,000+` levels) could exhaust the Node.js call stack inside recursive prototype-pollution sanitization.
- **Defense**:
  1. Disabled `X-Powered-By` globally via `app.disable("x-powered-by")` and placed HTTP security hardening headers and URL/bot firewall middleware BEFORE `express.json()` and `express.urlencoded()`.
  2. Added `classifyExpressError` (`src/utils/httpErrorHelper.ts`) so client body-parser, decompression (`Z_DATA_ERROR`), charset, size-limit, and URI errors return clean 4xx status codes (`400`/`404`/`413`/`415`) without triggering false-positive HTTP 500 server error logs.
  3. Replaced recursive `sanitizeObject` with iterative, depth- and node-capped `sanitizePrototypePollution` (`WeakSet` cycle guard) to prevent stack-overflow DoS.

## Threat 20: Container Build Supply-Chain Lifecycle Script Execution & Production `devDependencies` Exposure
- **Attack Vector**: 1) Running `npm install` without `--ignore-scripts` in container builds executes third-party lifecycle hooks and breaks when host-only scripts (`scripts/patch-capacitor-android.mjs`) are not yet present in the layer; 2) Requiring `devDependencies` (`vite`) at module load time in `server.ts` forces production images to install dev toolchains or crash on startup in `--omit=dev` Cloud Run containers.
- **Defense**:
  1. Both `Dockerfile` stages install dependencies with `--ignore-scripts` and gracefully support builds with or without `package-lock.json` (`COPY package.json package-lock.json* ./`).
  2. Removed the `postinstall` hook from `package.json` entirely (keeping Android patching scoped to `patch:android`, `cap:sync`, `cap:build`, and Android Gradle `preBuild`) so container and `bun`/`npm` installs run with zero lifecycle script execution or `stderr` output.
  3. Lazy-loaded `vite` via `await import("vite")` strictly inside `if (!isProduction)` in `server.ts` so the production Cloud Run container runs cleanly with `--omit=dev`.

## Threat 21: Audit Log Tampering, Secret/PII Leakage in Logs, Cursor Filter Injection & Alert Flooding
- **Attack Vector**: 1) Compromised anon/authenticated client attempts to read, modify, or erase `audit_logs` rows to cover tracks; 2) Audit payloads accidentally persist raw OTPs, passwords, JWTs, `firebaseIdToken`, Razorpay signatures, UPI/card fields, or full customer phone numbers/emails; 3) Crafted `cursor` parameter on `GET /api/admin/audit-logs` attempts PostgREST `.or()` filter injection; 4) Failed DB inserts or circular objects inside audit calls throw exceptions that crash checkout or auth flows; 5) Brute-force spikes flood admin inbox with alert emails.
- **Defense**:
  1. `supabase/migrations/20261128_audit_logs.sql` enables RLS with **zero policies**, revokes all privileges from `anon` and `authenticated`, and enforces `BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE` immutability triggers that always raise an exception.
  2. `src/utils/auditLogHelper.ts` strips secret keys (`otp`, `password`, `token`, `access_token`, `refresh_token`, `secret`, `signature`, `authorization`, `card`, `cvv`, `upi`, `firebaseIdToken`, etc.), masks phones to the last 2 digits, masks emails to the first 2 characters, and redacts Bearer/JWT patterns inside free-text strings.
  3. `createAuditLogger` runs fire-and-forget inside nested `try/catch` + `.catch(() => {})` guards so DB failures, circular references, or throwing getters can never throw or block any request.
  4. `decodeAuditCursor` strictly validates `id` against a UUID regex and normalizes `created_at` via `toISOString()` before building the `.or()` keyset filter; `AdminAuditLogsPage` keeps the Admin API Key strictly in React state (never `localStorage`/`sessionStorage`) and renders JSON via JSX text nodes.
  5. `AuditAlertTracker` enforces sliding windows (5+ failed logins/IP/10min, 3+ refunds/1hr, any webhook signature failure) with a strict 30-minute cooldown per alert type and HTML-escaped Resend alert emails.

## Threat 22: Public Exposure of Runtime Tables, Ephemeral Container Data Loss & Stale Legacy File Overwrite
- **Attack Vector**: 1) Storing `welcomed_users`, `order_reviews`, `rider_assignments`, and `delivered_emails_sent` on local container disk loses reviews, rider records, and email deduplication flags on every Cloud Run deploy or scale-out, allowing duplicate welcome/delivery emails; 2) Leaving Supabase RLS disabled or adding permissive `anon`/`authenticated` policies exposes customer emails, rider phone numbers, and reviews to direct PostgREST scraping; 3) Re-importing an old `data/*.json` file on restart without `ignoreDuplicates` could clobber newer records written directly to Supabase; 4) Out-of-range rider ratings (`> 9.99`) overflow `NUMERIC(3, 2)`.
- **Defense**:
  1. `supabase/migrations/20261128_runtime_data_tables.sql` creates all 4 tables with `ENABLE ROW LEVEL SECURITY`, **zero public policies**, and explicit `REVOKE ALL ... FROM anon, authenticated`.
  2. `src/utils/supabaseRuntimeStore.ts` strictly gates all Supabase queries behind `hasServiceRoleKey()` (falling back safely to in-memory maps in local dev without service-role credentials) and clamps rider ratings to `[0, 5]`.
  3. `importLegacyRuntimeFilesOnce()` is single-flight idempotent, uses chunked upserts with `ignoreDuplicates: true` so stale disk files never overwrite newer Supabase rows, and catches DB rejections into `report.errors` so startup never crashes.

## Threat 23: Delivery Partner PII Over-Fetching, Client Stock Overselling & Split Cancel/Refund Paths
- **Attack Vector**: 1) Querying `delivery_partners` with `select('*').limit(50)` exposed sensitive partner columns (`email`, `current_lat`, `current_lng`, `status`) or failed under hardened customer-scoped RLS; 2) Calling `decrement_stock` from the client after saving an order allowed overselling whenever the browser/app closed mid-checkout; 3) Duplicated cancel + refund logic across `LiveOrderPage`, `OrderHistoryView`, and `supabaseService` risked inconsistent `mark_refund_manual_processing` fallbacks, double RPC calls, and missing audit trails for refund start/failure; 4) Hardcoded sample rider values misled customers when no real delivery partner was assigned.
- **Defense**:
  1. `src/utils/deliveryPartnerPolicy.ts` locks client `delivery_partners` queries to `id, name, full_name, phone, phone_number, vehicle_number, vehicle_type, rating, avatar_url` for only the customer's own assigned partner IDs; removed the `.limit(50)` prefetch, and live rider GPS comes exclusively from `GET /api/orders/:orderId/rider-location`.
  2. Removed the client `decrement_stock` RPC; `src/utils/serverStockHelper.ts` verifies live inventory before Razorpay order creation (`POST /api/razorpay/create-order`) and before inserting an order (`POST /api/order`), then decrements stock server-side with the service-role client using `(order_id, product_id)` idempotency and full rollback (restoring stock and deleting partial `order_items`/`orders` rows) on concurrent stock exhaustion.
  3. Unified customer cancellation + Razorpay refund + `mark_refund_manual_processing` fallback into `src/services/orderCancelService.ts` and added `writeAuditLog` coverage in `POST /api/razorpay/refund` for refund start (`payment.refund_start`), success, and all failure paths.
  4. Removed all hardcoded sample rider defaults (`WB 02 AR 4491`, `Debabrata Das`, `4.9`, `168`) from server and client; `RiderDetailsCard` returns `null` when no partner is assigned.

## Threat 24: Cross-Device Passkey Exposure, Stale JWT Resurrection & Cross-Account Rename/Delete IDOR
- **Attack Vector**: 1) A dedicated `public.user_passkeys` table without strict RLS could expose WebAuthn public keys, credential IDs, emails, and phones to `anon`/`authenticated` PostgREST queries; 2) Client-supplied `userId` / email / phone params could attempt IDOR to list, rename, or delete another user's passkeys; 3) Stale Supabase JWT `user_metadata.passkeys` or stale Cloud Run container disk caches could resurrect deleted passkeys or silently revert custom passkey renames.
- **Defense**:
  1. `supabase/migrations/20261129_user_passkeys.sql` enables RLS with **zero public policies** and executes `REVOKE ALL ON public.user_passkeys FROM anon, authenticated`, restricting access exclusively to the backend service-role client.
  2. `resolveAuthenticatedPasskeyActor` derives `allowedUserIds`, `verifiedEmails`, and `verifiedPhones` strictly from verified Bearer tokens, signed server session cookies, and server-side profile records (never from untrusted query/body params), and `filterPasskeysForOwner` + route ownership checks reject cross-account rename/delete attempts with `403`.
  3. `mergeAuthoritativePasskeySources` and `updatedAt` timestamp comparison make cloud stores authoritative over stale JWT claims and container disk caches, while `DELETE /api/auth/passkey/:id` purges the credential across Supabase `user_passkeys`, Firestore, Supabase Auth metadata, and local cache.

## Threat 25: Android `SMS_RETRIEVED_ACTION` Broadcast Collision & Main-Thread Login Crash DoS
- **Attack Vector**: Calling `SmsRetriever.getClient(this).startSmsUserConsent(null)` concurrently with Firebase Phone Auth (`PhoneAuthProvider.verifyPhoneNumber`) causes Google Play Services to deliver `com.google.android.gms.auth.api.phone.SMS_RETRIEVED` with `Status=SUCCESS` and `EXTRA_SMS_MESSAGE=null` into Firebase Auth's internal `SmsBroadcastReceiver`, triggering an uncaught `NullPointerException` in `java.util.regex.Matcher.reset(null)` on the Android main thread that terminates the app immediately upon SMS arrival. Additionally, uploaded diagnostic media inside `public/assets/aistudio/` could leak sensitive customer/device data if left in the workspace or synced into `dist/` / Android assets.
- **Defense**:
  1. Disabled `SmsRetriever.startSmsUserConsent(null)` and `SMS_RETRIEVED_ACTION` receiver registration in `MainActivity.java` (`SmartRunOtpBridge.isSupported()` returns `false`, `startListening()` only unregisters) so even stale WebView bundles cannot trigger the broadcast collision.
  2. Hardened `shouldArmNativeSmsConsent(...)` in `src/utils/firebaseAuthDomain.ts` to strictly return `false` for Firebase Phone Auth (`provider !== 'custom_sms'`), relying exclusively on Firebase's native Play Services SMS Auto-Retrieval (`phoneVerificationCompleted`) and OS `one-time-code` autofill.
  3. Purged all uploaded diagnostic video files from `public/assets/aistudio/` before `vite build` and `cap sync` so zero personal media ever enters `dist/` or `android/app/src/main/assets/public/`.





