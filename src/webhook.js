import { Webhook } from "standardwebhooks";

let verifier;

/**
 * Verifies a Photon webhook against the raw request body (Standard Webhooks)
 * and returns the parsed event. Throws when the signature doesn't check out.
 * @param {string} rawBody
 * @param {(name: string) => string | null | undefined} header
 */
export function verifyEvent(rawBody, header) {
  if (!verifier) {
    const secret = process.env.PHOTON_WEBHOOK_SECRET;
    if (!secret) throw new Error("PHOTON_WEBHOOK_SECRET is not set");
    verifier = new Webhook(secret);
  }
  return verifier.verify(rawBody, {
    "webhook-id": header("webhook-id") ?? "",
    "webhook-timestamp": header("webhook-timestamp") ?? "",
    "webhook-signature": header("webhook-signature") ?? "",
  });
}
