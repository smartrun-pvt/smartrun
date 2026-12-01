import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_MENU_ALLOWED_SUB_PAGES,
  getGuestMenuItemRoute,
  resolveGuestMenuSubPage,
  shouldRedirectGuestMenuToProfile,
  shouldShowGuestMenuButton
} from './guestMenuPolicy';

test('shouldShowGuestMenuButton shows 3-line button ONLY when logged out', () => {
  assert.equal(shouldShowGuestMenuButton(false), true);
  assert.equal(shouldShowGuestMenuButton(true), false);
});

test('shouldRedirectGuestMenuToProfile redirects authenticated users to /profile', () => {
  assert.equal(shouldRedirectGuestMenuToProfile(true), true);
  assert.equal(shouldRedirectGuestMenuToProfile(false), false);
});

test('resolveGuestMenuSubPage resolves all 8 public guest menu sub-pages and aliases', () => {
  assert.equal(resolveGuestMenuSubPage(null), 'main');
  assert.equal(resolveGuestMenuSubPage(undefined), 'main');
  assert.equal(resolveGuestMenuSubPage(''), 'main');
  assert.equal(resolveGuestMenuSubPage('help'), 'help');
  assert.equal(resolveGuestMenuSubPage('faq'), 'faq');
  assert.equal(resolveGuestMenuSubPage('faqs'), 'faq');
  assert.equal(resolveGuestMenuSubPage('how-to-use'), 'how-to-use');
  assert.equal(resolveGuestMenuSubPage('guide'), 'how-to-use');
  assert.equal(resolveGuestMenuSubPage('privacy'), 'privacy');
  assert.equal(resolveGuestMenuSubPage('privacy-policy'), 'privacy');
  assert.equal(resolveGuestMenuSubPage('terms'), 'terms');
  assert.equal(resolveGuestMenuSubPage('terms-of-service'), 'terms');
  assert.equal(resolveGuestMenuSubPage('shipping'), 'shipping-policy');
  assert.equal(resolveGuestMenuSubPage('shipping-policy'), 'shipping-policy');
  assert.equal(resolveGuestMenuSubPage('return'), 'return-policy');
  assert.equal(resolveGuestMenuSubPage('return-policy'), 'return-policy');
  assert.equal(resolveGuestMenuSubPage('refund'), 'refund-policy');
  assert.equal(resolveGuestMenuSubPage('refund-policy'), 'refund-policy');
});

test('resolveGuestMenuSubPage blocks private profile sub-pages and malformed inputs', () => {
  const disallowed = [
    'orders',
    'addresses',
    'payments',
    'wallet',
    'favorites',
    'security',
    'passkeys',
    'notifications',
    'update-mobile',
    'update-email',
    'delete',
    'account-deletion',
    '<script>alert(1)</script>',
    '../profile'
  ];

  for (const param of disallowed) {
    assert.equal(
      resolveGuestMenuSubPage(param),
      'main',
      `Expected disallowed sub-page "${param}" to fall back to "main"`
    );
  }

  assert.equal(GUEST_MENU_ALLOWED_SUB_PAGES.length, 9);
});

test('getGuestMenuItemRoute maps all 8 drawer items to valid public routes', () => {
  assert.equal(getGuestMenuItemRoute('help'), '/menu?sub=help&from=drawer');
  assert.equal(getGuestMenuItemRoute('faq'), '/faq');
  assert.equal(getGuestMenuItemRoute('how-to-use'), '/how-to-use');
  assert.equal(getGuestMenuItemRoute('privacy'), '/privacy-policy');
  assert.equal(getGuestMenuItemRoute('terms'), '/terms-of-service');
  assert.equal(getGuestMenuItemRoute('shipping-policy'), '/shipping');
  assert.equal(getGuestMenuItemRoute('return-policy'), '/return');
  assert.equal(getGuestMenuItemRoute('refund-policy'), '/refund-policy');
});
