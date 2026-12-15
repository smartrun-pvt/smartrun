import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import { ComparisonProductColumn } from '../../utils/productComparison';
import { getProductCategory } from '../../utils/categoryHelper';
import { NEUTRAL_PRODUCT_PLACEHOLDER } from '../../data/productColorImages';

interface ProductComparisonTableProps {
  columns: ComparisonProductColumn[];
}

const ComparisonThumbnail: React.FC<{ src: string; alt: string }> = ({ src, alt }) => {
  const [imgSrc, setImgSrc] = useState(src || NEUTRAL_PRODUCT_PLACEHOLDER);

  return (
    <img
      src={imgSrc || NEUTRAL_PRODUCT_PLACEHOLDER}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (imgSrc !== NEUTRAL_PRODUCT_PLACEHOLDER) {
          setImgSrc(NEUTRAL_PRODUCT_PLACEHOLDER);
        }
      }}
      className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
    />
  );
};

export const ProductComparisonTable: React.FC<ProductComparisonTableProps> = ({ columns }) => {
  if (!columns || columns.length < 2) {
    return null;
  }

  const labelColClass =
    'sticky left-0 z-10 w-[76px] min-w-[76px] max-w-[76px] sm:w-[104px] sm:min-w-[104px] sm:max-w-[104px] pl-3 pr-2 sm:px-3 py-2 text-left text-[10px] sm:text-xs font-medium text-slate-500 whitespace-nowrap align-middle';

  const valueColClass =
    'w-[104px] min-w-[104px] max-w-[104px] sm:w-[148px] sm:min-w-[148px] sm:max-w-[148px] md:w-[164px] md:min-w-[164px] md:max-w-[164px] px-2 sm:px-3 py-2 align-middle';

  return (
    <section
      id="product-comparison-section"
      aria-label="Compare similar products"
      className="mt-8 -mx-3 sm:mx-0"
    >
      <div className="overflow-x-auto scrollbar-none">
        <table className="border-collapse table-fixed w-max min-w-full bg-white">
          <tbody>
            {/* Top Row: Product Photos */}
            <tr className="bg-white">
              <th scope="row" aria-label="Product photo" className={`${labelColClass} bg-white align-bottom`} />
              {columns.map((col) => {
                const thumbContent = (
                  <div className="flex flex-col items-center">
                    <div className="w-14 h-14 sm:w-20 sm:h-20 rounded-lg bg-slate-50 p-1.5 flex items-center justify-center overflow-hidden">
                      <ComparisonThumbnail key={col.imageUrl} src={col.imageUrl} alt={col.name} />
                    </div>
                    <span className="mt-1 h-3.5 text-[9px] sm:text-[10px] font-medium text-slate-400 leading-none">
                      {col.isCurrent ? 'This item' : '\u00A0'}
                    </span>
                  </div>
                );

                const productDetailPath = `/${getProductCategory(col)}/product/${col.id}`;

                return (
                  <td key={col.id} className={`${valueColClass} pb-1.5 align-bottom`}>
                    {col.isCurrent ? (
                      thumbContent
                    ) : (
                      <Link
                        to={productDetailPath}
                        className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 rounded-lg"
                      >
                        {thumbContent}
                      </Link>
                    )}
                  </td>
                );
              })}
            </tr>

            {/* Row 1: Name */}
            <tr className="bg-slate-50">
              <th scope="row" className={`${labelColClass} bg-slate-50 align-top`}>
                Name
              </th>
              {columns.map((col) => {
                const productDetailPath = `/${getProductCategory(col)}/product/${col.id}`;
                return (
                  <td key={col.id} className={`${valueColClass} align-top`}>
                    {col.isCurrent ? (
                      <span className="text-[11px] sm:text-xs font-semibold text-slate-900 leading-snug line-clamp-2">
                        {col.name}
                      </span>
                    ) : (
                      <Link
                        to={productDetailPath}
                        className="text-[11px] sm:text-xs font-semibold text-slate-800 hover:text-blue-600 leading-snug line-clamp-2 transition-colors"
                      >
                        {col.name}
                      </Link>
                    )}
                  </td>
                );
              })}
            </tr>

            {/* Row 2: Brand */}
            <tr className="bg-white">
              <th scope="row" className={`${labelColClass} bg-white`}>
                Brand
              </th>
              {columns.map((col) => (
                <td key={col.id} className={valueColClass}>
                  <span className="block text-[11px] sm:text-xs font-medium text-slate-800 truncate">
                    {col.brand}
                  </span>
                </td>
              ))}
            </tr>

            {/* Row 3: Category */}
            <tr className="bg-slate-50">
              <th scope="row" className={`${labelColClass} bg-slate-50`}>
                Category
              </th>
              {columns.map((col) => (
                <td key={col.id} className={valueColClass}>
                  <span className="text-[11px] sm:text-xs text-slate-600 line-clamp-1">
                    {col.categoryLabel}
                  </span>
                </td>
              ))}
            </tr>

            {/* Row 4: Price */}
            <tr className="bg-white">
              <th scope="row" className={`${labelColClass} bg-white`}>
                Price
              </th>
              {columns.map((col) => (
                <td key={col.id} className={valueColClass}>
                  <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 tabular-nums">
                    <span className="text-xs sm:text-[13px] font-bold text-slate-900">
                      ₹{Math.round(col.price).toLocaleString('en-IN')}
                    </span>
                    {Math.round(col.mrp) > Math.round(col.price) && (
                      <span className="text-[10px] text-slate-400 line-through">
                        ₹{Math.round(col.mrp).toLocaleString('en-IN')}
                      </span>
                    )}
                  </div>
                </td>
              ))}
            </tr>

            {/* Row 5: Rating */}
            <tr className="bg-slate-50">
              <th scope="row" className={`${labelColClass} bg-slate-50`}>
                Rating
              </th>
              {columns.map((col) => (
                <td key={col.id} className={valueColClass}>
                  {col.ratingAvg > 0 ? (
                    <div className="inline-flex items-center gap-1 tabular-nums">
                      <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
                      <span className="text-[11px] sm:text-xs font-semibold text-slate-800">
                        {col.ratingAvg.toFixed(1)}
                      </span>
                      {col.ratingCount > 0 && (
                        <span className="text-[10px] text-slate-400">
                          ({col.ratingCount})
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-400">—</span>
                  )}
                </td>
              ))}
            </tr>

            {/* Row 6: Description */}
            <tr className="bg-white">
              <th scope="row" className={`${labelColClass} bg-white align-top`}>
                Description
              </th>
              {columns.map((col) => (
                <td key={col.id} className={`${valueColClass} align-top`}>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 leading-relaxed line-clamp-3">
                    {col.description}
                  </p>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
};
