import { deleteObject, getDownloadURL, listAll, ref, updateMetadata, uploadBytes } from 'firebase/storage';
import { storage } from '../lib/firebase.ts';
import { fetchMediaDataUrl, uploadMediaAsset } from './firestoreService.ts';

export type MediaCategory = 'meal' | 'recipe' | 'checkin_front' | 'checkin_side' | 'checkin_back' | 'chat';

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
  const fileRef = ref(storage, storagePath);
  const blob = dataUrlToBlob(params.dataUrl, params.mimeType);
  await uploadBytes(fileRef, blob, {
    contentType: params.mimeType || 'image/jpeg',
    customMetadata: {
      ownerId: params.ownerId,
      trainerId: params.trainerId || '',
      clientId: params.clientId || '',
      sharedWithTrainer: String(Boolean(params.sharedWithTrainer)),
      sharedWithClient: String(Boolean(params.sharedWithClient)),
    },
  });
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
    console.warn('Firebase Storage upload unavailable, falling back to media collection:', err);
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
    const url = await getDownloadURL(ref(storage, storagePath));
    urlCache.set(storagePath, { url, expiresAt: Date.now() + 10 * 60 * 1000 });
    return url;
  }
  const legacyId = src.startsWith('media://') ? src.replace('media://', '') : src;
  return fetchMediaDataUrl(legacyId);
}

export async function syncStorageCheckInSharing(uid: string, sharePhotos: boolean): Promise<void> {
  const categories: MediaCategory[] = ['checkin_front', 'checkin_side', 'checkin_back'];
  for (const cat of categories) {
    try {
      const folderRef = ref(storage, `users/${uid}/media/${cat}`);
      const res = await listAll(folderRef);
      await Promise.all(
        res.items.map((itemRef) =>
          updateMetadata(itemRef, {
            customMetadata: { sharedWithTrainer: String(sharePhotos) },
          }).catch(() => {})
        )
      );
    } catch {
      // Storage folder may not exist yet
    }
  }
}

export async function deleteUserStorageMedia(uid: string): Promise<void> {
  const categories: MediaCategory[] = ['meal', 'recipe', 'checkin_front', 'checkin_side', 'checkin_back', 'chat'];
  for (const cat of categories) {
    try {
      const folderRef = ref(storage, `users/${uid}/media/${cat}`);
      const res = await listAll(folderRef);
      await Promise.all(res.items.map((itemRef) => deleteObject(itemRef).catch(() => {})));
    } catch {
      // Ignore if bucket/folder does not exist
    }
  }
}
