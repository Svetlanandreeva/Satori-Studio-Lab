import { mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEADS_FILE = path.join(__dirname, "data", "leads.json");
const CRM_FILE = path.join(__dirname, "..", "crm", "data", "crm.json");

async function readLeads() {
  if (!existsSync(LEADS_FILE)) return [];
  const raw = await readFile(LEADS_FILE, "utf-8");
  return raw.trim() ? JSON.parse(raw) : [];
}

async function readCrmStages() {
  try {
    if (!existsSync(CRM_FILE)) return {};
    const raw = await readFile(CRM_FILE, "utf-8");
    const data = raw.trim() ? JSON.parse(raw) : {};
    return data.leadStages && typeof data.leadStages === "object" ? data.leadStages : {};
  } catch {
    return {};
  }
}

function crmNumber(id) {
  return `S-${String(id || "").replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

async function enrichLeads(leads) {
  const stages = await readCrmStages();
  return leads.map((lead) => ({
    ...lead,
    crmNumber: lead.crmNumber || crmNumber(lead.id),
    crmStatus: stages[lead.id] || lead.crmStatus || "Новый запрос",
    status: lead.status || "Новая",
    isSpam: lead.isSpam === true,
    crmId: `lead:${lead.id}`,
  }));
}

const CRM_V2_INTERNAL_URL = process.env.CRM_V2_INTERNAL_URL || "http://127.0.0.1:3020";

// Заявка сразу уходит в CRM (сделка на первом этапе + задача «связаться»).
// Если CRM недоступна — заявка всё равно сохранена в leads.json и дойдёт при следующей сверке.
export async function syncLeadToCrmV2(lead) {
  try {
    const response = await fetch(`${CRM_V2_INTERNAL_URL}/api/integrations/site-leads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(lead),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("CRM v2 lead sync failed:", response.status, detail.slice(0, 200));
    }
  } catch (error) {
    console.error("CRM v2 lead sync unavailable:", error?.message || error);
  }
}

async function saveLeads(leads) {
  const target = await realpath(LEADS_FILE).catch(error => {
    if (error.code === "ENOENT") return LEADS_FILE;
    throw error;
  });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(JSON.stringify(leads, null, 2), "utf-8");
      await file.sync();
    } finally { await file.close(); }
    await rename(temporary, target);
    const directory = await open(path.dirname(target), "r");
    try { await directory.sync(); }
    finally { await directory.close(); }
  } finally { await rm(temporary, { force: true }); }
}

async function withWriteLock(fn) {
  await mkdir(path.dirname(LEADS_FILE), { recursive: true });
  const target = await realpath(LEADS_FILE).catch(error => {
    if (error.code === "ENOENT") return LEADS_FILE;
    throw error;
  });
  // The storefront backend and legacy admin can share this file across processes.
  const lock = spawn("flock", ["-x", "-w", "8", `${target}.lock`, "sh", "-c", "printf ready; cat >/dev/null"]);
  lock.stdin.on("error", () => {});
  try {
    await new Promise((resolve, reject) => {
      lock.once("error", reject);
      lock.once("exit", () => reject(new Error("Не удалось заблокировать хранилище заявок.")));
      lock.stdout.once("data", resolve);
    });
    return await fn();
  } finally {
    lock.stdin.end();
  }
}

export async function listLeads() {
  return enrichLeads(await readLeads());
}

export async function createLead(data, { initialStatus = "Новая", mailId } = {}) {
  return withWriteLock(async () => {
    const leads = await readLeads();
    if (data.type === "email" && data.autoImported) {
      const sender = data.email.trim().toLowerCase();
      const existing = leads.find(lead => typeof lead.email === "string" && lead.email.trim().toLowerCase() === sender);
      if (existing) return existing;
    }
    if (mailId) {
      const existing = leads.find(lead => lead.mailId === mailId);
      if (existing) return existing;
    }
    const id = randomUUID();
    const lead = { ...data, id, crmNumber: crmNumber(id), createdAt: new Date().toISOString(), read: initialStatus !== "Новая", status: initialStatus, isSpam: false };
    leads.push(lead);
    await saveLeads(leads);
    return lead;
  });
}

export async function updateLead(id, patch, adminComment) {
  return withWriteLock(async () => {
    const leads = await readLeads();
    const idx = leads.findIndex((lead) => lead.id === id);
    if (idx === -1) return null;
    if (adminComment) {
      const comments = Array.isArray(leads[idx].adminComments) ? leads[idx].adminComments : [];
      if (comments.some(comment => comment.id === adminComment.id)) return leads[idx];
      patch = { ...patch, adminComments: [...comments, {
        id: adminComment.id,
        text: adminComment.text,
        createdAt: new Date().toISOString(),
      }] };
    }
    leads[idx] = { ...leads[idx], ...patch, crmNumber: leads[idx].crmNumber || crmNumber(id) };
    await saveLeads(leads);
    return leads[idx];
  });
}

export async function markAllLeadsRead() {
  return withWriteLock(async () => {
    const leads = await readLeads();
    const next = leads.map((l) => (l.read ? l : { ...l, read: true }));
    await saveLeads(next);
    return next;
  });
}

// Atomic conditional removal: a lead can be permanently deleted through
// CRM only if it is still in the Spam folder at the moment of writing.
// This prevents a concurrent restore in another admin tab from being lost.
export async function deleteLeadIfSpam(id) {
  return withWriteLock(async () => {
    const leads = await readLeads();
    const index = leads.findIndex((lead) => lead.id === id);
    if (index < 0) return "missing";
    if (leads[index].isSpam !== true) return "not-spam";
    leads.splice(index, 1);
    await saveLeads(leads);
    return "deleted";
  });
}

export async function deleteLead(id) {
  return withWriteLock(async () => {
    const leads = await readLeads();
    const next = leads.filter((l) => l.id !== id);
    await saveLeads(next);
    return next.length !== leads.length;
  });
}
