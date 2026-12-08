import React from 'react';
import './BrandLogo.css';

export default function BrandLogo({
  to = '/',
  name = 'MacMapper',
  badge = '',
  variant = 'network', // 'network' | 'cli' | 'monogram'
}) {
  const renderIcon = () => {
    if (variant === 'cli') {
      return (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      );
    }

    if (variant === 'monogram') {
      return (
        <span
          style={{
            fontSize: '12px',
            fontWeight: 800,
            letterSpacing: '-0.04em',
            color: 'currentColor',
          }}
        >
          MM
        </span>
      );
    }

    // Default: Network / MAC Link Mark
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="6.5" cy="12" r="3" />
        <circle cx="17.5" cy="7.5" r="2.5" />
        <circle cx="17.5" cy="16.5" r="2.5" />
        <path d="M9.3 10.8l5.8-2.3" />
        <path d="M9.3 13.2l5.8 2.3" />
      </svg>
    );
  };

  return (
    <a href={to} className="mm-brand-link" aria-label={name}>
      <span className="mm-brand-icon-box">{renderIcon()}</span>
      <span className="mm-brand-text">{name}</span>
      {badge && <span className="mm-brand-badge">{badge}</span>}
    </a>
  );
}