/**
 * Pure SEO Routing, Host Canonicalization, Staging NoIndex & Soft-404 Classification Policy.
 * Decoupled from Express/React so every invariant can be deterministically unit-tested.
 */

export const CANONICAL_ORIGIN = 'https://www.smartrun.in';

export const CANONICAL_ALIAS_REDIRECTS: Record<string, string> = {
  '/about-us': '/about',
  '/faq': '/faqs',
  '/guide': '/how-to-use',
  '/shipping-policy': '/shipping',
  '/shipping-and-return-policy': '/shipping',
  '/return-policy': '/return',
  '/returns': '/return',
  '/refund': '/refund-policy',
  '/refunds': '/refund-policy',
  '/privacy-policy': '/privacy',
  '/terms-of-service': '/terms',
  '/contact-us': '/contact',
  '/support': '/contact',
  '/service-areas': '/delivery-areas',
  '/kolkata-delivery': '/delivery-areas',
  '/download': '/app',
  '/account-deletion': '/delete',
  '/electrical-materials': '/electrical',
  '/electricals': '/electrical',
  '/construction-materials': '/construction',
  '/constructionn': '/construction'
};

const PRIVATE_NOINDEX_PREFIXES = [
  '/cart',
  '/orders',
  '/live-order',
  '/profile',
  '/login',
  '/auth',
  '/personal-info',
  '/reset-password',
  '/delete',
  '/admin'
];

const KNOWN_EXACT_ROUTES = new Set<string>([
  '/',
  '/electrical',
  '/construction',
  '/technicians',
  '/services',
  '/shipping',
  '/return',
  '/refund-policy',
  '/faqs',
  '/about',
  '/privacy',
  '/terms',
  '/sitemap',
  '/how-to-use',
  '/app',
  '/delivery-areas',
  '/contact',
  '/cart',
  '/orders',
  '/profile',
  '/login',
  '/auth',
  '/personal-info',
  '/reset-password',
  '/delete',
  '/admin/audit-logs'
]);

const KNOWN_PATTERN_ROUTES: RegExp[] = [
  /^\/electrical\/product\/[^/]+$/i,
  /^\/construction\/product\/[^/]+$/i,
  /^\/product\/[^/]+$/i,
  /^\/technicians\/[^/]+$/i,
  /^\/live-order\/[^/]+$/i,
  /^\/services\/[^/]+$/i
];

export interface HostSeoDecision {
  action: 'allow' | 'redirect' | 'noindex';
  status?: number;
  location?: string;
  xRobotsTag?: string;
}

export interface AliasRedirectDecision {
  redirect: boolean;
  status?: number;
  location?: string;
}

/**
 * Sanitizes a request path + query string so it can never be turned into a protocol-relative open redirect.
 */
export function sanitizeRelativePath(rawUrl: string): string {
  const trimmed = String(rawUrl || '/').trim();
  if (!trimmed) return '/';
  // Collapse leading slashes to a single '/' to block '//evil.com' open redirects
  const collapsed = trimmed.replace(/^\/+/, '/');
  return collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
}

/**
 * Evaluates host-level SEO rules:
 * - Apex `smartrun.in` and legacy `girirajpower.in` -> 301 to `https://www.smartrun.in`
 * - Cloud Run / AI Studio / staging hosts -> `X-Robots-Tag: noindex, nofollow`
 * - Canonical `www.smartrun.in` & local dev (`localhost` / `127.0.0.1`) -> allow
 */
export function evaluateHostSeoPolicy(rawHost: string | undefined, rawUrl: string): HostSeoDecision {
  const hostClean = String(rawHost || '')
    .trim()
    .toLowerCase()
    .split(',')[0]
    .trim()
    .replace(/:\d+$/, '');

  if (!hostClean || /[\s/\\]/.test(hostClean)) {
    return { action: 'allow' };
  }

  if (
    hostClean === 'smartrun.in' ||
    hostClean === 'girirajpower.in' ||
    hostClean === 'www.girirajpower.in'
  ) {
    const safePath = sanitizeRelativePath(rawUrl);
    return {
      action: 'redirect',
      status: 301,
      location: `${CANONICAL_ORIGIN}${safePath}`
    };
  }

  if (hostClean === 'www.smartrun.in' || hostClean === 'localhost' || hostClean === '127.0.0.1') {
    return { action: 'allow' };
  }

  if (
    hostClean.endsWith('.run.app') ||
    hostClean.endsWith('.googleusercontent.com') ||
    hostClean.endsWith('.web.app') ||
    hostClean.endsWith('.firebaseapp.com') ||
    hostClean.startsWith('ais-dev-') ||
    hostClean.startsWith('ais-pre-') ||
    hostClean === 'app.smartrun.in'
  ) {
    return {
      action: 'noindex',
      xRobotsTag: 'noindex, nofollow'
    };
  }

  return { action: 'allow' };
}

/**
 * Evaluates whether a path is a canonical alias that should issue an HTTP 301 redirect.
 */
export function evaluateAliasRedirect(pathname: string, rawSearch = ''): AliasRedirectDecision {
  const normalized = (pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  const target = CANONICAL_ALIAS_REDIRECTS[normalized];
  if (!target) {
    return { redirect: false };
  }
  const safeSearch = rawSearch && rawSearch.startsWith('?') ? rawSearch : '';
  return {
    redirect: true,
    status: 301,
    location: `${target}${safeSearch}`
  };
}

/**
 * Checks whether a pathname belongs to a private/transactional route that must emit noindex.
 */
export function isPrivateNoIndexRoute(pathname: string): boolean {
  const normalized = (pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  return PRIVATE_NOINDEX_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

/**
 * Checks whether a pathname matches a known SmartRUN application route.
 * Unknown paths return false so the server can respond with true HTTP 404 (eliminating Soft 404s).
 */
export function isKnownAppRoute(pathname: string): boolean {
  const normalized = (pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  if (KNOWN_EXACT_ROUTES.has(normalized) || Boolean(CANONICAL_ALIAS_REDIRECTS[normalized])) {
    return true;
  }
  return KNOWN_PATTERN_ROUTES.some((rx) => rx.test(normalized));
}
