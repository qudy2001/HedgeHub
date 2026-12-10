import crypto from "node:crypto";

const MIN_LENGTH = 24;

// MCP_ACCESS_TOKEN holds one token, or several separated by commas: one per AI platform, so a single platform's
// token can be replaced without disconnecting the others. Every token gives the same access.
export function parseAccessTokens(raw) {
  const tokens = [...new Set(String(raw ?? "").split(",").map((token) => token.trim()).filter(Boolean))];
  if (!tokens.length || tokens.some((token) => token.length < MIN_LENGTH)) {
    throw new Error(
      `MCP_ACCESS_TOKEN is required, and every token in it must be at least ${MIN_LENGTH} characters (try: openssl rand -hex 24; separate several with commas)`
    );
  }
  return tokens;
}

// Returns a function that says whether a candidate is one of the tokens. Every token is compared, in constant time
// each, so the time taken does not show which one (if any) came close.
export function createTokenMatcher(tokens) {
  const buffers = tokens.map((token) => Buffer.from(token));
  return (candidate) => {
    const given = Buffer.from(String(candidate ?? ""));
    let matched = false;
    for (const buffer of buffers) {
      if (given.length === buffer.length && crypto.timingSafeEqual(given, buffer)) matched = true;
    }
    return matched;
  };
}
