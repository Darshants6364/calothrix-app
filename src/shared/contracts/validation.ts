export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; issues: ValidationIssue[] };

export class ContractValidationError extends Error {
  readonly statusCode = 400;
  readonly issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[] = []) {
    super(message);
    this.name = 'ContractValidationError';
    this.issues = issues;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function clampString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen);
}

export function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  decimals?: number
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  if (typeof decimals === 'number') {
    return Number(clamped.toFixed(decimals));
  }
  return clamped;
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function isIsoDateString(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

export function isSafeFirestoreId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(value);
}

export function validateOneOf<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
  fallback?: T[number]
): T[number] | undefined {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T[number];
  }
  return fallback;
}

export function ok<T>(data: T): ValidationResult<T> {
  return { ok: true, data };
}

export function fail<T = never>(message: string, issues: ValidationIssue[] = []): ValidationResult<T> {
  return {
    ok: false,
    error: message,
    issues: issues.length > 0 ? issues : [{ path: 'root', message }],
  };
}
