/**
 * SmartRun SEO & Geo Optimization Engine
 * Provides server-side micro-prerendering, dynamic meta tag injection,
 * Schema.org JSON-LD graph generation, SSR semantic HTML fallback, and dynamic XML sitemap generation.
 */

import { ENRICHED_FAQ_LIST } from '../data/faqData';
import { KOLKATA_AREAS } from '../data/kolkataAreas';
import { getProductCategory } from './categoryHelper';
import { getProductColorOptions } from '../data/wireColors';

export const CANONICAL_ALIAS_MAP: Record<string, string> = {
  '/about-us': '/about',
  '/faq': '/faqs',
  '/guide': '/how-to-use',
  '/shipping-policy': '/shipping',
  '/shipping-and-return-policy': '/shipping',
  '/return-policy': '/return',
  '/returns': '/return',
  '/refund': '/refund-policy',
  '/refunds': '/refund-policy',
  '/privacy-policy': '/privacy',
  '/terms-of-service': '/terms',
  '/contact-us': '/contact',
  '/support': '/contact',
  '/service-areas': '/delivery-areas',
  '/kolkata-delivery': '/delivery-areas',
  '/download': '/app',
  '/account-deletion': '/delete',
  '/electrical-materials': '/electrical',
  '/electricals': '/electrical',
  '/construction-materials': '/construction',
  '/constructionn': '/construction'
};

export const STATIC_SEO_LASTMOD = '2026-12-15';
export const DEFAULT_OG_BANNER_URL = 'https://www.smartrun.in/og-smartrun-banner.jpg';

export function normalizeCanonicalPath(reqPath: string): string {
  const raw = (reqPath || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  return CANONICAL_ALIAS_MAP[raw] || raw;
}

const KASBA_DEPOT_NODE = {
  '@type': ['Place', 'HardwareStore'],
  '@id': 'https://www.smartrun.in/#depot-kasba',
  name: 'SmartRun Kasba Central Depot',
  telephone: '+91-8777400280',
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'Kasba Industrial Estate Phase 1',
    addressLocality: 'Kolkata',
    addressRegion: 'West Bengal',
    postalCode: '700107',
    addressCountry: 'IN'
  },
  geo: {
    '@type': 'GeoCoordinates',
    latitude: 22.5145,
    longitude: 88.3934
  }
};

export interface ProductMetaSource {
  id: string;
  name: string;
  sku?: string;
  mpn?: string;
  gtin?: string;
  brand?: string;
  category?: string;
  subCategory?: string;
  price?: number;
  originalPrice?: number;
  description?: string;
  image?: string;
  images?: string[];
  inStock?: boolean;
  stockQuantity?: number;
  rating?: number;
  reviewsCount?: number;
  deliveryCharge?: number;
  selectedColor?: string;
  colorVariants?: Array<{
    name?: string;
    color?: string;
    colour?: string;
    label?: string;
    price?: number;
    mrp?: number;
    discount_percent?: number;
    image_url?: string;
    imageUrl?: string;
    image?: string;
    image_urls?: string[];
    images?: string[];
  }>;
  specs?: Record<string, string>;
  reviews?: Array<{
    id?: string;
    customerName?: string;
    rating?: number;
    comment?: string;
    date?: string;
  }>;
}

export interface MerchantFeedOptions {
  shippingRate?: number;
  freeDeliveryThreshold?: number;
  productCharges?: Record<string, number>;
}

export interface SeoConfigOptions {
  shippingRate?: number;
  freeDeliveryThreshold?: number;
  noIndex?: boolean;
}

export function normalizeAbsoluteHttpsUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('blob:') || lower.startsWith('javascript:')) {
    return '';
  }
  if (trimmed.startsWith('/')) {
    return `https://www.smartrun.in${trimmed}`;
  }
  if (lower.startsWith('http://www.smartrun.in') || lower.startsWith('http://smartrun.in')) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return trimmed;
  }
  return '';
}

export function stripHtmlAndControlChars(input: unknown): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugifyVariantToken(val: unknown): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 12);
}

/**
 * Normalizes either a Supabase snake_case product record or camelCase catalog item
 * into a clean ProductMetaSource with verified URLs, pricing, stock, and color variant resolution.
 */
export function normalizeProductForSeo(
  raw: any,
  options?: { selectedColor?: string }
): ProductMetaSource | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;

  const id = String(raw.id).trim();
  const baseName = stripHtmlAndControlChars(raw.name || 'SmartRun Product') || 'SmartRun Product';
  const brand = stripHtmlAndControlChars(raw.brand || 'SmartRun') || 'SmartRun';
  const category = getProductCategory(raw);
  const subCategory = stripHtmlAndControlChars(raw.subCategory || raw.subcategory || raw.sub_category || '');

  const rawImages: unknown[] = [];
  if (typeof raw.image === 'string') rawImages.push(raw.image);
  if (Array.isArray(raw.image_urls)) rawImages.push(...raw.image_urls);
  if (Array.isArray(raw.images)) rawImages.push(...raw.images);

  let images = Array.from(
    new Set(rawImages.map(normalizeAbsoluteHttpsUrl).filter(Boolean))
  );

  let price = Number(raw.price ?? 0);
  if (!Number.isFinite(price) || price < 0) price = 0;

  let originalPrice = Number(raw.originalPrice ?? raw.mrp ?? raw.original_price ?? 0);
  if (!Number.isFinite(originalPrice) || originalPrice < price) {
    originalPrice = price > 0 ? price : 0;
  }

  const stockQuantity = Number(raw.stock_quantity ?? raw.stockCount ?? raw.stock_count ?? 1);
  const inStock =
    raw.in_stock !== false &&
    raw.inStock !== false &&
    (Number.isFinite(stockQuantity) ? stockQuantity > 0 : true);

  const ratingRaw = Number(raw.rating ?? raw.rating_avg ?? 0);
  const reviewsCountRaw = Number(raw.reviewsCount ?? raw.reviews_count ?? raw.rating_count ?? 0);
  const rating = Number.isFinite(ratingRaw) && ratingRaw > 0 ? Number(ratingRaw.toFixed(2)) : undefined;
  const reviewsCount = Number.isFinite(reviewsCountRaw) && reviewsCountRaw > 0 ? Math.round(reviewsCountRaw) : undefined;

  const rawSpecs = raw.specs || raw.specifications;
  const specs: Record<string, string> | undefined =
    rawSpecs && typeof rawSpecs === 'object' && !Array.isArray(rawSpecs)
      ? Object.fromEntries(
          Object.entries(rawSpecs)
            .filter(([k, v]) => k && v !== null && v !== undefined && typeof v !== 'object')
            .map(([k, v]) => [stripHtmlAndControlChars(k), stripHtmlAndControlChars(v)])
        )
      : undefined;

  let parsedVariants: any[] = [];
  const rawVariantField = raw.color_variants ?? raw.colorVariants;
  if (Array.isArray(rawVariantField)) {
    parsedVariants = rawVariantField;
  } else if (typeof rawVariantField === 'string' && rawVariantField.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawVariantField);
      if (Array.isArray(parsed)) parsedVariants = parsed;
    } catch {
      parsedVariants = [];
    }
  }

  const shortId = id.slice(0, 8).toUpperCase();
  let sku = typeof raw.sku === 'string' && raw.sku.trim() ? raw.sku.trim() : `SMARTRUN-${shortId}`;
  let selectedColor: string | undefined;

  if (options?.selectedColor && options.selectedColor.trim()) {
    const requested = options.selectedColor.trim().toLowerCase();
    const resolvedOpts = parsedVariants.length > 0 ? parsedVariants : getProductColorOptions(raw);
    const matchedOpt = resolvedOpts.find((v: any) => {
      const cName = String(v?.name || v?.color || v?.colour || v?.label || '').trim().toLowerCase();
      return cName === requested;
    });

    if (matchedOpt) {
      const colorName = stripHtmlAndControlChars(matchedOpt.name || matchedOpt.color || matchedOpt.colour || matchedOpt.label || options.selectedColor);
      selectedColor = colorName;

      const vPrice = Number(matchedOpt.price ?? 0);
      if (Number.isFinite(vPrice) && vPrice > 0) price = vPrice;
      const vMrp = Number(matchedOpt.mrp ?? 0);
      if (Number.isFinite(vMrp) && vMrp > price) originalPrice = vMrp;

      const vImgsRaw: unknown[] = [];
      if (Array.isArray(matchedOpt.image_urls)) vImgsRaw.push(...matchedOpt.image_urls);
      if (Array.isArray(matchedOpt.images)) vImgsRaw.push(...matchedOpt.images);
      if (matchedOpt.image_url) vImgsRaw.push(matchedOpt.image_url);
      if (matchedOpt.imageUrl) vImgsRaw.push(matchedOpt.imageUrl);
      if (matchedOpt.image) vImgsRaw.push(matchedOpt.image);
      const vImgs = Array.from(new Set(vImgsRaw.map(normalizeAbsoluteHttpsUrl).filter(Boolean)));
      if (vImgs.length > 0) {
        images = vImgs;
      }

      const colorToken = slugifyVariantToken(colorName);
      if (colorToken) {
        sku = `SMARTRUN-${shortId}-${colorToken}`;
      }
    }
  }

  const brandToken = slugifyVariantToken(brand) || 'GEN';
  const mpn = typeof raw.mpn === 'string' && raw.mpn.trim() ? raw.mpn.trim() : `SR-${brandToken}-${shortId}`;
  const rawGtin = String(raw.gtin || raw.ean || raw.upc || specs?.GTIN || specs?.EAN || '').replace(/\D/g, '');
  const gtin = /^[0-9]{8}$|^[0-9]{12,14}$/.test(rawGtin) ? rawGtin : undefined;

  const deliveryChargeVal = Number(raw.deliveryCharge ?? raw.delivery_charge ?? 0);

  return {
    id,
    name: baseName,
    sku,
    mpn,
    gtin,
    brand,
    category,
    subCategory: subCategory || undefined,
    price,
    originalPrice: originalPrice > 0 ? originalPrice : undefined,
    description: stripHtmlAndControlChars(raw.description || ''),
    image: images[0],
    images,
    inStock,
    stockQuantity: Number.isFinite(stockQuantity) ? stockQuantity : 1,
    rating,
    reviewsCount,
    deliveryCharge: Number.isFinite(deliveryChargeVal) && deliveryChargeVal > 0 ? deliveryChargeVal : undefined,
    selectedColor,
    colorVariants: parsedVariants.length > 0 ? parsedVariants : undefined,
    specs,
    reviews: Array.isArray(raw.reviews) ? raw.reviews : undefined
  };
}

export function resolveGoogleProductCategory(
  category?: string,
  subCategory?: string,
  name?: string
): string {
  const combined = `${category || ''} ${subCategory || ''} ${name || ''}`.toLowerCase();
  if (combined.includes('wire') || combined.includes('cable') || combined.includes('frls') || combined.includes('sqmm')) {
    return 'Hardware > Building Materials > Electrical Hardware > Electrical Wires & Cable';
  }
  if (combined.includes('mcb') || combined.includes('rccb') || combined.includes('isolator') || combined.includes('distribution board')) {
    return 'Hardware > Building Materials > Electrical Hardware > Circuit Breakers & Panels';
  }
  if (combined.includes('switch') || combined.includes('socket') || combined.includes('regulator') || combined.includes('gi box')) {
    return 'Hardware > Building Materials > Electrical Hardware > Electrical Switches';
  }
  if (combined.includes('fan')) {
    return 'Home & Garden > Household Appliances > Climate Control Appliances > Fans';
  }
  if (combined.includes('led') || combined.includes('bulb') || combined.includes('light') || combined.includes('floodlight')) {
    return 'Home & Garden > Lighting';
  }
  if (combined.includes('cctv') || combined.includes('camera') || combined.includes('dvr') || combined.includes('nvr')) {
    return 'Electronics > Video > Video Surveillance';
  }
  if (combined.includes('geyser') || combined.includes('water heater')) {
    return 'Home & Garden > Household Appliances > Water Heaters';
  }
  if (combined.includes('inverter') || combined.includes('ups')) {
    return 'Electronics > Electronics Accessories > Power > Power Inverters';
  }
  if (combined.includes('paint') || combined.includes('putty') || combined.includes('primer') || combined.includes('emulsion')) {
    return 'Hardware > Building Consumables > Painting Consumables > Paint';
  }
  if (combined.includes('pipe') || combined.includes('conduit') || combined.includes('cpvc') || combined.includes('upvc') || combined.includes('plumbing') || combined.includes('sink') || combined.includes('sanitary') || combined.includes('faucet') || combined.includes('cistern')) {
    return 'Hardware > Plumbing';
  }
  if (combined.includes('drill') || combined.includes('grinder') || combined.includes('tool') || combined.includes('ladder')) {
    return 'Hardware > Tools';
  }
  if (category === 'construction' || combined.includes('cement') || combined.includes('tmt') || combined.includes('plywood') || combined.includes('waterproof') || combined.includes('adhesive') || combined.includes('tile')) {
    return 'Hardware > Building Materials';
  }
  return 'Hardware > Building Materials > Electrical Hardware';
}

export interface TechnicianMetaSource {
  id: string;
  name: string;
  title?: string;
  badgeId?: string;
  experienceYears?: number;
  primarySector?: string;
  rating?: number;
  reviewsCount?: number;
  photo?: string;
  serviceAreas?: string[];
  licenseNumber?: string;
  issuingAuthority?: string;
  startingRate?: number;
  about?: string;
  aiDescription?: string;
  recentReviews?: Array<{
    id?: string;
    customerName?: string;
    rating?: number;
    comment?: string;
    date?: string;
  }>;
}

export function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function escapeXml(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface RouteSeoConfig {
  title: string;
  description: string;
  keywords: string;
  canonical: string;
  ogType?: string;
  image?: string;
  structuredData?: Record<string, unknown>;
}

export function getRouteSeoConfig(
  reqPath: string,
  product?: ProductMetaSource | null,
  technician?: TechnicianMetaSource | null,
  catalogProducts?: ProductMetaSource[],
  options?: SeoConfigOptions
): RouteSeoConfig {
  const rawPath = reqPath.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  let cleanPath = normalizeCanonicalPath(rawPath);
  if (product && (cleanPath.startsWith('/product/') || /^\/(electrical|construction)\/product\//.test(cleanPath))) {
    const resolvedCategory = getProductCategory(product);
    cleanPath = `/${resolvedCategory}/product/${product.id}`;
  }
  const colorQuerySuffix =
    product?.selectedColor ? `?color=${encodeURIComponent(product.selectedColor)}` : '';
  const canonical = `https://www.smartrun.in${cleanPath === '/' ? '/' : cleanPath}${colorQuerySuffix}`;

  // 1. Dynamic Product Page SEO
  if (product) {
    const brand = product.brand || 'SmartRun';
    const price = product.price ? `₹${product.price}` : 'Wholesale Price';
    const subcat = product.subCategory ? ` (${product.subCategory})` : '';
    const displayName = product.selectedColor
      ? `${product.name} - ${product.selectedColor}`
      : product.name;
    const title = `${displayName} - Buy Online in Kolkata | SmartRun (Smart Run)`;
    const description = `Buy genuine ${brand} ${displayName}${subcat} at ${price} online in Kolkata on SmartRun (Smart Run). 60-min express delivery across Kolkata & West Bengal, 100% manufacturer warranty.`;
    const keywords = `${product.name}, buy ${product.name} online, ${brand}, ${product.name} Kolkata price, ${product.subCategory || ''}, kolkata online delivery app for electrical products, kolkata online delivery app for construction products, smart run, SmartRun, wholesale electrical shop Kolkata, Kasba depot`;
    const primaryImage = normalizeAbsoluteHttpsUrl(product.image) || normalizeAbsoluteHttpsUrl(product.images?.[0]) || 'https://www.smartrun.in/SmartRun.png';
    const image = primaryImage;

    const validProductImages = Array.from(
      new Set([
        primaryImage,
        ...(Array.isArray(product.images) ? product.images.map(normalizeAbsoluteHttpsUrl) : [])
      ])
    ).filter(Boolean);

    const imagesArray = [...validProductImages];
    if (imagesArray.length < 3) {
      for (const fallbackLogo of ['https://www.smartrun.in/SmartRun.png', 'https://www.smartrun.in/icons/icon-512.png']) {
        if (!imagesArray.includes(fallbackLogo)) {
          imagesArray.push(fallbackLogo);
        }
      }
    }

    const prodId = String(product.id || 'PRD');
    const sku = product.sku || `SMARTRUN-${prodId.slice(0, 8).toUpperCase()}`;
    const mpn = product.mpn || `SR-${brand.replace(/\s+/g, '').toUpperCase()}-${prodId.slice(0, 8).toUpperCase()}`;

    const productBreadcrumbs = {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Home',
          item: 'https://www.smartrun.in/'
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: product.category === 'construction' ? 'Construction Materials' : 'Electrical Goods',
          item: product.category === 'construction' ? 'https://www.smartrun.in/construction' : 'https://www.smartrun.in/electrical'
        },
        ...(product.subCategory
          ? [
              {
                '@type': 'ListItem',
                position: 3,
                name: product.subCategory,
                item: `https://www.smartrun.in/${product.category === 'construction' ? 'construction' : 'electrical'}?subcategory=${encodeURIComponent(product.subCategory)}`
              },
              {
                '@type': 'ListItem',
                position: 4,
                name: displayName,
                item: canonical
              }
            ]
          : [
              {
                '@type': 'ListItem',
                position: 3,
                name: displayName,
                item: canonical
              }
            ])
      ]
    };

    const sellingPrice = typeof product.price === 'number' && product.price > 0 ? product.price : 0;
    const baseShippingFee = Number(options?.shippingRate ?? 0);
    const freeThreshold = Number(options?.freeDeliveryThreshold ?? 0);
    const computedShipping =
      Number(product.deliveryCharge || 0) > 0
        ? Number(product.deliveryCharge)
        : baseShippingFee === 0 || (freeThreshold > 0 && sellingPrice >= freeThreshold)
        ? 0
        : baseShippingFee;

    const offerNode: Record<string, unknown> = {
      '@type': 'Offer',
      url: canonical,
      sku,
      priceCurrency: 'INR',
      price: sellingPrice,
      priceValidUntil: '2027-12-31',
      availability: product.inStock !== false ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      areaServed: {
        '@type': 'City',
        name: 'Kolkata',
        containedInPlace: {
          '@type': 'State',
          name: 'West Bengal'
        }
      },
      availableAtOrFrom: KASBA_DEPOT_NODE,
      seller: {
        '@type': 'Organization',
        '@id': 'https://www.smartrun.in/#store',
        name: 'SmartRUN',
        legalName: 'SmartRun Materials Pvt. Ltd.',
        url: 'https://www.smartrun.in/'
      },
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'IN',
        returnPolicyCountry: 'IN',
        returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: 7,
        returnMethod: 'https://schema.org/ReturnByMail',
        returnFees: 'https://schema.org/FreeReturn',
        refundType: 'https://schema.org/FullRefund'
      },
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: String(computedShipping),
          currency: 'INR'
        },
        shippingDestination: [
          {
            '@type': 'DefinedRegion',
            addressCountry: 'IN',
            postalCodeRange: {
              postalCodeBegin: '700001',
              postalCodeEnd: '700160'
            }
          },
          {
            '@type': 'DefinedRegion',
            addressCountry: 'IN',
            postalCodeRange: {
              postalCodeBegin: '711101',
              postalCodeEnd: '711106'
            }
          }
        ],
        deliveryTime: {
          '@type': 'ShippingDeliveryTime',
          handlingTime: {
            '@type': 'QuantitativeValue',
            minValue: 0,
            maxValue: 1,
            unitCode: 'DAY'
          },
          transitTime: {
            '@type': 'QuantitativeValue',
            minValue: 0,
            maxValue: 1,
            unitCode: 'DAY'
          }
        }
      }
    };

    if (typeof product.originalPrice === 'number' && product.originalPrice > sellingPrice && sellingPrice > 0) {
      offerNode.priceSpecification = {
        '@type': 'UnitPriceSpecification',
        price: product.originalPrice,
        priceCurrency: 'INR',
        priceType: 'https://schema.org/ListPrice'
      };
    }

    const productSchema: Record<string, unknown> = {
      '@type': 'Product',
      '@id': `${canonical}#product`,
      productID: prodId,
      sku,
      mpn,
      ...(product.gtin ? { gtin: product.gtin } : {}),
      ...(product.selectedColor ? { color: product.selectedColor } : {}),
      name: displayName,
      url: canonical,
      image: imagesArray,
      description: stripHtmlAndControlChars(product.description) || description,
      category: resolveGoogleProductCategory(product.category, product.subCategory, product.name),
      brand: {
        '@type': 'Brand',
        name: brand
      },
      offers: offerNode
    };

    if (typeof product.rating === 'number' && product.rating > 0 && typeof product.reviewsCount === 'number' && product.reviewsCount > 0) {
      productSchema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: product.rating,
        reviewCount: product.reviewsCount,
        bestRating: 5,
        worstRating: 1
      };
    }

    // Include genuine reviews when provided
    if (Array.isArray(product.reviews) && product.reviews.length > 0) {
      productSchema.review = product.reviews.map((r) => ({
        '@type': 'Review',
        author: {
          '@type': 'Person',
          name: r.customerName || 'Verified Buyer'
        },
        reviewRating: {
          '@type': 'Rating',
          ratingValue: r.rating || 5,
          bestRating: 5
        },
        reviewBody: r.comment || 'Verified purchase from SmartRun Kolkata depot.'
      }));
    }

    const structuredData = {
      '@context': 'https://schema.org',
      '@graph': [productBreadcrumbs, productSchema]
    };

    return {
      title,
      description,
      keywords,
      canonical,
      ogType: 'product',
      image,
      structuredData
    };
  }

  // 2. Dynamic Technician Profile Page SEO
  if (technician || cleanPath.startsWith('/technicians/')) {
    const techName = technician?.name || 'Certified Electrical Specialist';
    const sector = technician?.primarySector || 'Residential & Commercial Wiring';
    const ratingPrefix = typeof technician?.rating === 'number' && technician.rating > 0
      ? `${technician.rating}★ rating, `
      : '';
    const areas = technician?.serviceAreas && technician.serviceAreas.length > 0
      ? technician.serviceAreas.join(', ')
      : 'Kasba, Salt Lake, New Town, Gariahat, Ballygunge, Kolkata';

    const title = `${techName} - Certified ${sector} | SmartRun Kolkata`;
    const description = `${techName} (${ratingPrefix}${technician?.experienceYears || 8}+ yrs exp) - Verified electrical specialist in Kolkata serving ${areas}. Licensed house wiring, MCB distribution & switchgear repair via SmartRun.`;
    const keywords = `${techName}, certified electrician Kolkata, licensed electrical contractor, house wiring specialist, emergency electrician Kolkata, switchboard repair Kolkata`;
    const image = technician?.photo || 'https://www.smartrun.in/SmartRun.png';

    const techBreadcrumbs = {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Home',
          item: 'https://www.smartrun.in/'
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Certified Technicians',
          item: 'https://www.smartrun.in/technicians'
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: techName,
          item: canonical
        }
      ]
    };

    const techServiceSchema: Record<string, unknown> = {
      '@type': ['Person', 'ProfessionalService'],
      name: techName,
      jobTitle: technician?.title || 'Certified Electrical Engineer & Master Wireman',
      image,
      telephone: '+91-8777400280',
      url: canonical,
      priceRange: technician?.startingRate ? `₹${technician.startingRate} - ₹1499` : '₹499 - ₹1499',
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'Kasba Industrial Estate Phase 1',
        addressLocality: 'Kolkata',
        addressRegion: 'West Bengal',
        postalCode: '700107',
        addressCountry: 'IN'
      },
      areaServed: (technician?.serviceAreas || ['Kolkata', 'Kasba', 'Salt Lake', 'New Town']).map((a) => ({
        '@type': 'AdministrativeArea',
        name: a
      }))
    };

    if (technician?.licenseNumber) {
      techServiceSchema.hasCredential = {
        '@type': 'EducationalOccupationalCredential',
        credentialCategory: 'Government Electrical Supervisor / Wireman License',
        recognizedBy: {
          '@type': 'Organization',
          name: technician.issuingAuthority || 'Govt. of West Bengal - Electrical Licensing Board'
        }
      };
    }

    if (technician?.rating && technician.rating > 0) {
      techServiceSchema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: technician.rating,
        reviewCount: technician?.reviewsCount || 1,
        bestRating: 5,
        worstRating: 1
      };
    }

    if (Array.isArray(technician?.recentReviews) && technician.recentReviews.length > 0) {
      techServiceSchema.review = technician.recentReviews.map((r) => ({
        '@type': 'Review',
        author: {
          '@type': 'Person',
          name: r.customerName || 'Verified Client'
        },
        reviewRating: {
          '@type': 'Rating',
          ratingValue: r.rating || 5,
          bestRating: 5
        },
        reviewBody: r.comment || 'Professional electrical service completed in Kolkata.'
      }));
    }

    const structuredData = {
      '@context': 'https://schema.org',
      '@graph': [techBreadcrumbs, techServiceSchema]
    };

    return {
      title,
      description,
      keywords,
      canonical,
      ogType: 'profile',
      image,
      structuredData
    };
  }

  // 3. Category & Core Landing Pages
  if (cleanPath === '/') {
    const homeStructuredData = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebSite',
          '@id': 'https://www.smartrun.in/#website',
          url: 'https://www.smartrun.in/',
          name: 'SmartRUN',
          alternateName: [
            'Smart Run',
            'SmartRUN India',
            'Smart Run India',
            'SmartRUN Kolkata',
            'Smart Run construction delivery',
            'SmartRun materials pvt. ltd'
          ],
          potentialAction: {
            '@type': 'SearchAction',
            target: 'https://www.smartrun.in/electrical?q={search_term_string}',
            'query-input': 'required name=search_term_string'
          }
        },
        {
          '@type': 'Organization',
          '@id': 'https://www.smartrun.in/#organization',
          name: 'SmartRUN',
          alternateName: ['Smart Run', 'SmartRUN India', 'Smart Run India', 'SmartRUN Kolkata', 'SmartRun Materials Pvt. Ltd.'],
          legalName: 'SmartRun Materials Pvt. Ltd.',
          url: 'https://www.smartrun.in/',
          logo: {
            '@type': 'ImageObject',
            url: 'https://www.smartrun.in/icons/icon-512.png',
            width: 512,
            height: 512,
            caption: 'SmartRUN - Express Electrical & Construction Materials Delivery'
          },
          image: DEFAULT_OG_BANNER_URL,
          telephone: '+91-8777400280',
          email: 'team@smartrun.in',
          address: {
            '@type': 'PostalAddress',
            streetAddress: 'Kheyadah Village, Bhagabanpur',
            addressLocality: 'Kolkata',
            addressRegion: 'West Bengal',
            postalCode: '700150',
            addressCountry: 'IN'
          },
          sameAs: [
            'https://play.google.com/store/apps/details?id=in.smartrun.app',
            'https://wa.me/918777400280'
          ]
        },
        {
          '@type': ['ElectricalSupplyStore', 'HardwareStore', 'LocalBusiness'],
          '@id': 'https://www.smartrun.in/#store',
          name: 'SmartRUN Kasba Central Depot',
          alternateName: ['Smart Run Kolkata Depot', 'SmartRUN Kolkata'],
          legalName: 'SmartRun Materials Pvt. Ltd.',
          parentOrganization: { '@id': 'https://www.smartrun.in/#organization' },
          url: 'https://www.smartrun.in/',
          logo: {
            '@type': 'ImageObject',
            url: 'https://www.smartrun.in/icons/icon-512.png',
            width: 512,
            height: 512,
            caption: 'SmartRUN - Express Electrical & Construction Materials Delivery'
          },
          image: DEFAULT_OG_BANNER_URL,
          telephone: '+91-8777400280',
          email: 'team@smartrun.in',
          priceRange: '₹₹',
          currenciesAccepted: 'INR',
          paymentAccepted: 'Cash, UPI, Credit Card, Debit Card, Net Banking',
          address: {
            '@type': 'PostalAddress',
            streetAddress: 'Kasba Industrial Estate Phase 1',
            addressLocality: 'Kolkata',
            addressRegion: 'West Bengal',
            postalCode: '700107',
            addressCountry: 'IN'
          },
          location: KASBA_DEPOT_NODE,
          geo: {
            '@type': 'GeoCoordinates',
            latitude: 22.5145,
            longitude: 88.3934
          },
          areaServed: [
            { '@type': 'City', name: 'Kolkata' },
            { '@type': 'AdministrativeArea', name: 'Kasba' },
            { '@type': 'AdministrativeArea', name: 'Salt Lake' },
            { '@type': 'AdministrativeArea', name: 'New Town' },
            { '@type': 'AdministrativeArea', name: 'Ballygunge' },
            { '@type': 'AdministrativeArea', name: 'Jadavpur' },
            { '@type': 'AdministrativeArea', name: 'Gariahat' },
            { '@type': 'AdministrativeArea', name: 'Behala' },
            { '@type': 'AdministrativeArea', name: 'Rajarhat' },
            { '@type': 'AdministrativeArea', name: 'Howrah' }
          ],
          sameAs: [
            'https://play.google.com/store/apps/details?id=in.smartrun.app',
            'https://wa.me/918777400280'
          ],
          openingHoursSpecification: [
            {
              '@type': 'OpeningHoursSpecification',
              dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
              opens: '08:00',
              closes: '21:00'
            }
          ],
          hasOfferCatalog: {
            '@type': 'OfferCatalog',
            name: 'Electrical, Electronics & Construction Catalog',
            itemListElement: [
              {
                '@type': 'OfferCatalog',
                name: 'Electrical Wires & Cables',
                itemListElement: ['Polycab Flame Retardant Wires', 'Havells LifeLine Cables', 'Finolex House Wires', 'RR Kabel Copper Wires']
              },
              {
                '@type': 'OfferCatalog',
                name: 'Modular Switches & Switchgear',
                itemListElement: ['Anchor Roma Modular Switches', 'Schneider Electric MCB Isolators', 'Legrand Distribution Boards']
              },
              {
                '@type': 'OfferCatalog',
                name: 'Construction Materials',
                itemListElement: ['UltraTech Cement', 'ACC Suraksha Cement', 'Tata Tiscon 550D TMT Rebars', 'Dr. Fixit Waterproofing']
              }
            ]
          }
        },
        {
          '@type': 'Service',
          '@id': 'https://www.smartrun.in/#wiring-service',
          name: 'Real Estate & Residential Electrical Wiring Services',
          provider: { '@id': 'https://www.smartrun.in/#store' },
          serviceType: 'Electrical Contractor & House Wiring',
          description: 'Licensed and WBELB-verified electrical wiring contractors for residential flats, commercial complexes, and renovation electrification across Kolkata.',
          areaServed: { '@type': 'City', name: 'Kolkata' }
        },
        {
          '@type': ['SoftwareApplication', 'MobileApplication'],
          '@id': 'https://www.smartrun.in/#android-app',
          name: 'SmartRUN: Materials Delivery',
          alternateName: ['Smart Run', 'SmartRun', 'Smart Run App', 'SmartRun Kolkata', 'SmartRun Materials Pvt. Ltd.'],
          operatingSystem: 'ANDROID',
          applicationCategory: 'ShoppingApplication',
          applicationSubCategory: 'Quick Commerce, Electrical Supplies & Construction Depot',
          downloadUrl: 'https://play.google.com/store/apps/details?id=in.smartrun.app',
          installUrl: 'https://play.google.com/store/apps/details?id=in.smartrun.app',
          sameAs: ['https://play.google.com/store/apps/details?id=in.smartrun.app'],
          author: { '@id': 'https://www.smartrun.in/#store' },
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'INR'
          }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            {
              '@type': 'ListItem',
              position: 1,
              name: 'Home',
              item: 'https://www.smartrun.in/'
            }
          ]
        }
      ]
    };

    const homeCatalogItems = Array.isArray(catalogProducts) && catalogProducts.length > 0
      ? catalogProducts
          .map((p) => normalizeProductForSeo(p))
          .filter((p): p is ProductMetaSource => Boolean(p && p.inStock !== false && (p.price || 0) > 0))
          .slice(0, 16)
      : [];

    if (homeCatalogItems.length > 0) {
      (homeStructuredData['@graph'] as unknown[]).push({
        '@type': 'ItemList',
        '@id': 'https://www.smartrun.in/#featured-catalog',
        name: 'Top Electrical & Construction Supplies in Kolkata — SmartRun',
        numberOfItems: homeCatalogItems.length,
        itemListElement: homeCatalogItems.map((item, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: item.name,
          url: `https://www.smartrun.in/${item.category === 'construction' ? 'construction' : 'electrical'}/product/${item.id}`
        }))
      });
    }

    return {
      title: 'SmartRun (Smart Run): Electrical & Construction App Kolkata',
      description: 'Order Polycab wires, Schneider MCBs, UltraTech cement & licensed electricians in Kolkata on SmartRun (Smart Run) with 60-min express delivery.',
      keywords: 'SmartRun, Smart Run, SmartRun Kolkata, SmartRun India, construction materials delivery Kolkata, electrical materials delivery Kolkata, building supplies online, electrical supplies online, Polycab wire, Havells cables, Finolex wire, Schneider MCB, Anchor Roma switches, UltraTech cement, Tata Tiscon TMT rebars, licensed electrician Kolkata, in.smartrun.app',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: homeStructuredData
    };
  }

  if (cleanPath === '/electrical') {
    const elecCatalogItems = Array.isArray(catalogProducts) && catalogProducts.length > 0
      ? catalogProducts
          .map((p) => normalizeProductForSeo(p))
          .filter((p): p is ProductMetaSource => Boolean(p && p.category !== 'construction' && (p.price || 0) > 0))
          .slice(0, 24)
      : [];

    const elecGraph: unknown[] = [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
          { '@type': 'ListItem', position: 2, name: 'Electrical Goods', item: canonical }
        ]
      },
      {
        '@type': 'CollectionPage',
        '@id': 'https://www.smartrun.in/electrical#webpage',
        name: 'Electrical Goods & House Wiring Cables Kolkata',
        description: 'Genuine branded electrical supplies with 60-minute express delivery across Kolkata and Howrah.',
        url: canonical,
        isPartOf: { '@id': 'https://www.smartrun.in/#website' }
      }
    ];

    if (elecCatalogItems.length > 0) {
      elecGraph.push({
        '@type': 'ItemList',
        '@id': 'https://www.smartrun.in/electrical#itemlist',
        name: 'Electrical Supplies Catalog Kolkata',
        numberOfItems: elecCatalogItems.length,
        itemListElement: elecCatalogItems.map((item, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: item.name,
          url: `https://www.smartrun.in/electrical/product/${item.id}`
        }))
      });
    }

    return {
      title: 'Electrical Products Online Delivery Kolkata | SmartRun (Smart Run) - 60 Min Express',
      description: 'Order electrical products online in Kolkata from SmartRun (Smart Run): Polycab wires, Schneider MCBs, Havells cables, and Anchor Roma modular switches delivered to your doorstep or site in 60 minutes.',
      keywords: 'kolkata online delivery app for electrical products, electrical products delivery app, buy electrical goods online Kolkata, Polycab wire, Havells cables, Schneider MCB, Smart Run, SmartRun, wholesale electrical shop Kolkata, Kasba electrical depot',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': elecGraph
      }
    };
  }

  if (cleanPath === '/construction') {
    const constCatalogItems = Array.isArray(catalogProducts) && catalogProducts.length > 0
      ? catalogProducts
          .map((p) => normalizeProductForSeo(p))
          .filter((p): p is ProductMetaSource => Boolean(p && p.category === 'construction' && (p.price || 0) > 0))
          .slice(0, 24)
      : [];

    const constGraph: unknown[] = [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
          { '@type': 'ListItem', position: 2, name: 'Construction Materials', item: canonical }
        ]
      },
      {
        '@type': 'CollectionPage',
        '@id': 'https://www.smartrun.in/construction#webpage',
        name: 'Construction & Building Materials Kolkata',
        description: 'Direct site delivery of UltraTech cement, ACC cement, Tata Tiscon TMT rebars, and building hardware in Kolkata.',
        url: canonical,
        isPartOf: { '@id': 'https://www.smartrun.in/#website' }
      }
    ];

    if (constCatalogItems.length > 0) {
      constGraph.push({
        '@type': 'ItemList',
        '@id': 'https://www.smartrun.in/construction#itemlist',
        name: 'Construction & Building Materials Catalog Kolkata',
        numberOfItems: constCatalogItems.length,
        itemListElement: constCatalogItems.map((item, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: item.name,
          url: `https://www.smartrun.in/construction/product/${item.id}`
        }))
      });
    }

    return {
      title: 'Construction Products & Building Materials Delivery Kolkata | SmartRun (Smart Run)',
      description: 'Order construction products and building supplies online in Kolkata from SmartRun (Smart Run): UltraTech cement, ACC cement, Tata Tiscon TMT rebars, and waterproofing chemicals delivered directly to your site.',
      keywords: 'kolkata online delivery app for construction products, construction products delivery app kolkata, cement delivery Kolkata, UltraTech cement, Tata Tiscon rebars, Dr Fixit, Smart Run, SmartRun, building materials Kolkata',
      canonical,
      ogType: 'website',
      image: DEFAULT_OG_BANNER_URL,
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': constGraph
      }
    };
  }

  if (cleanPath === '/technicians') {
    return {
      title: 'Licensed Electricians & Wiring Contractors Kolkata | SmartRun (Smart Run)',
      description: 'Book licensed emergency electricians and wiring contractors in Kolkata. 60-minute doorstep arrival, upfront transparent pricing, residential flat wiring & switchboard repairs by SmartRun (Smart Run).',
      keywords: 'licensed electrician Kolkata, house wiring contractor Kolkata, emergency electrical repair, electrical wiring services, Smart Run, SmartRun, flat wiring Kolkata',
      canonical,
      ogType: 'website',
      image: DEFAULT_OG_BANNER_URL,
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Certified Technicians', item: canonical }
            ]
          },
          {
            '@type': 'CollectionPage',
            '@id': 'https://www.smartrun.in/technicians#webpage',
            name: 'Licensed Electricians & Wiring Contractors Directory Kolkata',
            description: 'Verified professional electrical engineers and master wiremen with 60-minute emergency arrival across Kolkata.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' }
          }
        ]
      }
    };
  }

  if (cleanPath === '/shipping' || cleanPath === '/shipping-policy' || cleanPath === '/shipping-and-return-policy') {
    return {
      title: 'Shipping & 60-Minute Delivery Policy | SmartRun (Smart Run)',
      description: 'SmartRun (Smart Run) shipping policy: 60-minute express doorstep delivery across Kolkata from Kasba Central Depot. Order tracking, service areas, and delivery fees.',
      keywords: 'SmartRun shipping policy, smart run delivery time, express electrical delivery Kolkata, Kasba depot delivery',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Shipping Policy', item: canonical }
            ]
          },
          {
            '@type': 'WebPage',
            '@id': `${canonical}#webpage`,
            name: 'SmartRun 60-Minute Express Shipping & Delivery Policy',
            description: 'SmartRun shipping policy: 60-minute express doorstep delivery across Kolkata from Kasba Central Depot. Order tracking, service areas, and delivery fees.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            mainEntity: {
              '@type': 'OfferShippingDetails',
              shippingRate: {
                '@type': 'MonetaryAmount',
                value: String(Number(options?.shippingRate ?? 0)),
                currency: 'INR'
              },
              shippingDestination: {
                '@type': 'DefinedRegion',
                addressCountry: 'IN',
                addressRegion: 'West Bengal',
                addressLocality: 'Kolkata'
              },
              deliveryTime: {
                '@type': 'ShippingDeliveryTime',
                handlingTime: {
                  '@type': 'QuantitativeValue',
                  minValue: 0,
                  maxValue: 1,
                  unitCode: 'DAY'
                },
                transitTime: {
                  '@type': 'QuantitativeValue',
                  minValue: 0,
                  maxValue: 1,
                  unitCode: 'DAY'
                }
              }
            }
          }
        ]
      }
    };
  }

  if (cleanPath === '/return' || cleanPath === '/return-policy' || cleanPath === '/returns') {
    return {
      title: 'Return Policy & 7-Day Replacement Guarantee | SmartRun (Smart Run)',
      description: 'SmartRun (Smart Run) return policy: 7-day hassle-free return and replacement for electrical goods, wires, switches, and construction materials with doorstep pickup.',
      keywords: 'SmartRun return policy, smart run replacement guarantee, return electrical items Kolkata',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Return Policy', item: canonical }
            ]
          },
          {
            '@type': 'WebPage',
            '@id': `${canonical}#webpage`,
            name: 'SmartRun 7-Day Hassle-Free Return & Replacement Policy',
            description: 'SmartRun return policy: 7-day hassle-free return and replacement for electrical goods, wires, switches, and construction materials with doorstep pickup.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            mainEntity: {
              '@type': 'MerchantReturnPolicy',
              applicableCountry: 'IN',
              returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
              merchantReturnDays: 7,
              returnMethod: 'https://schema.org/ReturnByMail',
              returnFees: 'https://schema.org/FreeReturn',
              refundType: 'https://schema.org/FullRefund'
            }
          }
        ]
      }
    };
  }

  if (cleanPath === '/refund-policy' || cleanPath === '/refund' || cleanPath === '/refunds') {
    return {
      title: 'Refund Policy & Instant Settlement Guarantee | SmartRun (Smart Run)',
      description: 'SmartRun (Smart Run) refund policy: 100% money-back guarantee with 2 to 4 hour instant bank settlement on verified cancellations.',
      keywords: 'SmartRun refund policy, smart run money back guarantee, instant refund settlement',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Refund Policy', item: canonical }
            ]
          },
          {
            '@type': 'WebPage',
            '@id': `${canonical}#webpage`,
            name: 'SmartRun Instant Direct-to-Source Refund Policy',
            description: 'SmartRun refund policy: 100% money-back guarantee with 2 to 4 hour instant bank settlement on verified cancellations.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            mainEntity: {
              '@type': 'MerchantReturnPolicy',
              applicableCountry: 'IN',
              returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
              merchantReturnDays: 7,
              returnFees: 'https://schema.org/FreeReturn',
              refundType: 'https://schema.org/FullRefund'
            }
          }
        ]
      }
    };
  }

  if (cleanPath === '/faqs') {
    return {
      title: 'Frequently Asked Questions (FAQ) | SmartRun Kolkata',
      description: 'Answers about 60-minute express delivery in Kolkata & Howrah, genuine OEM electrical and building materials, live GPS tracking, GST tax invoices, refunds, and WBELB-verified electricians.',
      keywords: 'SmartRun faq, electrical delivery faq, Kolkata building materials faq, gst invoice electricals kolkata, SmartRun return refund',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Frequently Asked Questions', item: canonical }
            ]
          },
          {
            '@type': 'FAQPage',
            '@id': `${canonical}#webpage`,
            name: 'Frequently Asked Questions (FAQ) | SmartRun Kolkata',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            mainEntity: ENRICHED_FAQ_LIST.map((faq) => ({
              '@type': 'Question',
              name: faq.question,
              acceptedAnswer: {
                '@type': 'Answer',
                text: faq.answer
              }
            }))
          }
        ]
      }
    };
  }

  if (cleanPath === '/about') {
    return {
      title: 'About Us | SmartRun Express Electricals & Construction Depot Kolkata',
      description: 'Learn about SmartRun Materials Pvt. Ltd., operating smartrun.in and the SmartRUN Android app from Bhagabanpur & Kasba Central Depot for electrical supplies, building materials, and licensed electricians in Kolkata.',
      keywords: 'about smartrun, SmartRun Materials Pvt Ltd, smartrun kolkata, electrical goods depot kasba, building supplies wholesale kolkata',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'About Us', item: canonical }
            ]
          },
          {
            '@type': 'AboutPage',
            '@id': `${canonical}#webpage`,
            name: 'About SmartRun Materials Pvt. Ltd. — Kolkata Electrical & Construction Platform',
            description: 'Factual overview of SmartRun Materials Pvt. Ltd., registered in Bhagabanpur and dispatching express electrical & construction materials from Kasba Central Depot, Kolkata.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            about: { '@id': 'https://www.smartrun.in/#store' }
          }
        ]
      }
    };
  }

  if (cleanPath === '/app') {
    return {
      title: 'SmartRUN: Materials Delivery Android App (in.smartrun.app) | SmartRun Kolkata',
      description: 'Download SmartRUN: Materials Delivery on Google Play (in.smartrun.app) or order online at smartrun.in for 60-min electrical delivery, building supplies, live GPS tracking & GST invoices across Kolkata.',
      keywords: 'SmartRUN app, Smart Run app, in.smartrun.app, Play Store SmartRUN, electrical materials app Kolkata, construction materials ordering app',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'SmartRUN App', item: canonical }
            ]
          },
          {
            '@type': ['SoftwareApplication', 'MobileApplication'],
            '@id': 'https://www.smartrun.in/#android-app',
            name: 'SmartRUN: Materials Delivery',
            alternateName: ['Smart Run', 'SmartRun', 'Smart Run App', 'in.smartrun.app'],
            operatingSystem: 'ANDROID',
            applicationCategory: 'ShoppingApplication',
            applicationSubCategory: 'Quick Commerce, Electrical Supplies & Construction Depot',
            downloadUrl: 'https://play.google.com/store/apps/details?id=in.smartrun.app',
            installUrl: 'https://play.google.com/store/apps/details?id=in.smartrun.app',
            sameAs: ['https://play.google.com/store/apps/details?id=in.smartrun.app'],
            author: { '@id': 'https://www.smartrun.in/#store' },
            offers: {
              '@type': 'Offer',
              price: '0',
              priceCurrency: 'INR'
            }
          }
        ]
      }
    };
  }

  if (cleanPath === '/delivery-areas') {
    return {
      title: 'Kolkata & Howrah Delivery Service Areas & Pincodes | SmartRun',
      description: 'Check serviceable Kolkata (700001–700160) and Howrah (711101–711106) PIN codes for 60-min express electrical delivery and construction material dispatch from SmartRun Kasba Central Depot.',
      keywords: 'SmartRun delivery areas, Kolkata electrical delivery pincodes, Salt Lake electrical delivery, New Town construction materials delivery, Kasba Central Depot',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Delivery Service Areas', item: canonical }
            ]
          },
          {
            '@type': 'WebPage',
            '@id': `${canonical}#webpage`,
            name: 'Kolkata & Howrah Delivery Service Areas & Pincodes | SmartRun',
            description: 'Serviceable zones across South Kolkata, Salt Lake, New Town, Central Kolkata, North Kolkata, and Howrah dispatched from Kasba Central Depot.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            mainEntity: {
              '@type': 'Service',
              name: 'Express Electrical & Construction Materials Delivery in Kolkata & Howrah',
              provider: { '@id': 'https://www.smartrun.in/#store' },
              areaServed: KOLKATA_AREAS.map((area) => ({
                '@type': 'PostalAddress',
                addressLocality: area.name,
                postalCode: area.pincode,
                addressRegion: 'West Bengal',
                addressCountry: 'IN'
              }))
            }
          }
        ]
      }
    };
  }

  if (cleanPath === '/contact') {
    return {
      title: 'Contact & Customer Support Desk | SmartRun Kolkata',
      description: 'Contact SmartRun Materials Pvt. Ltd. in Kolkata: helpline +91 87774 00280, +91 90071 68561, WhatsApp, team@smartrun.in, Kasba Central Depot & Bhagabanpur Registered Office.',
      keywords: 'contact SmartRun, SmartRun helpline Kolkata, +91 87774 00280, team@smartrun.in, Kasba Central Depot, contractor procurement desk',
      canonical,
      ogType: 'website',
      image: 'https://www.smartrun.in/SmartRun.png',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Contact & Support', item: canonical }
            ]
          },
          {
            '@type': 'ContactPage',
            '@id': `${canonical}#webpage`,
            name: 'Contact & Customer Support Desk | SmartRun Kolkata',
            description: 'Official phone, WhatsApp, email, and office/depot addresses for SmartRun Materials Pvt. Ltd.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' },
            mainEntity: { '@id': 'https://www.smartrun.in/#store' }
          }
        ]
      }
    };
  }

  if (cleanPath === '/privacy' || cleanPath === '/privacy-policy') {
    return {
      title: 'Privacy Policy | SmartRun',
      description: 'Understand how SmartRun collects, protects, and handles personal information in compliance with Indian IT Rules and data protection standards.',
      keywords: 'smartrun privacy policy, data security, user privacy electrical store',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Privacy Policy', item: canonical }
            ]
          },
          {
            '@type': 'WebPage',
            '@id': `${canonical}#webpage`,
            name: 'Privacy Policy | SmartRun',
            description: 'Understand how SmartRun collects, protects, and handles personal information in compliance with Indian IT Rules and data protection standards.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' }
          }
        ]
      }
    };
  }

  if (cleanPath === '/terms' || cleanPath === '/terms-of-service') {
    return {
      title: 'Terms of Service | SmartRun',
      description: 'Review the legal terms and conditions governing the use of SmartRun website, mobile app, order placement, and electrician services.',
      keywords: 'smartrun terms of service, customer agreement, electrical contractor terms',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Terms of Service', item: canonical }
            ]
          },
          {
            '@type': 'WebPage',
            '@id': `${canonical}#webpage`,
            name: 'Terms of Service | SmartRun',
            description: 'Review the legal terms and conditions governing the use of SmartRun website, mobile app, order placement, and electrician services.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' }
          }
        ]
      }
    };
  }

  if (cleanPath === '/sitemap') {
    return {
      title: 'Sitemap & Directory | SmartRun Express Electricals Kolkata',
      description: 'Explore the complete directory of SmartRun: electrical supplies, building materials, certified electrician services, company policies, and direct links.',
      keywords: 'smartrun sitemap, site directory, electrical goods directory, construction materials index',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'Sitemap & Directory', item: canonical }
            ]
          },
          {
            '@type': 'CollectionPage',
            '@id': `${canonical}#webpage`,
            name: 'SmartRun Directory & Catalog Index',
            description: 'Explore the complete directory of SmartRun: electrical supplies, building materials, certified electrician services, company policies, and direct links.',
            url: canonical,
            isPartOf: { '@id': 'https://www.smartrun.in/#website' }
          }
        ]
      }
    };
  }

  if (cleanPath === '/how-to-use' || cleanPath === '/guide') {
    return {
      title: 'How to Use SmartRun App - Ordering & Delivery Guide',
      description: 'Step-by-step customer guide for ordering electrical supplies, booking certified electricians, tracking live GPS deliveries, and downloading GST tax invoices.',
      keywords: 'how to use smartrun, order electrical goods online, book electrician kolkata, track order gps',
      canonical,
      ogType: 'website',
      structuredData: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.smartrun.in/' },
              { '@type': 'ListItem', position: 2, name: 'How to Use App', item: canonical }
            ]
          },
          {
            '@type': 'HowTo',
            '@id': `${canonical}#howto`,
            name: 'How to Order Electrical & Construction Materials in Kolkata via SmartRun',
            description: 'Step-by-step customer guide for ordering electrical supplies, booking certified electricians, tracking live GPS deliveries, and downloading GST tax invoices.',
            totalTime: 'PT60M',
            step: [
              {
                '@type': 'HowToStep',
                position: 1,
                name: 'Select Delivery Locality',
                text: 'Choose your delivery location in Kolkata (Kasba, Salt Lake, New Town, Gariahat, etc.) or detect via GPS.'
              },
              {
                '@type': 'HowToStep',
                position: 2,
                name: 'Choose Electrical or Construction Supplies',
                text: 'Browse verified brands like Polycab, Havells, Schneider Electric, and UltraTech Cement.'
              },
              {
                '@type': 'HowToStep',
                position: 3,
                name: 'Customize Wire Length & Color Swatches',
                text: 'Select required wire gauges (0.75 to 6.0 sqmm) and phase colors (Red, Black, Blue, Yellow, Green).'
              },
              {
                '@type': 'HowToStep',
                position: 4,
                name: 'Instant Razorpay UPI or Cash on Delivery',
                text: 'Checkout seamlessly with Google Pay, PhonePe, Paytm, Cards, or pay Cash on Delivery.'
              },
              {
                '@type': 'HowToStep',
                position: 5,
                name: 'Live GPS Tracking & 60-Minute Doorstep Delivery',
                text: 'Track your delivery partner on live maps as they deliver to your home or construction site in 60 minutes.'
              }
            ]
          }
        ]
      }
    };
  }

  // Fallback Default
  return {
    title: 'SmartRun (Smart Run): Electrical & Construction App Kolkata',
    description: 'Order Polycab wires, Schneider MCBs, UltraTech cement & licensed electricians in Kolkata on SmartRun (Smart Run) with 60-min express delivery.',
    keywords: 'SmartRun, Smart Run, SmartRun Kolkata, electrical materials delivery Kolkata, construction materials delivery Kolkata, Polycab wire, Schneider MCB, UltraTech cement, licensed electrician Kolkata, in.smartrun.app',
    canonical,
    ogType: 'website',
    image: 'https://www.smartrun.in/SmartRun.png'
  };
}

/**
 * Builds semantic HTML fallback inside #root for non-JS AI crawlers (OAI-SearchBot,
 * PerplexityBot, GPTBot, Googlebot HTML pass). Browser React hydration replaces #root children cleanly.
 */
export function renderSsrBodyShell(
  reqPath: string,
  product?: ProductMetaSource | null,
  technician?: TechnicianMetaSource | null,
  catalogProducts?: ProductMetaSource[]
): string {
  const cleanPath = normalizeCanonicalPath(reqPath);
  const seo = getRouteSeoConfig(cleanPath, product, technician, catalogProducts);

  const navLinks = `<nav aria-label="SmartRun Primary Navigation">
      <a href="/">Home</a> |
      <a href="/electrical">Electrical Supplies</a> |
      <a href="/construction">Construction Materials</a> |
      <a href="/technicians">Certified Electricians</a> |
      <a href="/app">Android App</a> |
      <a href="/delivery-areas">Kolkata Service Areas</a> |
      <a href="/about">About SmartRun</a> |
      <a href="/faqs">FAQs</a> |
      <a href="/contact">Contact &amp; Support</a> |
      <a href="/sitemap">Sitemap</a>
    </nav>`;

  let sectionHtml = '';

  if (product) {
    const brand = escapeHtml(product.brand || 'SmartRun');
    const name = escapeHtml(product.selectedColor ? `${product.name} (${product.selectedColor})` : product.name);
    const subcat = escapeHtml(product.subCategory || (product.category === 'construction' ? 'Construction Materials' : 'Electrical Supplies'));
    const price = typeof product.price === 'number' && product.price > 0 ? `₹${product.price.toLocaleString('en-IN')}` : 'See listing';
    const mrpNote = typeof product.originalPrice === 'number' && product.originalPrice > (product.price || 0)
      ? ` (MRP ₹${product.originalPrice.toLocaleString('en-IN')})`
      : '';
    const stock = product.inStock !== false ? 'In Stock at Kasba Central Depot, Kolkata' : 'Currently Out of Stock';
    const desc = escapeHtml(product.description || `${product.name} delivered across Kolkata and Howrah by SmartRun Materials Pvt. Ltd.`);
    const specsItems = product.specs
      ? Object.entries(product.specs).slice(0, 8).map(([k, v]) => `<li><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</li>`).join('')
      : '';

    sectionHtml = `
      <h1>${name}</h1>
      <p><strong>Brand:</strong> ${brand} | <strong>Category:</strong> ${subcat} | <strong>Price:</strong> ${price}${mrpNote} | <strong>Availability:</strong> ${stock}</p>
      <p>${desc}</p>
      ${specsItems ? `<h2>Technical Specifications</h2><ul>${specsItems}</ul>` : ''}
      <h2>Express Delivery &amp; Warranty in Kolkata</h2>
      <p>Dispatched from SmartRun Kasba Central Depot (Kolkata 700107) across serviceable Kolkata (700001–700160) and Howrah (711101–711106) PIN codes with 60-minute express dispatch for eligible electrical items, itemized GST tax invoices, and 7-day replacement support.</p>`;
  } else if (technician) {
    const tName = escapeHtml(technician.name);
    const tTitle = escapeHtml(technician.title || 'Certified Electrical Specialist');
    const tSector = escapeHtml(technician.primarySector || 'Residential & Commercial Wiring');
    const tAreas = escapeHtml((technician.serviceAreas || ['Kolkata', 'Kasba', 'Salt Lake', 'New Town']).join(', '));
    const tAbout = escapeHtml(technician.about || `Licensed electrician registered with SmartRun serving ${tAreas}.`);

    sectionHtml = `
      <h1>${tName} — ${tTitle}</h1>
      <p><strong>Specialization:</strong> ${tSector} | <strong>Service Areas:</strong> ${tAreas}</p>
      <p>${tAbout}</p>
      <p>Verified under the SmartRun Electrician Network in Kolkata. Book online at <a href="https://www.smartrun.in/technicians">SmartRun Certified Electricians</a> or call +91 87774 00280.</p>`;
  } else if (cleanPath === '/faqs') {
    const faqHtml = ENRICHED_FAQ_LIST.map(
      (f) => `<article><h2>${escapeHtml(f.question)}</h2><p>${escapeHtml(f.answer)}</p></article>`
    ).join('\n      ');
    sectionHtml = `
      <h1>Frequently Asked Questions (FAQ) | SmartRun Kolkata</h1>
      <p>${escapeHtml(seo.description)}</p>
      ${faqHtml}`;
  } else if (cleanPath === '/delivery-areas') {
    const areasHtml = KOLKATA_AREAS.map(
      (a) => `<li><strong>${escapeHtml(a.name)} (${escapeHtml(a.pincode)})</strong> — ${escapeHtml(a.zone)} Kolkata, ~${a.deliveryMinutes} mins from ${escapeHtml(a.hub)}</li>`
    ).join('\n        ');
    sectionHtml = `
      <h1>Kolkata &amp; Howrah Delivery Service Areas &amp; Pincodes</h1>
      <p>SmartRun serves Kolkata municipal PIN codes 700001–700160 and Howrah PIN codes 711101–711106 from SmartRun Kasba Central Depot (Kolkata 700107).</p>
      <ul>
        ${areasHtml}
      </ul>`;
  } else if (cleanPath === '/app') {
    sectionHtml = `
      <h1>SmartRUN: Materials Delivery Android App (in.smartrun.app)</h1>
      <p>${escapeHtml(seo.description)}</p>
      <h2>Official Android &amp; Web Ordering Platform</h2>
      <ul>
        <li>Package ID: in.smartrun.app (<a href="https://play.google.com/store/apps/details?id=in.smartrun.app">Google Play Store</a>)</li>
        <li>60-minute express delivery for house wires, MCBs, switches, lights, and installation accessories across Kolkata</li>
        <li>IS 694 wire color swatches (Red, Black, Blue, Yellow, Green, White, Grey) with live pricing</li>
        <li>Direct construction site delivery for cement, TMT rebars, waterproofing, and pipes</li>
        <li>Live GPS rider tracking, Razorpay UPI/COD checkout, and A4 PDF GST tax invoices</li>
      </ul>`;
  } else if (cleanPath === '/contact') {
    sectionHtml = `
      <h1>Contact &amp; Customer Support Desk | SmartRun Materials Pvt. Ltd.</h1>
      <p>Hours: 08:00 AM – 09:00 PM IST (Monday to Sunday)</p>
      <ul>
        <li>Support &amp; Contractor Helpline: +91 87774 00280 / +91 90071 68561</li>
        <li>Email: team@smartrun.in | Grievance: grievance@smartrun.in</li>
        <li>Registered Office: SmartRun Materials Pvt. Ltd., Kheyadah Village, Bhagabanpur, Kolkata 700150, West Bengal, India</li>
        <li>Central Dispatch Depot: SmartRun Kasba Central Depot, Kasba Industrial Estate Phase 1, Kolkata 700107, West Bengal, India</li>
      </ul>`;
  } else if (cleanPath === '/about') {
    sectionHtml = `
      <h1>About SmartRun Materials Pvt. Ltd.</h1>
      <p>${escapeHtml(seo.description)}</p>
      <h2>Operating Entities &amp; Facilities in Kolkata</h2>
      <p>Legal Entity: SmartRun Materials Pvt. Ltd. | Registered Office: Kheyadah Village, Bhagabanpur, Kolkata 700150 | Fulfillment &amp; Dispatch Depot: SmartRun Kasba Central Depot, Kasba Industrial Estate Phase 1, Kolkata 700107.</p>
      <p>Categories: Polycab, Havells, RR Kabel, Finolex wires, Schneider Electric and Legrand switchgear, Anchor modular switches, UltraTech and ACC cement, Tata Tiscon TMT rebars, Dr. Fixit waterproofing, and WBELB-verified electricians.</p>`;
  } else {
    const normalizedListing = Array.isArray(catalogProducts) && catalogProducts.length > 0
      ? catalogProducts
          .map((p) => normalizeProductForSeo(p))
          .filter((p): p is ProductMetaSource => {
            if (!p || (p.price || 0) <= 0) return false;
            if (cleanPath === '/electrical') return p.category !== 'construction';
            if (cleanPath === '/construction') return p.category === 'construction';
            return true;
          })
          .slice(0, 24)
      : [];

    const catalogLinksHtml = normalizedListing.length > 0
      ? `<section><h2>Featured Catalog</h2><ul>${normalizedListing
          .map((item) => {
            const href = `/${item.category === 'construction' ? 'construction' : 'electrical'}/product/${encodeURIComponent(item.id)}`;
            return `<li><a href="${href}">${escapeHtml(item.name)}</a> — ₹${(item.price || 0).toLocaleString('en-IN')} (${escapeHtml(item.brand || 'SmartRun')})</li>`;
          })
          .join('')}</ul></section>`
      : '';

    sectionHtml = `
      <h1>${escapeHtml(seo.title)}</h1>
      <p>${escapeHtml(seo.description)}</p>
      <p>SmartRun (operated by SmartRun Materials Pvt. Ltd., <a href="https://www.smartrun.in/">www.smartrun.in</a> and Android app <a href="https://play.google.com/store/apps/details?id=in.smartrun.app">in.smartrun.app</a>) supplies genuine electrical materials, construction supplies, and licensed electricians across Kolkata (700001–700160) and Howrah (711101–711106) with Kasba Central Depot express dispatch, live GPS tracking, and GST tax invoices.</p>
      ${catalogLinksHtml}`;
  }

  return `\n    <main id="ssr-seo-shell" data-ssr-geo="true" style="max-width:960px;margin:0 auto;padding:24px;font-family:system-ui,-apple-system,sans-serif;color:#0f172a;background:#ffffff;line-height:1.6;">\n      ${navLinks}\n      ${sectionHtml}\n      <footer style="margin-top:24px;font-size:12px;color:#475569;">SmartRun Materials Pvt. Ltd. • Kheyadah Village, Bhagabanpur, Kolkata 700150 • Dispatch: Kasba Industrial Estate Phase 1, Kolkata 700107 • +91 87774 00280 • team@smartrun.in</footer>\n    </main>`;
}

/**
 * Generates clean Markdown output for AI browsing agents sending `Accept: text/markdown`.
 */
export function renderMarkdownRepresentation(
  reqPath: string,
  product?: ProductMetaSource | null,
  technician?: TechnicianMetaSource | null
): string {
  const cleanPath = normalizeCanonicalPath(reqPath);
  const seo = getRouteSeoConfig(cleanPath, product, technician);

  const lines: string[] = [
    `# ${seo.title}`,
    '',
    `> ${seo.description}`,
    '',
    `- **Canonical URL**: ${seo.canonical}`,
    `- **Organization**: SmartRun Materials Pvt. Ltd. (Kasba Central Depot, Kolkata 700107)`,
    `- **Serviceable PIN Codes**: Kolkata 700001–700160 & Howrah 711101–711106`,
    `- **Contact**: +91 87774 00280 | team@smartrun.in`,
    ''
  ];

  if (product) {
    lines.push(
      '## Product Details',
      `- **Name**: ${product.name}`,
      `- **Brand**: ${product.brand || 'SmartRun'}`,
      `- **Category**: ${product.category === 'construction' ? 'Construction Materials' : 'Electrical Supplies'}`,
      `- **Subcategory**: ${product.subCategory || 'General'}`,
      `- **Price**: ₹${Number(product.price || 0).toLocaleString('en-IN')}`,
      `- **Availability**: ${product.inStock !== false ? 'In Stock' : 'Check Availability'}`,
      ''
    );
    if (product.description) {
      lines.push(product.description, '');
    }
  } else if (technician) {
    lines.push(
      '## Certified Electrician Profile',
      `- **Name**: ${technician.name}`,
      `- **Role**: ${technician.title || 'Certified Electrical Specialist'}`,
      `- **Primary Sector**: ${technician.primarySector || 'Residential & Commercial Wiring'}`,
      `- **Service Areas**: ${(technician.serviceAreas || ['Kolkata']).join(', ')}`,
      ''
    );
    if (technician.about) {
      lines.push(technician.about, '');
    }
  } else if (cleanPath === '/faqs') {
    lines.push('## Frequently Asked Questions', '');
    for (const faq of ENRICHED_FAQ_LIST) {
      lines.push(`### ${faq.question}`, '', faq.answer, '');
    }
  } else if (cleanPath === '/delivery-areas') {
    lines.push('## Active Delivery Zones', '');
    for (const area of KOLKATA_AREAS) {
      lines.push(`- **${area.name} (${area.pincode})** — ${area.zone} Kolkata (~${area.deliveryMinutes} min from ${area.hub})`);
    }
    lines.push('');
  }

  lines.push(
    '## Machine-Readable Discovery',
    '- [LLMs Context](https://www.smartrun.in/llms.txt)',
    '- [Agentic Resource Discovery (ARD)](https://www.smartrun.in/.well-known/ard.json)',
    '- [OpenAPI 3.1 Spec](https://www.smartrun.in/api/ai/openapi.json)',
    '- [Public Product Catalog JSON](https://www.smartrun.in/api/products)',
    '- [XML Sitemap](https://www.smartrun.in/sitemap.xml)',
    ''
  );

  return lines.join('\n');
}

/**
 * Injects SEO metadata, OpenGraph tags, Twitter cards, Schema.org JSON-LD,
 * and semantic SSR HTML body content before serving to crawlers or clients.
 */
export function injectSeoMetadata(
  html: string,
  reqPath: string,
  product?: ProductMetaSource | null,
  technician?: TechnicianMetaSource | null,
  catalogProducts?: ProductMetaSource[],
  options?: SeoConfigOptions
): string {
  if (!html || typeof html !== 'string') return html;

  const cleanNormalizedPath = normalizeCanonicalPath(reqPath);
  const seo = getRouteSeoConfig(cleanNormalizedPath, product, technician, catalogProducts, options);
  let result = html;

  // 1. Replace <title>
  if (result.includes('<title>')) {
    result = result.replace(/<title>.*?<\/title>/i, `<title>${escapeHtml(seo.title)}</title>`);
  } else {
    result = result.replace('<head>', `<head>\n    <title>${escapeHtml(seo.title)}</title>`);
  }

  // 2. Replace meta title
  if (result.includes('name="title"')) {
    result = result.replace(/<meta\s+name="title"\s+content=".*?"\s*\/?>/i, `<meta name="title" content="${escapeHtml(seo.title)}" />`);
  }

  // 3. Replace meta description
  if (result.includes('name="description"')) {
    result = result.replace(/<meta\s+name="description"\s+content=".*?"\s*\/?>/i, `<meta name="description" content="${escapeHtml(seo.description)}" />`);
  }

  // 4. Replace meta keywords
  if (result.includes('name="keywords"')) {
    result = result.replace(/<meta\s+name="keywords"\s+content=".*?"\s*\/?>/i, `<meta name="keywords" content="${escapeHtml(seo.keywords)}" />`);
  }

  // 5. Replace canonical
  if (result.includes('rel="canonical"')) {
    result = result.replace(/<link\s+rel="canonical"\s+href=".*?"\s*\/?>/i, `<link rel="canonical" href="${escapeHtml(seo.canonical)}" />`);
  }

  // 5b. Sync regional hreflang alternates (en-IN + x-default only; no unlocalized bn-IN/hi-IN aliases)
  result = result.replace(/<link\s+rel="alternate"\s+hreflang="en-IN"\s+href=".*?"\s*\/?>/i, `<link rel="alternate" hreflang="en-IN" href="${escapeHtml(seo.canonical)}" />`);
  result = result.replace(/<link\s+rel="alternate"\s+hreflang="(?:bn-IN|hi-IN)"\s+href=".*?"\s*\/?>\s*/gi, '');
  result = result.replace(/<link\s+rel="alternate"\s+hreflang="x-default"\s+href=".*?"\s*\/?>/i, `<link rel="alternate" hreflang="x-default" href="${escapeHtml(seo.canonical)}" />`);

  // 5b2. Enforce robots noindex when requested (404 / private routes)
  if (options?.noIndex) {
    result = result.replace(/<meta\s+name="robots"\s+content=".*?"\s*\/?>/i, '<meta name="robots" content="noindex, nofollow" />');
    result = result.replace(/<meta\s+name="googlebot"\s+content=".*?"\s*\/?>/i, '<meta name="googlebot" content="noindex, nofollow" />');
  }

  // 5c. Sync Google App Indexing deep link backlink
  const effectivePathForApp = product
    ? `/${product.category === 'construction' ? 'construction' : 'electrical'}/product/${product.id}`
    : cleanNormalizedPath;
  const cleanSubPath = effectivePathForApp.replace(/^\//, '');
  result = result.replace(/<link\s+rel="alternate"\s+href="android-app:\/\/.*?"\s*\/?>/i, `<link rel="alternate" href="android-app://in.smartrun.app/smartrun/${cleanSubPath}" />`);
  result = result.replace(/<meta\s+property="al:android:url"\s+content=".*?"\s*\/?>/i, `<meta property="al:android:url" content="smartrun://${cleanSubPath || 'home'}" />`);

  // 6. Replace OpenGraph properties
  if (seo.ogType) {
    result = result.replace(/<meta\s+property="og:type"\s+content=".*?"\s*\/?>/i, `<meta property="og:type" content="${escapeHtml(seo.ogType)}" />`);
  }
  result = result.replace(/<meta\s+property="og:title"\s+content=".*?"\s*\/?>/i, `<meta property="og:title" content="${escapeHtml(seo.title)}" />`);
  result = result.replace(/<meta\s+property="og:description"\s+content=".*?"\s*\/?>/i, `<meta property="og:description" content="${escapeHtml(seo.description)}" />`);
  result = result.replace(/<meta\s+property="og:url"\s+content=".*?"\s*\/?>/i, `<meta property="og:url" content="${escapeHtml(seo.canonical)}" />`);
  if (seo.image) {
    result = result.replace(/<meta\s+property="og:image"\s+content=".*?"\s*\/?>/i, `<meta property="og:image" content="${escapeHtml(seo.image)}" />`);
    result = result.replace(/<meta\s+property="og:image:secure_url"\s+content=".*?"\s*\/?>/i, `<meta property="og:image:secure_url" content="${escapeHtml(seo.image)}" />`);
  }

  // 6b. OpenGraph Commerce / Google Merchant Center Automatic Item Updates Meta Tags
  result = result.replace(/<meta\s+property="product:(?:price:amount|price:currency|availability|condition|brand|retailer_item_id)"[^>]*\/?>\s*/gi, '');
  if (product) {
    const prodIdStr = String(product.id || '');
    const prodSku = product.sku || `SMARTRUN-${prodIdStr.slice(0, 8).toUpperCase()}`;
    const prodPrice = typeof product.price === 'number' && product.price > 0 ? product.price.toFixed(2) : '0.00';
    const prodAvail = product.inStock !== false ? 'in stock' : 'out of stock';
    const productMetaTags = [
      `<meta property="product:price:amount" content="${escapeHtml(prodPrice)}" />`,
      `<meta property="product:price:currency" content="INR" />`,
      `<meta property="product:availability" content="${prodAvail}" />`,
      `<meta property="product:condition" content="new" />`,
      `<meta property="product:brand" content="${escapeHtml(product.brand || 'SmartRun')}" />`,
      `<meta property="product:retailer_item_id" content="${escapeHtml(prodSku)}" />`
    ].join('\n    ');
    result = result.replace('</head>', `    ${productMetaTags}\n  </head>`);
  }

  // 7. Replace Twitter Card properties
  result = result.replace(/<meta\s+name="twitter:title"\s+content=".*?"\s*\/?>/i, `<meta name="twitter:title" content="${escapeHtml(seo.title)}" />`);
  result = result.replace(/<meta\s+name="twitter:description"\s+content=".*?"\s*\/?>/i, `<meta name="twitter:description" content="${escapeHtml(seo.description)}" />`);
  if (seo.image) {
    result = result.replace(/<meta\s+name="twitter:image"\s+content=".*?"\s*\/?>/i, `<meta name="twitter:image" content="${escapeHtml(seo.image)}" />`);
  }

  // 8. Inject specific Schema.org JSON-LD cleanly (deduplicating any pre-existing SSR schema tag & escaping '<' to prevent breakout)
  if (seo.structuredData) {
    result = result.replace(
      /<script\s+type="application\/ld\+json"[^>]*id="server-prerender-schema"[^>]*>[\s\S]*?<\/script>/gi,
      ''
    );
    const safeJsonLd = JSON.stringify(seo.structuredData).replace(/</g, '\\u003c');
    const jsonLdScript = `\n    <script type="application/ld+json" id="server-prerender-schema">${safeJsonLd}</script>\n`;
    result = result.replace('</head>', `${jsonLdScript}</head>`);
  }

  // 9. Inject semantic SSR HTML fallback inside #root for non-JS AI/search crawlers (deduplicating any pre-existing shell)
  result = result.replace(/<main\s+id="ssr-seo-shell"[\s\S]*?<\/main>/gi, '');
  const ssrShell = renderSsrBodyShell(cleanNormalizedPath, product, technician, catalogProducts);
  if (result.includes('<!-- SSR_SEO_SHELL_SLOT -->')) {
    result = result.replace('<!-- SSR_SEO_SHELL_SLOT -->', ssrShell);
  } else if (/<div\s+id=["']root["']\s*>\s*<\/div>/i.test(result)) {
    result = result.replace(/<div\s+id=["']root["']\s*>\s*<\/div>/i, `<div id="root">${ssrShell}\n    </div>`);
  } else if (/<div\s+id=["']root["']\s*>/i.test(result)) {
    result = result.replace(/<div\s+id=["']root["']\s*>/i, `<div id="root">${ssrShell}`);
  }

  return result;
}

/**
 * Dynamically builds a full XML sitemap containing all canonical core routes
 * and all catalog products with verified image markup.
 */
export function generateDynamicSitemap(
  products: any[],
  technicians?: TechnicianMetaSource[]
): string {
  const formatIsoDate = (raw: unknown): string => {
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString().split('T')[0];
      }
    }
    return STATIC_SEO_LASTMOD;
  };

  const staticRoutes = [
    { path: '/', priority: '1.0', changefreq: 'daily' },
    { path: '/electrical', priority: '0.95', changefreq: 'daily' },
    { path: '/construction', priority: '0.95', changefreq: 'daily' },
    { path: '/technicians', priority: '0.9', changefreq: 'daily' },
    { path: '/app', priority: '0.9', changefreq: 'weekly' },
    { path: '/delivery-areas', priority: '0.9', changefreq: 'weekly' },
    { path: '/about', priority: '0.8', changefreq: 'monthly' },
    { path: '/contact', priority: '0.8', changefreq: 'monthly' },
    { path: '/faqs', priority: '0.8', changefreq: 'weekly' },
    { path: '/how-to-use', priority: '0.8', changefreq: 'weekly' },
    { path: '/sitemap', priority: '0.8', changefreq: 'weekly' },
    { path: '/shipping', priority: '0.7', changefreq: 'monthly' },
    { path: '/return', priority: '0.7', changefreq: 'monthly' },
    { path: '/refund-policy', priority: '0.7', changefreq: 'monthly' },
    { path: '/terms', priority: '0.6', changefreq: 'monthly' },
    { path: '/privacy', priority: '0.6', changefreq: 'monthly' }
  ];

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n`;
  xml += `        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"\n`;
  xml += `        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n`;

  for (const route of staticRoutes) {
    xml += `  <url>\n`;
    xml += `    <loc>https://www.smartrun.in${route.path}</loc>\n`;
    xml += `    <lastmod>${STATIC_SEO_LASTMOD}</lastmod>\n`;
    xml += `    <changefreq>${route.changefreq}</changefreq>\n`;
    xml += `    <priority>${route.priority}</priority>\n`;
    xml += `  </url>\n`;
  }

  if (Array.isArray(technicians)) {
    for (const tech of technicians) {
      if (!tech || !tech.id) continue;
      const techPath = `/technicians/${tech.id}`;
      const techPhoto = normalizeAbsoluteHttpsUrl(tech.photo) || DEFAULT_OG_BANNER_URL;
      const techName = escapeXml(tech.name);
      const techDesc = escapeXml(
        tech.about || `${tech.name} - Certified electrical specialist in Kolkata with 60-minute emergency visit.`
      );

      xml += `  <url>\n`;
      xml += `    <loc>https://www.smartrun.in${techPath}</loc>\n`;
      xml += `    <lastmod>${STATIC_SEO_LASTMOD}</lastmod>\n`;
      xml += `    <changefreq>weekly</changefreq>\n`;
      xml += `    <priority>0.85</priority>\n`;
      if (techPhoto) {
        xml += `    <image:image>\n`;
        xml += `      <image:loc>${escapeXml(techPhoto)}</image:loc>\n`;
        xml += `      <image:title>${techName}</image:title>\n`;
        xml += `      <image:caption>${techDesc}</image:caption>\n`;
        xml += `    </image:image>\n`;
      }
      xml += `  </url>\n`;
    }
  }

  if (Array.isArray(products)) {
    const seenProductUrls = new Set<string>();
    for (const rawProd of products) {
      const prod = normalizeProductForSeo(rawProd);
      if (!prod || !prod.id) continue;
      const isConst = prod.category === 'construction';
      const prodPath = isConst ? `/construction/product/${prod.id}` : `/electrical/product/${prod.id}`;
      if (seenProductUrls.has(prodPath)) continue;
      seenProductUrls.add(prodPath);

      const prodImages = (prod.images && prod.images.length > 0 ? prod.images : [prod.image])
        .map(normalizeAbsoluteHttpsUrl)
        .filter(Boolean)
        .slice(0, 5);
      if (prodImages.length === 0) {
        prodImages.push(DEFAULT_OG_BANNER_URL);
      }

      const prodName = escapeXml(prod.name);
      const prodDesc = escapeXml(prod.description || `${prod.name} available at SmartRun Kolkata with 60-min express delivery.`);
      const prodLastMod = formatIsoDate(rawProd?.updated_at || rawProd?.updatedAt || rawProd?.created_at || rawProd?.createdAt);

      xml += `  <url>\n`;
      xml += `    <loc>https://www.smartrun.in${prodPath}</loc>\n`;
      xml += `    <lastmod>${prodLastMod}</lastmod>\n`;
      xml += `    <changefreq>daily</changefreq>\n`;
      xml += `    <priority>0.9</priority>\n`;
      for (const imgUrl of prodImages) {
        xml += `    <image:image>\n`;
        xml += `      <image:loc>${escapeXml(imgUrl)}</image:loc>\n`;
        xml += `      <image:title>${prodName}</image:title>\n`;
        xml += `      <image:caption>${prodDesc}</image:caption>\n`;
        xml += `    </image:image>\n`;
      }
      xml += `  </url>\n`;
    }
  }

  xml += `</urlset>`;
  return xml;
}

/**
 * Dynamically generates a valid RSS 2.0 XML syndication feed
 * containing channel metadata and product entries with followed permalinks.
 */
export function generateRssFeed(products: any[]): string {
  const now = new Date().toUTCString();

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n`;
  xml += `  <channel>\n`;
  xml += `    <title>SmartRun (Smart Run) - Kolkata Express Electrical &amp; Construction Supplies Feed</title>\n`;
  xml += `    <link>https://www.smartrun.in</link>\n`;
  xml += `    <description>Latest genuine electrical products, Polycab copper cables, Schneider switchgear, UltraTech cement, and licensed electricians with 60-min express delivery in Kolkata.</description>\n`;
  xml += `    <language>en-in</language>\n`;
  xml += `    <lastBuildDate>${now}</lastBuildDate>\n`;
  xml += `    <atom:link href="https://www.smartrun.in/rss.xml" rel="self" type="application/rss+xml" />\n`;

  if (Array.isArray(products)) {
    for (const rawProd of products) {
      const prod = normalizeProductForSeo(rawProd);
      if (!prod || !prod.id) continue;
      const isConst = prod.category === 'construction';
      const prodPath = isConst ? `/construction/product/${prod.id}` : `/electrical/product/${prod.id}`;
      const prodUrl = `https://www.smartrun.in${prodPath}`;
      const prodName = escapeXml(prod.name);
      const prodDesc = escapeXml(prod.description || `${prod.name} available at SmartRun Kolkata with 60-min express delivery.`);
      const brand = escapeXml(prod.brand || 'SmartRun');
      const category = isConst ? 'Construction Materials' : 'Electrical Supplies';

      xml += `    <item>\n`;
      xml += `      <title>${prodName} - ${brand} | SmartRun Kolkata</title>\n`;
      xml += `      <link>${prodUrl}</link>\n`;
      xml += `      <guid isPermaLink="true">${prodUrl}</guid>\n`;
      xml += `      <description>${prodDesc}</description>\n`;
      xml += `      <category>${category}</category>\n`;
      xml += `      <pubDate>${now}</pubDate>\n`;
      xml += `    </item>\n`;
    }
  }

  xml += `  </channel>\n`;
  xml += `</rss>`;
  return xml;
}

/**
 * Generates a policy-compliant Google Merchant Center (GMC) RSS 2.0 XML product feed.
 * Supports full product normalization, color_variants grouping via <g:item_group_id>,
 * strict HTTPS image sanitization, MRP vs sale_price pricing, accurate stock sync,
 * Google Product Taxonomy mapping, shipping policy sync, and rich product highlights.
 */
export function generateGoogleMerchantFeed(
  rawProducts: any[],
  options: MerchantFeedOptions = {}
): string {
  const nowRfc822 = new Date().toUTCString();
  const baseDeliveryFee = Math.max(0, Number(options.shippingRate ?? 0));
  const freeThreshold = Math.max(0, Number(options.freeDeliveryThreshold ?? 0));
  const productChargesMap = options.productCharges || {};

  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>SmartRun Kolkata - Genuine Electrical &amp; Construction Supplies</title>
    <link>https://www.smartrun.in</link>
    <description>Official Google Merchant Center catalog feed for SmartRun Materials Pvt. Ltd. (www.smartrun.in) delivering genuine electricals, wires, switchgear, and construction supplies across Kolkata &amp; Howrah.</description>
    <lastBuildDate>${nowRfc822}</lastBuildDate>
`;

  if (!Array.isArray(rawProducts)) {
    xml += `  </channel>\n</rss>`;
    return xml;
  }

  const seenItemIds = new Set<string>();

  for (const rawProd of rawProducts) {
    const prod = normalizeProductForSeo(rawProd);
    if (!prod || !prod.id || !prod.name || !prod.price || prod.price <= 0) {
      continue;
    }

    const idStr = prod.id;
    const shortId = idStr.slice(0, 8).toUpperCase();
    const baseSku = `SMARTRUN-${shortId}`;
    const canonicalPath = `https://www.smartrun.in/${prod.category === 'construction' ? 'construction' : 'electrical'}/product/${encodeURIComponent(idStr)}`;
    const googleCategory = escapeXml(resolveGoogleProductCategory(prod.category, prod.subCategory, prod.name));
    const productType = escapeXml(`${prod.category === 'construction' ? 'Construction Materials' : 'Electrical Supplies'} > ${prod.subCategory || 'General'}`);
    const availability = prod.inStock !== false ? 'in_stock' : 'out_of_stock';
    const rawBrand = stripHtmlAndControlChars(prod.brand || '');
    const brand = rawBrand || 'SmartRun';
    const isGenericBrand = brand.toLowerCase() === 'generic' || brand.toLowerCase() === 'unbranded';
    const brandToken = slugifyVariantToken(brand) || 'GEN';
    const baseMpn = prod.mpn || `SR-${brandToken}-${shortId}`;

    // Parse weight from specs or product name when specified (e.g. 50 kg cement, 25 kg)
    const weightSource = `${prod.specs?.Weight || ''} ${prod.name}`;
    const weightMatch = weightSource.match(/\b(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|grams?)\b/i);
    const shippingWeight = weightMatch
      ? `${weightMatch[1]} ${weightMatch[2].toLowerCase().startsWith('k') ? 'kg' : 'g'}`
      : '';

    // Extract clean specification highlights & product_detail tags
    const specEntries = prod.specs ? Object.entries(prod.specs).filter(([k, v]) => k && v).slice(0, 6) : [];

    // Determine whether this item has explicit color_variants to expand under item_group_id
    const explicitVariants = Array.isArray(prod.colorVariants) && prod.colorVariants.length > 0
      ? prod.colorVariants
          .map((v: any) => {
            const cName = stripHtmlAndControlChars(v?.name || v?.color || v?.colour || v?.label || '');
            if (!cName) return null;
            const vImgsRaw: unknown[] = [];
            if (Array.isArray(v?.image_urls)) vImgsRaw.push(...v.image_urls);
            if (Array.isArray(v?.images)) vImgsRaw.push(...v.images);
            if (v?.image_url) vImgsRaw.push(v.image_url);
            if (v?.imageUrl) vImgsRaw.push(v.imageUrl);
            if (v?.image) vImgsRaw.push(v.image);
            const vImgs = Array.from(new Set(vImgsRaw.map(normalizeAbsoluteHttpsUrl).filter(Boolean)));
            const vPrice = Number(v?.price ?? 0);
            const vMrp = Number(v?.mrp ?? 0);
            return {
              colorName: cName,
              price: Number.isFinite(vPrice) && vPrice > 0 ? vPrice : prod.price!,
              mrp: Number.isFinite(vMrp) && vMrp > 0 ? vMrp : (prod.originalPrice || 0),
              images: vImgs.length > 0 ? vImgs : (prod.images || [])
            };
          })
          .filter((v): v is { colorName: string; price: number; mrp: number; images: string[] } => Boolean(v))
      : [];

    const variantEntries =
      explicitVariants.length > 0
        ? explicitVariants.map((v) => {
            const token = slugifyVariantToken(v.colorName) || 'VAR';
            return {
              itemId: `${baseSku}-${token}`,
              itemGroupId: baseSku,
              colorName: v.colorName,
              title: `${prod.name} - ${v.colorName}`.slice(0, 150),
              link: `${canonicalPath}?color=${encodeURIComponent(v.colorName)}`,
              canonicalLink: canonicalPath,
              price: v.price,
              mrp: v.mrp,
              images: v.images.length > 0 ? v.images : ['https://www.smartrun.in/SmartRun.png']
            };
          })
        : [
            {
              itemId: baseSku,
              itemGroupId: '',
              colorName: '',
              title: prod.name.slice(0, 150),
              link: canonicalPath,
              canonicalLink: canonicalPath,
              price: prod.price!,
              mrp: prod.originalPrice || 0,
              images: prod.images && prod.images.length > 0 ? prod.images : ['https://www.smartrun.in/SmartRun.png']
            }
          ];

    for (const entry of variantEntries) {
      if (seenItemIds.has(entry.itemId)) continue;
      seenItemIds.add(entry.itemId);

      const safeTitle = escapeXml(entry.title);
      const rawDesc =
        prod.description ||
        `${entry.title} by ${brand}. Genuine product with manufacturer warranty and 60-minute express delivery in Kolkata on SmartRun.`;
      const safeDesc = escapeXml(stripHtmlAndControlChars(rawDesc).slice(0, 5000));
      const primaryImage = entry.images[0];
      const additionalImages = entry.images.slice(1, 11);

      const sellingPrice = entry.price;
      const listMrp = entry.mrp > sellingPrice ? entry.mrp : sellingPrice;
      const hasSale = listMrp > sellingPrice;

      const prodSpecificCharge = Number(productChargesMap[idStr] ?? prod.deliveryCharge ?? 0);
      const deliveryAmount =
        prodSpecificCharge > 0
          ? prodSpecificCharge
          : baseDeliveryFee === 0 || (freeThreshold > 0 && sellingPrice >= freeThreshold)
          ? 0
          : baseDeliveryFee;

      const deliveryServiceName = prod.category === 'construction'
        ? 'Same-Day Kolkata Site Freight'
        : '60-Minute Express Delivery Kolkata';

      const identifierExists = Boolean(prod.gtin || (!isGenericBrand && baseMpn));

      xml += `    <item>
      <g:id>${escapeXml(entry.itemId)}</g:id>
${entry.itemGroupId ? `      <g:item_group_id>${escapeXml(entry.itemGroupId)}</g:item_group_id>\n` : ''}      <g:title>${safeTitle}</g:title>
      <g:description>${safeDesc}</g:description>
      <g:link>${escapeXml(entry.link)}</g:link>
      <g:mobile_link>${escapeXml(entry.link)}</g:mobile_link>
      <g:canonical_link>${escapeXml(entry.canonicalLink)}</g:canonical_link>
      <g:image_link>${escapeXml(primaryImage)}</g:image_link>
${additionalImages.map((img) => `      <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>\n`).join('')}      <g:condition>new</g:condition>
      <g:availability>${availability}</g:availability>
      <g:price>${listMrp.toFixed(2)} INR</g:price>
${hasSale ? `      <g:sale_price>${sellingPrice.toFixed(2)} INR</g:sale_price>\n` : ''}${entry.colorName ? `      <g:color>${escapeXml(entry.colorName)}</g:color>\n` : ''}      <g:brand>${escapeXml(brand)}</g:brand>
      <g:mpn>${escapeXml(baseMpn)}</g:mpn>
${prod.gtin ? `      <g:gtin>${escapeXml(prod.gtin)}</g:gtin>\n` : ''}      <g:identifier_exists>${identifierExists ? 'yes' : 'no'}</g:identifier_exists>
      <g:google_product_category>${googleCategory}</g:google_product_category>
      <g:product_type>${productType}</g:product_type>
${shippingWeight ? `      <g:shipping_weight>${escapeXml(shippingWeight)}</g:shipping_weight>\n` : ''}${specEntries.slice(0, 4).map(([k, v]) => `      <g:product_highlight>${escapeXml(`${k}: ${v}`.slice(0, 150))}</g:product_highlight>\n`).join('')}${specEntries.map(([k, v]) => `      <g:product_detail>\n        <g:section_name>Specifications</g:section_name>\n        <g:attribute_name>${escapeXml(k.slice(0, 140))}</g:attribute_name>\n        <g:attribute_value>${escapeXml(v.slice(0, 1000))}</g:attribute_value>\n      </g:product_detail>\n`).join('')}      <g:shipping>
        <g:country>IN</g:country>
        <g:service>${escapeXml(deliveryServiceName)}</g:service>
        <g:price>${deliveryAmount.toFixed(2)} INR</g:price>
      </g:shipping>
      <g:return_policy_label>7-day-free-return</g:return_policy_label>
      <g:custom_label_0>${prod.category === 'construction' ? 'Construction' : 'Electrical'}</g:custom_label_0>
      <g:custom_label_1>${escapeXml(brand)}</g:custom_label_1>
      <g:custom_label_2>${hasSale ? 'Discounted' : 'Standard'}</g:custom_label_2>
      <g:custom_label_3>${prod.category === 'construction' ? 'Site Delivery' : '60-Min Express'}</g:custom_label_3>
    </item>
`;
    }
  }

  xml += `  </channel>
</rss>`;
  return xml;
}

