/**
 * Pure cache-consistency and cross-browser rollout helpers shared between
 * Express (Cloud Run + Cloudflare CDN headers) and client version-sync hooks.
 */

export const NO_STORE_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  Pragma: 'no-cache',
  Expires: '0'
};

const NO_CACHE_BASENAMES = new Set([
  'index.html',
  'sw.js',
  'version.json',
  'manifest.json',
  'manifest.webmanifest',
  'robots.txt',
  'sitemap.xml',
  'llms.txt'
]);

/**
 * Returns true for entry documents, service workers, and version/manifest files
 * that must NEVER be cached by browsers or Cloudflare edge nodes so every
 * browser converges on the newest Cloud Run revision immediately.
 */
export function isNoCacheStaticAsset(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (normalized.endsWith('.html')) return true;
  const base = normalized.split('/').pop() || '';
  return NO_CACHE_BASENAMES.has(base);
}

/**
 * Returns true only for immutable static files safe for 1-year browser/CDN caching:
 * Vite content-hashed `/assets/*` bundles, fonts, and static images (never sw.js/HTML/version.json).
 */
export function isHashedImmutableAsset(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  if (isNoCacheStaticAsset(filePath)) return false;
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/assets/')) {
    return /\.(js|css|woff2?|png|jpe?g|gif|svg|webp|ico|avif)$/i.test(normalized);
  }
  return /\.(woff2?|png|jpe?g|gif|svg|webp|ico|avif)$/i.test(normalized);
}

export interface AutoReloadDecisionInput {
  clientBuildId: string | null | undefined;
  serverBuildId: string | null | undefined;
  isDev: boolean;
  isNativeApp: boolean;
  hostname: string;
  pathname: string;
  hasActiveInputFocus: boolean;
  lastReloadedBuildId: string | null | undefined;
}

/**
 * Determines whether a web browser tab running an older Cloud Run build should
 * perform a single, loop-protected refresh to converge onto `serverBuildId`.
 */
export function shouldAutoReloadForNewBuild(input: AutoReloadDecisionInput): boolean {
  if (input.isDev || input.isNativeApp) return false;

  const clientId = (input.clientBuildId || '').trim();
  const serverId = (input.serverBuildId || '').trim();
  if (!clientId || !serverId || clientId === serverId) return false;

  // Never reload twice for the same target buildId
  if ((input.lastReloadedBuildId || '').trim() === serverId) return false;

  // Never auto-reload in dev/preview hostnames (where dev buildId is intentionally static)
  const host = (input.hostname || '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.includes('ais-dev') ||
    host.includes('ais-pre') ||
    host.includes('webcontainer')
  ) {
    return false;
  }

  // Never interrupt active checkout, live order tracking, or form typing
  if (input.hasActiveInputFocus) return false;
  const path = (input.pathname || '').toLowerCase();
  if (path.startsWith('/cart') || path.startsWith('/orders') || path.startsWith('/login')) {
    return false;
  }

  return true;
}
