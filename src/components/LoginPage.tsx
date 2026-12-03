import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  Check,
  CheckCircle2,
  KeyRound,
  LogIn,
  Phone,
  User,
  ArrowLeft,
  ChevronLeft,
  ShieldCheck,
  Fingerprint,
  Loader2,
  RefreshCw,
  X
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import {
  cancelPasskeyCeremony,
  getPasskeyAssertion,
  getPasskeyPlatformTag,
  isBrowserPasskeyAutofillSupported
} from '../services/passkeyService';
import { formatPasskeyError } from '../utils/passkeyHelper';
import { supabase } from '../lib/supabaseClient';
import { apiUrl } from '../lib/apiBase';
import { isAndroidAppEnvironment, isNativePhoneApp } from '../utils/platformDetection';
import { SEOHead } from './SEOHead';
import { LoginHeroBanner } from './LoginHeroBanner';
import {
  saveUserProfile,
  signInWithGoogle
} from '../services/supabaseService';
import { UserProfile } from '../types';
import { sendLoginNotificationEmail } from '../services/securityNotificationService';
import { sendWelcomeEmail } from '../services/welcomeEmailService';
import {
  sendFirebasePhoneOtp,
  verifyFirebaseOtpAndBridgeToSupabase,
  formatToE164Phone,
  resetRecaptchaVerifier,
  prewarmRecaptchaVerifier,
  renderVisibleRecaptchaVerifier,
  isVisibleRecaptchaVerified,
  getPendingPhoneOtpSession,
  getPendingPhoneOtpSessionAsync,
  clearPendingPhoneOtpSession
} from '../services/firebaseAuthService';
import { updateGAConsent } from '../utils/analytics';
import { PersonalInfoPage } from './PersonalInfoPage';
import { setServerAuthToken } from '../services/serverAuthService';
import {
  extractOtpDigits,
  startNativeSmsOtpAutofill,
  stopNativeSmsOtpAutofill,
  subscribeNativeSmsOtpAutofill
} from '../utils/otpAutofill';
import {
  shouldArmNativeSmsConsent,
  parseIndianMobileNumber,
  shouldResetOtpSessionOnIdentifierChange,
  NATIVE_SLOW_SEND_NOTICE_MS,
  NATIVE_SLOW_SEND_INFO_MESSAGE,
  OTP_RESEND_COOLDOWN_SECONDS,
  RATE_LIMIT_ERROR_MESSAGE,
  DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID,
  DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID,
  shouldEscalateToVisibleRecaptcha,
  canSubmitWithVisibleRecaptcha,
  computeMobileCardKeyboardLayout,
  type RecaptchaDisplayMode,
  type RecaptchaWidgetStatus
} from '../utils/firebaseAuthDomain';
import {
  canRestoreNativeOtpSessionForPhone,
  shouldClearPendingSessionOnPhoneChange
} from '../utils/nativePhoneOtpResilience';

interface LoginPageProps {
  onAuthSuccess: (phone: string, name: string, email?: string, userObj?: any, options?: { isNewRegistration?: boolean }) => void;
}

type AuthStep = 'primary' | 'personal_info' | 'onboarding_phone' | 'onboarding_email' | 'forgot';

// Helper: If user or browser autofill entered an 11-digit number starting with 0, don't count the first zero
const cleanAutofillPhone = (input: string): string => {
  const trimmed = input.trim();
  if (trimmed.includes('@')) return input;

  const digits = trimmed.replace(/[^0-9]/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return input;
};

// Helper: Detect if user entered a phone number rather than an email
const isPhoneInput = (input: string): boolean => {
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (trimmed.includes('@')) return false;
  const digits = trimmed.replace(/[^0-9]/g, '');
  return digits.length >= 7;
};

// Helper: Check and persist terms agreement across sessions (defaults to YES tick)
const isTermsAgreedSaved = (): boolean => {
  try {
    const val =
      localStorage.getItem('smartrun_terms_agreed') ??
      localStorage.getItem('smartrun_consent_granted') ??
      localStorage.getItem('gp_terms_agreed') ??
      localStorage.getItem('terms_agreed');
    // If the user has explicitly unticked it, return false
    if (val === 'false') {
      return false;
    }
    // By default, keep yes tick checked
    return true;
  } catch {
    return true;
  }
};

const saveTermsAgreed = (agreed: boolean): void => {
  try {
    const val = String(agreed);
    localStorage.setItem('smartrun_terms_agreed', val);
    localStorage.setItem('smartrun_consent_granted', val);
    localStorage.setItem('gp_terms_agreed', val);
    localStorage.setItem('terms_agreed', val);
    updateGAConsent(agreed);
  } catch {
    // Ignore storage quota errors
  }
};

// Helper: Determine target destination route after successful authentication
const getPostAuthRedirect = (): string => {
  try {
    const params = new URLSearchParams(window.location.search);
    const target = params.get('redirect') || sessionStorage.getItem('auth_redirect_target') || '/';
    sessionStorage.removeItem('auth_redirect_target');
    return target;
  } catch {
    return '/';
  }
};

export const LoginPage = ({ onAuthSuccess }: LoginPageProps) => {
  const navigate = useNavigate();
  const isAndroidApp = isAndroidAppEnvironment();
  const isNativeApp = isNativePhoneApp();

  // Active step: 'primary' | 'onboarding_phone' | 'onboarding_email' | 'forgot'
  const [authStep, setAuthStep] = useState<AuthStep>('primary');

  // Primary input states
  const [identifier, setIdentifier] = useState(''); // Mobile number or email
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Phone OTP states
  const [otpSent, setOtpSent] = useState(false);
  const [isWaitingOtp, setIsWaitingOtp] = useState(false);
  const [otpAttemptId, setOtpAttemptId] = useState(0);
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sentToPhone, setSentToPhone] = useState('');
  const [showSecondField, setShowSecondField] = useState(false);

  // Hybrid Firebase Device Verification Captcha (invisible reCAPTCHA first on web; escalates to visible iframe only after an invisible failure)
  const [captchaMode, setCaptchaMode] = useState<RecaptchaDisplayMode>('invisible');
  const [captchaStatus, setCaptchaStatus] = useState<RecaptchaWidgetStatus>('idle');
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const [captchaHighlight, setCaptchaHighlight] = useState(false);
  const [captchaMountNonce, setCaptchaMountNonce] = useState(0);

  // Onboarding for New User via Phone OTP
  const [onboardingPhone, setOnboardingPhone] = useState('');
  const [onboardingName, setOnboardingName] = useState('');
  const [onboardingEmail, setOnboardingEmail] = useState('');
  const [onboardingPassword, setOnboardingPassword] = useState('');
  const [showOnboardingPassword, setShowOnboardingPassword] = useState(false);

  // Onboarding for New User via Email & Password
  const [onboardingEmailAddr, setOnboardingEmailAddr] = useState('');
  const [onboardingEmailName, setOnboardingEmailName] = useState('');
  const [onboardingEmailPhone, setOnboardingEmailPhone] = useState('');
  const [onboardingEmailPw, setOnboardingEmailPw] = useState('');
  const [showOnboardingEmailPw, setShowOnboardingEmailPw] = useState(false);
  const [onboardingDob, setOnboardingDob] = useState('');
  const [isPhoneLocked, setIsPhoneLocked] = useState(true);

  // Forgot password
  const [forgotEmail, setForgotEmail] = useState('');

  // UI status
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isPasskeyLoading, setIsPasskeyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Terms agreed: Default is unticked (false) so users explicitly opt in
  const [termsAgreed, setTermsAgreed] = useState<boolean>(false);
  const [termsPinkBlink, setTermsPinkBlink] = useState<boolean>(false);

  const primaryInputRef = useRef<HTMLInputElement>(null);
  const secondInputRef = useRef<HTMLInputElement>(null);
  const identifierRef = useRef(identifier);
  identifierRef.current = identifier;
  const isSendingOtpRef = useRef(false);
  const isVerifyingOtpRef = useRef(false);
  const hasCompletedPhoneAuthRef = useRef(false);
  const isManualPasskeyActiveRef = useRef(false);
  const slowSendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const termsBlinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const termsScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const termsConsentRef = useRef<HTMLDivElement>(null);
  const latestVerifyPhoneOtpRef = useRef<(overrideOtp?: string) => Promise<void>>(async () => {});

  const clearSlowSendTimer = () => {
    if (slowSendTimerRef.current) {
      clearTimeout(slowSendTimerRef.current);
      slowSendTimerRef.current = null;
    }
  };

  const scrollTermsConsentIntoView = () => {
    if (typeof window === 'undefined') return;
    const runScroll = () => {
      const cardEl = loginCardRef.current;
      if (cardEl && cardEl.scrollHeight > cardEl.clientHeight + 2) {
        cardEl.scrollTo({ top: cardEl.scrollHeight + 48, behavior: 'smooth' });
      }
      if (cardEl && typeof cardEl.scrollIntoView === 'function') {
        // Scroll the card itself (with scroll-mb-8 margin) so its full bottom border stays clearly visible
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
      } else {
        const consentEl = termsConsentRef.current;
        if (consentEl && typeof consentEl.scrollIntoView === 'function') {
          consentEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }
      }
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        runScroll();
        if (termsScrollTimerRef.current) {
          clearTimeout(termsScrollTimerRef.current);
        }
        termsScrollTimerRef.current = setTimeout(() => {
          runScroll();
          termsScrollTimerRef.current = null;
        }, 160);
      });
    } else {
      runScroll();
    }
  };

  const triggerTermsPinkBlink = () => {
    if (termsBlinkTimerRef.current) {
      clearTimeout(termsBlinkTimerRef.current);
      termsBlinkTimerRef.current = null;
    }
    setTermsPinkBlink(false);
    requestAnimationFrame(() => {
      setTermsPinkBlink(true);
      termsBlinkTimerRef.current = setTimeout(() => {
        setTermsPinkBlink(false);
        termsBlinkTimerRef.current = null;
      }, 1850);
    });
  };

  useEffect(() => {
    return () => {
      clearSlowSendTimer();
      if (termsBlinkTimerRef.current) {
        clearTimeout(termsBlinkTimerRef.current);
        termsBlinkTimerRef.current = null;
      }
      if (termsScrollTimerRef.current) {
        clearTimeout(termsScrollTimerRef.current);
        termsScrollTimerRef.current = null;
      }
    };
  }, []);

  // Auto-focus second field when revealed (with animation-frame sync for Safari/Android Autofill bars)
  useEffect(() => {
    if (!showSecondField) return;
    let rafId: number | null = null;
    const focusTimer = setTimeout(() => {
      secondInputRef.current?.focus();
    }, 50);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(() => {
        secondInputRef.current?.focus();
      });
    }
    return () => {
      clearTimeout(focusTimer);
      if (rafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [showSecondField]);

  // Phone OTP cooldown timer
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (otpCooldown > 0) {
      interval = setInterval(() => {
        setOtpCooldown((prev) => prev - 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [otpCooldown]);

  // Track real phone soft keyboard via visualViewport so:
  // - On Web (desktop or mobile preview without a physical keyboard), Google/Passkey/Agree always stay visible.
  // - On a real phone (Android adjustResize, SwiftKey/Chrome overlay, or iOS Safari), the mobile login wrapper
  //   pins 1-to-1 to [visualViewport.offsetTop .. offsetTop + visibleHeight] so the white card sits FLUSH on
  //   top of the keyboard (zero yellow gap) and the typing input never jumps off-screen above the status bar.
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [containerTopPx, setContainerTopPx] = useState(0);
  const [containerHeightPx, setContainerHeightPx] = useState<number | null>(null);
  const [cardMaxHeightPx, setCardMaxHeightPx] = useState<number | null>(null);
  const [collapseExtras, setCollapseExtras] = useState(false);
  const loginCardRef = useRef<HTMLDivElement>(null);
  const primaryFormRef = useRef<HTMLFormElement>(null);
  const extrasContainerRef = useRef<HTMLDivElement>(null);
  const authStepRef = useRef<AuthStep>(authStep);
  authStepRef.current = authStep;
  const baselineViewportHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerHeight : 0
  );
  const lastViewportWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 0
  );
  const isInputFocusedRef = useRef(false);
  const hadViewportShrinkRef = useRef(false);

  const handleDismissKeyboard = () => {
    if (typeof document === 'undefined') return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && typeof activeEl.blur === 'function') {
      activeEl.blur();
    }
  };

  const handleInputFocusScroll = (target: HTMLElement | null) => {
    isInputFocusedRef.current = true;
    if (typeof window === 'undefined') return;
    if (window.innerWidth < 640 && typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0);
    }
    const scrollTargetIntoView = () => {
      target?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(scrollTargetIntoView);
    } else {
      scrollTargetIntoView();
    }
  };

  const handleInputBlurTrack = () => {
    setTimeout(() => {
      if (document.activeElement?.tagName !== 'INPUT') {
        isInputFocusedRef.current = false;
      }
    }, 200);
  };

  const handleClearIdentifier = () => {
    clearSlowSendTimer();
    cancelScheduledAutoVerify();
    stopNativeSmsOtpAutofill();
    clearPendingPhoneOtpSession();
    resetRecaptchaVerifier();
    setIdentifier('');
    setPassword('');
    setOtpSent(false);
    setIsWaitingOtp(false);
    setShowSecondField(false);
    setOtpCode('');
    setSentToPhone('');
    setCaptchaMode('invisible');
    setOtpCooldown(0);
    resetMessages();
    primaryInputRef.current?.focus();
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const getCurrentHeight = () => {
      const innerH = window.innerHeight || 0;
      const vvH = window.visualViewport?.height || innerH;
      return Math.min(innerH, vvH);
    };

    baselineViewportHeightRef.current = Math.max(
      baselineViewportHeightRef.current,
      getCurrentHeight()
    );
    lastViewportWidthRef.current = window.innerWidth;

    const checkViewport = () => {
      const width = window.innerWidth;
      const innerH = window.innerHeight;
      const vvH = window.visualViewport?.height ?? innerH;
      const vvOffsetTop = window.visualViewport?.offsetTop ?? 0;
      const currentHeight = Math.min(innerH, vvH);

      // Reset baseline on orientation change
      if (Math.abs(width - lastViewportWidthRef.current) > 80) {
        lastViewportWidthRef.current = width;
        baselineViewportHeightRef.current = currentHeight;
        hadViewportShrinkRef.current = false;
      } else if (currentHeight > baselineViewportHeightRef.current) {
        baselineViewportHeightRef.current = currentHeight;
      }

      const baseline = baselineViewportHeightRef.current;
      const layout = computeMobileCardKeyboardLayout({
        viewportWidth: width,
        windowInnerHeight: innerH,
        visualViewportHeight: vvH,
        visualViewportOffsetTop: vvOffsetTop,
        baselineHeight: baseline,
        extrasHeight: 0,
        authStep: authStepRef.current,
      });

      if (layout.isRealPhoneKeyboardOpen) {
        hadViewportShrinkRef.current = true;
        setIsKeyboardOpen(true);
        setContainerTopPx(layout.containerTopPx);
        setContainerHeightPx(layout.containerHeightPx);
        setCardMaxHeightPx(layout.cardMaxHeightPx);
        setCollapseExtras(layout.collapseExtras);
        return;
      }

      if (hadViewportShrinkRef.current) {
        hadViewportShrinkRef.current = false;
        isInputFocusedRef.current = false;
      }
      setIsKeyboardOpen(false);
      setContainerTopPx(0);
      setContainerHeightPx(null);
      setCardMaxHeightPx(null);
      setCollapseExtras(false);
    };

    checkViewport();

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', checkViewport);
      window.visualViewport.addEventListener('scroll', checkViewport);
    }
    window.addEventListener('resize', checkViewport);

    return () => {
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', checkViewport);
        window.visualViewport.removeEventListener('scroll', checkViewport);
      }
      window.removeEventListener('resize', checkViewport);
    };
  }, [authStep]);

  const isCapacitorNative = typeof window !== 'undefined' && Capacitor.isNativePlatform();

  // Browser WebOTP (Chrome on Android/Desktop web only - never run inside Capacitor WebView where https://localhost conflicts with Google Autofill)
  const isListeningForWebOtp =
    !isCapacitorNative &&
    authStep === 'primary' &&
    isPhoneInput(identifier) &&
    otpAttemptId > 0 &&
    (isWaitingOtp || (otpSent && showSecondField));

  // Native Android Google Play Services SMS User Consent is strictly disabled for Firebase Phone Auth
  // (Firebase handles SMS auto-retrieval natively via phoneVerificationCompleted; calling startSmsUserConsent
  // concurrently triggers a NullPointerException in Firebase Auth's SmsBroadcastReceiver / Matcher.reset).
  const isListeningForNativeSmsConsent =
    isCapacitorNative &&
    shouldArmNativeSmsConsent({
      authStep,
      isPhone: isPhoneInput(identifier),
      otpSent,
      showSecondField,
      otpAttemptId,
      provider: 'firebase'
    });

  const autoVerifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelScheduledAutoVerify = () => {
    if (autoVerifyTimerRef.current) {
      clearTimeout(autoVerifyTimerRef.current);
      autoVerifyTimerRef.current = null;
    }
  };

  // Defer OTP auto-verification slightly after Autofill/Paste/SMS fill so Android WebView's
  // AutofillManager.commit() and IME finish cleanly before React verifies & unmounts LoginPage.
  const scheduleAutoVerifyOtp = (codeDigits: string) => {
    cancelScheduledAutoVerify();
    if (codeDigits.length !== 6 || hasCompletedPhoneAuthRef.current || isVerifyingOtpRef.current) {
      return;
    }
    autoVerifyTimerRef.current = setTimeout(() => {
      autoVerifyTimerRef.current = null;
      if (hasCompletedPhoneAuthRef.current || isVerifyingOtpRef.current) return;
      try {
        secondInputRef.current?.blur();
      } catch {}
      latestVerifyPhoneOtpRef.current(codeDigits);
    }, 180);
  };

  // Always clean up any invisible/hidden reCAPTCHA DOM, auto-verify timer & native SMS listener on unmount
  useEffect(() => {
    return () => {
      cancelScheduledAutoVerify();
      resetRecaptchaVerifier();
      stopNativeSmsOtpAutofill();
    };
  }, []);

  // Sync dual-mode Firebase reCAPTCHA lifecycle:
  // - When visible mode is active on web phone login (pre-OTP), mount the inline "I'm not a robot" box.
  // - When hidden mode is active, cleanly reset the visible slot and keep hidden invisible reCAPTCHA ready.
  const isPhonePrimaryPreOtp = authStep === 'primary' && isPhoneInput(identifier) && !otpSent;

  useEffect(() => {
    if (isCapacitorNative) {
      return;
    }

    if (!isPhonePrimaryPreOtp) {
      if (captchaStatus !== 'idle') {
        setCaptchaStatus('idle');
        setCaptchaError(null);
        setCaptchaHighlight(false);
      }
      return;
    }

    if (captchaMode === 'visible') {
      let cancelled = false;
      setCaptchaError(null);
      setCaptchaHighlight(false);

      const frameId = window.requestAnimationFrame(() => {
        if (cancelled) return;
        renderVisibleRecaptchaVerifier(DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID, {
          onStatusChange: (status, errMsg) => {
            if (cancelled) return;
            setCaptchaStatus(status);
            if (status === 'verified') {
              setCaptchaError(null);
              setCaptchaHighlight(false);
              setError((prev) =>
                prev && prev.toLowerCase().includes('captcha') ? null : prev
              );
            } else if (errMsg) {
              setCaptchaError(errMsg);
            }
          }
        }).catch(() => {});
      });

      return () => {
        cancelled = true;
        window.cancelAnimationFrame(frameId);
      };
    }

    // Hidden (invisible) mode: release visible widget slot and prewarm hidden verifier
    resetRecaptchaVerifier(DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID);
    setCaptchaStatus('idle');
    setCaptchaError(null);
    setCaptchaHighlight(false);
    const digits = identifier.replace(/[^0-9]/g, '');
    if (digits.length >= 6) {
      prewarmRecaptchaVerifier(DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID);
    }
  }, [isCapacitorNative, isPhonePrimaryPreOtp, captchaMode, captchaMountNonce]);

  // Intercept Android hardware back while OTP entry, loading, or onboarding is active
  // so pressing Back returns cleanly to phone entry instead of calling CapApp.exitApp().
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleHardwareBack = (ev: Event) => {
      if (authStep !== 'primary') {
        ev.preventDefault();
        setAuthStep('primary');
        resetMessages();
        return;
      }
      if (showSecondField || otpSent || isLoading) {
        ev.preventDefault();
        cancelScheduledAutoVerify();
        stopNativeSmsOtpAutofill();
        clearPendingPhoneOtpSession();
        resetRecaptchaVerifier();
        setOtpSent(false);
        setIsWaitingOtp(false);
        setCaptchaMode('invisible');
        setShowSecondField(false);
        setOtpCode('');
        setPassword('');
        setIsLoading(false);
        isVerifyingOtpRef.current = false;
        resetMessages();
      }
    };
    window.addEventListener('smartrun:hardware-back', handleHardwareBack);
    return () => window.removeEventListener('smartrun:hardware-back', handleHardwareBack);
  }, [authStep, showSecondField, otpSent, isLoading]);

  // Google & Cross-Device WebOTP API integration (Android Phones, Tablets, Chromebooks, & Laptop Chrome)
  useEffect(() => {
    if (!isListeningForWebOtp) return;
    if (typeof window === 'undefined' || !('OTPCredential' in window) || !navigator.credentials?.get) return;

    const ac = new AbortController();
    let isCancelled = false;

    try {
      (navigator.credentials as any)
        .get({
          otp: { transport: ['sms'] },
          signal: ac.signal
        })
        .then((content: any) => {
          if (isCancelled || !content?.code) return;
          const codeDigits = extractOtpDigits(String(content.code));
          if (codeDigits.length === 6) {
            setShowSecondField(true);
            setOtpSent(true);
            setOtpCode(codeDigits);
            setError(null);
            scheduleAutoVerifyOtp(codeDigits);
          }
        })
        .catch((err: any) => {
          if (err?.name !== 'AbortError') {
            console.debug('[WebOTP notice]:', err);
          }
        });
    } catch {
      // Ignore if WebOTP not supported on current browser
    }

    return () => {
      isCancelled = true;
      try {
        ac.abort();
      } catch {}
    };
  }, [isListeningForWebOtp, otpAttemptId]);

  // Restore pending OTP verification session if Android recreated or killed the app/WebView
  // during the send step, on mount and whenever Capacitor appStateChange transitions to active.
  useEffect(() => {
    let isCancelled = false;
    let appStateHandle: { remove: () => Promise<void> } | null = null;

    const restorePendingSession = async () => {
      const pending = await getPendingPhoneOtpSessionAsync();
      if (isCancelled || !pending) return;

      const decision = canRestoreNativeOtpSessionForPhone({
        session: pending,
        enteredIdentifier: identifierRef.current,
        authStep,
        hasCompletedAuth: hasCompletedPhoneAuthRef.current,
        isBusy: isSendingOtpRef.current || isVerifyingOtpRef.current
      });
      if (!decision.shouldRestore) return;

      setIdentifier((prev) => (prev.trim() ? prev : decision.phone10));
      setSentToPhone(decision.phoneE164);
      setOtpSent(true);
      setShowSecondField(true);
      setIsWaitingOtp(false);
      setIsLoading(false);
      setOtpCooldown(decision.resendCooldownSeconds);
      setOtpAttemptId((prev) => (prev > 0 ? prev : 1));
    };

    void restorePendingSession();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void restorePendingSession();
      }
    };
    const handleWindowFocus = () => {
      void restorePendingSession();
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleWindowFocus);

    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          void restorePendingSession();
        }
      })
        .then((handle) => {
          if (isCancelled) {
            void handle.remove().catch(() => {});
          } else {
            appStateHandle = handle;
          }
        })
        .catch(() => {});
    }

    return () => {
      isCancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleWindowFocus);
      if (appStateHandle) {
        void appStateHandle.remove().catch(() => {});
        appStateHandle = null;
      }
    };
  }, [authStep]);

  // Native Android Google Play Services SMS User Consent Autofill (Uber-style system "Allow" OTP popup)
  // Delay arming slightly when using Firebase provider so it never collides with RecaptchaActivity closing
  // or Firebase's built-in Play Services auto-retrieval.
  useEffect(() => {
    if (!isListeningForNativeSmsConsent) return;

    const armDelayMs = 1200;
    const armTimer = setTimeout(() => {
      if (!hasCompletedPhoneAuthRef.current && !isVerifyingOtpRef.current) {
        startNativeSmsOtpAutofill();
      }
    }, armDelayMs);

    const unsubscribe = subscribeNativeSmsOtpAutofill((codeDigits) => {
      if (hasCompletedPhoneAuthRef.current || isVerifyingOtpRef.current) return;
      setShowSecondField(true);
      setOtpSent(true);
      setOtpCode(codeDigits);
      setError(null);
      scheduleAutoVerifyOtp(codeDigits);
    });

    return () => {
      clearTimeout(armTimer);
      unsubscribe();
      stopNativeSmsOtpAutofill();
    };
  }, [isListeningForNativeSmsConsent, otpAttemptId]);

  // WebAuthn Passkey Conditional Autofill (web browsers only; skipped in Capacitor WebView where native Credential Manager handles passkeys)
  useEffect(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
    let isCancelled = false;

    async function initPasskeyAutofill() {
      try {
        const isAutofillAvailable = await isBrowserPasskeyAutofillSupported();
        if (!isAutofillAvailable || isCancelled || isManualPasskeyActiveRef.current) return;

        const res = await fetch(apiUrl('/api/auth/passkey/login-options'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ platform: 'web' })
        });
        const data = await res.json().catch(() => null);
        if (!data || !data.success || !data.options || isCancelled || isManualPasskeyActiveRef.current) return;

        // Start conditional mediation without modal popup: waits for user to select from autofill
        const authResp = await getPasskeyAssertion(data.options, {
          useBrowserAutofill: true
        });

        if (authResp && !isCancelled && !isManualPasskeyActiveRef.current) {
          setIsLoading(true);
          const verifyRes = await fetch(apiUrl('/api/auth/passkey/login-verify'), {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              response: authResp,
              challengeToken: data.challengeToken,
              platform: 'web'
            })
          });
          const verifyData = await verifyRes.json().catch(() => null);
          if (verifyData && verifyData.success && verifyData.user) {
            if (verifyData.sessionToken) {
              setServerAuthToken(verifyData.sessionToken);
            }
            if (verifyData.session) {
              await supabase.auth.setSession(verifyData.session).catch(() => {});
            }
            saveTermsAgreed(true);
            const userPhone = verifyData.profile?.phone || verifyData.user?.phone || '';
            const userName = verifyData.profile?.name || verifyData.profile?.full_name || 'Customer';
            const userEmail = verifyData.profile?.email || verifyData.user?.email || '';
            onAuthSuccess(userPhone, userName, userEmail, verifyData.user);
          } else if (verifyData?.error) {
            setError(verifyData.error);
          }
        }
      } catch (e: any) {
        if (e?.name !== 'AbortError' && !e?.message?.includes('aborted')) {
          console.debug('[Passkey Autofill notice]:', e);
        }
      } finally {
        if (!isCancelled && !isManualPasskeyActiveRef.current) {
          setIsLoading(false);
        }
      }
    }

    initPasskeyAutofill();

    return () => {
      isCancelled = true;
      cancelPasskeyCeremony();
    };
  }, []);

  const resetMessages = () => {
    setError(null);
    setInfoMessage(null);
  };

  const handleToggleTerms = () => {
    const next = !termsAgreed;
    setTermsAgreed(next);
    saveTermsAgreed(next);
    if (next) {
      triggerTermsPinkBlink();
    } else {
      setTermsPinkBlink(false);
    }
    if (next && error && (error.includes('Terms') || error.includes('Privacy') || error.includes('agree') || error.includes('consent'))) {
      setError(null);
    }
  };

  // --- 1. GOOGLE SIGN IN ---
  const handleGoogleSignIn = async () => {
    if (!termsAgreed) {
      triggerTermsPinkBlink();
      scrollTermsConsentIntoView();
      setError('Please agree to the Privacy Policy and Terms of Service of SmartRun to continue.');
      return;
    }
    setIsGoogleLoading(true);
    resetMessages();
    try {
      const res = await signInWithGoogle();
      if (res.error) {
        const msg = res.error.message || '';
        if (
          msg.toLowerCase().includes('cancel') ||
          msg.includes('12501') ||
          msg.toLowerCase().includes('closed')
        ) {
          return;
        }
        setError(msg || 'Google Sign-In failed. Please try again.');
      } else {
        if (res.user) {
          saveTermsAgreed(true);
          const userPhone = res.user.phone || '';
          const rawName = res.user.name || res.user.user_metadata?.full_name || '';
          const userName = rawName && rawName.trim().toLowerCase() !== 'customer' ? rawName : '';
          const userEmail = res.user.email || '';

          // Check if Google user already exists in database with a completed profile
          let hasExistingProfile = false;
          try {
            const checkRes = await fetch(apiUrl('/api/auth/resolve-google-user'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: userEmail })
            });
            if (checkRes.ok) {
              const d = await checkRes.json().catch(() => null);
              if (
                d?.exists &&
                d?.profile?.full_name &&
                d.profile.full_name.trim().toLowerCase() !== 'customer' &&
                d.profile?.phone
              ) {
                hasExistingProfile = true;
              }
            }
          } catch {}

          if (hasExistingProfile) {
            onAuthSuccess(userPhone, userName || 'Customer', userEmail, res.user);
            navigate(getPostAuthRedirect(), { replace: true });
          } else {
            // First time Google user -> Open Personal Info page!
            setOnboardingName(userName);
            setOnboardingEmail(userEmail);
            setOnboardingPhone(userPhone);
            setOnboardingDob('');
            setIsPhoneLocked(Boolean(userPhone));
            setAuthStep('personal_info');
            resetMessages();
          }
        }
      }
    } catch (e: unknown) {
      const err = e as { message?: string };
      setError(err?.message || 'Google Sign-In encountered an issue.');
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const fetchPasskeyJsonWithTimeout = async (
    path: string,
    body: Record<string, unknown>,
    timeoutMs = 18_000
  ): Promise<{ res: Response; data: any }> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let didTimeout = false;
    const timeoutId = controller
      ? window.setTimeout(() => {
          didTimeout = true;
          controller.abort();
        }, timeoutMs)
      : null;
    try {
      const res = await fetch(apiUrl(path), {
        method: 'POST',
        credentials: isNativeApp ? 'omit' : 'include',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller?.signal
      });
      const data = await res.json().catch(() => null);
      return { res, data };
    } catch (fetchErr: any) {
      if (didTimeout || fetchErr?.name === 'AbortError') {
        const timeoutErr: any = new Error('Passkey server request timed out.');
        timeoutErr.name = 'TimeoutError';
        timeoutErr.code = 'NETWORK_TIMEOUT';
        throw timeoutErr;
      }
      throw fetchErr;
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  };

  // --- 1B. PASSKEY SIGN IN (WEB BROWSER + NATIVE ANDROID CREDENTIAL MANAGER) ---
  const handlePasskeySignIn = async () => {
    if (!termsAgreed) {
      triggerTermsPinkBlink();
      scrollTermsConsentIntoView();
      setError('Please agree to the Privacy Policy and Terms of Service of SmartRun to continue.');
      return;
    }
    isManualPasskeyActiveRef.current = true;
    setIsPasskeyLoading(true);
    resetMessages();
    const platformTag = getPasskeyPlatformTag();
    const promptStartTs = Date.now();
    try {
      // Cancel any pending conditional WebAuthn autofill before starting explicit passkey sign-in
      cancelPasskeyCeremony();

      // 1. Fetch passkey login options (send platform in JSON body to avoid cross-origin custom-header CORS blocks on Android WebView)
      const trimmedIdentifier = identifier.trim();
      const { res, data } = await fetchPasskeyJsonWithTimeout('/api/auth/passkey/login-options', {
        identifier: trimmedIdentifier || undefined,
        platform: platformTag
      });
      if (!res.ok || !data || !data.success || !data.options) {
        throw new Error(data?.error || `Failed to start passkey sign in (HTTP ${res.status}).`);
      }

      // 2. Open biometric / security key prompt (Browser WebAuthn or Android Credential Manager)
      const promptTriggerTs = Date.now();
      let authResp;
      try {
        authResp = await getPasskeyAssertion(data.options, { useBrowserAutofill: false });
      } catch (promptErr: any) {
        const formatted = formatPasskeyError(promptErr, {
          isNativeApp,
          mode: 'login',
          elapsedMs: Date.now() - promptTriggerTs
        });
        if (formatted.message) {
          setError(formatted.message);
        }
        return;
      }

      // 3. Verify passkey on server
      const { res: verifyRes, data: verifyData } = await fetchPasskeyJsonWithTimeout('/api/auth/passkey/login-verify', {
        response: authResp,
        challengeToken: data.challengeToken,
        identifier: trimmedIdentifier || undefined,
        platform: platformTag
      });

      if (verifyRes.ok && verifyData && verifyData.success && verifyData.user) {
        if (verifyData.sessionToken) {
          setServerAuthToken(verifyData.sessionToken);
        }
        if (verifyData.session) {
          await supabase.auth.setSession(verifyData.session).catch(() => {});
        }
        saveTermsAgreed(true);

        // Resolve user identity
        let finalPhone = verifyData.profile?.phone || verifyData.user?.phone || '';
        let finalEmail = verifyData.profile?.email || verifyData.user?.email || '';
        let finalName = verifyData.profile?.name || verifyData.profile?.full_name || 'Customer';

        // Check if phone or email can be cross-linked
        if (finalPhone && (!finalEmail || finalEmail.includes('@girirajpower.internal'))) {
          try {
            const clean10 = finalPhone.replace(/\D/g, '').slice(-10);
            const { data: rData } = await fetchPasskeyJsonWithTimeout(
              '/api/auth/resolve-phone-user',
              { phone: clean10 },
              6_000
            );
            if (rData?.profile?.email && !rData.profile.email.includes('@girirajpower.internal')) {
              finalEmail = rData.profile.email;
            }
          } catch {}
        }

        // onAuthSuccess flushes auth state and navigates directly to the target route
        onAuthSuccess(finalPhone, finalName, finalEmail, verifyData.user);
      } else {
        setError(
          verifyData?.error ||
            `Passkey verification failed${verifyRes.status ? ` (HTTP ${verifyRes.status})` : ''}. Please try again or use another login method.`
        );
      }
    } catch (e: any) {
      const formatted = formatPasskeyError(e, {
        isNativeApp,
        mode: 'login',
        elapsedMs: Date.now() - promptStartTs
      });
      if (formatted.message) {
        setError(formatted.message);
      }
    } finally {
      isManualPasskeyActiveRef.current = false;
      setIsPasskeyLoading(false);
    }
  };

  // Shared Post-Verification Profile Resolution & Routing
  const completeVerifiedPhoneLogin = async (
    result: { success: boolean; user?: any; profile?: UserProfile; error?: string },
    clean10: string
  ) => {
    if (hasCompletedPhoneAuthRef.current) return;
    if (!result.success) {
      setError(result.error || 'The OTP code is invalid or has expired. Please try again.');
      return;
    }

    hasCompletedPhoneAuthRef.current = true;
    cancelScheduledAutoVerify();
    stopNativeSmsOtpAutofill();
    resetRecaptchaVerifier();

    // Blur focused OTP/phone input cleanly before triggering navigation/unmount so Android
    // WebView's AutofillSession & soft keyboard close gracefully without crashing MainActivity.
    try {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    } catch {}

    let existingProfile: any = null;
    try {
      const resolveRes = await fetch(apiUrl('/api/auth/resolve-phone-user'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: clean10 })
      });
      if (resolveRes.ok) {
        const rData = await resolveRes.json().catch(() => null);
        if (rData?.exists && rData?.profile) {
          existingProfile = rData.profile;
        }
      }
    } catch (checkErr) {
      console.debug('[User check notice]:', checkErr);
    }

    const existingFullName = (existingProfile?.full_name || result.profile?.name || '').trim();
    const isExistingUser = Boolean(
      existingProfile?.user_id &&
      existingFullName &&
      existingFullName.toLowerCase() !== 'customer' &&
      !existingFullName.toLowerCase().startsWith('giriraj')
    );

    if (isExistingUser) {
      saveTermsAgreed(true);
      const finalName = existingFullName;
      const finalEmail = (existingProfile?.email && !existingProfile.email.includes('@girirajpower.internal'))
        ? existingProfile.email
        : (result.profile?.email && !result.profile.email.includes('@girirajpower.internal') ? result.profile.email : '');
      // onAuthSuccess in App.tsx performs flushSync + single authoritative navigate(targetRedirect, { replace: true })
      onAuthSuccess(`+91${clean10}`, finalName, finalEmail, result.user);
    } else {
      setOnboardingPhone(clean10);
      setOnboardingName('');
      setOnboardingEmail(result.profile?.email && !result.profile.email.includes('@girirajpower.internal') ? result.profile.email : '');
      setOnboardingDob('');
      setIsPhoneLocked(true);
      setAuthStep('personal_info');
      resetMessages();
    }
  };

  // --- 2. SEND PHONE OTP (FIREBASE PHONE AUTH ONLY) ---
  const handleSendPhoneOtp = async () => {
    if (isSendingOtpRef.current) return;
    resetMessages();

    const parsedPhone = parseIndianMobileNumber(identifier);
    if (!parsedPhone.valid) {
      setError(parsedPhone.error || 'Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    const clean10 = parsedPhone.clean10;
    const isResendAttempt = otpSent && showSecondField;
    const effectiveCaptchaMode: RecaptchaDisplayMode = isResendAttempt ? 'invisible' : captchaMode;

    // In Visible Captcha mode on web (escalated after invisible failure), require solving the captcha first
    const resolvedCaptchaStatus: RecaptchaWidgetStatus =
      effectiveCaptchaMode === 'visible' && !isCapacitorNative && isVisibleRecaptchaVerified(DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID)
        ? 'verified'
        : captchaStatus;

    if (
      !canSubmitWithVisibleRecaptcha({
        captchaMode: effectiveCaptchaMode,
        captchaStatus: resolvedCaptchaStatus,
        isNativePlatform: isCapacitorNative
      })
    ) {
      setCaptchaHighlight(true);
      setError('Please complete the Firebase captcha box above to verify your device before requesting OTP.');
      return;
    }

    // On web resend, always allocate a fresh reCAPTCHA slot cleanly
    if (isResendAttempt && !isCapacitorNative) {
      resetRecaptchaVerifier(DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID);
    }

    hasCompletedPhoneAuthRef.current = false;
    isVerifyingOtpRef.current = false;
    isSendingOtpRef.current = true;
    setCaptchaHighlight(false);
    setIsLoading(true);
    setIsWaitingOtp(true);
    setOtpAttemptId((prev) => prev + 1);

    let keepLoadingForAutoVerify = false;
    let codeDispatchedOrSettled = false;
    let autoFilledInAttempt = false;

    clearSlowSendTimer();
    if (isCapacitorNative) {
      slowSendTimerRef.current = setTimeout(() => {
        if (!codeDispatchedOrSettled && isSendingOtpRef.current) {
          setInfoMessage(NATIVE_SLOW_SEND_INFO_MESSAGE);
        }
      }, NATIVE_SLOW_SEND_NOTICE_MS);
    }

    try {
      const targetCaptchaContainerId =
        effectiveCaptchaMode === 'visible'
          ? DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID
          : DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID;

      const res = await sendFirebasePhoneOtp(clean10, targetCaptchaContainerId, {
        purpose: 'login',
        recaptchaMode: effectiveCaptchaMode,
        onAutoFillOtp: (autoCode) => {
          codeDispatchedOrSettled = true;
          autoFilledInAttempt = true;
          clearSlowSendTimer();
          if (hasCompletedPhoneAuthRef.current) return;
          setInfoMessage(null);
          setShowSecondField(true);
          setOtpSent(true);
          setOtpCode(autoCode);
        },
        onNativeVerificationCompleted: async (nativeResult) => {
          codeDispatchedOrSettled = true;
          clearSlowSendTimer();
          if (hasCompletedPhoneAuthRef.current) return;
          // Never drop a successful native auto-verification even if a manual/autofill verify
          // started concurrently; only suppress concurrent error overwrite.
          if (!nativeResult.success && isVerifyingOtpRef.current) return;
          isVerifyingOtpRef.current = true;
          setIsLoading(true);
          try {
            await completeVerifiedPhoneLogin(nativeResult, clean10);
          } catch (nativeErr: unknown) {
            const msg = nativeErr instanceof Error ? nativeErr.message : 'Automatic OTP verification failed. Please try again.';
            setError(msg);
          } finally {
            isVerifyingOtpRef.current = false;
            setIsLoading(false);
          }
        }
      });

      codeDispatchedOrSettled = true;
      clearSlowSendTimer();

      if (!res.success) {
        setIsWaitingOtp(false);
        stopNativeSmsOtpAutofill();
        setInfoMessage(null);
        if (res.isRateLimited) {
          setOtpCooldown(OTP_RESEND_COOLDOWN_SECONDS);
          setError(res.error || RATE_LIMIT_ERROR_MESSAGE);
        } else if (
          shouldEscalateToVisibleRecaptcha({
            errorCode: res.diagnostic?.code,
            errorMessage: res.error,
            currentMode: effectiveCaptchaMode,
            isNativePlatform: isCapacitorNative
          })
        ) {
          setOtpSent(false);
          setShowSecondField(false);
          setCaptchaMode('visible');
          setCaptchaHighlight(true);
          setCaptchaMountNonce((prev) => prev + 1);
          setInfoMessage('Device verification needs manual confirmation. Please tick the captcha box below and tap Get OTP.');
        } else {
          if (effectiveCaptchaMode === 'visible' && !isCapacitorNative) {
            setCaptchaStatus('idle');
            setCaptchaMountNonce((prev) => prev + 1);
          }
          setError(res.error || 'Failed to send OTP to mobile number. Please try again.');
        }
      } else if (res.autoVerified) {
        const phone = res.formattedPhone || formatToE164Phone(clean10);
        setSentToPhone(phone);
        setOtpCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        setInfoMessage(null);
        if (isVerifyingOtpRef.current && !hasCompletedPhoneAuthRef.current) {
          keepLoadingForAutoVerify = true;
        }
      } else {
        const phone = res.formattedPhone || formatToE164Phone(clean10);
        setSentToPhone(phone);
        setOtpSent(true);
        setShowSecondField(true);
        setOtpCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        setInfoMessage(null);
        if (!autoFilledInAttempt) {
          setOtpCode('');
        }
        setCaptchaStatus('idle');
      }
    } catch (err: unknown) {
      codeDispatchedOrSettled = true;
      clearSlowSendTimer();
      setIsWaitingOtp(false);
      stopNativeSmsOtpAutofill();
      setInfoMessage(null);
      if (effectiveCaptchaMode === 'visible' && !isCapacitorNative) {
        setCaptchaStatus('idle');
        setCaptchaMountNonce((prev) => prev + 1);
      }
      const msg = err instanceof Error ? err.message : 'Failed to send OTP.';
      setError(msg);
    } finally {
      codeDispatchedOrSettled = true;
      clearSlowSendTimer();
      isSendingOtpRef.current = false;
      if (!keepLoadingForAutoVerify) {
        setIsLoading(false);
      }
    }
  };

  // --- 3. VERIFY PHONE OTP & DETECT IF NEW OR EXISTING USER ---
  const handleVerifyPhoneOtp = async (overrideOtp?: string) => {
    cancelScheduledAutoVerify();
    if (isVerifyingOtpRef.current || hasCompletedPhoneAuthRef.current) return;

    resetMessages();
    const phone = sentToPhone || formatToE164Phone(identifier);
    const cleanOtp = extractOtpDigits(overrideOtp ?? otpCode);
    const clean10 = phone.replace(/\D/g, '').slice(-10);

    if (!cleanOtp || cleanOtp.length < 6) {
      setError('Please enter the complete 6-digit verification code.');
      return;
    }

    try {
      secondInputRef.current?.blur();
    } catch {}

    isVerifyingOtpRef.current = true;
    setIsLoading(true);
    try {
      const result = await verifyFirebaseOtpAndBridgeToSupabase(cleanOtp, undefined, phone);
      await completeVerifiedPhoneLogin(result, clean10);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to verify OTP.';
      setError(msg);
    } finally {
      isVerifyingOtpRef.current = false;
      setIsLoading(false);
    }
  };

  latestVerifyPhoneOtpRef.current = handleVerifyPhoneOtp;

  // --- 4. SAVE NEW USER PROFILE (PHONE ONBOARDING NEXT PAGE) ---
  const handleSavePhoneOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanName = onboardingName.trim();
    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }

    const clean10 = onboardingPhone.replace(/\D/g, '').slice(-10);
    const formattedPhone = `+91${clean10}`;
    const cleanEmail = onboardingEmail.trim().toLowerCase();

    setIsLoading(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const userMeta = authData?.user?.user_metadata || {};
      const currentUserId = userMeta.master_user_id || userMeta.linked_user_id || authData?.user?.id || `uid_${clean10}`;

      // 1. If user provided optional password, save it in Supabase Auth
      if (onboardingPassword && onboardingPassword.length >= 6) {
        try {
          await supabase.auth.updateUser({ password: onboardingPassword });
        } catch (pwErr) {
          console.warn('[Optional password save]:', pwErr);
        }
      }

      // 2. Save profile in Supabase
      const finalizedProfile: UserProfile = {
        id: currentUserId,
        phone: formattedPhone,
        phoneVerified: true,
        name: cleanName,
        email: cleanEmail || undefined,
        emailVerified: Boolean(cleanEmail)
      };

      saveUserProfile(finalizedProfile, `uid_${currentUserId}`);
      saveUserProfile(finalizedProfile, `phone_${clean10}`);

      try {
        await supabase.from('user_profiles').upsert(
          {
            user_id: currentUserId,
            phone: formattedPhone,
            full_name: cleanName,
            email: cleanEmail || null,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'user_id' }
        );
      } catch (sbErr) {
        console.warn('[Supabase user_profiles upsert]:', sbErr);
      }

      // 3. Synchronize to backend server (updates Supabase and Firebase Firestore)
      fetch(apiUrl('/api/user-profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: currentUserId,
          phone: formattedPhone,
          full_name: cleanName,
          email: cleanEmail || null
        })
      }).catch(() => {});

      // 4. Cross-share with Firebase on backend server
      fetch(apiUrl('/api/auth/sync-user-to-firebase'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUserId,
          profile: {
            phone: formattedPhone,
            full_name: cleanName,
            email: cleanEmail || undefined
          }
        })
      }).catch(() => {});

      // Send welcome email strictly to new user joining SmartRun for the first time
      if (cleanEmail && !cleanEmail.includes('@girirajpower.internal')) {
        try {
          sessionStorage.setItem('smartrun_just_registered', 'true');
        } catch {}
        sendWelcomeEmail({
          email: cleanEmail,
          name: cleanName,
          userId: currentUserId,
          isNewAccount: true,
        }).catch(() => {});
      }

      saveTermsAgreed(true);
      onAuthSuccess(formattedPhone, cleanName, cleanEmail || undefined, authData?.user, { isNewRegistration: true });
      navigate(getPostAuthRedirect(), { replace: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save profile.';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // --- 5. PASSWORD SIGN IN (MOBILE NUMBER) ---
  const handlePhonePasswordLogin = async (clean10: string) => {
    if (!password) {
      setError('Please enter your account password.');
      return;
    }

    setIsLoading(true);
    resetMessages();
    try {
      const formattedPhone = `+91${clean10}`;
      // 1. Primary: Server-side authentication
      try {
        const srvRes = await fetch(apiUrl('/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: clean10, password })
        });
        const srvData = await srvRes.json().catch(() => null);

        if (srvData && srvData.success && srvData.user) {
          if (srvData.sessionToken) {
            setServerAuthToken(srvData.sessionToken);
          }
          if (srvData.session) {
            await supabase.auth.setSession(srvData.session).catch(() => {});
          }
          const resolvedName = srvData.profile?.full_name || srvData.profile?.name || srvData.user?.user_metadata?.full_name || 'Customer';
          const finalEmail = srvData.profile?.email && !srvData.profile.email.includes('@girirajpower.internal')
            ? srvData.profile.email
            : undefined;

          saveTermsAgreed(true);
          navigate(getPostAuthRedirect(), { replace: true });
          onAuthSuccess(formattedPhone, resolvedName, finalEmail, srvData.user);
          return;
        } else if (srvData && !srvData.success && srvRes.status === 401) {
          setError(srvData.error || 'Incorrect password or account not found. Please sign in with SMS OTP instead.');
          setIsLoading(false);
          return;
        }
      } catch (srvErr) {
        console.warn('[Server Auth Login] Server unreachable, attempting client fallback:', srvErr);
      }

      // 2. Client fallback
      let targetEmail = `p${clean10}@girirajpower.internal`;
      let userFullName = '';

      const resolveRes = await fetch(apiUrl('/api/auth/resolve-phone-user'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: clean10 })
      }).catch(() => null);

      if (resolveRes && resolveRes.ok) {
        const resolveData = await resolveRes.json().catch(() => null);
        if (resolveData?.profile?.email && !resolveData.profile.email.includes('@girirajpower.internal')) {
          targetEmail = resolveData.profile.email;
        }
        userFullName = resolveData?.profile?.full_name || '';
      }

      let { data, error: signInErr } = await supabase.auth.signInWithPassword({
        email: targetEmail,
        password: password
      });

      if (signInErr) {
        const candidates = [`p${clean10}@girirajpower.internal`, `phone_${clean10}@girirajpower.internal`];
        for (const candidateEmail of candidates) {
          if (candidateEmail === targetEmail) continue;
          const fallbackRes = await supabase.auth.signInWithPassword({
            email: candidateEmail,
            password: password
          });
          if (!fallbackRes.error && fallbackRes.data?.user) {
            data = fallbackRes.data;
            signInErr = null;
            targetEmail = candidateEmail;
            break;
          }
        }
      }

      if (signInErr) {
        setError('Incorrect password or account not found. Please sign in with SMS OTP instead.');
      } else if (data?.user) {
        const resolvedName = userFullName || data.user.user_metadata?.full_name || 'Customer';
        const finalEmail = targetEmail.includes('@girirajpower.internal') ? undefined : targetEmail;

        saveTermsAgreed(true);
        navigate(getPostAuthRedirect(), { replace: true });
        onAuthSuccess(formattedPhone, resolvedName, finalEmail, data.user);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Login failed. Please check your password.';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // --- 6. PASSWORD SIGN IN (EMAIL) ---
  const handleEmailSignIn = async (cleanEmail: string) => {
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setIsLoading(true);
    resetMessages();
    try {
      // 1. Primary: Server-side authentication
      try {
        const srvRes = await fetch(apiUrl('/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: cleanEmail, password })
        });
        const srvData = await srvRes.json().catch(() => null);

        if (srvData && srvData.success && srvData.user) {
          if (srvData.sessionToken) {
            setServerAuthToken(srvData.sessionToken);
          }
          if (srvData.session) {
            await supabase.auth.setSession(srvData.session).catch(() => {});
          }
          const userFullName =
            srvData.profile?.full_name ||
            srvData.profile?.name ||
            srvData.user.user_metadata?.full_name ||
            cleanEmail.split('@')[0] ||
            'Customer';
          const finalPhone = srvData.profile?.phone || srvData.user.phone || srvData.user.user_metadata?.phone || '';

          saveTermsAgreed(true);
          navigate(getPostAuthRedirect(), { replace: true });
          onAuthSuccess(finalPhone, userFullName, cleanEmail, srvData.user);
          return;
        }
      } catch (srvErr) {
        console.warn('[Server Auth Login] Server unreachable, attempting client fallback:', srvErr);
      }

      // 2. Client fallback
      const { data, error: loginError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: password,
      });

      if (loginError) {
        // If login failed due to invalid credentials, check if user exists on server
        let userExistsOnServer = false;
        try {
          const res = await fetch(apiUrl('/api/auth/resolve-google-user'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanEmail })
          });
          if (res.ok) {
            const d = await res.json().catch(() => null);
            if (d?.exists && d?.profile?.full_name) {
              userExistsOnServer = true;
            }
          }
        } catch {}

        if (userExistsOnServer) {
          setError('Incorrect password for this email. Please check your password or reset it.');
        } else {
          // NEW USER via EMAIL (not found in server) -> Go to Personal Info page!
          setOnboardingEmailAddr(cleanEmail);
          setOnboardingEmailPw(password);
          setOnboardingPhone('');
          setOnboardingName('');
          setOnboardingDob('');
          setIsPhoneLocked(false);
          setAuthStep('personal_info');
          resetMessages();
        }
      } else if (data.user) {
        // User logged in via Email
        const userFullName =
          data.user.user_metadata?.full_name ||
          data.user.user_metadata?.name ||
          '';
        const finalPhone = data.user.phone || data.user.user_metadata?.phone || '';

        // If email user has not completed profile, direct to personal_info
        if (!userFullName || userFullName.trim().toLowerCase() === 'customer' || !finalPhone) {
          setOnboardingEmailAddr(cleanEmail);
          setOnboardingEmailPhone(finalPhone);
          setOnboardingName(userFullName && userFullName.trim().toLowerCase() !== 'customer' ? userFullName : '');
          setOnboardingDob('');
          setIsPhoneLocked(Boolean(finalPhone));
          setAuthStep('personal_info');
          resetMessages();
          return;
        }

        // Cross-share with Firebase in background
        fetch(apiUrl('/api/user-profile'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: data.user.id,
            email: cleanEmail,
            full_name: userFullName,
            phone: finalPhone || null
          })
        }).catch(() => {});

        saveTermsAgreed(true);
        navigate(getPostAuthRedirect(), { replace: true });
        onAuthSuccess(finalPhone, userFullName, cleanEmail, data.user);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid email or password.';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // --- 7. SAVE NEW USER PROFILE (EMAIL ONBOARDING NEXT PAGE) ---
  const handleSaveEmailOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanName = onboardingEmailName.trim();
    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }

    const clean10 = onboardingEmailPhone.replace(/\D/g, '').slice(-10);
    if (!clean10 || clean10.length !== 10) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }

    if (!onboardingEmailPw || onboardingEmailPw.length < 6) {
      setError('Please enter a password with at least 6 characters.');
      return;
    }

    setIsLoading(true);
    try {
      const formattedPhone = `+91${clean10}`;
      const cleanEmail = onboardingEmailAddr.trim().toLowerCase();

      // 1. Primary: Server-side registration endpoint
      let regUser: any = null;
      try {
        const regRes = await fetch(apiUrl('/api/auth/register'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            phone: formattedPhone,
            fullName: cleanName,
            password: onboardingEmailPw
          })
        });
        const regData = await regRes.json().catch(() => null);
        if (regData && regData.success && regData.user) {
          regUser = regData.user;
          if (regData.session) {
            await supabase.auth.setSession(regData.session).catch(() => {});
          }
        }
      } catch (regErr) {
        console.warn('[Server Auth Register] Server unreachable, attempting client fallback:', regErr);
      }

      // 2. Client fallback if server registration was not used
      if (!regUser) {
        const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
          email: cleanEmail,
          password: onboardingEmailPw,
          options: {
            data: {
              full_name: cleanName,
              phone: formattedPhone
            }
          }
        });

        if (signUpErr && !signUpErr.message.includes('already registered')) {
          setError(signUpErr.message || 'Failed to create account.');
          setIsLoading(false);
          return;
        }
        regUser = signUpData?.user;
      }

      const userId = regUser?.id || `uid_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

      // 2. Save profile in Supabase
      const finalizedProfile: UserProfile = {
        id: userId,
        phone: formattedPhone,
        phoneVerified: true,
        name: cleanName,
        email: cleanEmail,
        emailVerified: true
      };

      saveUserProfile(finalizedProfile, `uid_${userId}`);
      saveUserProfile(finalizedProfile, `phone_${clean10}`);

      try {
        await supabase.from('user_profiles').upsert(
          {
            user_id: userId,
            phone: formattedPhone,
            full_name: cleanName,
            email: cleanEmail,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'user_id' }
        );
      } catch (sbErr) {
        console.warn('[Supabase user_profiles upsert]:', sbErr);
      }

      // 3. Synchronize to backend server (updates Supabase and Firebase Firestore)
      fetch(apiUrl('/api/user-profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId,
          phone: formattedPhone,
          full_name: cleanName,
          email: cleanEmail
        })
      }).catch(() => {});

      // 4. Cross-share with Firebase on backend server
      fetch(apiUrl('/api/auth/sync-user-to-firebase'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: userId,
          profile: {
            phone: formattedPhone,
            full_name: cleanName,
            email: cleanEmail
          }
        })
      }).catch(() => {});

      // Send welcome email strictly to new user joining SmartRun for the first time
      if (cleanEmail && !cleanEmail.includes('@girirajpower.internal')) {
        try {
          sessionStorage.setItem('smartrun_just_registered', 'true');
        } catch {}
        sendWelcomeEmail({
          email: cleanEmail,
          name: cleanName,
          userId: userId,
          isNewAccount: true,
        }).catch(() => {});
      }

      saveTermsAgreed(true);
      onAuthSuccess(formattedPhone, cleanName, cleanEmail, regUser, { isNewRegistration: true });
      navigate(getPostAuthRedirect(), { replace: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save account.';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // --- 8. PRIMARY FORM SUBMIT DISPATCHER ---
  const handlePrimarySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    if (!termsAgreed) {
      try {
        (document.activeElement as HTMLElement | null)?.blur?.();
      } catch {}
      isInputFocusedRef.current = false;
      setIsKeyboardOpen(false);
      setContainerTopPx(0);
      setContainerHeightPx(null);
      setCardMaxHeightPx(null);
      setCollapseExtras(false);
      triggerTermsPinkBlink();
      scrollTermsConsentIntoView();
      setError('Please agree to the Privacy Policy and Terms of Service of SmartRun to continue.');
      return;
    }

    let cleanId = cleanAutofillPhone(identifier.trim());
    const isPhone = isPhoneInput(cleanId);

    if (isPhone) {
      if (!otpSent || !showSecondField) {
        await handleSendPhoneOtp();
      } else {
        await handleVerifyPhoneOtp();
      }
    } else {
      const cleanEmail = cleanId.toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        setError('Please enter a valid mobile number or email address.');
        return;
      }
      if (!showSecondField) {
        setShowSecondField(true);
      } else {
        await handleEmailSignIn(cleanEmail);
      }
    }
  };

  // --- 9. FORGOT PASSWORD HANDLER ---
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = forgotEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      setError('Please enter your account email.');
      return;
    }

    setIsLoading(true);
    try {
      const isNative = typeof window !== 'undefined' && Capacitor.isNativePlatform();
      const redirectTo = isNative
        ? 'https://www.smartrun.in/reset-password?target=app&source=android_app'
        : 'https://www.smartrun.in/reset-password?client=web';

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo,
      });

      if (resetError) {
        setError(resetError.message || 'Failed to send reset link.');
      } else {
        setInfoMessage(`Password reset link sent to ${cleanEmail}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to send reset link.';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const isAnyLoading = isLoading || isGoogleLoading || isPasskeyLoading;
  const isPhone = isPhoneInput(identifier);
  const isFillingSecond = showSecondField;
  const isTypingSecond = (isPhone && otpCode.length > 0) || (!isPhone && password.length > 0);
  const isMotorcyclePassing = isLoading && showSecondField;

  // Progressive approach: as user enters digits/chars, rider rolls closer to the bracket gate (0px to 17px)
  const typingProgress = isPhone
    ? Math.min((otpCode.length || 0) / 6, 1)
    : Math.min((password.length || 0) / 6, 1);
  const riderApproachX = isMotorcyclePassing ? 38 : typingProgress * 17;

  if (authStep === 'personal_info') {
    return (
      <PersonalInfoPage
        initialPhone={onboardingPhone || onboardingEmailPhone}
        initialName={onboardingName || onboardingEmailName}
        initialEmail={onboardingEmail || onboardingEmailAddr}
        initialDob={onboardingDob}
        isPhoneVerified={isPhoneLocked}
        onSuccess={(ph, nm, em, u) => {
          saveTermsAgreed(true);
          onAuthSuccess(ph, nm, em, u);
          navigate(getPostAuthRedirect(), { replace: true });
        }}
        onBack={() => {
          clearSlowSendTimer();
          hasCompletedPhoneAuthRef.current = false;
          isVerifyingOtpRef.current = false;
          clearPendingPhoneOtpSession();
          stopNativeSmsOtpAutofill();
          setOtpSent(false);
          setShowSecondField(false);
          setOtpCode('');
          setSentToPhone('');
          setCaptchaMode('invisible');
          setOtpCooldown(0);
          setIsWaitingOtp(false);
          setAuthStep('primary');
          resetMessages();
        }}
      />
    );
  }

  const mobileViewportWrapperStyle: React.CSSProperties | undefined =
    containerHeightPx !== null
      ? {
          top: `${containerTopPx}px`,
          height: `${containerHeightPx}px`,
        }
      : undefined;

  const mobileCardStyle: React.CSSProperties | undefined =
    cardMaxHeightPx !== null
      ? {
          maxHeight: `${cardMaxHeightPx}px`,
        }
      : undefined;

  return (
    <div
      data-android-app={isAndroidApp ? 'true' : 'false'}
      data-keyboard-open={isKeyboardOpen ? 'true' : 'false'}
      style={mobileViewportWrapperStyle}
      className="fixed inset-x-0 top-0 h-[100dvh] sm:static sm:inset-auto sm:h-auto sm:min-h-[100dvh] bg-[#ffcc00] sm:bg-[linear-gradient(135deg,#ffcc00_0%,#ffcc00_50%,#f8fafc_50%,#f8fafc_100%)] flex flex-col items-center justify-end sm:justify-center sm:py-6 xl:py-8 sm:relative overflow-hidden sm:overflow-x-hidden sm:overflow-y-auto overscroll-none sm:overscroll-contain"
    >
      <SEOHead
        title="Sign In / Register | SmartRun Express Electricals"
        description="Sign in to your SmartRun account with mobile OTP, email, or Google to track express delivery orders, manage addresses, and access wholesale pricing."
        keywords="smartrun login, smartrun signup, electrical depot account, mobile otp login"
      />

      {/* Top Back Navigation Button - Pinned inside visualViewport wrapper on mobile so it never pans off-screen */}
      <div
        className={`absolute sm:fixed z-40 login-safe-top-anchor ${
          isNativeApp ? 'login-safe-top-native' : ''
        }`}
      >
        <button
          type="button"
          id="login-back-store-btn"
          aria-label={authStep !== 'primary' ? 'Back' : 'Back to Store'}
          onClick={() => {
            if (authStep !== 'primary') {
              setAuthStep('primary');
              resetMessages();
            } else {
              resetRecaptchaVerifier();
              stopNativeSmsOtpAutofill();
              navigate('/', { replace: true });
            }
          }}
          className="group w-11 h-11 rounded-full login-liquid-glass-btn text-slate-900 hover:text-black transition-[transform,background,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer flex items-center justify-center hover:scale-[1.06] active:scale-[0.92] touch-manipulation will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40"
          title={authStep !== 'primary' ? 'Back' : 'Back to Store'}
        >
          <ChevronLeft className="relative z-10 w-6 h-6 stroke-[2.6] -translate-x-[1px] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-x-[2.5px]" />
        </button>
      </div>

      {/* Hero Section Background: Anchored inside visualViewport wrapper; tap yellow backdrop to dismiss keyboard */}
      <LoginHeroBanner
        isKeyboardOpen={isKeyboardOpen}
        isAndroidApp={isAndroidApp}
        onBackdropTap={handleDismissKeyboard}
      />

      {/* Main Login Bottom-Sheet Card: Hugs the top of the phone keyboard with zero gap and keeps inputs visible */}
      <div
        ref={loginCardRef}
        style={mobileCardStyle}
        className={`relative z-10 mt-auto sm:mt-[-20px] w-full max-w-none sm:max-w-md xl:max-w-[480px] 2xl:max-w-[500px] min-h-0 flex-none flex flex-col justify-start bg-white rounded-t-[28px] sm:rounded-[28px] mb-0 sm:mb-0 scroll-mb-6 sm:scroll-mb-8 border-t sm:border border-slate-100/90 shadow-[0_-10px_30px_-14px_rgba(15,23,42,0.12)] sm:shadow-[0_14px_40px_-12px_rgba(15,23,42,0.14)] px-6 sm:px-7 xl:px-8 max-h-[calc(100dvh-108px)] sm:max-h-none overflow-y-auto overscroll-contain scroll-smooth [-webkit-overflow-scrolling:touch] sm:overflow-visible space-y-3 sm:space-y-3.5 xl:space-y-4 sm:py-6 xl:py-7 ${
          isKeyboardOpen
            ? 'pt-3.5 pb-4'
            : 'pt-5 pb-[calc(var(--safe-area-bottom,env(safe-area-inset-bottom,0px))+1.5rem)]'
        }`}
      >
        {/* Subtle native bottom-sheet handle bar on mobile */}
        <div
          aria-hidden="true"
          className="w-10 h-1 rounded-full bg-slate-200/90 mx-auto -mt-1 mb-0.5 sm:hidden shrink-0"
        />

        {/* Onboarding Subtitle */}
        {(authStep === 'onboarding_phone' || authStep === 'onboarding_email') && (
          <div className="text-center pt-0 pb-0 shrink-0">
            {authStep === 'onboarding_phone' && (
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                Mobile number +91 {onboardingPhone} verified. Fill details to finish.
              </p>
            )}
            {authStep === 'onboarding_email' && (
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                New to SmartRun? Fill in your details to create your account.
              </p>
            )}
          </div>
        )}

        {/* Feedback Messages */}
        {infoMessage && (
          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-start gap-2 animate-in fade-in shrink-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{infoMessage}</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold animate-in fade-in leading-relaxed shrink-0">
            {error}
          </div>
        )}

        {/* =========================================================================
            VIEW 1: PRIMARY LOGIN FORM (HYBRID MOBILE OTP / EMAIL / PASSWORD)
           ========================================================================= */}
        {authStep === 'primary' && (
          <div className="space-y-3.5 shrink-0 pb-1">
            <form ref={primaryFormRef} onSubmit={handlePrimarySubmit} className="space-y-4">
              {/* Field 1: Mobile Number or Email */}
              <div>
                <label className="block text-xs font-bold text-slate-800 tracking-wider mb-1">
                  Sign In
                </label>
                <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                  {isPhone ? (
                    <Phone className="w-5 h-5 text-slate-400 shrink-0 mr-2" />
                  ) : (
                    <Mail className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                  )}
                  {isPhone && !identifier.trim().startsWith('+91') && (
                    <span className="text-sm font-bold text-slate-700 mr-2 pr-2 border-r border-slate-200 select-none shrink-0">
                      +91
                    </span>
                  )}
                  <input
                    ref={primaryInputRef}
                    id="login-identifier-input"
                    type={isPhone ? 'tel' : 'text'}
                    autoComplete={
                      isPhone
                        ? (isNativeApp ? 'tel' : 'tel webauthn')
                        : (isNativeApp ? 'username' : 'username webauthn')
                    }
                    enterKeyHint={showSecondField ? 'done' : isPhone ? 'send' : 'next'}
                    placeholder="10-digit mobile number or email"
                    value={identifier}
                    onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                    onBlur={handleInputBlurTrack}
                    onChange={(e) => {
                      let val = e.target.value;
                      if (!val.includes('@')) {
                        const digits = val.replace(/[^0-9]/g, '');
                        if (digits.length === 11 && digits.startsWith('0')) {
                          val = digits.slice(1);
                        }
                        if (!isCapacitorNative && captchaMode === 'invisible' && digits.length >= 6) {
                          prewarmRecaptchaVerifier(DEFAULT_INVISIBLE_RECAPTCHA_CONTAINER_ID);
                        }
                      }
                      setIdentifier(val);
                      resetMessages();
                      if (
                        shouldResetOtpSessionOnIdentifierChange({
                          otpSent,
                          sentToPhone,
                          nextIdentifier: val
                        })
                      ) {
                        clearSlowSendTimer();
                        cancelScheduledAutoVerify();
                        stopNativeSmsOtpAutofill();
                        clearPendingPhoneOtpSession();
                        setOtpSent(false);
                        setShowSecondField(false);
                        setOtpCode('');
                        setSentToPhone('');
                        setCaptchaMode('invisible');
                        setOtpCooldown(0);
                        setIsWaitingOtp(false);
                      } else if (!otpSent) {
                        const existingPending = getPendingPhoneOtpSession();
                        if (
                          existingPending &&
                          shouldClearPendingSessionOnPhoneChange({
                            pendingPhone10: existingPending.phone10,
                            nextIdentifier: val
                          })
                        ) {
                          clearPendingPhoneOtpSession();
                        }
                      }
                      if (!isPhoneInput(val) && val.includes('@')) {
                        setShowSecondField(true);
                      }
                    }}
                    className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    required
                  />
                  {identifier.length > 0 && !isAnyLoading && (
                    <button
                      type="button"
                      onClick={handleClearIdentifier}
                      aria-label="Clear mobile number or email"
                      className="p-1.5 -mr-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full transition-colors cursor-pointer shrink-0 touch-manipulation"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Simple Inline Firebase reCAPTCHA Iframe (Present alongside hidden #recaptcha-container) */}
              <div
                id="login-captcha-box-wrapper"
                data-captcha-mode={captchaMode}
                data-captcha-status={captchaStatus}
                className={
                  !isCapacitorNative && isPhone && !otpSent && captchaMode === 'visible'
                    ? 'flex flex-col items-center justify-center pt-0.5'
                    : 'hidden'
                }
              >
                <div
                  id="login-visible-captcha-panel"
                  aria-hidden={isCapacitorNative || !isPhone || otpSent || captchaMode !== 'visible'}
                  className={`relative w-full flex flex-col items-center justify-center rounded-lg transition-shadow duration-200 ${
                    captchaHighlight ? 'ring-2 ring-amber-400/80 py-1' : ''
                  }`}
                >
                  {captchaStatus === 'loading' && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center">
                      <Loader2 className="w-4 h-4 text-amber-500 animate-spin" />
                    </div>
                  )}

                  <div
                    id={DEFAULT_VISIBLE_RECAPTCHA_CONTAINER_ID}
                    className="w-full min-h-[78px] flex items-center justify-center max-[370px]:scale-[0.88] origin-center"
                  />

                  {(captchaStatus === 'expired' || captchaStatus === 'error') && (
                    <button
                      type="button"
                      onClick={() => {
                        setCaptchaError(null);
                        setCaptchaHighlight(false);
                        setCaptchaMountNonce((n) => n + 1);
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{captchaError ? 'Retry' : 'Reload'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Second Field: SMS OTP for Mobile Number, or Password for Email */}
              <div className={showSecondField ? 'space-y-1 block animate-in fade-in duration-200' : 'hidden'}>
                <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                  {isPhone ? 'SMS OTP CODE' : 'PASSWORD'}
                </label>

                {isPhone ? (
                  /* Mobile OTP Input (Supports WebOTP, Native Auto-Retrieval, OS AutoFill, & Smart Paste) */
                  <div>
                    <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                      <KeyRound className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                      <input
                        ref={secondInputRef}
                        id="login-otp-input"
                        name="one-time-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        enterKeyHint="done"
                        aria-label="6-digit SMS OTP code"
                        pattern="[0-9]*"
                        placeholder="Enter 6-digit OTP"
                        value={otpCode}
                        onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                        onBlur={handleInputBlurTrack}
                        onPaste={(e) => {
                          const pasted = e.clipboardData?.getData('text') || '';
                          if (!pasted) return;
                          e.preventDefault();
                          const digits = extractOtpDigits(pasted);
                          setOtpCode(digits);
                          if (error) setError(null);
                          if (digits.length === 6) {
                            scheduleAutoVerifyOtp(digits);
                          }
                        }}
                        onChange={(e) => {
                          const digits = extractOtpDigits(e.target.value);
                          setOtpCode(digits);
                          if (error) setError(null);
                          if (digits.length === 6) {
                            scheduleAutoVerifyOtp(digits);
                          } else {
                            cancelScheduledAutoVerify();
                          }
                        }}
                        className="w-full bg-transparent py-2 text-base sm:text-sm font-semibold tracking-widest text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        required={showSecondField && isPhone}
                      />
                      {otpCode.length > 0 && (
                        <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full shrink-0 select-none">
                          {otpCode.length}/6
                        </span>
                      )}
                    </div>

                    <div className="flex justify-between items-center gap-2 pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          clearSlowSendTimer();
                          cancelScheduledAutoVerify();
                          stopNativeSmsOtpAutofill();
                          clearPendingPhoneOtpSession();
                          resetRecaptchaVerifier();
                          setOtpSent(false);
                          setIsWaitingOtp(false);
                          setCaptchaMode('invisible');
                          setShowSecondField(false);
                          setOtpCode('');
                          resetMessages();
                        }}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-[transform,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 cursor-pointer whitespace-nowrap shrink-0 touch-manipulation"
                      >
                        Change number
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                          <span>OTP Sent</span>
                        </span>
                        <span aria-hidden="true" className="h-3 w-px bg-slate-200 shrink-0" />
                        <button
                          type="button"
                          onClick={handleSendPhoneOtp}
                          disabled={otpCooldown > 0 || isLoading}
                          className={`text-xs whitespace-nowrap tabular-nums transition-[transform,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] touch-manipulation ${
                            otpCooldown > 0 || isLoading
                              ? 'text-slate-400 font-semibold cursor-not-allowed'
                              : 'text-amber-600 hover:text-amber-700 font-bold underline underline-offset-2 decoration-amber-400/70 active:scale-95 cursor-pointer'
                          }`}
                        >
                          {otpCooldown > 0 ? `Resend OTP (${otpCooldown}s)` : 'Resend OTP'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Password Input for Email */
                  <div>
                    <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                      <Lock className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                      <input
                        ref={secondInputRef}
                        type={showPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        value={password}
                        enterKeyHint="done"
                        onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                        onBlur={handleInputBlurTrack}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        required={showSecondField && !isPhone}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded-full transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-100 active:scale-90 cursor-pointer shrink-0 touch-manipulation"
                        tabIndex={-1}
                      >
                        {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>
                    </div>

                    <div className="flex justify-between items-center pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSecondField(false);
                          setPassword('');
                          resetMessages();
                        }}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-[transform,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 cursor-pointer touch-manipulation"
                      >
                        Change email
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setForgotEmail(identifier.includes('@') ? identifier : '');
                          setAuthStep('forgot');
                          resetMessages();
                        }}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-[transform,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 cursor-pointer touch-manipulation"
                      >
                        Forgot password?
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Primary Action Button with Delivery Motorcycle & Gate Micro-Animation */}
              <button
                type="submit"
                disabled={isAnyLoading}
                className="w-full py-2.5 sm:py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm transition-[transform,background-color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center cursor-pointer shadow-[0_4px_14px_-4px_rgba(245,158,11,0.45)] hover:shadow-[0_10px_24px_-6px_rgba(245,158,11,0.6)] hover:-translate-y-[1.5px] active:translate-y-0 active:scale-[0.97] active:shadow-xs disabled:opacity-60 disabled:pointer-events-none mt-2 relative overflow-hidden group touch-manipulation will-change-transform"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-700 ease-out bg-gradient-to-r from-transparent via-white/30 to-transparent"
                />
                {/* Center Content: Arrow & Bracket icon placed directly next to text on left side */}
                <div className="relative z-10 flex items-center justify-center gap-2 font-black truncate px-8">
                  <LogIn className="w-4 h-4 text-slate-950 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5" />
                  <span>
                    {isLoading ? (
                      isPhone
                        ? (otpSent ? 'Verifying OTP...' : 'Sending OTP...')
                        : 'Entering SmartRun...'
                    ) : isPhone ? (
                      !showSecondField ? (
                        'Get OTP'
                      ) : (
                        'Verify Otp'
                      )
                    ) : (
                      'Sign In'
                    )}
                  </span>
                </div>

                {/* Right Side: Delivery Motorcycle & Gate Micro-Animation */}
                <div className="absolute right-3.5 w-12 h-6 flex items-center justify-end select-none pointer-events-none overflow-hidden">
                  <svg
                    viewBox="0 0 52 24"
                    className="w-12 h-6 overflow-visible"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    {/* Road surface */}
                    <line
                      x1="0"
                      y1="21"
                      x2="52"
                      y2="21"
                      stroke="#0f172a"
                      strokeWidth="1.5"
                      strokeDasharray="3 2"
                      strokeOpacity="0.35"
                    />

                    {/* Security Gate Post */}
                    <rect x="38" y="7" width="3.5" height="14" rx="1.5" fill="#0f172a" />
                    {/* LED Light on Gate: Green when open/passing, Red when waiting/closed */}
                    <circle
                      cx="39.75"
                      cy="6"
                      r="1.8"
                      fill={isMotorcyclePassing ? '#16a34a' : (isFillingSecond ? '#ef4444' : '#64748b')}
                      className="transition-colors duration-300"
                    />

                    {/* Boom Barrier Gate Arm (Bracket) - Pivots up when open/passing */}
                    <g
                      className="transition-transform duration-500 ease-out"
                      style={{
                        transformOrigin: '39.75px 10px',
                        transform: isMotorcyclePassing ? 'rotate(-75deg)' : 'rotate(0deg)'
                      }}
                    >
                      {/* Barrier bar */}
                      <rect x="17" y="9" width="23" height="2.2" rx="1" fill="#dc2626" />
                      {/* White reflective stripes on barrier bar */}
                      <rect x="21" y="9" width="3" height="2.2" fill="#ffffff" />
                      <rect x="28" y="9" width="3" height="2.2" fill="#ffffff" />
                      <rect x="35" y="9" width="3" height="2.2" fill="#ffffff" />
                    </g>

                    {/* Delivery Motorcycle & Courier - Moves closer to bracket during typing, and passes through when enter/submit */}
                    <g
                      className={`transition-all ${
                        isTypingSecond && !isMotorcyclePassing ? 'animate-bike-idle' : ''
                      }`}
                      style={{
                        transform: `translateX(${riderApproachX}px)`,
                        opacity: isMotorcyclePassing ? 0 : 1,
                        transition: isMotorcyclePassing
                          ? 'transform 0.65s cubic-bezier(0.25, 1, 0.5, 1), opacity 0.65s ease-in'
                          : 'transform 0.25s ease-out, opacity 0.2s ease-out'
                      }}
                    >
                      {/* Headlight beam */}
                      <polygon
                        points="16,13 25,10 25,16"
                        fill="#fef08a"
                        opacity={isTypingSecond || isMotorcyclePassing ? 0.85 : 0.25}
                        className="transition-opacity duration-300"
                      />

                      {/* Rear Wheel */}
                      <circle cx="5" cy="18.5" r="2.5" stroke="#0f172a" strokeWidth="1.2" fill="#ffffff" />
                      <circle cx="5" cy="18.5" r="0.8" fill="#0f172a" />

                      {/* Front Wheel */}
                      <circle cx="15" cy="18.5" r="2.5" stroke="#0f172a" strokeWidth="1.2" fill="#ffffff" />
                      <circle cx="15" cy="18.5" r="0.8" fill="#0f172a" />

                      {/* Bike Chassis */}
                      <path
                        d="M5 18.5 L9 16.5 L12.5 16.5 L15 18.5"
                        stroke="#0f172a"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                      {/* Handlebar & Windshield */}
                      <path
                        d="M12.5 16.5 L14 12.5 L15 11.5"
                        stroke="#0f172a"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                      <circle cx="15" cy="13" r="0.9" fill="#eab308" />

                      {/* SmartRun Express Delivery Box on Back */}
                      <rect x="2.5" y="10" width="5" height="6" rx="1" fill="#e23744" stroke="#0f172a" strokeWidth="0.8" />
                      <rect x="3.8" y="12" width="2.4" height="0.8" fill="#ffffff" rx="0.4" />

                      {/* Courier Helmet & Silhouette */}
                      <circle cx="9.5" cy="8.5" r="2.2" fill="#0f172a" />
                      <path d="M8.2 11 C8.2 11 9.5 10 11.5 12 L13 14.5" stroke="#0f172a" strokeWidth="1.3" strokeLinecap="round" />
                    </g>
                  </svg>
                </div>
              </button>
            </form>

            {/* Always visible on Desktop and Mobile closed keyboard; collapses while real phone keyboard is open on primary step */}
            <div
              ref={extrasContainerRef}
              data-login-keyboard-extras="true"
              className={collapseExtras ? 'hidden sm:block' : 'block'}
            >
                {/* DIVIDER: "Or continue with" in middle with compact small lines on both sides */}
                <div className="flex items-center justify-center my-2 gap-2.5">
                  <div className="w-10 sm:w-14 h-[1px] bg-slate-200" />
                  <span className="text-xs text-slate-400 font-medium whitespace-nowrap select-none">
                    Or continue with
                  </span>
                  <div className="w-10 sm:w-14 h-[1px] bg-slate-200" />
                </div>

                {/* GOOGLE & PASSKEY AUTH BUTTONS (SAME ROW, SMALL & EQUAL) */}
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  {/* GOOGLE BUTTON */}
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isAnyLoading}
                    className="group w-full py-2.5 px-3 rounded-2xl border border-slate-300 hover:border-slate-400/80 hover:bg-slate-50/90 text-slate-800 hover:text-slate-950 font-bold text-xs sm:text-sm transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center gap-2 bg-white cursor-pointer hover:-translate-y-[1.5px] hover:shadow-[0_8px_18px_-8px_rgba(15,23,42,0.18)] active:translate-y-0 active:scale-[0.96] active:shadow-none disabled:opacity-50 disabled:pointer-events-none shadow-2xs touch-manipulation will-change-transform"
                  >
                    {isGoogleLoading ? (
                      <span className="flex items-center gap-1.5 text-xs text-slate-600">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600" />
                        <span>Connecting...</span>
                      </span>
                    ) : (
                      <>
                        <svg className="w-4 h-4 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110" viewBox="0 0 24 24">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                        </svg>
                        <span>Google</span>
                      </>
                    )}
                  </button>

                  {/* PASSKEY BUTTON */}
                  <button
                    type="button"
                    onClick={handlePasskeySignIn}
                    disabled={isAnyLoading}
                    className="group w-full py-2.5 px-3 rounded-2xl border border-slate-300 hover:border-indigo-300 hover:bg-indigo-50/40 text-slate-800 hover:text-slate-950 font-bold text-xs sm:text-sm transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center gap-2 bg-white cursor-pointer hover:-translate-y-[1.5px] hover:shadow-[0_8px_18px_-8px_rgba(79,70,229,0.22)] active:translate-y-0 active:scale-[0.96] active:shadow-none disabled:opacity-50 disabled:pointer-events-none shadow-2xs touch-manipulation will-change-transform"
                  >
                    {isPasskeyLoading ? (
                      <span className="flex items-center gap-1.5 text-xs text-slate-600">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                        <span>Connecting...</span>
                      </span>
                    ) : (
                      <>
                        <Fingerprint className="w-4 h-4 text-indigo-600 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110" />
                        <span>Passkey</span>
                      </>
                    )}
                  </button>
                </div>

                {/* USER CONSENT & PRIVACY AGREEMENT */}
                <div ref={termsConsentRef} className="mt-3.5 w-full flex justify-center">
              <label
                htmlFor="terms-agreed-tick"
                className="inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-[13px] leading-normal text-slate-700 cursor-pointer select-none"
              >
                {/* Circle Tick Box: slightly larger circular button, unticked by default, with pink blink animation */}
                <button
                  type="button"
                  id="terms-agreed-tick"
                  role="checkbox"
                  aria-checked={termsAgreed}
                  aria-label="I have read and agree to Privacy Policy and Terms of Service of SmartRun"
                  onClick={handleToggleTerms}
                  className={`w-4 h-4 sm:w-[18px] sm:h-[18px] rounded-full border flex items-center justify-center transition-[transform,background-color,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-90 cursor-pointer shrink-0 select-none ${
                    termsAgreed
                      ? 'bg-black border-black text-white shadow-2xs'
                      : 'border-slate-500 bg-white hover:border-black'
                  } ${termsPinkBlink ? 'animate-terms-pink-blink' : ''}`}
                >
                  {termsAgreed && (
                    <Check className="w-3 h-3 text-white stroke-[3.5]" />
                  )}
                </button>

                <span className="text-slate-700">
                  <span onClick={handleToggleTerms} className="cursor-pointer">
                    I have read and agree to the{' '}
                  </span>
                  <Link
                    to="/privacy"
                    onClick={(e) => e.stopPropagation()}
                    className="text-slate-900 font-bold underline underline-offset-2 decoration-slate-300 hover:decoration-slate-900 transition-colors"
                  >
                    Privacy Policy
                  </Link>
                  {' '}and{' '}
                  <Link
                    to="/terms"
                    onClick={(e) => e.stopPropagation()}
                    className="text-slate-900 font-bold underline underline-offset-2 decoration-slate-300 hover:decoration-slate-900 transition-colors"
                  >
                    Terms of Service
                  </Link>
                  {' '}of <strong className="text-slate-950 font-extrabold">SmartRun</strong>.
                </span>
              </label>
            </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            VIEW 2: ONBOARDING FOR NEW USER VIA MOBILE NUMBER
            Asks Name, Email (Optional), Password (Optional), and Save Button
           ========================================================================= */}
        {authStep === 'onboarding_phone' && (
          <form onSubmit={handleSavePhoneOnboarding} className="space-y-4 animate-in fade-in duration-200">
            {/* Verified Phone Badge */}
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>+91 {onboardingPhone}</span>
              </span>
              <span className="font-bold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full text-[11px]">
                Verified ✓
              </span>
            </div>

            {/* Field: Full Name (Required) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                FULL NAME <span className="text-red-500 font-black">*</span>
              </label>
              <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                <User className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                <input
                  type="text"
                  enterKeyHint="next"
                  placeholder="Enter your full name"
                  value={onboardingName}
                  onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                  onBlur={handleInputBlurTrack}
                  onChange={(e) => setOnboardingName(e.target.value)}
                  className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                  autoFocus
                />
              </div>
            </div>

            {/* Field: Email Address (Optional) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                EMAIL ADDRESS <span className="text-slate-400 font-normal">(OPTIONAL)</span>
              </label>
              <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                <Mail className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                <input
                  type="email"
                  enterKeyHint="done"
                  placeholder="your@email.com (optional)"
                  value={onboardingEmail}
                  onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                  onBlur={handleInputBlurTrack}
                  onChange={(e) => setOnboardingEmail(e.target.value)}
                  className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
            </div>

            {/* Save Button */}
            <button
              type="submit"
              disabled={isAnyLoading}
              className="w-full py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm transition-[transform,background-color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center gap-2 cursor-pointer shadow-[0_4px_14px_-4px_rgba(245,158,11,0.45)] hover:shadow-[0_10px_24px_-6px_rgba(245,158,11,0.6)] hover:-translate-y-[1.5px] active:translate-y-0 active:scale-[0.97] active:shadow-xs disabled:opacity-50 disabled:pointer-events-none mt-4 touch-manipulation will-change-transform"
            >
              {isLoading ? (
                <span>Saving Profile...</span>
              ) : (
                <>
                  <Check className="w-4 h-4 stroke-[3]" />
                  <span>Save and Continue</span>
                </>
              )}
            </button>
          </form>
        )}

        {/* =========================================================================
            VIEW 3: ONBOARDING FOR NEW USER VIA EMAIL & PASSWORD
            Asks Name, Mobile Number, and Save Button
           ========================================================================= */}
        {authStep === 'onboarding_email' && (
          <form onSubmit={handleSaveEmailOnboarding} className="space-y-4 animate-in fade-in duration-200">
            {/* Email Badge */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                <Mail className="w-4 h-4 text-slate-600" />
                <span>{onboardingEmailAddr}</span>
              </span>
              <span className="font-semibold text-slate-500 text-[11px]">
                New Account
              </span>
            </div>

            {/* Field: Full Name (Required) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                FULL NAME <span className="text-red-500 font-black">*</span>
              </label>
              <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                <User className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                <input
                  type="text"
                  enterKeyHint="next"
                  placeholder="Enter your full name"
                  value={onboardingEmailName}
                  onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                  onBlur={handleInputBlurTrack}
                  onChange={(e) => setOnboardingEmailName(e.target.value)}
                  className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                  autoFocus
                />
              </div>
            </div>

            {/* Field: Mobile Number (Required) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                MOBILE NUMBER <span className="text-red-500 font-black">*</span>
              </label>
              <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                <Phone className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                <span className="text-sm font-semibold text-slate-600 mr-2">+91</span>
                <input
                  type="tel"
                  enterKeyHint="next"
                  placeholder="10-digit mobile number"
                  value={onboardingEmailPhone}
                  onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                  onBlur={handleInputBlurTrack}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                    setOnboardingEmailPhone(digits);
                  }}
                  maxLength={10}
                  className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                />
              </div>
            </div>

            {/* Field: Password */}
            <div>
              <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                PASSWORD <span className="text-red-500 font-black">*</span>
              </label>
              <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                <Lock className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                <input
                  type={showOnboardingEmailPw ? 'text' : 'password'}
                  enterKeyHint="done"
                  placeholder="••••••••"
                  value={onboardingEmailPw}
                  onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                  onBlur={handleInputBlurTrack}
                  onChange={(e) => setOnboardingEmailPw(e.target.value)}
                  minLength={6}
                  className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowOnboardingEmailPw(!showOnboardingEmailPw)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-full transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-100 active:scale-90 cursor-pointer shrink-0 touch-manipulation"
                  tabIndex={-1}
                >
                  {showOnboardingEmailPw ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {/* Save Button */}
            <button
              type="submit"
              disabled={isAnyLoading}
              className="w-full py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm transition-[transform,background-color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center gap-2 cursor-pointer shadow-[0_4px_14px_-4px_rgba(245,158,11,0.45)] hover:shadow-[0_10px_24px_-6px_rgba(245,158,11,0.6)] hover:-translate-y-[1.5px] active:translate-y-0 active:scale-[0.97] active:shadow-xs disabled:opacity-50 disabled:pointer-events-none mt-4 touch-manipulation will-change-transform"
            >
              {isLoading ? (
                <span>Creating Account...</span>
              ) : (
                <>
                  <Check className="w-4 h-4 stroke-[3]" />
                  <span>Save and Continue</span>
                </>
              )}
            </button>
          </form>
        )}

        {/* =========================================================================
            VIEW 4: FORGOT PASSWORD
           ========================================================================= */}
        {authStep === 'forgot' && (
          <form onSubmit={handleForgotPassword} className="space-y-4 animate-in fade-in duration-200">
            <div className="text-center pb-1">
              <p className="text-xs text-slate-500">Enter your email and we will send a password reset link.</p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 tracking-wider uppercase mb-1">
                ACCOUNT EMAIL
              </label>
              <div className="flex items-center border-b border-slate-300 focus-within:border-slate-800 transition-colors pb-1">
                <Mail className="w-5 h-5 text-slate-400 shrink-0 mr-2.5" />
                <input
                  type="email"
                  enterKeyHint="send"
                  placeholder="your@email.com"
                  value={forgotEmail}
                  onFocus={(e) => handleInputFocusScroll(e.currentTarget)}
                  onBlur={handleInputBlurTrack}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  className="w-full bg-transparent py-2 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                  autoFocus
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isAnyLoading}
              className="w-full py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm transition-[transform,background-color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center gap-2 cursor-pointer shadow-[0_4px_14px_-4px_rgba(245,158,11,0.45)] hover:shadow-[0_10px_24px_-6px_rgba(245,158,11,0.6)] hover:-translate-y-[1.5px] active:translate-y-0 active:scale-[0.97] active:shadow-xs disabled:opacity-50 disabled:pointer-events-none mt-2 touch-manipulation will-change-transform"
            >
              {isLoading ? (
                'Sending Reset Link...'
              ) : (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>Send Password Reset Link</span>
                </>
              )}
            </button>

            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setAuthStep('primary');
                  resetMessages();
                }}
                className="text-xs font-bold text-amber-700 hover:text-amber-800 transition-[transform,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 cursor-pointer touch-manipulation"
              >
                Back to Sign in
              </button>
            </div>
          </form>
        )}

      </div>
    </div>
  );
};
