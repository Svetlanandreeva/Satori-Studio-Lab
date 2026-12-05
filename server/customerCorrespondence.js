import { ImapFlow } from "imapflow";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function customerCorrespondence(dataDir, addresses) {
  const wanted = new Set(addresses.map(value => String(value || "").trim().toLowerCase()).filter(value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)));
  if (!wanted.size) return { state: "no-address", entries: [] };
  const credentials = await readFile(path.join(dataDir, "yandex-mail.json"), "utf8").then(JSON.parse).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!credentials?.email || !credentials?.password) return { state: "not-connected", entries: [] };
  const client = new ImapFlow({
    host: "imap.yandex.ru", port: 993, secure: true, logger: false,
    auth: { user: credentials.email, pass: credentials.password },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
  });
  const timer = setTimeout(() => client.close(), 20000);
  const entries = new Map();
  try {
    await client.connect();
    const sent = (await client.list()).find(item => item.specialUse === "\\Sent")?.path;
    for (const [folder, outgoing] of [["INBOX", false], ...(sent && sent.toUpperCase() !== "INBOX" ? [[sent, true]] : [])]) {
      const lock = await client.getMailboxLock(folder, { readOnly: true });
      try {
        const ids = new Set();
        for (const email of wanted) {
          const matches = await client.search(outgoing ? { or: [{ to: email }, { cc: email }] } : { from: email }, { uid: true });
          for (const uid of matches || []) ids.add(uid);
        }
        const selected = [...ids].sort((a, b) => a - b).slice(-100);
        if (!selected.length) continue;
        const records = await client.fetchAll(selected.join(","), { uid: true, envelope: true }, { uid: true });
        for (const { uid, envelope } of records) {
          const participants = outgoing ? [...(envelope?.to || []), ...(envelope?.cc || [])] : envelope?.from || [];
          const matched = participants.filter(person => wanted.has(person.address?.toLowerCase())).map(person => person.address);
          if (!matched.length || !envelope.date || !Number.isFinite(+envelope.date)) continue;
          const id = "mail:" + (envelope.messageId || folder + ":" + String(client.mailbox.uidValidity) + ":" + uid);
          entries.set(id, { id, timestamp: envelope.date.toISOString(), subject: String(envelope.subject || "Без темы").slice(0, 500),
            sender: matched.join(", "), body: outgoing ? "Исходящее письмо" : "Входящее письмо" });
        }
      } finally { lock.release(); }
    }
    return { state: sent ? "ready" : "inbox-only", entries: [...entries.values()] };
  } finally { clearTimeout(timer); client.close(); }
}
