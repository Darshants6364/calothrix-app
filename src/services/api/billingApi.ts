import { apiRequest } from './apiClient.ts';

export interface BillingPlansResponse {
  ok: boolean;
  gatewayConfigured: boolean;
  plans: Array<{
    id: 'yearly' | 'monthly';
    name: string;
    amountInr: number;
    amountPaise: number;
    periodDays: number;
    trialDays: number;
    currency: 'INR';
    savingsLabel: string;
  }>;
  entitlements?: {
    isPro: boolean;
    proPlan: 'free' | 'monthly' | 'yearly';
    trialActive: boolean;
    trialExpired: boolean;
    trialUsed: boolean;
    trialExpiresAtIso: string | null;
  };
}

export async function getBillingStatusApi(): Promise<BillingPlansResponse> {
  return apiRequest('/api/billing/plans', {
    method: 'GET',
    authMode: 'optional',
    timeoutMs: 12_000,
    fallbackError: 'Could not load subscription status.',
  });
}

export async function startProTrialApi(planId: 'yearly' | 'monthly'): Promise<{
  ok: boolean;
  trialExpiresAt: string;
}> {
  return apiRequest('/api/billing/start-trial', {
    method: 'POST',
    body: { planId },
    authMode: 'required',
    timeoutMs: 15_000,
    fallbackError: 'Could not activate 7-day trial.',
  });
}

export async function createBillingOrderApi(planId: 'yearly' | 'monthly'): Promise<{
  ok: boolean;
  configured: boolean;
  keyId?: string;
  orderId?: string;
  amountPaise?: number;
  amountInr?: number;
  currency?: string;
}> {
  return apiRequest('/api/billing/create-order', {
    method: 'POST',
    body: { planId },
    authMode: 'required',
    timeoutMs: 15_000,
    fallbackError: 'Payment gateway could not initialize checkout.',
  });
}

export async function verifyBillingPaymentApi(params: {
  planId: 'yearly' | 'monthly';
  orderId: string;
  paymentId: string;
  signature: string;
}): Promise<{ ok: boolean; verified: boolean; paymentRef: string }> {
  return apiRequest('/api/billing/verify-payment', {
    method: 'POST',
    body: params,
    authMode: 'required',
    timeoutMs: 15_000,
    fallbackError: 'Could not verify payment signature.',
  });
}
