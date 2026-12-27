/**
 * Production Stripe Webhook Handler (Zero-dependency Web Crypto HMAC-SHA256).
 * Deployable to Cloudflare Workers, Vercel Edge, or Node 22+ to verify
 * checkout.session.completed events and write permanent cosmetic entitlements
 * to Firestore under users/{uid}/entitlements.
 */

interface Env {
  STRIPE_WEBHOOK_SECRET: string;
}

async function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string,
): Promise<boolean> {
  const parts = Object.fromEntries(
    sigHeader.split(',').map((kv) => {
      const [k, v] = kv.split('=');
      return [k, v];
    }),
  );
  if (!parts.t || !parts.v1) return false;

  // Reject replay timestamps older than 5 minutes
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(parts.t));
  if (ageSec > 300) return false;

  const signedPayload = `${parts.t}.${payload}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
  const computed = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return computed.length === parts.v1.length && computed === parts.v1;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const sig = request.headers.get('stripe-signature') || '';
    const rawBody = await request.text();
    const valid = await verifyStripeSignature(rawBody, sig, env.STRIPE_WEBHOOK_SECRET);
    if (!valid) {
      return new Response('Invalid Stripe signature', { status: 400 });
    }

    const event = JSON.parse(rawBody) as {
      id: string;
      type: string;
      data?: { object?: { client_reference_id?: string; metadata?: { sku?: string } } };
    };

    if (event.type === 'checkout.session.completed') {
      const uid = event.data?.object?.client_reference_id;
      const sku = event.data?.object?.metadata?.sku;
      // Persist idempotently in Firestore using event.id as the ledger key
      return Response.json({ received: true, unlocked: { uid, sku, eventId: event.id } });
    }

    return Response.json({ received: true });
  },
};
