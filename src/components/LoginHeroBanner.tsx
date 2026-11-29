import React from 'react';

interface LoginHeroBannerProps {
  isKeyboardOpen?: boolean;
  isAndroidApp?: boolean;
  onBackdropTap?: () => void;
}

const BRAND_LETTERS = ['S', 'm', 'a', 'r', 't', 'R', 'u', 'n'] as const;

export const LoginHeroBanner: React.FC<LoginHeroBannerProps> = ({
  isKeyboardOpen = false,
  isAndroidApp = false,
  onBackdropTap,
}) => {
  return (
    <div
      id="login-hero-canva-bg"
      aria-label="SmartRun"
      data-fixed-android-hero={isAndroidApp ? 'true' : 'false'}
      data-fixed-mobile-hero="true"
      onClick={isKeyboardOpen ? onBackdropTap : undefined}
      className={`absolute inset-0 z-0 sm:relative sm:inset-auto w-full max-w-none sm:max-w-md xl:max-w-[480px] 2xl:max-w-[500px] ${
        isKeyboardOpen ? 'pointer-events-auto' : 'pointer-events-none'
      } select-none overflow-hidden bg-[#ffcc00] sm:bg-transparent sm:rounded-b-3xl flex items-start sm:items-center justify-center opacity-100 sm:h-[clamp(215px,calc(100dvh-330px),440px)] xl:h-[clamp(260px,calc(100dvh-360px),515px)] 2xl:h-[clamp(320px,calc(100dvh-390px),640px)]`}
    >
      <div
        className={`w-full flex items-center justify-center transition-[padding,transform] duration-200 ease-out sm:px-4 sm:pt-20 sm:pb-4 xl:pt-28 xl:pb-6 2xl:pt-36 2xl:pb-6 ${
          isKeyboardOpen
            ? 'px-14 pt-[max(calc(var(--safe-area-top,0px)+16px),60px)] pb-2 min-h-[104px] scale-[0.76] origin-center sm:scale-100 sm:min-h-0'
            : 'px-4 pt-[max(calc(var(--safe-area-top,0px)+72px),96px)] pb-6'
        }`}
      >
        <div className="relative inline-flex items-center justify-center">
          {/* Echo Layer 2 (Canva Echo offset: 20 secondary trail in #c1ff72) */}
          <div
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center font-baloo font-extrabold tracking-[-0.025em] leading-none text-[3.15rem] sm:text-[3.35rem] lg:text-[3.6rem] xl:text-[4rem] text-[#c1ff72] login-echo-layer-2"
            style={{ fontFamily: "'Baloo 2', 'Baloo Bhai 2', 'Outfit', system-ui, sans-serif" }}
          >
            {BRAND_LETTERS.map((char, idx) => (
              <span
                key={`e2-${idx}`}
                className="inline-block login-bounce-letter"
                style={{ animationDelay: `${idx * 90 + 60}ms` }}
              >
                {char}
              </span>
            ))}
          </div>

          {/* Echo Layer 1 (Canva Echo offset: 20 primary echo in #c1ff72) */}
          <div
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center font-baloo font-extrabold tracking-[-0.025em] leading-none text-[3.15rem] sm:text-[3.35rem] lg:text-[3.6rem] xl:text-[4rem] text-[#c1ff72] login-echo-layer-1"
            style={{ fontFamily: "'Baloo 2', 'Baloo Bhai 2', 'Outfit', system-ui, sans-serif" }}
          >
            {BRAND_LETTERS.map((char, idx) => (
              <span
                key={`e1-${idx}`}
                className="inline-block login-bounce-letter"
                style={{ animationDelay: `${idx * 90 + 30}ms` }}
              >
                {char}
              </span>
            ))}
          </div>

          {/* Main Foreground Text: Pure Black (#000000) with looping character bounce animation */}
          <h1
            className="relative z-10 flex items-center justify-center font-baloo font-extrabold tracking-[-0.025em] leading-none text-[3.15rem] sm:text-[3.35rem] lg:text-[3.6rem] xl:text-[4rem] text-[#000000] m-0 p-0"
            style={{ fontFamily: "'Baloo 2', 'Baloo Bhai 2', 'Outfit', system-ui, sans-serif" }}
          >
            {BRAND_LETTERS.map((char, idx) => (
              <span
                key={`main-${idx}`}
                className="inline-block login-bounce-letter"
                style={{ animationDelay: `${idx * 90}ms` }}
              >
                {char}
              </span>
            ))}
          </h1>
        </div>
      </div>
    </div>
  );
};
