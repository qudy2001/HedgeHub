import test from "node:test";
import assert from "node:assert/strict";
import { createTokenMatcher, parseAccessTokens } from "../mcp-server/src/accessTokens.js";

const A = "a".repeat(48);
const B = "b".repeat(48);

test("the connector accepts one access token or several, and each must be long enough", () => {
  assert.deepEqual(parseAccessTokens(A), [A]);
  assert.deepEqual(parseAccessTokens(` ${A} , ${B},, ${A} `), [A, B]); // spaces, an empty slot and a repeat are tidied away
  for (const bad of [undefined, "", " , ", "short", `${A},short`]) {
    assert.throws(() => parseAccessTokens(bad), /MCP_ACCESS_TOKEN is required/, String(bad));
  }
});

test("any listed token opens the connector; anything else, including two tokens joined, does not", () => {
  const matches = createTokenMatcher(parseAccessTokens(`${A},${B}`));
  assert.equal(matches(A), true);
  assert.equal(matches(B), true);
  for (const bad of [undefined, null, "", "c".repeat(48), A.slice(1), `${A}x`, `${A},${B}`, ` ${A}`]) {
    assert.equal(matches(bad), false, String(bad));
  }
  // Removing a token closes it without touching the other.
  const onlyB = createTokenMatcher(parseAccessTokens(B));
  assert.equal(onlyB(A), false);
  assert.equal(onlyB(B), true);
});
