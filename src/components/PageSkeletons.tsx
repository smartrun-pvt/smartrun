import React from 'react';

interface ProductCardSkeletonProps {
  compact?: boolean;
}

export const ProductCardSkeleton: React.FC<ProductCardSkeletonProps> = ({ compact = false }) => (
  <div
    className={`flex flex-col justify-between rounded-2xl bg-white ${
      compact ? 'p-1.5 sm:p-2' : 'p-2 sm:p-2.5'
    }`}
    aria-hidden="true"
  >
    {/* Square product image frame */}
    <div className="aspect-square w-full rounded-xl bg-slate-200/75 animate-pulse mb-2.5" />

    {/* Title, price & CTA lines */}
    <div className="space-y-2 flex-1 flex flex-col justify-between">
      <div className="space-y-1.5">
        <div className="h-3.5 w-11/12 rounded-md bg-slate-200/80 animate-pulse" />
        <div className="h-3.5 w-2/3 rounded-md bg-slate-200/65 animate-pulse" />
        <div className="flex items-center gap-2 pt-1">
          <div className="h-4 w-16 rounded-md bg-slate-200/85 animate-pulse" />
          <div className="h-3 w-10 rounded-md bg-slate-100 animate-pulse" />
        </div>
      </div>

      <div className="pt-1.5">
        <div className="h-9 w-full rounded-lg bg-slate-200/75 animate-pulse" />
      </div>
    </div>
  </div>
);

interface CatalogGridSkeletonProps {
  count?: number;
  label?: string;
}

export const CatalogGridSkeleton: React.FC<CatalogGridSkeletonProps> = ({
  count = 8,
  label = 'Loading catalog'
}) => (
  <div
    role="status"
    aria-busy="true"
    aria-label={label}
    data-testid="catalog-grid-skeleton"
    className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 sm:gap-x-6 gap-y-6 sm:gap-y-8"
  >
    <span className="sr-only">{label}...</span>
    {Array.from({ length: count }).map((_, idx) => (
      <ProductCardSkeleton key={idx} />
    ))}
  </div>
);

export const CatalogRouteSkeleton: React.FC<{ label?: string }> = ({
  label = 'Loading products'
}) => (
  <div className="min-h-screen bg-white pb-20">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-3 pb-2 mb-2 flex items-center gap-2">
      <div className="h-7 w-20 rounded-full bg-slate-200/75 animate-pulse" />
      <div className="h-7 w-24 rounded-full bg-slate-100 animate-pulse" />
      <div className="h-7 w-16 rounded-full bg-slate-100 animate-pulse" />
    </div>
    <div className="max-w-7xl mx-auto px-4 sm:px-6">
      <CatalogGridSkeleton count={8} label={label} />
    </div>
  </div>
);

export const HomeSectionsSkeleton: React.FC = () => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading homepage products"
    data-testid="home-sections-skeleton"
    className="space-y-6 sm:space-y-8"
  >
    <span className="sr-only">Loading products...</span>

    {/* Back in Stock 4-column grid skeleton */}
    <section className="space-y-3 pt-1">
      <div className="border-b border-slate-100 pb-2">
        <div className="h-4 sm:h-5 w-32 rounded-md bg-slate-200/80 animate-pulse" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-4 sm:gap-x-6 gap-y-6 sm:gap-y-8">
        {Array.from({ length: 8 }).map((_, idx) => (
          <ProductCardSkeleton key={`restock-${idx}`} />
        ))}
      </div>
    </section>

    {/* New Launched horizontal scroll row skeleton */}
    <section className="space-y-3 pt-1">
      <div className="space-y-2 border-b border-slate-100 pb-2">
        <div className="h-5 w-36 rounded-md bg-slate-200/85 animate-pulse" />
        <div className="flex items-center justify-between">
          <div className="h-3.5 w-24 rounded-md bg-slate-200/70 animate-pulse" />
          <div className="flex items-center gap-1.5">
            <div className="w-7 h-7 rounded-full bg-slate-100 animate-pulse" />
            <div className="w-7 h-7 rounded-full bg-slate-100 animate-pulse" />
          </div>
        </div>
      </div>
      <div className="flex gap-3 sm:gap-4 overflow-hidden py-1">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={`new-${idx}`} className="w-44 sm:w-56 shrink-0 flex flex-col">
            <ProductCardSkeleton compact />
          </div>
        ))}
      </div>
    </section>
  </div>
);

export const HomePageRouteSkeleton: React.FC = () => (
  <div className="min-h-screen bg-white pb-20">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-3 space-y-6 sm:space-y-8">
      {/* Row 1: Hero Banner skeleton */}
      <div
        aria-hidden="true"
        className="w-full h-40 sm:h-52 md:h-60 rounded-2xl bg-slate-200/75 animate-pulse"
      />

      {/* Row 2: 6-column (3 on phone) Category Cards skeleton */}
      <div
        aria-hidden="true"
        className="flex flex-wrap justify-center gap-2 sm:gap-3"
      >
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={`cat-${idx}`}
            className="w-[calc((100%-1rem)/3)] sm:w-[calc((100%-3.75rem)/6)] flex flex-col items-center gap-2"
          >
            <div className="w-full aspect-square rounded-xl sm:rounded-2xl bg-slate-200/70 animate-pulse" />
            <div className="h-3 w-3/4 rounded bg-slate-200/75 animate-pulse" />
          </div>
        ))}
      </div>

      {/* Rows 3-4: Product sections skeleton */}
      <HomeSectionsSkeleton />
    </div>
  </div>
);
