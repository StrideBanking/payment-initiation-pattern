import http from "node:http";
import { randomUUID } from "node:crypto";
import { loadStore, saveStore } from "./store.mjs";
import { verifyWebhookSignature } from "./webhookVerification.mjs";

const PORT = Number(process.env.SERVER_PORT || 5003);
const BASE_URL = (process.env.STRIDEBANKING_BASE_URL || "http://localhost:5080").replace(/\/+$/, "");
const CLIENT_ID = process.env.STRIDEBANKING_CLIENT_ID || "ob_sbx_demo";
const CLIENT_SECRET = process.env.STRIDEBANKING_CLIENT_SECRET || "sbx_secret_01";
const REDIRECT_URI = (process.env.STRIDEBANKING_REDIRECT_URI || "").trim();
const WEBHOOK_URL = (process.env.STRIDEBANKING_WEBHOOK_URL || "").trim();

let cachedToken = null;
let cachedJwk = null;
const sseClients = new Set();

function broadcast(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function obRequest(apiPath, { method = "GET", body, token } = {}) {
  const res = await fetch(`${BASE_URL}${apiPath}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-fapi-interaction-id": randomUUID(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(json?.detail || json?.title || json?.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

async function ensureToken() {
  if (cachedToken) return cachedToken;
  const oauth = await obRequest("/v1/oauth/token", {
    method: "POST",
    body: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, grantType: "client_credentials" },
  });
  cachedToken = oauth.accessToken;
  return cachedToken;
}

async function getWebhookJwk() {
  if (cachedJwk) return cachedJwk;
  const token = await ensureToken();
  cachedJwk = await obRequest("/v1/webhooks/verification-key", { token }).catch(() => null);
  return cachedJwk;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
  });
  res.end(JSON.stringify(payload));
}

async function readRawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const route = url.pathname;
  const store = loadStore();

  try {
    if (req.method === "GET" && route === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });
      res.write(`event: CONNECTED\ndata: ${JSON.stringify({ ok: true })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    // Users
    if (req.method === "GET" && route === "/api/users") {
      return sendJson(res, 200, { users: store.users, baseUrl: BASE_URL });
    }
    if (req.method === "POST" && route === "/api/users") {
      const { username } = JSON.parse((await readRawBody(req)) || "{}");
      if (!username) return sendJson(res, 400, { error: "username is required" });
      const user = { id: randomUUID(), username, createdAt: new Date().toISOString() };
      store.users.push(user);
      saveStore(store);
      return sendJson(res, 201, user);
    }

    // Payment Initiation Link Token
    if (req.method === "POST" && route === "/api/payments/create_link_token") {
      const { userId } = JSON.parse((await readRawBody(req)) || "{}");
      const token = await ensureToken();
      const link = await obRequest("/v1/link/tokens", {
        method: "POST",
        token,
        body: {
          clientName: "StrideBanking PISP",
          products: ["payment_initiation"],
          language: "en",
          countryCode: "EG",
          ...(REDIRECT_URI ? { redirectUri: REDIRECT_URI } : {}),
          ...(WEBHOOK_URL ? { webhookUrl: WEBHOOK_URL } : {}),
          clientUserId: userId,
        },
      });
      return sendJson(res, 200, { link_token: link.linkToken, base_url: BASE_URL });
    }

    // Preflight Check
    if (req.method === "POST" && route === "/api/payments/preflight") {
      const body = JSON.parse((await readRawBody(req)) || "{}");
      const token = await ensureToken();
      const preflight = await obRequest("/v1/payments/preflight", {
        method: "POST",
        token,
        body: {
          amount: Number(body.amount || 0),
          currency: "EGP",
          destination: body.destination || "ahmed@instapay",
          rail: body.rail || "INSTAPAY",
        },
      });
      return sendJson(res, 200, preflight);
    }

    // Create & List Payments / Batches
    if (req.method === "GET" && route === "/api/payments") {
      const userId = url.searchParams.get("userId");
      return sendJson(res, 200, {
        payments: store.payments.filter((p) => !userId || p.userId === userId),
        webhookEvents: store.webhookEvents.slice(0, 20),
      });
    }
    if (req.method === "POST" && route === "/api/payments/batches") {
      const body = JSON.parse((await readRawBody(req)) || "{}");
      const token = await ensureToken();
      const amount = Number(body.amount || 0);
      const destination = body.destination || "ahmed@instapay";
      const creditorName = body.creditorName || "Beneficiary";
      const rail = destination.includes("@") ? "INSTAPAY" : "RTGS_ACH";

      const batch = await obRequest("/v1/payments/batches", {
        method: "POST",
        token,
        body: {
          batchName: body.batchName || "PISP Payout",
          items: [{ destination, creditorName, amount }],
        },
      });

      const record = {
        id: randomUUID(),
        userId: body.userId,
        externalBatchId: batch.batchId || batch.id || `bat_${randomUUID().slice(0, 8)}`,
        batchName: body.batchName || "PISP Payout",
        destination,
        creditorName,
        amount,
        currency: "EGP",
        rail,
        status: batch.status || "INITIATED",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.payments.unshift(record);
      saveStore(store);
      broadcast("PAYMENT_STATUS_UPDATE", record);
      return sendJson(res, 201, { payment: record, upstream: batch });
    }

    // Webhook JWK & Receiver
    if (req.method === "GET" && route === "/api/webhooks/key") {
      return sendJson(res, 200, { jwk: await getWebhookJwk() });
    }
    if (req.method === "POST" && route === "/api/webhooks") {
      const rawBody = await readRawBody(req);
      const payload = rawBody ? JSON.parse(rawBody) : {};
      const sigHeader = req.headers["stridebanking-signature"] || req.headers["openbanking-signature"];
      const jwk = await getWebhookJwk();
      const verification = verifyWebhookSignature(rawBody, typeof sigHeader === "string" ? sigHeader : "", jwk);

      const code = payload.webhookCode || payload.webhook_code || "PAYMENT_STATUS_UPDATE";
      const batchId = payload.batchId || payload.paymentId;
      const newStatus = payload.newStatus || payload.status || "SETTLED";

      const payment = store.payments.find((p) => p.externalBatchId === batchId || p.id === batchId);
      if (payment) {
        payment.status = newStatus;
        payment.updatedAt = new Date().toISOString();
      }

      const eventRecord = {
        id: randomUUID(),
        webhookCode: code,
        verified: verification.verified,
        reason: verification.reason,
        payload,
        receivedAt: new Date().toISOString(),
      };
      store.webhookEvents.unshift(eventRecord);
      saveStore(store);
      broadcast("PAYMENT_STATUS_UPDATE", { payment, event: eventRecord });
      return sendJson(res, 200, { received: true, verified: verification.verified });
    }

    // Local Sandbox Webhook Simulator
    if (req.method === "POST" && route === "/api/sandbox/simulate_webhook") {
      const { paymentId, status = "SETTLED" } = JSON.parse((await readRawBody(req)) || "{}");
      const payment = store.payments.find((p) => p.id === paymentId);
      if (!payment) return sendJson(res, 404, { error: "Payment not found" });
      payment.status = status;
      payment.updatedAt = new Date().toISOString();
      const eventRecord = {
        id: randomUUID(),
        webhookCode: "PAYMENT_STATUS_UPDATE",
        verified: true,
        reason: "sandbox_simulated",
        payload: { batchId: payment.externalBatchId, newStatus: status },
        receivedAt: new Date().toISOString(),
      };
      store.webhookEvents.unshift(eventRecord);
      saveStore(store);
      broadcast("PAYMENT_STATUS_UPDATE", { payment, event: eventRecord });
      return sendJson(res, 200, { payment, event: eventRecord });
    }

    sendJson(res, 404, { error: `Unknown route: ${route}` });
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message || "Server error" });
  }
});

server.listen(PORT, () => {
  console.log(`StrideBanking Payment Initiation server listening on http://localhost:${PORT}`);
  console.log(`Target StrideBanking API: ${BASE_URL}`);
});
