// The Seeking Alpha brief, server side: what an AI is handed to read (list_seeking_alpha_emails) and what happens to
// the brief it sends back (submit_seeking_alpha_brief). The brief's shape and its checks are in
// shared/seekingAlphaBrief.js; HedgeHub does not call a model itself. Postgres only.
import { createSeekingAlphaBrief, listInboundEmails, listMonitoredStocks, listSeekingAlphaBriefs, tagInboundEmails } from "./db.js";
import { BRIEF_LIMITS, buildBrief, emailForAi, recentThemeNames, sanitizeBriefInput } from "../shared/seekingAlphaBrief.js";

// What the AI sent cannot be filed as it is; the message says which field to fix.
export class BriefInputError extends Error {}

// The emails to read, oldest first, one per article, at most BRIEF_LIMITS.emailsPerCall. With no sinceEmailId the
// list starts after the last brief and never further back than the lookback window, so a long gap does not turn the
// next brief into a read of old news. With one, it is the next page of the same read.
export function emailsForBrief({ sinceEmailId = null, userId, now = Date.now() } = {}) {
  const explicit = sinceEmailId !== null && sinceEmailId !== undefined && sinceEmailId !== "";
  if (explicit && !/^\d{1,15}$/.test(String(sinceEmailId))) {
    throw new BriefInputError("sinceEmailId must be a whole number, as an earlier call returned it");
  }
  const briefs = listSeekingAlphaBriefs(14);
  const after = explicit ? Number(sinceEmailId) : Number(briefs[0]?.toEmailId) || 0;
  const rows = listInboundEmails({
    after,
    distinct: true,
    ascending: true,
    limit: BRIEF_LIMITS.emailsPerBrief,
    receivedAfter: explicit ? null : new Date(now - BRIEF_LIMITS.lookbackHours * 3_600_000)
  });
  const page = rows.slice(0, BRIEF_LIMITS.emailsPerCall);
  const since = explicit || !page.length ? after : Math.max(after, Number(page[0].id) - 1);
  return {
    sinceEmailId: since,
    throughEmailId: page.length ? Number(page[page.length - 1].id) : since,
    remaining: rows.length - page.length,
    lastBrief: briefs[0] ? { createdAt: briefs[0].createdAt, mood: briefs[0].mood, moodLabel: briefs[0].moodLabel } : null,
    watchlist: listMonitoredStocks(userId).map((stock) => stock.symbol),
    recentThemes: recentThemeNames(briefs),
    emails: page.map(emailForAi)
  };
}

// Checks the brief against the stored emails it covers, stores it and tags those emails. Returns the receipt the AI
// is shown.
export function fileBrief(body) {
  let input;
  let built;
  let emails;
  try {
    input = sanitizeBriefInput(body ?? {});
  } catch (error) {
    throw new BriefInputError(error.message);
  }
  emails = listInboundEmails({
    after: input.sinceEmailId,
    through: input.throughEmailId,
    distinct: true,
    ascending: true,
    limit: BRIEF_LIMITS.emailsPerBrief
  });
  try {
    built = buildBrief(input, emails);
  } catch (error) {
    throw new BriefInputError(error.message);
  }
  const brief = createSeekingAlphaBrief({ ...input, fromEmailId: built.fromEmailId, toEmailId: built.toEmailId, detail: built.detail });
  const tagged = tagInboundEmails(built.tags, brief.id);
  return {
    id: brief.id,
    createdAt: brief.createdAt,
    session: brief.session,
    mood: brief.mood,
    moodLabel: brief.moodLabel,
    emailsCovered: emails.length,
    emailsTagged: tagged,
    emailsNotTagged: emails.length - tagged
  };
}
