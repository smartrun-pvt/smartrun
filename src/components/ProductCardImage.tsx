import React, { useState, useEffect, useRef } from 'react';
import { Images } from 'lucide-react';
import { NEUTRAL_PRODUCT_PLACEHOLDER } from '../data/productColorImages';

interface ProductCardImageProps {
  images?: string[];
  imageUrl?: string;
  alt: string;
  className?: string;
  containerClassName?: string;
  autoRotateInterval?: number; // In ms, default 3200ms
  enableHoverRotate?: boolean;
}

export const ProductCardImage = React.memo(({
  images = [],
  imageUrl,
  alt,
  className = '',
  containerClassName = '',
  autoRotateInterval = 3200,
  enableHoverRotate = true
}: ProductCardImageProps) => {
  // Collect all valid unique images
  const allImages = React.useMemo(() => {
    const list: string[] = [];
    if (Array.isArray(images)) {
      images.forEach((img) => {
        if (typeof img === 'string' && img.trim().length > 0 && !list.includes(img.trim())) {
          list.push(img.trim());
        }
      });
    }
    if (imageUrl && typeof imageUrl === 'string' && imageUrl.trim().length > 0 && !list.includes(imageUrl.trim())) {
      list.unshift(imageUrl.trim());
    }
    return list.length > 0
      ? list
      : [NEUTRAL_PRODUCT_PLACEHOLDER];
  }, [images, imageUrl]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const hasMultipleImages = allImages.length > 1;

  // Auto-cycle through images on desktop hover, eliminating background timer thrashing & lag on mobile phones
  useEffect(() => {
    if (!hasMultipleImages) return;
    // Strictly cycle only when hovered to prevent background CPU/battery drain and scroll stutter on phones
    if (!isHovered || !enableHoverRotate) return;

    timerRef.current = setInterval(() => {
      setCurrentIndex((prevIndex) => (prevIndex + 1) % allImages.length);
    }, 1800);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [hasMultipleImages, allImages.length, isHovered, enableHoverRotate]);

  const handleDotClick = (e: React.MouseEvent, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setCurrentIndex(index);
  };

  return (
    <div
      className={`relative w-full h-full flex items-center justify-center overflow-hidden select-none ${containerClassName}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Current Product Image with smooth crossfade effect */}
      <img
        src={allImages[currentIndex] || allImages[0]}
        alt={`${alt} preview ${currentIndex + 1}`}
        className={`max-h-full max-w-full object-contain transition-transform duration-300 ease-out drop-shadow-2xs ${className}`}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={(e) => {
          // One-shot fallback if external CDN blocks hotlinking or fails
          const target = e.target as HTMLImageElement;
          if (target.dataset.fallbackApplied === '1') return;
          target.dataset.fallbackApplied = '1';
          target.src = NEUTRAL_PRODUCT_PLACEHOLDER;
        }}
      />

      {/* Multiple Images Indicator Badge & Controls */}
      {hasMultipleImages && (
        <>
          {/* Subtle multi-image count badge at top right */}
          <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1 bg-slate-900/85 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md transition-opacity duration-200 shadow-xs pointer-events-none">
            <Images className="w-2.5 h-2.5" />
            <span>
              {currentIndex + 1}/{allImages.length}
            </span>
          </div>

          {/* Interactive Pagination Dots at the bottom of the card image (Minimum 24px Accessible Tap Target) */}
          <div className="absolute bottom-1.5 left-0 right-0 z-20 flex items-center justify-center gap-0.5 px-2 pointer-events-auto">
            {allImages.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={(e) => handleDotClick(e, idx)}
                onMouseEnter={() => setCurrentIndex(idx)}
                aria-label={`View product image ${idx + 1}`}
                className="min-w-[24px] min-h-[24px] p-1 flex items-center justify-center cursor-pointer group/dot focus:outline-none transition-transform active:scale-95"
              >
                <span
                  className={`block transition-all duration-300 rounded-full ${
                    currentIndex === idx
                      ? 'w-4 h-1.5 bg-amber-500 shadow-xs'
                      : 'w-1.5 h-1.5 bg-slate-400 group-hover/dot:bg-slate-600 opacity-80 group-hover/dot:opacity-100'
                  }`}
                />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
});
ProductCardImage.displayName = 'ProductCardImage';
