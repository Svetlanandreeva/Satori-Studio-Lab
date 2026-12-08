import express from "express";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { requireAdmin } from "./auth.js";
import { crmRequest } from "./crmProjectSync.js";
import { listLeads, updateLead } from "./leads.js";
import { listOrders } from "./orders.js";
import { customerSalesCycle } from "./customerSalesCycle.js";
import { customerCorrespondence } from "./customerCorrespondence.js";

const field = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const forecastStates = ["approved", "pending", "paused"];

function customerContactRows(input) {
  if (!Array.isArray(input) || input.length > 20) return null;
  const rows = input.map(row => ({ name: field(row?.name, 200), role: field(row?.role, 120), email: field(row?.email, 254).toLowerCase(), phone: field(row?.phone, 100) }));
  if (rows.some(row => row.email && !validEmail(row.email))) return null;
  const filled = rows.filter(row => row.name || row.email || row.phone);
  const emails = filled.map(row => row.email).filter(Boolean);
  return new Set(emails).size === emails.length ? filled : null;
}

function eventFields(input) {
  const date = field(input?.date, 10), subject = field(input?.subject, 250), body = field(input?.body, 4000), link = field(input?.link, 750);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date || !subject || !body) return null;
  if (link) {
    try {const url = new URL(link); if (!["https://mail.yandex.ru", "https://web.telegram.org", "https://t.me"].includes(url.origin) || url.username || url.password) return null;}
    catch {return null;}
  }
  return { date, subject, body, link };
}

export function createAdminCustomersRouter(dataDir) {
  const router = express.Router();
  const filename = path.join(dataDir, "admin-customers.json");
  let queue = Promise.resolve();
  router.use(requireAdmin, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  async function read() {
    try { return JSON.parse(await readFile(filename, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return []; throw error; }
  }

  function update(change) {
    const task = queue.then(async () => {
      const customers = await read();
      const result = change(customers);
      if (result.error) return result;
      await mkdir(dataDir, { recursive: true });
      const temporary = filename + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temporary, JSON.stringify(customers), { flag: "wx", mode: 0o600 });
        await rename(temporary, filename);
      } finally { await rm(temporary, { force: true }); }
      return result;
    });
    queue = task.catch(() => {});
    return task;
  }

  const route = handler => async (req, res, next) => {
    try { await handler(req, res); } catch (error) { next(error); }
  };

  router.get("/", route(async (_req, res) => {
    const customers = await read();
    const forecasts = await readFile(path.join(dataDir, "..", "..", "crm", "data", "crm.json"), "utf8")
      .then(raw => JSON.parse(raw).forecasts || {}).catch(() => null);
    res.json(customers.map(customer => ({
      ...customer,
      forecasts: forecasts ? [
        ...customer.orders.map(order => "web:" + order.id),
        ...(customer.leadIds || []).map(id => "lead:" + id),
      ].filter((id, index, ids) => ids.indexOf(id) === index).flatMap(id => {
        const f = forecasts[id];
        return f && forecastStates.includes(f.status) && Number.isSafeInteger(f.low) && Number.isSafeInteger(f.high)
          ? [{ id, status: f.status, low: f.low, high: f.high }] : [];
      }) : null,
    })));
  }));
  router.get("/sales-cycle", route(async (_req, res) => {
    const readJSON = async (file, fallback) => {
      try { return JSON.parse(await readFile(file, "utf8")); }
      catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
    };
    const [customers, orders, leads, projects, crm] = await Promise.all([
      read(), readJSON(path.join(dataDir, "orders.json"), []), readJSON(path.join(dataDir, "leads.json"), []),
      readJSON(path.join(dataDir, "projects.json"), []),
      readJSON(path.join(dataDir, "..", "..", "crm", "data", "crm.json"), {}),
    ]);
    res.json(customerSalesCycle({ customers, orders, leads, projects, stages: crm.webOrderStages, leadStages: crm.leadStages }));
  }));
  router.get("/:id/correspondence", route(async (req, res) => {
    const customer = (await read()).find(item => item.id === req.params.id);
    if (!customer) return res.status(404).json({ error: "Клиент не найден." });
    try {
      res.json(await customerCorrespondence(dataDir, [customer.email, ...(customer.contacts || []).map(row => row.email)]));
    } catch (error) {
      console.error("Customer mail history unavailable:", error.code || error.name);
      res.status(502).json({ error: "Почта не ответила. Записанные события остались доступны." });
    }
  }));
  router.get("/telegram", async (_req, res) => {
    try {
      const data = await crmRequest("/api/messages/telegram");
      res.json((data.threads || []).filter(thread => thread.contactId).map(thread => ({
        id: thread.contactId, name: thread.remoteName, handle: thread.remoteHandle,
      })));
    } catch (error) { res.status(502).json({ error: error.message }); }
  });

  router.post("/", route(async (req, res) => {
    const name = field(req.body?.name, 200);
    if (!name) return res.status(400).json({ error: "Укажите имя клиента." });
    const customer = await update(customers => {
      const customer = { id: randomUUID(), name, email: "", phone: "", notes: [], orders: [], crmContactId: "" };
      customers.push(customer);
      return customer;
    });
    res.status(201).json(customer);
  }));

  router.post("/from-lead/:id", route(async (req, res) => {
    const lead = (await listLeads()).find(item => item.id === req.params.id);
    if (!lead || lead.isSpam) return res.status(404).json({ error: "Заявка не найдена среди активных." });
    const email = field(lead.email, 254);
    const phone = field(lead.phone, 100);
    const customer = await update(customers => {
      let target = customers.find(item => item.id === lead.convertedCustomerId || item.leadIds?.includes(lead.id));
      if (!target && email) {
        const matches = customers.filter(item => [item.email, ...(item.contacts || []).map(row => row.email)].some(value => value?.toLowerCase() === email.toLowerCase()));
        if (matches.length === 1) target = matches[0];
      }
      if (!target) {
        target = { id: randomUUID(), name: field(lead.company || lead.name || email || phone, 200) || "Клиент из заявки",
          email, phone, notes: [], orders: [], crmContactId: "" };
        customers.push(target);
      }
      target.leadIds ||= [];
      if (!target.leadIds.includes(lead.id)) {
        target.leadIds.push(lead.id);
        target.email ||= email;
        target.phone ||= phone;
        const summary = [
          "Заявка " + (lead.crmNumber || lead.id) + " · " + lead.status,
          ...[lead.name, lead.company, lead.contact, lead.inquiryType, lead.volume, lead.budget, lead.idea, lead.comment].filter(Boolean),
        ].join("\n");
        target.notes.push({ id: randomUUID(), text: summary, date: lead.createdAt || new Date().toISOString() });
        for (const comment of lead.adminComments || []) {
          target.notes.push({ id: randomUUID(), text: comment.text, date: comment.createdAt });
        }
      }
      return target;
    });
    const saved = await updateLead(lead.id, { convertedCustomerId: customer.id, read: true });
    if (!saved) return res.status(409).json({ error: "Заявка больше недоступна." });
    res.json({ customerId: customer.id });
  }));

  router.get("/:id/history", route(async (req, res) => {
    const customer = (await read()).find(item => item.id === req.params.id);
    if (!customer) return res.status(404).json({ error: "Клиент не найден." });
    if (!customer.crmContactId) return res.json([]);
    try {
      const data = await crmRequest("/api/contacts/" + encodeURIComponent(customer.crmContactId) + "/timeline");
      res.json(data.history || []);
    } catch (error) { res.status(502).json({ error: error.message }); }
  }));

  router.patch("/:id", route(async (req, res) => {
    const { action } = req.body ?? {};
    const value = field(req.body?.value, action === "note" ? 4000 : 254);
    const contacts = action === "profile" && req.body.contacts !== undefined ? customerContactRows(req.body.contacts) : undefined;
    const event = action === "event" ? eventFields(req.body.event) : undefined;
    if (!["profile", "note", "order", "telegram", "event"].includes(action)
      || (["note", "order", "telegram"].includes(action) && !value)
      || (action === "profile" && contacts === null) || (action === "event" && !event)) {
      return res.status(400).json({ error: "Проверьте данные клиента." });
    }
    if (action === "order" && !(await listOrders()).some(order => order.id === value)) {
      return res.status(404).json({ error: "Заказ не найден." });
    }
    if (action === "telegram") {
      try { await crmRequest("/api/contacts/" + encodeURIComponent(value) + "/timeline"); }
      catch (error) { return res.status(502).json({ error: error.message }); }
    }
    const result = await update(customers => {
      const customer = customers.find(item => item.id === req.params.id);
      if (!customer) return { error: "Клиент не найден.", status: 404 };
      if (action === "profile") {
        const name = field(req.body.name, 200);
        if (!name) return { error: "Укажите имя клиента.", status: 400 };
        const email = field(req.body.email, 254).toLowerCase();
        if (email && !validEmail(email)) return { error: "Проверьте основную почту.", status: 400 };
        Object.assign(customer, { name, email, phone: field(req.body.phone, 100), ...(contacts !== undefined ? { contacts } : {}) });
      } else if (action === "note") {
        customer.notes.push({ id: randomUUID(), text: value, date: new Date().toISOString() });
      } else if (action === "event") {
        customer.events ||= [];
        const eventId = field(req.body.event?.id, 100);
        if (eventId) {
          const index = customer.events.findIndex(row => row.id === eventId);
          if (index < 0) return { error: "Событие не найдено.", status: 404 };
          customer.events[index] = { id: eventId, ...event };
        } else if (!customer.events.some(row => row.date === event.date && row.subject === event.subject && row.body === event.body)) {
          customer.events.push({ id: randomUUID(), ...event });
        }
      } else if (action === "order") {
        if (customers.some(item => item.id !== customer.id && item.orders.some(link => link.id === value))) {
          return { error: "Этот заказ уже привязан к другому клиенту.", status: 409 };
        }
        if (!customer.orders.some(link => link.id === value)) customer.orders.push({ id: value, date: new Date().toISOString() });
      } else {
        if (customers.some(item => item.id !== customer.id && item.crmContactId === value)) {
          return { error: "Этот диалог уже связан с другим клиентом.", status: 409 };
        }
        customer.crmContactId = value;
      }
      return customer;
    });
    res.status(result.status || 200).json(result);
  }));
  return router;
}
