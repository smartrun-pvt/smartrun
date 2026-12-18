import React from 'react';

export interface FooterProps {
  onOpenPrivacy?: () => void;
  onOpenTerms?: () => void;
  onOpenInstallApp?: () => void;
}

export const Footer: React.FC<FooterProps> = () => {
  return (
    <footer className="py-5 px-4 text-center">
      <p className="text-xs text-slate-600 font-medium">
        &copy; 2026 Smartrun Materials Pvt. Ltd.
      </p>
    </footer>
  );
};
