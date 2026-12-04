import React, { useCallback, useEffect, useState } from "react";
import {
  OpenBankingConnectModal,
  useOpenBankingConnect,
  type OpenBankingSuccessEvent,
} from "@stridebanking/react";

interface User {
  id: string;
  username: string;
}

interface PaymentRecord {
  id: string;
  externalBatchId: string;
  batchName: string;
  destination: string;
  creditorName: string;
  amount: number;
  currency: string;
  rail: string;
  status: string;
  createdAt: string;
}

interface WebhookEventRecord {
  id: string;
  webhookCode: string;
  verified: boolean;
  reason: string;
  receivedAt: string;
}

const fmtEgp = (val: number, currency = "EGP") =>
  `${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export default function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [baseUrl, setBaseUrl] = useState("http://localhost:5080");
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventRecord[]>([]);
  const [destination, setDestination] = useState("ahmed@instapay");
  const [creditorName, setCreditorName] = useState("Ahmed Ali");
  const [amount, setAmount] = useState("2500");
  const [preflightResult, setPreflightResult] = useState<unknown>(null);
  const [linkToken, setLinkToken] = useState("");
  const [sseConnected, setSseConnected] = useState(false);
  const [showConsole, setShowConsole] = useState(false);
  const [webhookJwk, setWebhookJwk] = useState<unknown>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadUsers = useCallback(async () => {
    const res = await fetch("/api/users");
    const data = await res.json();
    const list: User[] = data.users || [];
    setUsers(list);
    if (data.baseUrl) setBaseUrl(data.baseUrl);
    setSelectedUserId((prev) => (prev && list.some((u) => u.id === prev) ? prev : list[0]?.id || ""));
  }, []);

  const loadPayments = useCallback(async (userId: string) => {
    if (!userId) return;
    const res = await fetch(`/api/payments?userId=${encodeURIComponent(userId)}`);
    const data = await res.json();
    setPayments(data.payments || []);
    setWebhookEvents(data.webhookEvents || []);
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (selectedUserId) loadPayments(selectedUserId);
  }, [selectedUserId, loadPayments]);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("CONNECTED", () => setSseConnected(true));
    es.addEventListener("PAYMENT_STATUS_UPDATE", () => {
      if (selectedUserId) loadPayments(selectedUserId);
    });
    es.onerror = () => setSseConnected(false);
    return () => es.close();
  }, [selectedUserId, loadPayments]);

  const submitBatch = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/payments/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: selectedUserId,
          batchName: "PISP Checkout Payout",
          destination,
          creditorName,
          amount: Number(amount),
        }),
      });
      const data = await res.json();
      if (!res.ok) setErrorMsg(data.error || "Payment initiation failed");
      else await loadPayments(selectedUserId);
    } finally {
      setLoading(false);
    }
  }, [selectedUserId, destination, creditorName, amount, loadPayments]);

  const onAuthorised = useCallback(
    async (_evt: OpenBankingSuccessEvent) => {
      await submitBatch();
    },
    [submitBatch]
  );

  const { isOpen, widgetUrl, open, close } = useOpenBankingConnect({
    consentId: linkToken,
    origin: baseUrl,
    locale: "en",
    onSuccess: onAuthorised,
  });

  const runPreflight = async () => {
    setErrorMsg(null);
    const res = await fetch("/api/payments/preflight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: Number(amount),
        destination,
        rail: destination.includes("@") ? "INSTAPAY" : "RTGS_ACH",
      }),
    });
    const data = await res.json();
    if (!res.ok) setErrorMsg(data.error || "Preflight failed");
    else setPreflightResult(data);
  };

  const launchConnectToPay = async () => {
    setErrorMsg(null);
    const res = await fetch("/api/payments/create_link_token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: selectedUserId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || "Failed to create payment link token");
      return;
    }
    setLinkToken(data.link_token);
    setTimeout(() => open(), 50);
  };

  const simulateSettlement = async (paymentId: string) => {
    await fetch("/api/sandbox/simulate_webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId, status: "SETTLED" }),
    });
    await loadPayments(selectedUserId);
  };

  const toggleConsole = async () => {
    const next = !showConsole;
    setShowConsole(next);
    if (next && !webhookJwk) {
      const res = await fetch("/api/webhooks/key");
      const data = await res.json();
      setWebhookJwk(data.jwk);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="mx-auto max-w-5xl space-y-6 px-4">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">StrideBanking Payment Initiation (PISP)</h1>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  sseConnected ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                }`}
              >
                {sseConnected ? "Live SSE" : "Offline"}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              InstaPay &amp; IBAN Payouts · Preflight · JWK Webhook Verification
            </p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  Merchant: {u.username}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleConsole}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {showConsole ? "Hide Dev Console" : "Dev Console"}
            </button>
          </div>
        </header>

        {errorMsg && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            {errorMsg}
          </div>
        )}

        {/* Initiate Payment Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-bold text-slate-900">Initiate Payment / Payout</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="ahmed@instapay or EG38..."
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={creditorName}
              onChange={(e) => setCreditorName(e.target.value)}
              placeholder="Beneficiary Name"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              min="1"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Amount (EGP)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={runPreflight}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              1. Run Preflight
            </button>
            <button
              type="button"
              onClick={launchConnectToPay}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              2. Authorise via Connect Widget
            </button>
            <button
              type="button"
              onClick={submitBatch}
              disabled={loading}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loading ? "Submitting..." : "Direct Batch Payout (Sandbox)"}
            </button>
          </div>

          {preflightResult !== null && (
            <pre className="mt-4 max-h-48 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-emerald-300">
              {JSON.stringify(preflightResult, null, 2)}
            </pre>
          )}
        </section>

        {/* Payments Table */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-bold text-slate-900">Payments &amp; Live Status ({payments.length})</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-semibold">Beneficiary</th>
                  <th className="px-3 py-2 font-semibold">Destination</th>
                  <th className="px-3 py-2 font-semibold">Rail</th>
                  <th className="px-3 py-2 font-semibold">Amount</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-medium text-slate-900">{p.creditorName}</td>
                    <td className="px-3 py-2 text-slate-600">{p.destination}</td>
                    <td className="px-3 py-2 text-slate-600">{p.rail}</td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{fmtEgp(p.amount, p.currency)}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 font-semibold ${
                          p.status === "SETTLED"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {p.status !== "SETTLED" && (
                        <button
                          type="button"
                          onClick={() => simulateSettlement(p.id)}
                          className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                        >
                          Simulate Settlement Webhook
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Developer Console */}
        {showConsole && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Developer Console — Webhook JWK &amp; Events</h2>
            <pre className="max-h-40 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-emerald-300">
              {JSON.stringify(webhookJwk, null, 2)}
            </pre>
            <div className="space-y-1 text-xs">
              {webhookEvents.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between rounded bg-slate-50 px-3 py-1.5">
                  <span>
                    <strong>{ev.webhookCode}</strong> ({ev.reason})
                  </span>
                  <span className={ev.verified ? "text-emerald-700 font-semibold" : "text-rose-700"}>
                    {ev.verified ? "Signature Verified" : "Unverified"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <OpenBankingConnectModal isOpen={isOpen} widgetUrl={widgetUrl} onClose={close} />
      </div>
    </div>
  );
}
