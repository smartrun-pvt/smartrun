import React, { useState, useEffect } from 'react';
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
import { useSearchParams } from 'react-router-dom';
import { SEOHead } from './SEOHead';
import { useEdgeSwipeBack } from '../hooks/useEdgeSwipeBack';
import {
  HelpCenterSubPage,
  FAQSubPage,
  HowToUseAppSubPage,
  PrivacyPolicySubPage,
  TermsOfServiceSubPage,
  ShippingPolicySubPage,
  ReturnPolicySubPage,
  RefundPolicySubPage
} from './profile';
import { GuestMenuSubPage, resolveGuestMenuSubPage } from '../utils/guestMenuPolicy';

interface GuestMenuViewProps {
  onBack: () => void;
  onSignIn: () => void;
}

export const GuestMenuView = ({ onBack, onSignIn }: GuestMenuViewProps) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const subPageParam = resolveGuestMenuSubPage(searchParams.get('sub') || searchParams.get('page'));
  const openedFromDrawer = searchParams.get('from') === 'drawer';
  const [localSubPage, setLocalSubPage] = useState<GuestMenuSubPage>(subPageParam);

  // Synchronize state when URL changes (e.g., browser or Android hardware back navigation)
  useEffect(() => {
    setLocalSubPage(subPageParam);
  }, [subPageParam]);

  const subPage = localSubPage;

  const setSubPage = (nextSub: GuestMenuSubPage) => {
    setLocalSubPage(nextSub);
    if (nextSub === 'main') {
      setSearchParams({}, { replace: false });
    } else {
      setSearchParams({ sub: nextSub }, { replace: false });
    }
  };

  const handleSubPageBack = () => {
    if (openedFromDrawer) {
      onBack();
      return;
    }
    setSubPage('main');
  };

  // Reset scroll to top whenever navigating between main guest menu and sub-pages
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [subPage]);

  // Handle Android hardware back button consistently with ProfileView
  useEffect(() => {
    const handleHardwareBack = (e: Event) => {
      if (subPage !== 'main' && !openedFromDrawer) {
        e.preventDefault();
        setSubPage('main');
        return;
      }
      e.preventDefault();
      onBack();
    };

    window.addEventListener('smartrun:hardware-back', handleHardwareBack);
    return () => window.removeEventListener('smartrun:hardware-back', handleHardwareBack);
  }, [subPage, openedFromDrawer, onBack]);

  // Edge swipe back gesture
  useEdgeSwipeBack({
    onBack: () => {
      if (subPage !== 'main' && !openedFromDrawer) {
        setSubPage('main');
      } else {
        onBack();
      }
    },
    disabled: false
  });

  if (subPage === 'help') {
    return (
      <HelpCenterSubPage
        userProfile={null}
        orders={[]}
        savedAddresses={[]}
        onBack={handleSubPageBack}
      />
    );
  }

  if (subPage === 'faq') {
    return <FAQSubPage onBack={handleSubPageBack} />;
  }

  if (subPage === 'how-to-use') {
    return <HowToUseAppSubPage onBack={handleSubPageBack} />;
  }

  if (subPage === 'privacy') {
    return <PrivacyPolicySubPage onBack={handleSubPageBack} />;
  }

  if (subPage === 'terms') {
    return <TermsOfServiceSubPage onBack={handleSubPageBack} />;
  }

  if (subPage === 'shipping-policy') {
    return (
      <ShippingPolicySubPage
        onBack={handleSubPageBack}
        onContactSupport={() => setSubPage('help')}
      />
    );
  }

  if (subPage === 'return-policy') {
    return (
      <ReturnPolicySubPage
        onBack={handleSubPageBack}
        onContactSupport={() => setSubPage('help')}
      />
    );
  }

  if (subPage === 'refund-policy') {
    return (
      <RefundPolicySubPage
        onBack={handleSubPageBack}
        onContactSupport={() => setSubPage('help')}
      />
    );
  }

  const menuButtonClass =
    'w-full px-2.5 py-2.5 rounded-xl bg-white hover:bg-[#fffdf8] active:bg-[#fdf5e4] border border-[#efe2c6] shadow-2xs flex items-center gap-2.5 transition-colors text-left cursor-pointer group';

  return (
    <div
      className="min-h-screen animate-page-enter bg-[#fcf5e6] text-slate-900 pb-28 sm:pb-24 overflow-x-clip flex justify-end"
      style={{
        paddingTop: 'var(--safe-area-top, env(safe-area-inset-top, 0px))',
        paddingBottom: 'max(7rem, calc(5rem + var(--safe-area-bottom, env(safe-area-inset-bottom, 1rem))))'
      }}
    >
      <SEOHead
        title="Help, Policies & Menu | SmartRun"
        description="Access SmartRun Help Center, FAQ, How to Use App guide, Privacy Policy, Terms of Service, Shipping Policy, Return Policy, and Refund Policy."
        noIndex={true}
      />

      {/* COMPACT RIGHT-ALIGNED MENU (Matches right-side drawer styling & no arrows) */}
      <div
        className="w-[52vw] min-w-[196px] max-w-[232px] sm:w-[248px] sm:max-w-[260px]"
        style={{
          paddingRight: 'var(--safe-area-right, env(safe-area-inset-right, 0px))'
        }}
      >
        <div className="w-full px-2.5 pt-3.5 space-y-2">
          <button
            id="btn-guest-menu-help-center"
            type="button"
            onClick={() => setSubPage('help')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-purple-100 border border-purple-200 text-purple-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <HelpCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">Help Center</span>
          </button>

          <button
            id="btn-guest-menu-faq"
            type="button"
            onClick={() => setSubPage('faq')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <HelpCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">FAQ</span>
          </button>

          <button
            id="btn-guest-menu-how-to-use"
            type="button"
            onClick={() => setSubPage('how-to-use')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">How to Use App</span>
          </button>

          <button
            id="btn-guest-menu-privacy-policy"
            type="button"
            onClick={() => setSubPage('privacy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-teal-100 border border-teal-200 text-teal-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <Lock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">Privacy Policy</span>
          </button>

          <button
            id="btn-guest-menu-terms-of-service"
            type="button"
            onClick={() => setSubPage('terms')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-indigo-100 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">Terms of Service</span>
          </button>

          <button
            id="btn-guest-menu-shipping-policy"
            type="button"
            onClick={() => setSubPage('shipping-policy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-blue-100 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <Truck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">Shipping Policy</span>
          </button>

          <button
            id="btn-guest-menu-return-policy"
            type="button"
            onClick={() => setSubPage('return-policy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">Return Policy</span>
          </button>

          <button
            id="btn-guest-menu-refund-policy"
            type="button"
            onClick={() => setSubPage('refund-policy')}
            className={menuButtonClass}
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
              <ShieldCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="text-[13px] sm:text-sm font-normal text-slate-800 truncate">Refund Policy</span>
          </button>

          <div className="pt-1.5">
            <button
              id="btn-guest-menu-signin"
              type="button"
              onClick={onSignIn}
              className="w-full py-2.5 px-4 rounded-full bg-red-600 hover:bg-red-700 active:bg-red-800 text-white transition-all font-medium text-[13px] sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm hover:shadow-md active:scale-[0.99]"
            >
              <LogIn className="w-4 h-4 text-white shrink-0" />
              <span>Sign In</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
