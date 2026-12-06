import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId;

export const FIREBASE_DATABASE_ID =
  process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
  process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
  firebaseConfig.firestoreDatabaseId ||
  '(default)';

export type FirestoreFields = Record<string, Record<string, unknown>>;

export function firestoreDocBase(): string {
  return `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents`;
}

export function firestoreDocResourceName(docPath: string): string {
  return `projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents/${docPath}`;
}

export function isSafeDocId(val: string): boolean {
  return /^[a-zA-Z0-9_\-]{3,128}$/.test(val);
}

export function parseFirestoreInt(field: Record<string, unknown> | undefined): number | null {
  if (!field) return null;
  if (typeof field.integerValue === 'string') return Number(field.integerValue);
  if (typeof field.doubleValue === 'number') return field.doubleValue;
  return null;
}

export function parseFirestoreBool(field: Record<string, unknown> | undefined): boolean | null {
  if (!field) return null;
  if (typeof field.booleanValue === 'boolean') return field.booleanValue;
  return null;
}

export function parseFirestoreString(field: Record<string, unknown> | undefined): string {
  if (!field) return '';
  return typeof field.stringValue === 'string' ? field.stringValue : '';
}

export async function fetchFirestoreDocRest(
  collectionPath: string,
  docId: string,
  authHeader?: string
): Promise<{ exists: boolean; fields: FirestoreFields }> {
  const headers: Record<string, string> = {};
  if (authHeader) headers.Authorization = authHeader;
  const res = await fetch(
    `${firestoreDocBase()}/${collectionPath}/${encodeURIComponent(docId)}`,
    { headers }
  );
  if (res.status === 404) {
    return { exists: false, fields: {} };
  }
  if (!res.ok) {
    throw new Error(`Firestore REST GET ${collectionPath}/${docId} failed (${res.status})`);
  }
  const body = (await res.json()) as { fields?: FirestoreFields };
  return { exists: true, fields: body.fields || {} };
}

export async function runFirestoreQueryRest(
  structuredQuery: Record<string, unknown>,
  authHeader?: string
): Promise<Array<{ document?: { name?: string; fields?: FirestoreFields } }>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader) headers.Authorization = authHeader;
  const res = await fetch(`${firestoreDocBase()}:runQuery`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) {
    throw new Error(`Firestore REST runQuery failed (${res.status})`);
  }
  return (await res.json()) as Array<{ document?: { name?: string; fields?: FirestoreFields } }>;
}

export async function commitFirestoreWritesRest(
  writes: Array<Record<string, unknown>>,
  authHeader: string
): Promise<{ ok: boolean; status: number; errorText: string }> {
  const res = await fetch(`${firestoreDocBase()}:commit`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const errorText = await res.text().catch(() => '');
    return { ok: false, status: res.status, errorText };
  }
  return { ok: true, status: res.status, errorText: '' };
}
