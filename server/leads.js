import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEADS_FILE = path.join(__dirname, "data", "leads.json");
const CRM_FILE = path.join(__dirname, "..", "crm", "data", "crm.json");

let writeQueue = Promise.resolve();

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

function withWriteLock(fn) {
  writeQueue = writeQueue.then(fn, fn);
  return writeQueue;
}

export async function listLeads() {
  return enrichLeads(await readLeads());
}

export async function createLead(data, { initialStatus = "Новая", mailId } = {}) {
  return withWriteLock(async () => {
    const leads = await readLeads();
    if (mailId) {
      const existing = leads.find(lead => lead.mailId === mailId);
      if (existing) return existing;
    }
    const id = randomUUID();
    const lead = { ...data, id, crmNumber: crmNumber(id), createdAt: new Date().toISOString(), read: initialStatus !== "Новая", status: initialStatus, isSpam: false };
    leads.push(lead);
    await writeFile(LEADS_FILE, JSON.stringify(leads, null, 2), "utf-8");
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
    await writeFile(LEADS_FILE, JSON.stringify(leads, null, 2), "utf-8");
    return leads[idx];
  });
}

export async function markAllLeadsRead() {
  return withWriteLock(async () => {
    const leads = await readLeads();
    const next = leads.map((l) => (l.read ? l : { ...l, read: true }));
    await writeFile(LEADS_FILE, JSON.stringify(next, null, 2), "utf-8");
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
    await writeFile(LEADS_FILE, JSON.stringify(leads, null, 2), "utf-8");
    return "deleted";
  });
}

export async function deleteLead(id) {
  return withWriteLock(async () => {
    const leads = await readLeads();
    const next = leads.filter((l) => l.id !== id);
    await writeFile(LEADS_FILE, JSON.stringify(next, null, 2), "utf-8");
    return next.length !== leads.length;
  });
}
