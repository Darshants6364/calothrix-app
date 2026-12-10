import { getAppPlatform, isNativeApp } from './platform.ts';

/**
 * Native in-app purchases via RevenueCat (App Store / Google Play billing).
 *
 * Store rules require digital subscriptions on iOS/Android to use the platform's billing, so the
 * native paywall uses RevenueCat and the web paywall keeps Razorpay.
 *
 * appUserID is the Supabase uid; the RevenueCat webhook (POST /api/billing/revenuecat-webhook)
 * is the single source of truth that flips users.is_pro on the server.
 */

const envMeta = (import.meta as { env?: Record<string, string | undefined> }).env || {};
const IOS_KEY = String(envMeta.VITE_REVENUECAT_IOS_KEY || '').trim();
const ANDROID_KEY = String(envMeta.VITE_REVENUECAT_ANDROID_KEY || '').trim();
/** Entitlement identifier configured in the RevenueCat dashboard. */
export const PRO_ENTITLEMENT_ID = String(envMeta.VITE_REVENUECAT_ENTITLEMENT_ID || 'pro').trim();

export interface NativePlanOption {
  plan: 'monthly' | 'yearly';
  packageId: string;
  productId: string;
  priceString: string;
  title: string;
}

type PurchasesModule = typeof import('@revenuecat/purchases-capacitor');
type PurchasesPackage = Awaited<
  ReturnType<PurchasesModule['Purchases']['getOfferings']>
>['current'] extends infer C
  ? C extends { availablePackages: Array<infer P> }
    ? P
    : never
  : never;

let configuredFor: string | null = null;
let packageCache = new Map<string, PurchasesPackage>();

function apiKeyForPlatform(): string {
  const platform = getAppPlatform();
  if (platform === 'ios') return IOS_KEY;
  if (platform === 'android') return ANDROID_KEY;
  return '';
}

export function isNativePurchasesAvailable(): boolean {
  return isNativeApp() && Boolean(apiKeyForPlatform());
}

async function loadPurchases() {
  const mod = await import('@revenuecat/purchases-capacitor');
  return mod.Purchases;
}

/** Configure (first call) or switch the logged-in RevenueCat user to the Supabase uid. */
export async function ensurePurchasesUser(uid: string): Promise<void> {
  if (!isNativePurchasesAvailable() || !uid) return;
  const Purchases = await loadPurchases();
  if (configuredFor === null) {
    const { isConfigured } = await Purchases.isConfigured();
    if (!isConfigured) {
      await Purchases.configure({ apiKey: apiKeyForPlatform(), appUserID: uid });
      configuredFor = uid;
      return;
    }
  }
  if (configuredFor !== uid) {
    await Purchases.logIn({ appUserID: uid });
    configuredFor = uid;
  }
}

export async function logOutPurchasesUser(): Promise<void> {
  if (!isNativePurchasesAvailable() || configuredFor === null) return;
  try {
    const Purchases = await loadPurchases();
    await Purchases.logOut();
  } catch {
    // logOut throws when the current user is already anonymous.
  }
  configuredFor = null;
}

function classifyPackage(pkg: PurchasesPackage): 'monthly' | 'yearly' | null {
  const type = String((pkg as { packageType?: string }).packageType || '').toUpperCase();
  if (type === 'ANNUAL') return 'yearly';
  if (type === 'MONTHLY') return 'monthly';
  const id = `${pkg.identifier} ${pkg.product.identifier}`.toLowerCase();
  if (/year|annual|p1y/.test(id)) return 'yearly';
  if (/month|p1m/.test(id)) return 'monthly';
  return null;
}

export async function loadNativePlans(uid: string): Promise<NativePlanOption[]> {
  await ensurePurchasesUser(uid);
  const Purchases = await loadPurchases();
  const offerings = await Purchases.getOfferings();
  const pkgs = offerings.current?.availablePackages || [];
  packageCache = new Map();
  const plans: NativePlanOption[] = [];
  for (const pkg of pkgs) {
    const plan = classifyPackage(pkg);
    if (!plan || plans.some((p) => p.plan === plan)) continue;
    packageCache.set(pkg.identifier, pkg);
    plans.push({
      plan,
      packageId: pkg.identifier,
      productId: pkg.product.identifier,
      priceString: pkg.product.priceString,
      title: pkg.product.title,
    });
  }
  return plans.sort((a, b) => (a.plan === 'yearly' ? -1 : b.plan === 'yearly' ? 1 : 0));
}

export type NativePurchaseOutcome = 'purchased' | 'cancelled';

export async function purchaseNativePlan(uid: string, packageId: string): Promise<NativePurchaseOutcome> {
  await ensurePurchasesUser(uid);
  const pkg = packageCache.get(packageId);
  if (!pkg) throw new Error('This plan is no longer available. Reopen the paywall and try again.');
  const Purchases = await loadPurchases();
  try {
    // Entitlement is granted server-side by the RevenueCat webhook; the store result only
    // tells us the transaction went through.
    await Purchases.purchasePackage({ aPackage: pkg });
    return 'purchased';
  } catch (err) {
    const e = err as { userCancelled?: boolean; code?: string | number; message?: string };
    if (e?.userCancelled || String(e?.code) === '1' || /cancel/i.test(String(e?.message || ''))) {
      return 'cancelled';
    }
    throw new Error(e?.message || 'The store could not complete this purchase.');
  }
}

/** Returns true if the store reports an active Pro entitlement after restoring. */
export async function restoreNativePurchases(uid: string): Promise<boolean> {
  await ensurePurchasesUser(uid);
  const Purchases = await loadPurchases();
  const { customerInfo } = await Purchases.restorePurchases();
  const active = customerInfo?.entitlements?.active || {};
  return PRO_ENTITLEMENT_ID in active;
}
