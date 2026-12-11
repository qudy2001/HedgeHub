import crypto from "node:crypto";

// The public door for alert emails. The Cloudflare Email Worker (deploy/cloudflare/) POSTs each raw email to
// /inbound/email and signs it with a secret both sides hold; this container checks the signature and passes the
// email on to the web app, which is not reachable from the internet itself.
//
// Signature: HMAC-SHA256 over "<timestamp>.<body>", sent as
//   x-hedgehub-timestamp: <unix seconds>
//   x-hedgehub-signature: sha256=<hex>
// The timestamp must be within five minutes of this machine's clock, so a captured request cannot be replayed later.

export const INBOUND_EMAIL_PATH = "/inbound/email";
// Cloudflare Email Routing accepts messages up to 25 MiB.
export const INBOUND_EMAIL_MAX_BYTES = 26 * 1024 * 1024;
const MAX_CLOCK_SKEW_SECONDS = 300;
// Short enough to guess is as good as none.
const MIN_SECRET_LENGTH = 24;

export function inboundEmailSecret(env = process.env) {
  const secret = String(env.INBOUND_EMAIL_SECRET ?? "").trim();
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

export function signInboundEmail(secret, timestamp, body) {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
}

// null when the request is genuine, otherwise the reason it is not.
export function inboundEmailProblem({ secret, timestamp, signature, body, now = Date.now() }) {
  const sentAt = Number(timestamp);
  if (!/^\d{9,12}$/.test(String(timestamp ?? "")) || Math.abs(now / 1000 - sentAt) > MAX_CLOCK_SKEW_SECONDS) {
    return "timestamp missing or too far from the current time";
  }
  const given = String(signature ?? "").replace(/^sha256=/i, "").toLowerCase();
  const expected = signInboundEmail(secret, String(timestamp), body);
  if (!/^[0-9a-f]{64}$/.test(given) || !crypto.timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"))) {
    return "signature does not match";
  }
  return null;
}

// Reads the request body up to `limit` bytes; null when it is larger.
export async function readBody(req, limit = INBOUND_EMAIL_MAX_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Handles POST /inbound/email. `relay(body)` hands the raw email to the web app and resolves to
// { status, payload }, which is passed back so the Worker's log shows what became of the email.
export async function handleInboundEmail(req, res, { secret = inboundEmailSecret(), relay, now = Date.now } = {}) {
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  // Without a secret the door does not exist.
  if (!secret) return send(404, { error: "Not found" });
  if (req.method !== "POST") return send(405, { error: "Method not allowed" });

  const body = await readBody(req);
  if (!body) return send(413, { error: "Email is larger than this endpoint accepts" });
  if (!body.length) return send(400, { error: "Empty body" });

  const problem = inboundEmailProblem({
    secret,
    timestamp: req.headers["x-hedgehub-timestamp"],
    signature: req.headers["x-hedgehub-signature"],
    body,
    now: now()
  });
  if (problem) return send(401, { error: `Unauthorized: ${problem}` });

  try {
    const { status, payload } = await relay(body);
    return send(status, payload);
  } catch (error) {
    console.error("Inbound email relay failed:", error);
    return send(502, { error: "HedgeHub did not accept the email" });
  }
}
