import express from "express";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { requireAdmin } from "./auth.js";
import { crmRequest } from "./crmProjectSync.js";
import { listLeads, updateLead } from "./leads.js";
import { listOrders } from "./orders.js";

const field = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";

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

  router.get("/", route(async (_req, res) => res.json(await read())));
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
        const matches = customers.filter(item => item.email?.toLowerCase() === email.toLowerCase());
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
    if (!["profile", "note", "order", "telegram"].includes(action) || (action !== "profile" && !value)) {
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
        Object.assign(customer, { name, email: field(req.body.email, 254), phone: field(req.body.phone, 100) });
      } else if (action === "note") {
        customer.notes.push({ id: randomUUID(), text: value, date: new Date().toISOString() });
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
