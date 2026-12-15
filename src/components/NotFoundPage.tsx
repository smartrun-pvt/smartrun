import React from 'react';
import { Link } from 'react-router-dom';
import { Home, Zap, Hammer, MapPin, Wrench, PhoneCall } from 'lucide-react';
import { SEOHead } from './SEOHead';

export const NotFoundPage: React.FC = () => {
  return (
    <div className="min-h-[70vh] bg-white text-slate-900 flex items-center justify-center px-4 py-12 font-sans">
      <SEOHead
        title="Page Not Found (404) | SmartRUN Kolkata"
        description="The requested page could not be found on SmartRUN. Browse electrical goods, construction materials, licensed electricians, or Kolkata & Howrah delivery areas."
        noIndex={true}
      />
      <div className="max-w-xl w-full text-center space-y-6">
        <div className="inline-flex items-center justify-center px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold tracking-wide">
          Error 404 · Page Not Found
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            We couldn&apos;t find that page
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            The link may have moved or the item may no longer be listed. Explore our Kolkata &amp; Howrah catalog below.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 text-left">
          <Link
            to="/"
            className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors"
          >
            <Home className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800">Home</span>
          </Link>
          <Link
            to="/electrical"
            className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors"
          >
            <Zap className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800">Electrical</span>
          </Link>
          <Link
            to="/construction"
            className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors"
          >
            <Hammer className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800">Construction</span>
          </Link>
          <Link
            to="/technicians"
            className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors"
          >
            <Wrench className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800">Electricians</span>
          </Link>
          <Link
            to="/delivery-areas"
            className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors"
          >
            <MapPin className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800">Delivery Areas</span>
          </Link>
          <Link
            to="/contact"
            className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors"
          >
            <PhoneCall className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800">Support Desk</span>
          </Link>
        </div>
      </div>
    </div>
  );
};
