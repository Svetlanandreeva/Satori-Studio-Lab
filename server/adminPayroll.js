import express from "express";
import path from "node:path";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { requireAdmin } from "./auth.js";

function parsePayment(input) {
  const recipient = typeof input?.recipient === "string" ? input.recipient.trim().replace(/\s+/g, " ") : "";
  const purpose = typeof input?.purpose === "string" ? input.purpose.trim() : "";
  const date = input?.date, amount = input?.amount;
  if (!recipient || recipient.length > 120 || purpose.length > 280 ||
      !Number.isSafeInteger(amount) || amount < 1 || amount > 100_000_000_00 ||
      typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return null;
  return { recipient, date, amount, purpose };
}

// Older project drafts store payroll advances as marked expenses, not ledger rows.
export function actualProjectPayments(projects) {
  return projects.flatMap(project => (project.expenses || []).flatMap((expense, index) => {
    if (expense.excludeFromPayroll !== true || !Number.isSafeInteger(expense.amount) || expense.amount <= 0 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(expense.date || "")) return [];
    const marker = /^(.{1,120}?)\s+[—–-]\s+(?:выплаченный аванс по зарплате|выплаченная зарплата|зарплата выплачена)(?:\s|$|[,.(:])/iu.exec(expense.label || "");
    if (!marker) return [];
    return [{
      id: "project:" + project.id + ":" + index,
      recipient: marker[1].trim(), date: expense.date, amount: expense.amount,
      purpose: expense.label, projectId: project.id, projectName: project.name,
    }];
  }));
}

export function createAdminPayrollRouter(dataDir) {
  const router = express.Router();
  const file = path.join(dataDir, "admin-payroll-actual.json");
  let queue = Promise.resolve();
  router.use(requireAdmin, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

  async function load() {
    try {
      const payments = JSON.parse(await readFile(file, "utf8"));
      if (!Array.isArray(payments)) throw new Error("Invalid actual payroll ledger");
      return payments;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  const wrap = handler => async (req, res) => {
    try { await handler(req, res); }
    catch (error) {
      console.error("Payroll ledger file operation failed:", error.code || error.name);
      res.status(500).json({ error: "Не удалось открыть или сохранить выплаты." });
    }
  };

  router.get("/", wrap(async (_req, res) => { res.json(await load()); }));
  router.get("/projects", wrap(async (_req, res) => {
    let projects;
    try { projects = JSON.parse(await readFile(path.join(dataDir, "projects.json"), "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; projects = []; }
    if (!Array.isArray(projects)) throw new Error("Invalid projects file");
    res.json(actualProjectPayments(projects));
  }));
  router.post("/", wrap(async (req, res) => {
    const input = parsePayment(req.body);
    if (!input) return res.status(400).json({ error: "Укажите имя, корректную дату и положительную сумму." });
    const mutation = queue.then(async () => {
      const rows = await load();
      // Same recipient, date, amount, and purpose make a retry harmless.
      const duplicate = rows.find(row => row.date === input.date && row.amount === input.amount &&
        row.recipient.toLocaleLowerCase("ru") === input.recipient.toLocaleLowerCase("ru") &&
        row.purpose.toLocaleLowerCase("ru") === input.purpose.toLocaleLowerCase("ru"));
      if (duplicate) return { payment: duplicate, created: false };
      const payment = { ...input, id: randomUUID(), recordedAt: new Date().toISOString() };
      await mkdir(dataDir, { recursive: true });
      const tmp = file + "." + randomUUID() + ".tmp";
      try {
        await writeFile(tmp, JSON.stringify([...rows, payment]), { mode: 0o600, flag: "wx" });
        await rename(tmp, file);
      } finally { await rm(tmp, { force: true }); }
      return { payment, created: true };
    });
    queue = mutation.catch(() => {});
    const { payment, created } = await mutation;
    res.status(created ? 201 : 200).json(payment);
  }));
  return router;
}
