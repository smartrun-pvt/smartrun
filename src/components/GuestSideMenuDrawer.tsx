import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  HelpCircle,
  BookOpen,
  Lock,
  FileText,
  Truck,
  RotateCcw,
  ShieldCheck,
  LogIn
} from 'lucide-react';
import { GuestMenuItemKey, getGuestMenuItemRoute } from '../utils/guestMenuPolicy';

interface GuestSideMenuDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  onSignIn: () => void;
}

function measureNavbarBottom(): number {
  if (typeof document === 'undefined') return 0;
  const header = document.querySelector('header');
  if (!header) return 0;
  const rect = header.getBoundingClientRect();
  return Math.max(0, Math.round(rect.bottom));
}

export const GuestSideMenuDrawer: React.FC<GuestSideMenuDrawerProps> = ({
  isOpen,
  onClose,
  onNavigate,
  onSignIn
}) => {
  const [topOffset, setTopOffset] = useState<number>(() => (isOpen ? measureNavbarBottom() : 0));

  // Measure sticky navbar bottom edge so the side menu always opens strictly below the navbar
  useEffect(() => {
    if (!isOpen) return;

    const updateTopOffset = () => {
      setTopOffset(measureNavbarBottom());
    };

    updateTopOffset();
    window.addEventListener('resize', updateTopOffset);
    window.addEventListener('scroll', updateTopOffset, { passive: true });

    return () => {
      window.removeEventListener('resize', updateTopOffset);
      window.removeEventListener('scroll', updateTopOffset);
    };
  }, [isOpen]);

  // Close on Escape key & Android hardware back button
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    const handleHardwareBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('smartrun:hardware-back', handleHardwareBack);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('smartrun:hardware-back', handleHardwareBack);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  const handleSelectItem = (item: GuestMenuItemKey) => {
    onClose();
    onNavigate(getGuestMenuItemRoute(item));
  };

  const handleSignInClick = () => {
    onClose();
    onSignIn();
  };

  const menuButtonClass =
    'w-full px-2.5 py-2.5 rounded-xl bg-white hover:bg-[#fffdf8] active:bg-[#fdf5e4] border border-[#efe2c6] shadow-2xs flex items-center gap-2.5 transition-colors text-left cursor-pointer group';

  return createPortal(
    <div
      id="guest-side-menu-root"
      className="fixed left-0 right-0 bottom-0 z-[60] flex justify-end"
      style={{ top: `${topOffset}px` }}
      role="dialog"
      aria-modal="true"
      aria-label="Help, Policies and Sign In Menu"
    >
      {/* Backdrop — strictly below navbar; clicking outside closes the right-side menu */}
      <div
        id="guest-side-menu-backdrop"
        onClick={onClose}
        className="absolute inset-0 bg-black/25 backdrop-blur-[1px] transition-opacity duration-200"
        aria-hidden="true"
      />

      {/* Right-Side Compact Drawer: opens below navbar, half right side on phone, warm cream background */}
      <aside
        id="guest-side-menu-drawer"
        className="relative z-[61] h-full w-[52vw] min-w-[196px] max-w-[232px] sm:w-[248px] sm:max-w-[260px] bg-[#fcf5e6] text-slate-900 shadow-2xl border-l border-[#ecdcb8] overflow-y-auto overflow-x-hidden flex flex-col"
        style={{
          paddingRight: 'var(--safe-area-right, env(safe-area-inset-right, 0px))',
          paddingBottom: 'max(1.25rem, var(--safe-area-bottom, env(safe-area-inset-bottom, 1rem)))'
        }}
      >
        <div className="w-full px-2.5 pt-3 pb-3 space-y-2">
          {/* Help Center */}
          <button
            id="btn-guest-menu-help-center"
            type="button"
            onClick={() => handleSelectItem('help')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-purple-100 border border-purple-200 text-purple-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <HelpCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              Help Center
            </span>
          </button>

          {/* FAQ */}
          <button
            id="btn-guest-menu-faq"
            type="button"
            onClick={() => handleSelectItem('faq')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <HelpCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              FAQ
            </span>
          </button>

          {/* How to Use App */}
          <button
            id="btn-guest-menu-how-to-use"
            type="button"
            onClick={() => handleSelectItem('how-to-use')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              How to Use App
            </span>
          </button>

          {/* Privacy Policy */}
          <button
            id="btn-guest-menu-privacy-policy"
            type="button"
            onClick={() => handleSelectItem('privacy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-teal-100 border border-teal-200 text-teal-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <Lock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              Privacy Policy
            </span>
          </button>

          {/* Terms of Service */}
          <button
            id="btn-guest-menu-terms-of-service"
            type="button"
            onClick={() => handleSelectItem('terms')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-indigo-100 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              Terms of Service
            </span>
          </button>

          {/* Shipping Policy */}
          <button
            id="btn-guest-menu-shipping-policy"
            type="button"
            onClick={() => handleSelectItem('shipping-policy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-blue-100 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <Truck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              Shipping Policy
            </span>
          </button>

          {/* Return Policy */}
          <button
            id="btn-guest-menu-return-policy"
            type="button"
            onClick={() => handleSelectItem('return-policy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              Return Policy
            </span>
          </button>

          {/* Refund Policy */}
          <button
            id="btn-guest-menu-refund-policy"
            type="button"
            onClick={() => handleSelectItem('refund-policy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <ShieldCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">
              Refund Policy
            </span>
          </button>

          {/* Separate Pill-Shaped Sign In Button */}
          <div className="pt-1.5">
            <button
              id="btn-guest-menu-signin"
              type="button"
              onClick={handleSignInClick}
              className="w-full py-2.5 px-4 rounded-full bg-red-600 hover:bg-red-700 active:bg-red-800 text-white transition-all font-medium text-[13px] sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm hover:shadow-md active:scale-[0.99]"
            >
              <LogIn className="w-4 h-4 text-white shrink-0" />
              <span>Sign In</span>
            </button>
          </div>
        </div>
      </aside>
    </div>,
    document.body
  );
};
