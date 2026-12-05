import express from "express";
import path from "node:path";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { requireAdmin } from "./auth.js";

const statuses = new Set(["write", "pause", "clarify", "done"]);
const channels = new Set(["mail", "telegram", "vk", "phone", "other"]);
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maxEntries = 3000;
const fields = { title: 200, contact: 260, instruction: 2500, source: 200, sourceUrl: 1000, dueDate: 10, status: 30, channel: 30 };

class InputError extends Error {}

function sanitize(input, base = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("Некорректная запись.");
  const clean = {};
  for (const [field, limit] of Object.entries(fields)) {
    const value = Object.hasOwn(input, field) ? input[field] : base[field] ?? "";
    if (typeof value !== "string" || value.trim().length > limit) throw new InputError("Проверьте длину и формат полей.");
    clean[field] = value.trim();
  }
  if (!clean.title) throw new InputError("Укажите клиента или проект.");
  if (!statuses.has(clean.status)) throw new InputError("Выберите статус.");
  if (!channels.has(clean.channel)) throw new InputError("Выберите канал.");
  if (clean.dueDate) {
    const ts = Date.parse(clean.dueDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean.dueDate) || !Number.isFinite(ts)
      || new Date(ts).toISOString().slice(0, 10) !== clean.dueDate) throw new InputError("Укажите корректную дату.");
  }
  if (clean.sourceUrl) {
    try {
      const url = new URL(clean.sourceUrl);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error();
      clean.sourceUrl = url.href;
    } catch { throw new InputError("Ссылка на источник должна начинаться с https://."); }
  }
  return clean;
}

export function createAdminManagerRouter(dataDir) {
  const router = express.Router();
  const file = path.join(dataDir, "admin-manager.json");
  let queue = Promise.resolve();
  router.use(requireAdmin, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  async function load() {
    try {
      const rows = JSON.parse(await readFile(file, "utf8"));
      if (!Array.isArray(rows)) throw new Error("Invalid manager data format");
      return rows;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  function mutate(change) {
    const task = queue.then(async () => {
      const rows = await load();
      const result = change(rows);
      if (result === null) return null;
      await mkdir(dataDir, { recursive: true });
      const tmp = file + "." + randomUUID() + ".tmp";
      try {
        await writeFile(tmp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
        await rename(tmp, file);
      } finally { await rm(tmp, { force: true }); }
      return result;
    });
    queue = task.catch(() => {});
    return task;
  }

  const wrap = fn => async (req, res) => {
    try { return await fn(req, res); }
    catch (error) {
      if (error instanceof InputError) return res.status(400).json({ error: error.message });
      console.error("Manager queue file operation failed:", error.code || error.name);
      return res.status(500).json({ error: "Не удалось открыть или сохранить очередь. Попробуйте ещё раз." });
    }
  };

  router.get("/", wrap(async (_req, res) => res.json(await load())));
  router.post("/", wrap(async (req, res) => {
    const input = sanitize(req.body, { status: "write", channel: "other" });
    const row = await mutate(rows => {
      if (rows.length >= maxEntries) throw new InputError("Лимит очереди достигнут. Удалите ненужные записи.");
      const at = new Date().toISOString();
      const next = { ...input, id: randomUUID(), createdAt: at, updatedAt: at };
      rows.push(next);
      return next;
    });
    return res.status(201).json(row);
  }));

  router.patch("/:id", wrap(async (req, res) => {
    if (!idPattern.test(req.params.id)) return res.status(404).json({ error: "Запись не найдена." });
    const row = await mutate(rows => {
      const index = rows.findIndex(item => item.id === req.params.id);
      if (index < 0) return null;
      rows[index] = { ...rows[index], ...sanitize(req.body, rows[index]), updatedAt: new Date().toISOString() };
      return rows[index];
    });
    return row ? res.json(row) : res.status(404).json({ error: "Запись не найдена." });
  }));

  router.delete("/:id", wrap(async (req, res) => {
    if (!idPattern.test(req.params.id)) return res.status(404).json({ error: "Запись не найдена." });
    const removed = await mutate(rows => {
      const index = rows.findIndex(item => item.id === req.params.id);
      if (index < 0) return null;
      rows.splice(index, 1);
      return true;
    });
    return removed ? res.status(204).end() : res.status(404).json({ error: "Запись не найдена." });
  }));
  return router;
}
