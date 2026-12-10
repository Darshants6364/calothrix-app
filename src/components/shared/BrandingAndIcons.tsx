import React, { useEffect, useState } from 'react';
import { resolveMediaSrc } from '../../services/storageService.ts';

export const CALOTRIX_ICON_SRC = '/assets/aistudio/Neon_C_Arc_Logo_Trio_a91b4d7c.png';
export const CALOTRIX_APP_ICON_SRC = '/assets/aistudio/calotrix-macro-c-app-icon_1x_1e4fec73.png';
export const CALOTRIX_LOCKUP_SRC = '/assets/aistudio/calothrix-macro-c-lockup-on-dark_1x_dc38c6f8.png';
export const CALOTRIX_LOCKUP_LIGHT_SRC = '/assets/aistudio/calothrix-macro-c-lockup-on-light_1x_4693e749.png';

export const CalotrixLogo: React.FC<{
  variant?: 'icon' | 'lockup';
  className?: string;
  wrapperClassName?: string;
}> = ({ variant = 'lockup', className, wrapperClassName }) => {
  if (variant === 'icon') {
    return (
      <img
        src={CALOTRIX_ICON_SRC}
        alt="Calotrix"
        className={`object-contain shrink-0 ${className || 'w-9 h-9'}`}
      />
    );
  }
  const sizeClass = className || 'h-6';
  return (
    <span
      className={`inline-flex items-center shrink-0 select-none ${
        wrapperClassName || ''
      }`}
    >
      <img
        src={CALOTRIX_LOCKUP_LIGHT_SRC}
        alt="Calotrix"
        className={`w-auto object-contain block dark:hidden ${sizeClass}`}
      />
      <img
        src={CALOTRIX_LOCKUP_SRC}
        alt="Calotrix"
        className={`w-auto object-contain hidden dark:block ${sizeClass}`}
      />
    </span>
  );
};

export const Icon: React.FC<{ name: string; className?: string; filled?: boolean }> = ({
  name,
  className = 'text-[20px]',
  filled = false,
}) => (
  <span
    className={`material-symbols-outlined ${className}`}
    style={filled ? { fontVariationSettings: "'FILL' 1" } : undefined}
    aria-hidden="true"
  >
    {name}
  </span>
);

export const MediaImage: React.FC<{
  src?: string;
  alt: string;
  className?: string;
  fallbackIcon?: string;
}> = ({ src, alt, className = 'w-full h-full object-cover', fallbackIcon = 'restaurant' }) => {
  const isDirect = Boolean(
    src && (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:'))
  );
  const [resolved, setResolved] = useState<string | null>(isDirect && src ? src : null);

  useEffect(() => {
    let active = true;
    if (!src) {
      setResolved(null);
      return;
    }
    if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:')) {
      setResolved(src);
      return;
    }
    resolveMediaSrc(src)
      .then((url) => {
        if (active) setResolved(url);
      })
      .catch(() => {
        if (active) setResolved(null);
      });
    return () => {
      active = false;
    };
  }, [src]);

  if (!resolved) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-light-surface-raised dark:bg-dark-surface-raised text-light-text-secondary dark:text-dark-text-secondary">
        <Icon name={fallbackIcon} className="text-[28px]" />
      </div>
    );
  }

  return <img src={resolved} alt={alt} referrerPolicy="no-referrer" className={className} />;
};

export const Avatar: React.FC<{
  name: string;
  photoUrl?: string;
  sizeClass?: string;
}> = ({ name, photoUrl, sizeClass = 'w-11 h-11' }) => {
  const [imgError, setImgError] = useState(false);
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || 'C';

  if (photoUrl && !imgError) {
    return (
      <div
        className={`${sizeClass} rounded-full overflow-hidden border border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised shrink-0`}
      >
        <img
          src={photoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full border border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised text-light-text dark:text-dark-text font-headline text-label-md flex items-center justify-center shrink-0`}
    >
      {initials}
    </div>
  );
};
