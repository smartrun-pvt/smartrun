import React from 'react';
import { CheckCircle2, Zap } from 'lucide-react';
import type { EarlyDeliveryInfo } from '../../utils/deliveryTimingHelper';

interface EarlyDeliveryBannerProps {
  info: EarlyDeliveryInfo;
}

/**
 * Compact inline callout shown below the live map when the delivery partner
 * reaches the customer location ahead of the expected delivery time.
 */
export const EarlyDeliveryBanner: React.FC<EarlyDeliveryBannerProps> = ({ info }) => {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="early-delivery-banner"
      data-early-kind={info.kind}
      className="bg-gradient-to-r from-emerald-50 via-emerald-50/90 to-teal-50/80 border border-emerald-200/90 rounded-2xl p-3.5 sm:p-4 shadow-xs flex items-center gap-3"
    >
      <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
        <Zap className="w-5 h-5 fill-current" aria-hidden="true" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-sm sm:text-[15px] font-black text-emerald-950 leading-snug tracking-tight">
          {info.headline}
        </p>
        <p className="text-xs font-medium text-emerald-800/90 mt-0.5 leading-snug">
          {info.subtitle}
        </p>
      </div>
    </div>
  );
};

interface DeliveredHeroBannerProps {
  earlyInfo: EarlyDeliveryInfo | null;
  deliveredTimeFormatted?: string | null;
}

/**
 * Replaces the live map on LiveOrderPage once an order is delivered,
 * showcasing an early-delivery celebration (e.g. "Order delivered 12 min earlier")
 * in Zomato / Blinkit / Zepto style, or a clean delivered confirmation when on time/late.
 */
export const DeliveredHeroBanner: React.FC<DeliveredHeroBannerProps> = ({
  earlyInfo,
  deliveredTimeFormatted
}) => {
  const isEarly = Boolean(earlyInfo && earlyInfo.kind === 'delivered');

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="delivered-hero-banner"
      data-early-delivery={isEarly ? 'true' : 'false'}
      className="w-full bg-gradient-to-br from-emerald-600 via-emerald-600 to-teal-600 text-white"
    >
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-7 flex items-center gap-4">
        <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/15 border border-white/25 backdrop-blur-xs flex items-center justify-center shrink-0 shadow-xs">
          {isEarly ? (
            <Zap className="w-6 h-6 sm:w-7 sm:h-7 text-amber-300 fill-amber-300" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-6 h-6 sm:w-7 sm:h-7 text-white" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          {isEarly ? (
            <>
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-100/95 mb-0.5">
                Superfast Express Delivery
              </div>
              <h2
                data-testid="early-delivery-banner"
                data-early-kind="delivered"
                className="text-lg sm:text-xl font-black text-white leading-tight tracking-tight"
              >
                {earlyInfo!.headline}
              </h2>
              <p className="text-xs sm:text-sm font-medium text-emerald-50/95 mt-1 leading-snug">
                {earlyInfo!.subtitle}
              </p>
            </>
          ) : (
            <>
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-100/95 mb-0.5">
                Delivery Completed
              </div>
              <h2 className="text-lg sm:text-xl font-black text-white leading-tight tracking-tight">
                Order delivered
              </h2>
              <p className="text-xs sm:text-sm font-medium text-emerald-50/95 mt-1 leading-snug">
                {deliveredTimeFormatted
                  ? `Delivered at ${deliveredTimeFormatted} • Handed over at your doorstep`
                  : 'Handed over safely at your doorstep'}
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
