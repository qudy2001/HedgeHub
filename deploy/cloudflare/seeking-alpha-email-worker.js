// Cloudflare Email Worker: pushes every email that reaches its address to HedgeHub, and keeps a copy in an
// archive mailbox. No dependencies, so it can be pasted into the dashboard editor as it is.
//
// Settings (Worker -> Settings -> Variables and Secrets):
//   HEDGEHUB_INBOUND_URL   text    https://<your MCP hostname>/inbound/email
//   INBOUND_EMAIL_SECRET   secret  the same value as INBOUND_EMAIL_SECRET in HedgeHub's .env
//   ARCHIVE_ADDRESS        text    optional; a mailbox verified under Email Routing -> Destination addresses
//
// The email is never rejected. A rejection goes back to the sender as a bounce, and enough bounces can make an
// alert service stop sending. If HedgeHub cannot be reached after three tries, the failure is logged
// (Worker -> Logs) and the archive copy is the record of what was missed.

const ATTEMPTS = 3;
const TIMEOUT_MS = 20_000;

const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

// HMAC-SHA256 over "<timestamp>.<raw email>", the scheme mcp-server/src/inboundEmail.js checks.
async function sign(secret, timestamp, body) {
  const encoder = new TextEncoder();
  const prefix = encoder.encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.byteLength);
  signed.set(prefix, 0);
  signed.set(new Uint8Array(body), prefix.length);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, signed));
}

async function pushToHedgeHub(env, body) {
  let last = "not attempted";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      // Signed afresh each time: the receiver refuses a timestamp more than five minutes old.
      const timestamp = String(Math.floor(Date.now() / 1000));
      const response = await fetch(env.HEDGEHUB_INBOUND_URL, {
        method: "POST",
        headers: {
          "Content-Type": "message/rfc822",
          "x-hedgehub-timestamp": timestamp,
          "x-hedgehub-signature": `sha256=${await sign(env.INBOUND_EMAIL_SECRET, timestamp, body)}`
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      const answer = (await response.text()).slice(0, 300);
      // 2xx: stored, already stored, or deliberately not kept. 4xx: HedgeHub refused it; trying again will not help.
      if (response.status < 500) return { ok: response.ok, status: response.status, answer };
      last = `HTTP ${response.status}: ${answer}`;
    } catch (error) {
      last = String(error?.message ?? error);
    }
    if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
  }
  return { ok: false, status: 0, answer: last };
}

export default {
  async email(message, env) {
    // message.raw can be read once, so take the bytes first and work from them.
    const body = await new Response(message.raw).arrayBuffer();
    const subject = message.headers.get("subject") ?? "";

    if (env.ARCHIVE_ADDRESS) {
      try {
        await message.forward(env.ARCHIVE_ADDRESS);
      } catch (error) {
        console.error(`Archive copy failed for "${subject}": ${error?.message ?? error}`);
      }
    }

    if (!env.HEDGEHUB_INBOUND_URL || !env.INBOUND_EMAIL_SECRET) {
      console.error("HEDGEHUB_INBOUND_URL or INBOUND_EMAIL_SECRET is not set; the email was not pushed to HedgeHub.");
      return;
    }
    const result = await pushToHedgeHub(env, body);
    const line = `"${subject}" from ${message.from} -> HedgeHub ${result.status || "unreachable"}: ${result.answer}`;
    if (result.ok) console.log(line);
    else console.error(line);
  }
};
