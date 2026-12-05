/**
 * Single point of truth for 3D Calotrix exercise clip URLs.
 *
 * When `VITE_EXERCISE_CLIPS_BASE_URL` is set, resolves `<baseUrl>/<filename>`.
 * Otherwise uses the configured Cloudflare R2 public URLs so clips work in both
 * development preview and shared/production builds.
 */
const EXERCISE_CLIP_FILENAMES: Record<string, string> = {
  'ex-bench-press': 'bench-press.mp4',
  'bench-press': 'bench-press.mp4',
  'bench press (barbell)': 'bench-press.mp4',
  'barbell bench press': 'bench-press.mp4',
  'flat barbell bench press': 'bench-press.mp4',
  'ex-incline-db': 'incline-dumbbell-press.mp4',
  'ex-incline-dumbbell-press': 'incline-dumbbell-press.mp4',
  'incline-dumbbell-press': 'incline-dumbbell-press.mp4',
  'incline dumbbell press': 'incline-dumbbell-press.mp4',
  'incline dumbbell chest press': 'incline-dumbbell-press.mp4',
};

const R2_CLIP_URLS: Record<string, string> = {
  'bench-press.mp4': 'https://pub-fe5f3d8600af47be99b8a60af079afbd.r2.dev/bench-press.mp4',
  'incline-dumbbell-press.mp4':
    'https://pub-fe5f3d8600af47be99b8a60af079afbd.r2.dev/Incline_dumbbell_chest_press_ani%E2%80%A6_71c45a42_1080p.mp4',
};

export const IS_USING_TEMP_DEV_EXERCISE_CLIPS = false;

export function getExerciseClipUrl(
  exerciseIdOrSlug?: string | null,
  exerciseName?: string | null
): string | null {
  const candidates = [exerciseIdOrSlug, exerciseName]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => v.trim().toLowerCase());

  let filename: string | undefined;
  for (const key of candidates) {
    if (EXERCISE_CLIP_FILENAMES[key]) {
      filename = EXERCISE_CLIP_FILENAMES[key];
      break;
    }
  }
  if (!filename) return null;

  const customBase = (import.meta.env.VITE_EXERCISE_CLIPS_BASE_URL || '').trim().replace(/\/+$/, '');
  if (customBase) {
    return `${customBase}/${filename}`;
  }

  return R2_CLIP_URLS[filename] ?? null;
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
