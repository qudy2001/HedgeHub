const HEDGEHUB_API_URL = String(process.env.HEDGEHUB_API_URL ?? "").trim().replace(/\/+$/, "");
const HEDGEHUB_API_KEY = String(process.env.HEDGEHUB_API_KEY ?? "").trim();

if (!HEDGEHUB_API_URL) {
  throw new Error("HEDGEHUB_API_URL environment variable is required");
}
if (!HEDGEHUB_API_KEY) {
  throw new Error("HEDGEHUB_API_KEY environment variable is required");
}

export async function callHedgeHub(method, path, body) {
  const response = await fetch(`${HEDGEHUB_API_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": HEDGEHUB_API_KEY
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    const text = await response.text();
    throw new Error(
      `HedgeHub returned non-JSON response (${response.status}) for ${method} ${path}: ${text.slice(0, 500)}`
    );
  }

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error || `HedgeHub request failed (${response.status}) for ${method} ${path}`);
  }

  return payload;
}

// Hands one raw email (MIME, a Buffer) to the web app. Resolves to the web app's own status and JSON answer, so the
// caller can pass both back to whoever sent the email in.
export async function relayInboundEmail(raw) {
  const response = await fetch(`${HEDGEHUB_API_URL}/api/gpt/inbound-email`, {
    method: "POST",
    headers: { "Content-Type": "message/rfc822", "x-api-key": HEDGEHUB_API_KEY },
    body: raw
  });
  const text = await response.text();
  try {
    return { status: response.status, payload: JSON.parse(text) };
  } catch {
    throw new Error(`HedgeHub returned non-JSON response (${response.status}) for inbound email: ${text.slice(0, 300)}`);
  }
}
