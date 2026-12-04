import crypto from "node:crypto";

/**
 * Verifies a JWS/JWT webhook signature header (`stridebanking-signature` / `openbanking-signature`)
 * against the JWK returned by `GET /v1/webhooks/verification-key`.
 */
export function verifyWebhookSignature(rawBody, signatureHeader, jwk) {
  if (!signatureHeader || !jwk) {
    return { verified: false, reason: "missing_signature_or_jwk" };
  }
  try {
    const parts = signatureHeader.split(".");
    if (parts.length !== 3) {
      return { verified: false, reason: "invalid_jwt_format" };
    }
    const [headerB64, payloadB64, sigB64] = parts;
    const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
    const signature = Buffer.from(sigB64, "base64url");
    const ok = crypto.verify("sha256", signingInput, publicKey, signature);
    if (!ok) return { verified: false, reason: "invalid_signature" };

    const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");
    if (claims.request_body_sha256 && claims.request_body_sha256 !== bodyHash) {
      return { verified: false, reason: "body_hash_mismatch" };
    }
    return { verified: true, reason: "ok" };
  } catch (err) {
    return { verified: false, reason: err.message || "verification_error" };
  }
}
