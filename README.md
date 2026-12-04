# StrideBanking — Payment Initiation Pattern App

Full-stack **Payment Initiation (PISP)** reference application inspired by `plaid/payment-initiation-pattern-app` and powered by StrideBanking (`/v1/`).

## Architecture
- **`client/`**: React + TypeScript + Vite + Tailwind CSS v4 + `@stridebanking/react` (port `3004`)
- **`server/`**: Zero-dependency Node.js HTTP + **SSE** + JWK Webhook Signature Verification (`webhookVerification.mjs`) (port `5003`)
- **`database/init/create.sql`**: PostgreSQL 16+ schema (`users_table`, `payment_batches_table`, `webhook_events_table`)

## Key Capabilities
1. **Preflight Check**: Validates rail (`INSTAPAY` / `RTGS_ACH`), limits, and fees via `POST /v1/payments/preflight`.
2. **PISP Authorisation & Batch Payouts**: Authorise via `@stridebanking/react` or submit via `POST /v1/payments/batches`.
3. **JWK Webhook Signature Verification**: Verifies incoming `PAYMENT_STATUS_UPDATE` webhooks against `GET /v1/webhooks/verification-key` and pushes live updates via SSE (`GET /api/events`).

## Run
```bash
cd StrideBanking/payment-initiation-pattern
cp .env.example .env
npm run server          # Terminal 1 (http://localhost:5003)
npm --prefix client install
npm run client          # Terminal 2 (http://localhost:3004)
```

### CLI Smoke Test (Optional)
```bash
npm start
```
