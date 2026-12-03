/**
 * Single point of truth for 3D Calotrix exercise clip URLs.
 *
 * TEMPORARY DEV LOCATION:
 * When `VITE_EXERCISE_CLIPS_BASE_URL` is unset, development mode serves re-encoded
 * 720p silent loop clips from `/__dev-clips/*` (backed by `/dev-media/exercises` in server.ts).
 * Those files are NOT bundled into production `dist/`. Once Firebase Storage / CDN hosting
 * is configured on the user-owned project, set `VITE_EXERCISE_CLIPS_BASE_URL` (e.g.
 * `https://storage.googleapis.com/<bucket>/public/exercise-clips`) without changing UI callers.
 */
const EXERCISE_CLIP_FILENAMES: Record<string, string> = {
  'ex-bench-press': 'bench-press.mp4',
  'bench-press': 'bench-press.mp4',
  'ex-incline-db': 'incline-dumbbell-press.mp4',
  'ex-incline-dumbbell-press': 'incline-dumbbell-press.mp4',
  'incline-dumbbell-press': 'incline-dumbbell-press.mp4',
};

export const IS_USING_TEMP_DEV_EXERCISE_CLIPS = Boolean(
  !import.meta.env.VITE_EXERCISE_CLIPS_BASE_URL && import.meta.env.DEV
);

export function getExerciseClipUrl(exerciseIdOrSlug?: string | null): string | null {
  if (!exerciseIdOrSlug) return null;
  const key = exerciseIdOrSlug.trim().toLowerCase();
  const filename = EXERCISE_CLIP_FILENAMES[key];
  if (!filename) return null;

  const customBase = (import.meta.env.VITE_EXERCISE_CLIPS_BASE_URL || '').trim().replace(/\/+$/, '');
  if (customBase) {
    return `${customBase}/${filename}`;
  }

  // Temporary dev-only endpoint served by Express (never bundled in production build)
  if (import.meta.env.DEV) {
    return `/__dev-clips/${filename}`;
  }

  return null;
}

export function isYouTubeUrl(url?: string | null): boolean {
  if (!url) return false;
  return /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)/i.test(url);
}

export function toYouTubeEmbedUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes('youtu.be')) {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      return id ? `https://www.youtube-nocookie.com/embed/${id}?rel=0` : null;
    }
    if (parsed.hostname.includes('youtube.com')) {
      const v = parsed.searchParams.get('v');
      if (v) return `https://www.youtube-nocookie.com/embed/${v}?rel=0`;
      if (parsed.pathname.startsWith('/embed/')) return url;
      if (parsed.pathname.startsWith('/shorts/')) {
        const id = parsed.pathname.split('/')[2];
        return id ? `https://www.youtube-nocookie.com/embed/${id}?rel=0` : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isDirectVideoFileUrl(url?: string | null): boolean {
  if (!url) return false;
  if (url.startsWith('/__dev-clips/')) return true;
  return /\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(url);
}
