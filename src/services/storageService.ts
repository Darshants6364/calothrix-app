import { supabase, SUPABASE_STORAGE_BUCKET } from '../lib/supabase.ts';
import { fetchMediaDataUrl, uploadMediaAsset } from './firestoreService.ts';

export type MediaCategory =
  | 'meal'
  | 'recipe'
  | 'checkin_front'
  | 'checkin_side'
  | 'checkin_back'
  | 'chat';

const urlCache = new Map<string, { url: string; expiresAt: number }>();

function dataUrlToBlob(dataUrl: string, mimeType: string): Blob {
  const parts = dataUrl.split(',');
  const byteString = atob(parts[1] || '');
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i += 1) {
    ia[i] = byteString.charCodeAt(i);
  }
  return new Blob([ab], { type: mimeType || 'image/jpeg' });
}

export async function uploadMediaDataUrlStrictToStorage(params: {
  ownerId: string;
  trainerId?: string;
  clientId?: string;
  sharedWithTrainer?: boolean;
  sharedWithClient?: boolean;
  category: MediaCategory;
  mimeType: string;
  dataUrl: string;
}): Promise<string> {
  const ext = params.mimeType.includes('png') ? 'png' : params.mimeType.includes('webp') ? 'webp' : 'jpg';
  const fileId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${ext}`;
  const storagePath = `users/${params.ownerId}/media/${params.category}/${fileId}`;
  const blob = dataUrlToBlob(params.dataUrl, params.mimeType);

  const { error } = await supabase.storage
    .from(SUPABASE_STORAGE_BUCKET)
    .upload(storagePath, blob, {
      contentType: params.mimeType || 'image/jpeg',
      upsert: true,
    });
  if (error) {
    throw error;
  }
  return `storage://${storagePath}`;
}

export async function uploadMediaFile(params: {
  ownerId: string;
  trainerId?: string;
  clientId?: string;
  sharedWithTrainer?: boolean;
  sharedWithClient?: boolean;
  category: MediaCategory;
  mimeType: string;
  dataUrl: string;
}): Promise<string> {
  try {
    return await uploadMediaDataUrlStrictToStorage(params);
  } catch (err) {
    console.warn('Supabase Storage upload unavailable, falling back to media table:', err);
    const legacyId = await uploadMediaAsset(params);
    return `media://${legacyId}`;
  }
}

export async function resolveMediaSrc(src?: string): Promise<string | null> {
  if (!src) return null;
  if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:')) {
    return src;
  }
  if (src.startsWith('storage://')) {
    const storagePath = src.replace('storage://', '');
    const cached = urlCache.get(storagePath);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.url;
    }
    const { data, error } = await supabase.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .createSignedUrl(storagePath, 3600);
    if (error || !data?.signedUrl) {
      return null;
    }
    urlCache.set(storagePath, { url: data.signedUrl, expiresAt: Date.now() + 10 * 60 * 1000 });
    return data.signedUrl;
  }
  const legacyId = src.startsWith('media://') ? src.replace('media://', '') : src;
  return fetchMediaDataUrl(legacyId);
}

export async function syncStorageCheckInSharing(uid: string, sharePhotos: boolean): Promise<void> {
  // Supabase Storage RLS checks active `trainer_links.share_photos` dynamically,
  // and we also sync any fallback rows in `public.media`.
  try {
    await supabase
      .from('media')
      .update({ shared_with_trainer: sharePhotos })
      .eq('owner_id', uid)
      .in('category', ['checkin_front', 'checkin_side', 'checkin_back']);
  } catch {
    // Ignore if media table has no rows
  }
}

export async function deleteUserStorageMedia(uid: string): Promise<void> {
  const categories: MediaCategory[] = [
    'meal',
    'recipe',
    'checkin_front',
    'checkin_side',
    'checkin_back',
    'chat',
  ];
  for (const cat of categories) {
    try {
      const folder = `users/${uid}/media/${cat}`;
      const { data } = await supabase.storage.from(SUPABASE_STORAGE_BUCKET).list(folder, { limit: 500 });
      if (data && data.length > 0) {
        const paths = data.map((f) => `${folder}/${f.name}`);
        await supabase.storage.from(SUPABASE_STORAGE_BUCKET).remove(paths);
      }
    } catch {
      // Ignore if bucket/folder does not exist
    }
  }
}
