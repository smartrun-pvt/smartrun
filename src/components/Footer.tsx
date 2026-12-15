import React from 'react';
import { Link } from 'react-router-dom';

export interface FooterProps {
  onOpenPrivacy?: () => void;
  onOpenTerms?: () => void;
  onOpenInstallApp?: () => void;
}

const FOOTER_LINK_GROUPS = [
  {
    heading: 'Catalog & Services',
    links: [
      { label: 'Electrical Supplies', to: '/electrical' },
      { label: 'Construction Materials', to: '/construction' },
      { label: 'Licensed Electricians', to: '/technicians' },
      { label: 'Kolkata & Howrah Delivery', to: '/delivery-areas' },
      { label: 'SmartRUN Android App', to: '/app' }
    ]
  },
  {
    heading: 'Company & Support',
    links: [
      { label: 'About SmartRUN', to: '/about' },
      { label: 'Contact & Helpline', to: '/contact' },
      { label: 'FAQs', to: '/faqs' },
      { label: 'How to Order', to: '/how-to-use' },
      { label: 'Site Directory', to: '/sitemap' }
    ]
  },
  {
    heading: 'Policies & Legal',
    links: [
      { label: 'Shipping Policy', to: '/shipping' },
      { label: 'Return Policy', to: '/return' },
      { label: 'Refund Policy', to: '/refund-policy' },
      { label: 'Privacy Policy', to: '/privacy' },
      { label: 'Terms of Service', to: '/terms' }
    ]
  }
];

export const Footer: React.FC<FooterProps> = () => {
  return (
    <footer className="bg-white border-t border-slate-200 pt-8 pb-6 px-4 mt-10 text-xs text-slate-600">
      <div className="max-w-7xl mx-auto space-y-6">
        <nav
          aria-label="Footer navigation"
          className="grid grid-cols-2 sm:grid-cols-3 gap-6 text-left"
        >
          {FOOTER_LINK_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-2">
              <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-900">
                {group.heading}
              </h2>
              <ul className="space-y-1.5">
                {group.links.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      className="text-xs text-slate-600 hover:text-amber-700 hover:underline transition-colors"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-100 pt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <p className="text-xs text-slate-800 font-medium tracking-wide">
            &copy; 2026 SmartRun Materials Pvt. Ltd. All rights reserved.
          </p>
          <p className="text-[11px] text-slate-500">
            Kasba Central Depot, Kolkata 700107 · Helpline: +91 87774 00280 · team@smartrun.in
          </p>
        </div>
      </div>
    </footer>
  );
};
