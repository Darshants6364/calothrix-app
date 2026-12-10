/**
 * Razorpay Standard Checkout for the web paywall only (native builds use RevenueCat).
 * The order is created server-side (/api/billing/create-order) and the signature is verified
 * server-side (/api/billing/verify-payment) before Pro is granted.
 */

interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', cb: (resp: { error?: { description?: string } }) => void): void;
}

type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

const SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
let scriptPromise: Promise<RazorpayCtor> | null = null;

function loadScript(): Promise<RazorpayCtor> {
  const existing = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = SCRIPT_SRC;
    el.async = true;
    el.onload = () => {
      const ctor = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
      if (ctor) resolve(ctor);
      else reject(new Error('Payment window failed to load.'));
    };
    el.onerror = () => {
      scriptPromise = null;
      reject(new Error('Could not reach the payment provider. Check your connection.'));
    };
    document.head.appendChild(el);
  });
  return scriptPromise;
}

export type RazorpayOutcome =
  | { status: 'paid'; paymentId: string; orderId: string; signature: string }
  | { status: 'dismissed' };

export async function openRazorpayCheckout(params: {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  description: string;
  prefill?: { name?: string; email?: string; contact?: string };
}): Promise<RazorpayOutcome> {
  const Razorpay = await loadScript();
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: params.keyId,
      order_id: params.orderId,
      amount: params.amountPaise,
      currency: params.currency,
      name: 'Calotrix Pro',
      description: params.description,
      prefill: params.prefill || {},
      theme: { color: '#0E1116' },
      handler: (resp: RazorpaySuccess) =>
        resolve({
          status: 'paid',
          paymentId: resp.razorpay_payment_id,
          orderId: resp.razorpay_order_id,
          signature: resp.razorpay_signature,
        }),
      modal: { ondismiss: () => resolve({ status: 'dismissed' }) },
    });
    rzp.on('payment.failed', (resp) =>
      reject(new Error(resp?.error?.description || 'Payment failed. You have not been charged.'))
    );
    rzp.open();
  });
}
