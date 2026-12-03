import { BLUEPRINT_LIMITS } from '../types/calotrix.ts';

export async function compressImageFile(
  file: File,
  maxWidth = 900,
  quality = 0.78
): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image format.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas compression unavailable in this browser.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const mimeType = 'image/jpeg';
        let dataUrl = canvas.toDataURL(mimeType, quality);
        if (dataUrl.length > BLUEPRINT_LIMITS.MEDIA_DATA_URL_MAX) {
          dataUrl = canvas.toDataURL(mimeType, 0.55);
        }
        if (dataUrl.length > BLUEPRINT_LIMITS.MEDIA_DATA_URL_MAX) {
          reject(new Error('Image is still too large after compression. Please pick a smaller image.'));
          return;
        }
        resolve({ dataUrl, mimeType });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export function formatDateInTimeZone(date: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const tz = (timeZone || DEFAULT_TIMEZONE).trim() || DEFAULT_TIMEZONE;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    // Invalid timeZone string falls back to Asia/Kolkata
    if (tz !== DEFAULT_TIMEZONE) {
      return formatDateInTimeZone(date, DEFAULT_TIMEZONE);
    }
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayDateIso(timeZone: string = DEFAULT_TIMEZONE): string {
  return formatDateInTimeZone(new Date(), timeZone);
}

export function dateOffsetIso(offsetDays: number, timeZone: string = DEFAULT_TIMEZONE): string {
  const baseIso = todayDateIso(timeZone);
  const [y, m, d] = baseIso.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return dt.toISOString().slice(0, 10);
}

export function formatReadableDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
}
