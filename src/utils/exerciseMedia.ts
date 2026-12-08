import { resolveMediaSrc } from '../services/storageService.ts';
import { isSafeExerciseVideoRef } from '../shared/contracts/schemas.ts';
import type {
  ExerciseDef,
  ExerciseVideoAngle,
  ExerciseVideoGender,
} from '../types/calotrix.ts';

/**
 * Single point of truth for 3D Calotrix exercise clip URLs and multi-angle / presenter variants.
 *
 * - Never fabricates video URLs for un-animated exercises.
 * - Keeps storage base URLs strictly encapsulated out of UI components.
 * - Supports gender (male/female), camera angles (default/front/side), trainer videos,
 *   storage:// compressed uploads, and QC verification gating.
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

function getCustomClipBaseUrl(): string {
  const fromVite =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_EXERCISE_CLIPS_BASE_URL === 'string'
      ? import.meta.env.VITE_EXERCISE_CLIPS_BASE_URL
      : '';
  const fromEnv =
    typeof process !== 'undefined' &&
    process.env &&
    typeof process.env.VITE_EXERCISE_CLIPS_BASE_URL === 'string'
      ? process.env.VITE_EXERCISE_CLIPS_BASE_URL
      : '';
  return (fromVite || fromEnv || '').trim().replace(/\/+$/, '');
}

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

  const customBase = getCustomClipBaseUrl();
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
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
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
  if (url.startsWith('storage://')) return /\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(url);
  return /\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(url);
}

export function isCompressedVideoUrl(url?: string | null): boolean {
  if (!url) return false;
  return /\.(mp4|webm|m4v)(\?.*)?$/i.test(url);
}

function resolveRefToPlayableString(refOrClipId?: string | null, fallbackName?: string | null): string | null {
  if (!refOrClipId || !refOrClipId.trim()) return null;
  const trimmed = refOrClipId.trim();
  if (!isSafeExerciseVideoRef(trimmed)) return null;
  if (trimmed.startsWith('https://') || trimmed.startsWith('storage://')) {
    return trimmed;
  }
  return getExerciseClipUrl(trimmed, fallbackName);
}

export function isExerciseMediaVerifiedForDisplay(ex?: Partial<ExerciseDef> | null): boolean {
  if (!ex) return false;
  // Pre-seeded catalog exercises are verified; newly added/edited Firestore docs must pass human QC checks
  if (ex.verificationStatus === 'pending_review' || ex.verificationStatus === 'rejected') {
    return false;
  }
  if (ex.verificationStatus === 'verified') {
    if (ex.anatomyAccurateVerified === false || ex.movementAccurateVerified === false) {
      return false;
    }
    return true;
  }
  // Legacy catalog records without verificationStatus are allowed only if referencing built-in verified clips
  return Boolean(getExerciseClipUrl(ex.clipId || ex.id, ex.name));
}

export interface ExerciseMediaAvailability {
  hasVerified3d: boolean;
  hasTrainerVideo: boolean;
  availableGenders: ExerciseVideoGender[];
  availableAngles: ExerciseVideoAngle[];
  verificationStatus: 'verified' | 'pending_review' | 'rejected';
}

export function getAvailableExerciseMediaOptions(
  ex: Partial<ExerciseDef>,
  planTrainerVideoUrl?: string | null
): ExerciseMediaAvailability {
  const verified = isExerciseMediaVerifiedForDisplay(ex);
  const clipUrl = getExerciseClipUrl(ex.clipId || ex.id, ex.name);
  const maleRef = resolveRefToPlayableString(ex.maleVideoRef || ex.clipId || ex.id, ex.name) || clipUrl;
  const femaleRef = resolveRefToPlayableString(ex.femaleVideoRef, undefined);
  const frontRef = resolveRefToPlayableString(ex.frontViewRef, undefined);
  const sideRef = resolveRefToPlayableString(ex.sideViewRef, undefined);

  const availableGenders: ExerciseVideoGender[] = [];
  if (verified && maleRef) availableGenders.push('male');
  if (verified && femaleRef) availableGenders.push('female');

  const availableAngles: ExerciseVideoAngle[] = [];
  if (verified && (maleRef || femaleRef)) availableAngles.push('default');
  if (verified && frontRef) availableAngles.push('front');
  if (verified && sideRef) availableAngles.push('side');

  const trainerUrl = (planTrainerVideoUrl || ex.trainerVideoUrl || '').trim();
  const safeTrainer = Boolean(trainerUrl && isSafeExerciseVideoRef(trainerUrl));

  return {
    hasVerified3d: verified && Boolean(maleRef || femaleRef || frontRef || sideRef),
    hasTrainerVideo: safeTrainer && (Boolean(planTrainerVideoUrl) || verified || ex.verificationStatus !== 'rejected'),
    availableGenders,
    availableAngles,
    verificationStatus: ex.verificationStatus || (verified ? 'verified' : 'pending_review'),
  };
}

export interface ResolvedExerciseVideo {
  status: 'ready' | 'unverified' | 'unavailable';
  source: 'calotrix_3d' | 'trainer';
  rawUrl: string | null;
  requiresStorageResolution: boolean;
  kind: 'video' | 'youtube' | 'external' | 'none';
  youtubeEmbedUrl: string | null;
  isCompressedFormat: boolean;
  label: string;
  fallbackReason?: string;
}

export function resolveExerciseVideoVariant(params: {
  exercise: Partial<ExerciseDef>;
  source: 'calotrix_3d' | 'trainer';
  gender?: ExerciseVideoGender;
  angle?: ExerciseVideoAngle;
  trainerVideoUrl?: string | null;
}): ResolvedExerciseVideo {
  const { exercise, source, gender = 'male', angle = 'default' } = params;
  const verified = isExerciseMediaVerifiedForDisplay(exercise);

  if (source === 'trainer') {
    const rawTrainer = (params.trainerVideoUrl || exercise.trainerVideoUrl || '').trim();
    if (!rawTrainer || !isSafeExerciseVideoRef(rawTrainer)) {
      return {
        status: 'unavailable',
        source: 'trainer',
        rawUrl: null,
        requiresStorageResolution: false,
        kind: 'none',
        youtubeEmbedUrl: null,
        isCompressedFormat: false,
        label: 'Trainer demonstration',
        fallbackReason: 'No verified trainer demonstration video is linked for this exercise.',
      };
    }
    const yt = isYouTubeUrl(rawTrainer) ? toYouTubeEmbedUrl(rawTrainer) : null;
    const direct = isDirectVideoFileUrl(rawTrainer);
    return {
      status: 'ready',
      source: 'trainer',
      rawUrl: rawTrainer,
      requiresStorageResolution: rawTrainer.startsWith('storage://'),
      kind: yt ? 'youtube' : direct ? 'video' : 'external',
      youtubeEmbedUrl: yt,
      isCompressedFormat: isCompressedVideoUrl(rawTrainer),
      label: rawTrainer.startsWith('storage://') ? 'Trainer uploaded clip' : 'Trainer demonstration',
    };
  }

  if (exercise.verificationStatus === 'pending_review') {
    return {
      status: 'unverified',
      source: 'calotrix_3d',
      rawUrl: null,
      requiresStorageResolution: false,
      kind: 'none',
      youtubeEmbedUrl: null,
      isCompressedFormat: false,
      label: 'Pending human QC review',
      fallbackReason: 'This 3D demonstration is awaiting human anatomy and movement verification.',
    };
  }
  if (exercise.verificationStatus === 'rejected') {
    return {
      status: 'unverified',
      source: 'calotrix_3d',
      rawUrl: null,
      requiresStorageResolution: false,
      kind: 'none',
      youtubeEmbedUrl: null,
      isCompressedFormat: false,
      label: 'Media rejected in QC',
      fallbackReason: 'Previously submitted clip did not pass form accuracy review.',
    };
  }

  let candidate: string | null = null;
  let label = 'Calotrix 3D loop';

  if (angle === 'front') {
    candidate = resolveRefToPlayableString(exercise.frontViewRef, undefined);
    label = 'Front camera angle';
  } else if (angle === 'side') {
    candidate = resolveRefToPlayableString(exercise.sideViewRef, undefined);
    label = 'Side camera angle';
  }

  if (!candidate && angle === 'default') {
    if (gender === 'female') {
      candidate = resolveRefToPlayableString(exercise.femaleVideoRef, undefined);
      label = 'Female 3D presenter';
    } else {
      candidate =
        resolveRefToPlayableString(exercise.maleVideoRef || exercise.clipId || exercise.id, exercise.name) ||
        getExerciseClipUrl(exercise.clipId || exercise.id, exercise.name);
      label = 'Male 3D presenter';
    }
  }

  if (!candidate || !verified) {
    const requestedDescriptor =
      angle !== 'default'
        ? `${angle} view`
        : gender === 'female'
          ? 'female 3D demonstration'
          : '3D demonstration';
    return {
      status: 'unavailable',
      source: 'calotrix_3d',
      rawUrl: null,
      requiresStorageResolution: false,
      kind: 'none',
      youtubeEmbedUrl: null,
      isCompressedFormat: false,
      label: requestedDescriptor,
      fallbackReason: `No verified ${requestedDescriptor} is available for ${exercise.name || 'this exercise'} yet — follow the muscle activation map and form guide below.`,
    };
  }

  return {
    status: 'ready',
    source: 'calotrix_3d',
    rawUrl: candidate,
    requiresStorageResolution: candidate.startsWith('storage://'),
    kind: isYouTubeUrl(candidate) ? 'youtube' : 'video',
    youtubeEmbedUrl: isYouTubeUrl(candidate) ? toYouTubeEmbedUrl(candidate) : null,
    isCompressedFormat: isCompressedVideoUrl(candidate) || !candidate.includes('://'),
    label,
  };
}

export async function resolvePlayableExerciseVideoUrl(rawUrl?: string | null): Promise<string | null> {
  if (!rawUrl) return null;
  if (rawUrl.startsWith('storage://')) {
    return resolveMediaSrc(rawUrl);
  }
  return isSafeExerciseVideoRef(rawUrl) ? rawUrl : null;
}

export function hasVerifiedExerciseDemo(ex?: Partial<ExerciseDef> | null): boolean {
  if (!ex) return false;
  return getAvailableExerciseMediaOptions(ex).hasVerified3d;
}
