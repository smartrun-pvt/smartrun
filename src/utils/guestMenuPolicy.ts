export type GuestMenuSubPage =
  | 'main'
  | 'help'
  | 'faq'
  | 'how-to-use'
  | 'privacy'
  | 'terms'
  | 'shipping-policy'
  | 'return-policy'
  | 'refund-policy';

export type GuestMenuItemKey = Exclude<GuestMenuSubPage, 'main'>;

export const GUEST_MENU_ALLOWED_SUB_PAGES: readonly GuestMenuSubPage[] = [
  'main',
  'help',
  'faq',
  'how-to-use',
  'privacy',
  'terms',
  'shipping-policy',
  'return-policy',
  'refund-policy'
] as const;

const SUB_PAGE_ALIASES: Record<string, GuestMenuSubPage> = {
  main: 'main',
  help: 'help',
  faq: 'faq',
  faqs: 'faq',
  'how-to-use': 'how-to-use',
  guide: 'how-to-use',
  privacy: 'privacy',
  'privacy-policy': 'privacy',
  terms: 'terms',
  'terms-of-service': 'terms',
  shipping: 'shipping-policy',
  'shipping-policy': 'shipping-policy',
  return: 'return-policy',
  'return-policy': 'return-policy',
  refund: 'refund-policy',
  'refund-policy': 'refund-policy'
};

const GUEST_MENU_ITEM_ROUTES: Record<GuestMenuItemKey, string> = {
  help: '/menu?sub=help&from=drawer',
  faq: '/faq',
  'how-to-use': '/how-to-use',
  privacy: '/privacy-policy',
  terms: '/terms-of-service',
  'shipping-policy': '/shipping',
  'return-policy': '/return',
  'refund-policy': '/refund-policy'
};

/**
 * The 3-horizontal-line guest menu button in the navbar is ONLY shown when the
 * user is logged out. Once logged in, it stays hidden and all policy/help items
 * remain merged inside the regular Profile page.
 */
export function shouldShowGuestMenuButton(isLoggedIn: boolean): boolean {
  return !isLoggedIn;
}

/**
 * Authenticated users navigating directly to /menu should be redirected to /profile
 * so guest-only and authenticated menus stay cleanly merged.
 */
export function shouldRedirectGuestMenuToProfile(isAuthenticated: boolean): boolean {
  return Boolean(isAuthenticated);
}

/**
 * Strictly allowlists public/guest sub-pages on /menu.
 * Any private sub-page (orders, wallet, security, passkeys, addresses, etc.)
 * or malformed/XSS query value is rejected and normalized to 'main'.
 */
export function resolveGuestMenuSubPage(rawParam?: string | null): GuestMenuSubPage {
  if (!rawParam || typeof rawParam !== 'string') {
    return 'main';
  }
  const normalized = rawParam.trim().toLowerCase();
  return SUB_PAGE_ALIASES[normalized] ?? 'main';
}

/**
 * Returns the public destination route for each item in the right-side guest menu drawer.
 */
export function getGuestMenuItemRoute(item: GuestMenuItemKey): string {
  return GUEST_MENU_ITEM_ROUTES[item];
}
