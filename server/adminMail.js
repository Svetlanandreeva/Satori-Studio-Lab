import express from "express";
import { ImapFlow } from "imapflow";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { requireAdmin } from "./auth.js";
import { createLead, listLeads } from "./leads.js";

import { saveOrderMail, getOrderMail, resolveProjectOrder } from "./orders.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function withInbox(credentials, read) {
  const client = new ImapFlow({
    host: "imap.yandex.ru",
    port: 993,
    secure: true,
    auth: { user: credentials.email, pass: credentials.password },
    logger: false,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  });
  const timer = setTimeout(() => client.close(), 20000);
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      return await read(client);
    } finally {
      lock.release();
    }
  } finally {
    clearTimeout(timer);
    client.close();
  }
}

function mailId(email, uidValidity, uid) {
  return createHash("sha256").update(`${email}:${uidValidity}:${uid}`).digest("hex");
}

async function readInbox(credentials, selectedId) {
  return withInbox(credentials, async client => {
    const { exists, uidValidity } = client.mailbox;
    if (!exists) return [];
    const messages = [];
    const range = `${Math.max(1, exists - 29)}:${exists}`;
    for await (const { uid, envelope, size } of client.fetch(range, { uid: true, envelope: true, size: Boolean(selectedId) })) {
      const sender = envelope?.from?.[0];
      if (!emailPattern.test(sender?.address || "")) continue;
      const id = mailId(credentials.email, uidValidity, uid);
      if (selectedId && id !== selectedId) continue;
      messages.push({
        id,
        email: sender.address,
        name: (sender.name || "").slice(0, 200),
        subject: (envelope.subject || "Без темы").slice(0, 500),
        date: envelope.date?.toISOString() ?? null,
        ...(selectedId && { uid, size }),
      });
    }
    if (!selectedId) return messages.reverse();
    const message = messages[0];
    if (!message) return null;
    const limit = 10 * 1024 * 1024;
    if (!Number.isFinite(message.size) || message.size > limit) return { tooLarge: true };
    const raw = await client.fetchOne(String(message.uid), { source: true }, { uid: true });
    if (!raw?.source) return null;
    if (raw.source.length > limit) return { tooLarge: true };
    const { uid, size, ...metadata } = message;
    return { ...metadata, source: raw.source.toString("base64") };
  });
}

export function createAdminMailRouter(dataDir, statuses) {
  const router = express.Router();
  const configPath = path.join(dataDir, "yandex-mail.json");
  router.use(requireAdmin, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  async function config() {
    try { return JSON.parse(await readFile(configPath, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  let importing = false;
  async function importNewMail() {
    if (importing) return;
    importing = true;
    try {
      const credentials = await config();
      if (!credentials) return;
      const mailboxKey = createHash("sha256").update(credentials.email).digest("hex");
      const cursorPath = path.join(dataDir, `mail-leads-${mailboxKey}.json`);
      const cursor = await readFile(cursorPath, "utf8").then(JSON.parse).catch(error => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      const result = await withInbox(credentials, async client => {
        const { uidNext, uidValidity } = client.mailbox;
        const latest = Number(uidNext) - 1;
        if (!Number.isSafeInteger(latest) || latest < 0 || !uidValidity) return null;
        const validity = String(uidValidity);
        if (!cursor || cursor.validity !== validity) return { validity, lastUid: latest, messages: [] };
        if (latest <= cursor.lastUid) return null;

        const lastUid = Math.min(latest, cursor.lastUid + 100);
        const messages = await client.fetchAll(`${cursor.lastUid + 1}:${lastUid}`, {
          uid: true, envelope: true,
        }, { uid: true });
        return { validity, lastUid, messages };
      });
      if (!result) return;

      for (const { uid, envelope } of result.messages.sort((a, b) => a.uid - b.uid)) {
        const sender = envelope?.from?.[0];
        const email = sender?.address?.trim().toLowerCase() || "";
        if (!emailPattern.test(email) || email === credentials.email) continue;
        const id = mailId(credentials.email, result.validity, uid);
        await createLead({
          type: "email", autoImported: true, mailId: id, email,
          name: (sender.name || email).slice(0, 200),
          idea: (envelope.subject || "Без темы").slice(0, 500),
        }, { mailId: id });
      }

      const temporary = `${cursorPath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ validity: result.validity, lastUid: result.lastUid }), { mode: 0o600, flag: "wx" });
        await rename(temporary, cursorPath);
      } finally {
        await rm(temporary, { force: true });
      }
    } catch (error) {
      console.error("Yandex Mail lead import failed:", error.code || error.name);
    } finally {
      importing = false;
    }
  }

  setInterval(() => void importNewMail(), 60_000).unref();
  void importNewMail();

  router.get("/", async (_req, res) => {
    try {
      const credentials = await config();
      if (!credentials) return res.json({ connected: false, messages: [] });
      const messages = await readInbox(credentials);
      const leads = await listLeads();
      const saved = new Map(leads.filter(lead => lead.mailId).map(lead => [lead.mailId, { id: lead.id, status: lead.status }]));
      return res.json({ connected: true, email: credentials.email, messages: messages.map(message => ({
        ...message, lead: saved.get(message.id),
      })) });
    } catch (error) {
      return res.status(502).json({ error: error.authenticationFailed
        ? "Яндекс отклонил вход. Проверьте адрес ящика, пароль приложения и доступ по IMAP."
        : "Яндекс Почта не ответила. Попробуйте обновить входящие." });
    }
  });

  router.put("/connection", async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password.trim() : "";
    if (!emailPattern.test(email) || email.length > 254 || !password || password.length > 256) {
      return res.status(400).json({ error: "Укажите адрес ящика и пароль приложения Яндекса." });
    }
    const credentials = { email, password };
    try {
      await readInbox(credentials);
    } catch (error) {
      return res.status(502).json({ error: error.authenticationFailed
        ? "Яндекс отклонил вход. Проверьте пароль приложения и разрешение IMAP."
        : "Не удалось подключиться к Яндекс Почте. Проверьте, включён ли IMAP." });
    }
    const temporary = `${configPath}.${randomUUID()}.tmp`;
    try {
      await mkdir(dataDir, { recursive: true });
      await writeFile(temporary, JSON.stringify(credentials), { mode: 0o600, flag: "wx" });
      await rename(temporary, configPath);
      void importNewMail();
      return res.sendStatus(204);
    } catch {
      return res.status(500).json({ error: "Не удалось сохранить подключение." });
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  });

  router.post("/lead", async (req, res) => {
    const { mailId, status } = req.body ?? {};
    const field = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
    const email = field(req.body?.email, 254);
    if (typeof mailId !== "string" || !/^[a-f0-9]{64}$/.test(mailId) || !statuses.has(status) || !emailPattern.test(email)) {
      return res.status(400).json({ error: "Проверьте письмо, адрес отправителя и статус." });
    }
    try {
      const lead = await createLead({
        type: "email", mailId, email,
        name: field(req.body.name, 200) || email,
        idea: field(req.body.subject, 500),
      }, { initialStatus: status, mailId });
      return res.json(lead);
    } catch {
      return res.status(500).json({ error: "Не удалось сохранить заявку." });
    }
  });

  router.post("/order", async (req, res) => {
    const { mailId, orderId } = req.body ?? {};
    if (typeof mailId !== "string" || !/^[a-f0-9]{64}$/.test(mailId) ||
        (orderId !== undefined && (typeof orderId !== "string" || !orderId || orderId.length > 200))) {
      return res.status(400).json({ error: "Выберите письмо и заказ." });
    }
    try {
      const credentials = await config();
      if (!credentials) return res.status(409).json({ error: "Подключите Яндекс Почту." });
      const message = await readInbox(credentials, mailId);
      if (!message) return res.status(404).json({ error: "Письмо не найдено. Обновите входящие." });
      if (message.tooLarge) return res.status(413).json({ error: "Для прикрепления размер письма должен быть не больше 10 МБ." });
      if (orderId && !await resolveProjectOrder(orderId)) return res.status(404).json({ error: "Заказ не найден." });
      const order = await saveOrderMail(message, orderId);
      if (!order) return res.status(404).json({ error: "Заказ не найден." });
      return res.json(order);
    } catch {
      return res.status(502).json({ error: "Не удалось прикрепить письмо к заказу." });
    }
  });

  router.get("/order/:orderId/:mailId", async (req, res, next) => {
    try {
      const message = await getOrderMail(req.params.orderId, req.params.mailId);
      if (!message) return res.sendStatus(404);
      res.set("X-Content-Type-Options", "nosniff");
      return res.attachment("letter.eml").type("message/rfc822").send(Buffer.from(message.source, "base64"));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
