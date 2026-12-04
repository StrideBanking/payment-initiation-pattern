import { randomUUID } from "node:crypto";

const baseUrl = (process.env.STRIDEBANKING_BASE_URL ?? "http://localhost:5080").replace(/\/+$/, "");

async function api(path, options = {}, token = undefined) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-fapi-interaction-id": randomUUID(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} -> ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const { accessToken } = await api("/v1/oauth/token", {
  method: "POST",
  body: JSON.stringify({
    clientId: process.env.STRIDEBANKING_CLIENT_ID ?? "ob_sbx_demo",
    clientSecret: process.env.STRIDEBANKING_CLIENT_SECRET ?? "sbx_secret_01",
    grantType: "client_credentials",
  }),
});

const preflight = await api("/v1/payments/preflight", {
  method: "POST",
  body: JSON.stringify({
    amount: 2500,
    currency: "EGP",
    destination: "ahmed@instapay",
    rail: "INSTAPAY",
  }),
}, accessToken).catch((err) => ({ skipped: true, reason: err.message }));

const batch = await api("/v1/payments/batches", {
  method: "POST",
  body: JSON.stringify({
    batchName: "Supplier & Gig Payouts",
    items: [
      { destination: "ahmed@instapay", creditorName: "Ahmed Ali", amount: 2500 },
      { destination: "EG380019000500000000263180002", creditorName: "Delta Wholesale", amount: 8500 },
    ],
  }),
}, accessToken);

const webhookJwk = await api("/v1/webhooks/verification-key", {}, accessToken);
console.log(JSON.stringify({ preflight, batch, webhookKeyId: webhookJwk.kid ?? webhookJwk.kty }, null, 2));
