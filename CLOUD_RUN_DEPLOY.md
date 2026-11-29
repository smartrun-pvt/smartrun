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


