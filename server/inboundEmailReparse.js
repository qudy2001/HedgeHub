import { pathToFileURL } from "node:url";
import { getInboundEmail, listInboundEmails, updateInboundEmailParsed } from "./db.js";
import { describeSeekingAlphaEmail } from "./inboundEmail.js";

// Reads every stored email again with the current reader, so emails that arrived before the reader knew their
// layout get the same fields as new ones. The stored HTML is not touched. Run it inside the web container:
//   docker exec -w /app hedgehub-web node server/inboundEmailReparse.js
export function reparseInboundEmails({ pageSize = 200 } = {}) {
  let before = null;
  let reparsed = 0;
  for (;;) {
    const page = listInboundEmails({ limit: pageSize, before });
    if (!page.length) break;
    for (const row of page) {
      const email = getInboundEmail(row.id);
      if (!email) continue;
      updateInboundEmailParsed(row.id, describeSeekingAlphaEmail({ subject: email.subject, html: email.html, text: email.text }));
      reparsed += 1;
    }
    before = page.at(-1).id;
  }
  return { reparsed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(reparseInboundEmails()));
}
