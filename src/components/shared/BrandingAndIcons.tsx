import React, { useEffect, useState } from 'react';
import { resolveMediaSrc } from '../../services/storageService.ts';

export const CALOTRIX_ICON_SRC = '/assets/aistudio/calotrix-macro-c-app-icon_1x_1e4fec73.png';
export const CALOTRIX_LOCKUP_SRC = '/assets/aistudio/calotrix-macro-c-lockup-on-dark_1x_f9e2156e.png';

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
        className={`object-contain rounded-[22%] shrink-0 ${className || 'w-9 h-9'}`}
      />
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-md bg-[#0E1116] border border-light-border/40 dark:border-transparent shrink-0 ${
        wrapperClassName || 'px-2.5 py-1'
      }`}
    >
      <img
        src={CALOTRIX_LOCKUP_SRC}
        alt="Calotrix"
        className={`w-auto object-contain ${className || 'h-6'}`}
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
