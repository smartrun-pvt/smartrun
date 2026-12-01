# CLOUD_RUN_DEPLOY.md (Deployment & Infra Checklist)

## Host & Port Binding
- **Host**: `0.0.0.0`
- **Port**: Dynamically reads `process.env.PORT || 8080` (runs on `3000` in AI Studio dev environment, `8080` on Cloud Run).

## Multi-Stage Production Build
- **Dockerfile Install Strategy**: Copies `package.json package-lock.json* ./` and runs `npm ci --ignore-scripts` when `package-lock.json` is present or `npm install --no-audit --no-fund --ignore-scripts` when absent (and `--omit=dev` in the production `runner` stage).
- **Zero `postinstall` Overhead**: Android Capacitor patching (`scripts/patch-capacitor-android.mjs`) runs exclusively via `npm run patch:android`, `cap:sync`, `cap:build`, and Android Gradle `preBuild`—never during container or AI Studio `npm`/`bun` installs.
- **Production Bundle Hygiene**: `server.ts` lazy-loads `vite` via `await import("vite")` strictly inside `if (!isProduction)` so `node dist/server.cjs` boots cleanly in the `--omit=dev` Cloud Run image without `devDependencies`.
- **Runtime Data Hygiene**: `.gitignore` and `.dockerignore` exclude `data/*.json` (except `!data/fee-settings.json`), `public/assets/aistudio/`, and `**/downloaded-logs-*.json`. `Dockerfile` never requires runtime data files, and `server.ts` initializes missing runtime JSON stores (`[]`/`{}`) at startup via `ensureRuntimeDataFiles`.
- **Build Command**: `npm run build`
  - Runs `vite build` to compile the React SPA into `/dist`.
  - Runs `esbuild server.ts --bundle --platform=node --format=cjs --packages=external --outfile=dist/server.cjs`.
- **Start Command**: `npm start` -> `node dist/server.cjs`.

## Health Check
- `GET /healthz` -> Returns `200 OK` with JSON status.

## Environment Variables (`.env.example`)
```env
VITE_SUPABASE_URL=https://...supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=ey...
RAZORPAY_KEY_ID=rzp_live_...
RAZORPAY_KEY_SECRET=...
VITE_RAZORPAY_KEY_ID=rzp_live_...
GOOGLE_MAPS_API_KEY=...
VITE_GOOGLE_MAPS_API_KEY=...
RESEND_API_KEY=re_...
GEMINI_API_KEY=...
```

## Cache & Cross-Browser Rollout Consistency (Cloud Run + Cloudflare)
- **Single Active Revision**: Keep 100% Cloud Run traffic routed to the latest revision (no split traffic between older and newer revisions).
- **Strict No-Store Entrypoints**: `server.ts` serves `/`, `*.html`, `/sw.js`, `/version.json`, `/api/version`, and `/manifest.*` with `Cache-Control: no-cache, no-store, must-revalidate, max-age=0`, `CDN-Cache-Control: no-store`, and `Cloudflare-CDN-Cache-Control: no-store`. Only content-hashed `/assets/*` bundles and static media receive `immutable` 1-year caching.
- **Post-Deploy Cloudflare Step**: After deploying a new Cloud Run revision, purge Cloudflare cache once (specifically `/sw.js` if upgrading from an older revision that allowed `max-age=14400`).
- **Canonical Domain Redirect (Recommended in Cloudflare)**: Configure a Cloudflare Redirect Rule (`301`) from `https://smartrun.in/*` -> `https://www.smartrun.in/$1` so browsers do not split Service Workers, CacheStorage, or login state across apex vs `www`.

## Automated CI & Build Pipelines (GitHub Actions)
- **`.github/workflows/ci.yml`** (runs on every `push` / `pull_request` to `main`/`master` and manual dispatch):
  1. `pre-build-checks`: runs `scripts/ci-guardrails.mjs` (security, version consistency, hygiene, Android release flags), `npm run lint` (`tsc --noEmit`), and `npm test` (Vitest + Node test suites).
  2. `build-web-and-container` (`needs: pre-build-checks`): builds Vite + `dist/server.cjs`, smoke-tests `GET /healthz` on the compiled server, and validates `docker build --target runner`.
- **`.github/workflows/android-build.yml`** (runs on `v*` release tags or manual `workflow_dispatch`):
  1. `pre-build-checks`: gates every Android build on `npm run ci:check`.
  2. `build-android` (`needs: pre-build-checks`): sets up Node 22, Java 21, Android API 36, and **NDK Side-by-Side** (`ndk;27.2.12479018`), runs `npm run cap:build`, builds signed `.aab`/`.apk` with embedded Play Console debug symbols, uploads `.aab`, `native-debug-symbols.zip`, and R8 `mapping.txt` artifacts, and deletes temporary credentials in an `if: always()` step.
- **GitHub Repository Secrets (Settings → Secrets and variables → Actions)**:
  - `ANDROID_GOOGLE_SERVICES_JSON_BASE64`: Base64-encoded `android/app/google-services.json` (required for Android CI builds).
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`: Optional release signing secrets (when omitted, builds unsigned release artifacts safely).
  - Optional public build **Variables** (`vars.*`): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_RAZORPAY_KEY_ID`.



