import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getProduct } from "./products.js";
import { getPayment } from "./yookassa.js";
import { crmOrders, syncCrmProject, crmConnectionInfo } from "./crmProjectSync.js";
import { isCommercialOrderStage } from "./crmOrderStages.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ORDERS_FILE = path.join(__dirname, "data", "orders.json");
const CRM_FILE = path.join(__dirname, "..", "crm", "data", "crm.json");
const CRM_V2_INTERNAL_URL = process.env.CRM_V2_INTERNAL_URL || "http://127.0.0.1:3020";

let writeQueue = Promise.resolve();

async function readOrders() {
  if (!existsSync(ORDERS_FILE)) return [];
  const raw = await readFile(ORDERS_FILE, "utf-8");
  return raw.trim() ? JSON.parse(raw) : [];
}

async function readCrmStages() {
  try {
    if (!existsSync(CRM_FILE)) return {};
    const raw = await readFile(CRM_FILE, "utf-8");
    const data = raw.trim() ? JSON.parse(raw) : {};
    return data.webOrderStages && typeof data.webOrderStages === "object" ? data.webOrderStages : {};
  } catch {
    return {};
  }
}

function crmNumber(id) {
  return `S-${String(id || "").replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

function normalizeFulfillmentStatus(value) {
  return value === "Отправлен" ? "Отправлен клиенту" : (value || "Новый");
}

function fallbackCrmStatus(order) {
  const status = normalizeFulfillmentStatus(order?.fulfillmentStatus);
  if (status === "Выполнен") return "Завершено";
  if (status === "Отменён") return "Отказ";
  if (status === "Отправлен клиенту") return "Отправлен клиенту";
  if (status === "Собран") return "Готово";
  if (status === "В работе") return "В производстве";
  return "Новый запрос";
}

async function enrichOrders(orders, stages) {
  return orders.map(({ mailAttachments, ...order }) => ({
    ...order,
    ...(mailAttachments && { mailAttachments: mailAttachments.map(({ source, ...metadata }) => metadata) }),
    fulfillmentStatus: normalizeFulfillmentStatus(order.fulfillmentStatus),
    crmNumber: order.crmNumber || crmNumber(order.id),
    crmStatus: isCommercialOrderStage(stages[order.id])
      ? stages[order.id]
      : order.crmSyncState === "local" ? fallbackCrmStatus(order) : stages[order.id] || order.crmStatus || fallbackCrmStatus(order),
    crmId: order.crmDealId || order.crmId || `web:${order.id}`,
  }));
}

async function syncOrderToCrmV2(order) {
  if (order.projectId || order.source === "crm" || order.source === "project") return;
  try {
    const { adminComments, mailAttachments, ...crmOrder } = order;
    const response = await fetch(`${CRM_V2_INTERNAL_URL}/api/integrations/store-orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(crmOrder),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("CRM v2 order sync failed:", response.status, detail.slice(0, 200));
    }
  } catch (error) {
    console.error("CRM v2 order sync unavailable:", error?.message || error);
  }
}

function withWriteLock(fn) {
  writeQueue = writeQueue.then(fn, fn);
  return writeQueue;
}

async function saveOrders(orders) {
  await mkdir(path.dirname(ORDERS_FILE), { recursive: true });
  const temporary = `${ORDERS_FILE}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(orders, null, 2), { mode: 0o600 });
    await rename(temporary, ORDERS_FILE);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function ensureProjectOrder(project) {
  return withWriteLock(async () => {
    const orders = await readOrders();
    const existing = orders.find((order) => order.id === project.generatedOrderId);
    if (existing) return existing;
    const contact = project.contacts?.[0];
    const value = (project.price ?? 0) / 100;
    const order = {
      id: project.generatedOrderId,
      projectId: project.id,
      source: "project",
      projectName: project.name,
      customerId: project.customerId,
      crmContactId: project.crmContactId,
      createdAt: project.createdAt || new Date().toISOString(),
      customer: project.customer ? { ...project.customer } : { name: contact?.name || project.name, contactHandle: contact?.details || "" },
      items: [{ name: project.name, qty: 1, price: value }],
      amount: value,
      subtotal: value,
      discount: 0,
      status: "pending_payment",
      fulfillmentStatus: "Новый",
      crmNumber: crmNumber(project.generatedOrderId),
    };
    orders.push(order);
    await saveOrders(orders);
    void syncOrderToCrmV2(order);
    return order;
  });
}

function hasCompleteDeliveryAddress(customer) {
  if (!customer?.delivery || String(customer.delivery).startsWith("Самовывоз")) return true;
  const address = String(customer.address || "").trim();
  const parts = address.split(/[\s,]+/).filter(Boolean);
  return address.length >= 8 && parts.length >= 2 && /\d/.test(address);
}

function hasValidPhone(customer) {
  const digits = String(customer?.phone || "").replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

function hasValidEmail(customer) {
  const email = String(customer?.email || "").trim();
  return !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function canonicalizeItems(items) {
  if (!Array.isArray(items) || items.length === 0) throw new Error("Корзина пуста");
  if (items.length > 30) throw new Error("Слишком много позиций в одном заказе");

  const canonical = [];
  for (const item of items) {
    const id = Number(item?.id);
    const qty = Number(item?.qty);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new Error("Проверьте количество товаров в корзине");
    }
    const product = await getProduct(id);
    if (!product) throw new Error("Один из товаров больше недоступен. Обновите корзину и попробуйте снова");
    const currentPrice = Number(product.price);
    const submittedPrice = Number(item?.price);
    if (!Number.isFinite(currentPrice) || currentPrice < 0 || submittedPrice !== currentPrice) {
      throw new Error(`Цена товара «${product.name}» изменилась. Обновите страницу перед оплатой`);
    }
    canonical.push({ id: product.id, name: product.name, price: currentPrice, qty });
  }
  return canonical;
}

async function verifyPaidTransition(order, patch) {
  if (patch?.status !== "paid" || order?.status === "paid") return null;
  if (!order?.paymentId) throw new Error("Нельзя подтвердить оплату без paymentId");

  const payment = await getPayment(order.paymentId);
  const paymentAmount = Number(payment?.amount?.value);
  const amountMatches = Number.isFinite(paymentAmount) && Math.abs(paymentAmount - Number(order.amount)) < 0.01;
  const metadataMatches = String(payment?.metadata?.orderId || "") === String(order.id);
  const currencyMatches = payment?.amount?.currency === "RUB";

  if (payment?.status !== "succeeded" || !amountMatches || !metadataMatches || !currencyMatches) {
    throw new Error("ЮKassa не подтвердила оплату этого заказа");
  }
  return payment;
}

export async function listOrders() {
  let projects;
  try {
    projects = JSON.parse(await readFile(path.join(__dirname, "data", "projects.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    projects = [];
  }
  for (const project of projects) {
    if (project.generatedOrderId) await ensureProjectOrder(project);
  }
  const orders = (await listOrderOptions()).orders;
  return orders.map((order) => {
    const project = projects.find((item) => item.orderId === order.id || (order.crmDealId && item.crmDealId === order.crmDealId));
    return project ? { ...order, projectId: project.id, projectName: project.name } : order;
  });
}

export async function listOrderOptions() {
  const [stored, stages] = await Promise.all([readOrders(), readCrmStages()]);
  const local = await enrichOrders(stored, stages);
  try {
    if (!(await crmConnectionInfo()).enabled) return { orders: local, crmAvailable: false, crmEnabled: false };
    const remote = await crmOrders();
    const orders = local.map((order) => {
      const match = remote.find((item) => item.id === order.id || item.crmDealId === order.crmDealId);
      return match ? { ...order, crmDealId: match.crmDealId, crmContactId: match.crmContactId, customerId: match.customerId || order.customerId, crmId: match.crmId, crmStatus: isCommercialOrderStage(stages[order.id]) ? stages[order.id] : match.crmStatus } : order;
    });
    for (const order of remote) {
      if (orders.some((item) => item.id === order.id || item.crmDealId === order.crmDealId)) continue;
      orders.push(isCommercialOrderStage(stages[order.id]) ? { ...order, crmStatus: stages[order.id] } : order);
    }
    return { orders, crmAvailable: true };
  } catch (error) {
    return { orders: local, crmAvailable: false, warning: `${error.message || "Не удалось загрузить сделки основной CRM."} Доступны сохранённые заказы сайта.` };
  }
}

export async function getOrder(id) {
  return (await readOrders()).find((order) => order.id === id) || null;
}

export async function resolveProjectOrder(id) {
  const orders = await readOrders();
  const existing = orders.find((o) => o.id === id);
  if (existing) return existing;
  const remote = (await crmOrders()).find((order) => order.id === id);
  if (!remote) return null;
  return withWriteLock(async () => {
    const latest = await readOrders();
    const found = latest.find((order) => order.id === id);
    if (found) return found;
    latest.push(remote); await saveOrders(latest); return remote;
  });
}

export async function findOrderByCode(code) {
  const orders = await readOrders();
  const lower = code.toLowerCase();
  return orders.find((o) => !["crm", "project"].includes(o.source) && o.id.toLowerCase().startsWith(lower)) || null;
}

export async function createOrder(order) {
  if (!hasCompleteDeliveryAddress(order?.customer)) throw new Error("Укажите полный адрес доставки: город, улицу и номер дома");
  if (!hasValidPhone(order?.customer)) throw new Error("Проверьте номер телефона");
  if (!hasValidEmail(order?.customer)) throw new Error("Проверьте адрес электронной почты");

  const items = await canonicalizeItems(order?.items);
  const canonicalSubtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const submittedSubtotal = Number(order?.subtotal);
  const discount = Number(order?.discount || 0);
  const amount = Number(order?.amount);

  if (!Number.isFinite(submittedSubtotal) || submittedSubtotal !== canonicalSubtotal) throw new Error("Состав корзины изменился. Обновите страницу перед оплатой");
  if (!Number.isFinite(discount) || discount < 0 || discount > canonicalSubtotal) throw new Error("Некорректная скидка в заказе");
  if (!Number.isFinite(amount) || amount !== canonicalSubtotal - discount || amount < 0) throw new Error("Итоговая сумма заказа изменилась. Обновите страницу перед оплатой");

  return withWriteLock(async () => {
    const orders = await readOrders();
    const linkedOrder = {
      ...order,
      items,
      subtotal: canonicalSubtotal,
      amount,
      discount,
      fulfillmentStatus: normalizeFulfillmentStatus(order.fulfillmentStatus),
      crmNumber: order.crmNumber || crmNumber(order.id),
    };
    orders.push(linkedOrder);
    await saveOrders(orders);
    return linkedOrder;
  });
}

export async function updateOrder(id, patch, adminComment) {
  return withWriteLock(async () => {
    const orders = await readOrders();
    const idx = orders.findIndex((o) => o.id === id);
    if (idx === -1) return null;

    const previousFulfillment = normalizeFulfillmentStatus(orders[idx].fulfillmentStatus);
    const verifiedPayment = await verifyPaidTransition(orders[idx], patch);
    const normalizedPatch = { ...patch };
    if (adminComment) {
      const comments = Array.isArray(orders[idx].adminComments) ? orders[idx].adminComments : [];
      if (comments.some(comment => comment.id === adminComment.id)) return orders[idx];
      normalizedPatch.adminComments = [...comments, {
        id: adminComment.id,
        text: adminComment.text.trim(),
        createdAt: new Date().toISOString(),
      }];
    }
    if (normalizedPatch.fulfillmentStatus !== undefined) {
      normalizedPatch.fulfillmentStatus = normalizeFulfillmentStatus(normalizedPatch.fulfillmentStatus);
      if (orders[idx].source === "project" || orders[idx].source === "crm") {
        normalizedPatch.adminClosed = normalizedPatch.fulfillmentStatus === "Выполнен";
      }
    }
    if (normalizedPatch.status === "paid" && orders[idx].status !== "paid" && !normalizedPatch.paidAt) {
      normalizedPatch.paidAt =
        verifiedPayment?.captured_at || verifiedPayment?.created_at || new Date().toISOString();
    }

    const nextFulfillment = normalizeFulfillmentStatus(
      normalizedPatch.fulfillmentStatus ?? orders[idx].fulfillmentStatus
    );
    const statusChanged = nextFulfillment !== previousFulfillment;
    if (statusChanged && nextFulfillment === "Отправлен клиенту" && !orders[idx].shippedAt && !normalizedPatch.shippedAt) {
      normalizedPatch.shippedAt = new Date().toISOString();
    }
    if (statusChanged && nextFulfillment === "Выполнен") {
      const completedAt = new Date().toISOString();
      if (!orders[idx].shippedAt && !normalizedPatch.shippedAt) normalizedPatch.shippedAt = completedAt;
      if (!orders[idx].deliveredAt && !normalizedPatch.deliveredAt) normalizedPatch.deliveredAt = completedAt;
    }

    orders[idx] = {
      ...orders[idx],
      ...normalizedPatch,
      fulfillmentStatus: nextFulfillment,
      crmNumber: orders[idx].crmNumber || crmNumber(id),
    };
    await saveOrders(orders);

    const shouldSync = orders[idx].status === "paid" || orders[idx].status === "canceled" || normalizedPatch.fulfillmentStatus !== undefined;
    if (shouldSync && Object.keys(patch).length) void syncOrderToCrmV2(orders[idx]);
    return orders[idx];
  });
}

export async function syncProjectOrder(project, options = {}) {
  if (!project.orderId) return;
  if (project.generatedOrderId === project.orderId) await ensureProjectOrder(project);
  const order = await resolveProjectOrder(project.orderId);
  if (!order) throw new Error("Привязанный заказ не найден.");
  const remote = await syncCrmProject(project, order, options);
  return withWriteLock(async () => {
    const orders = await readOrders();
    const item = orders.find((entry) => entry.id === project.orderId);
    if (!item) return;
    for (const previous of orders) {
      if (previous.id !== project.orderId && previous.projectId === project.id) {
        delete previous.projectId; delete previous.projectName;
      }
    }
    item.projectId = project.id;
    item.projectName = project.name;
    item.crmSyncState = project.crmSync?.state;
    item.receivedAmount = (project.payments || []).reduce((total, row) => total + row.amount, 0) / 100;
    item.projectExpenses = (project.expenses || []).reduce((total, row) => total + row.amount, 0) / 100;
    if (remote) {
      item.crmDealId = remote.dealId; item.crmId = remote.dealId; item.crmStatus = remote.stageName;
    }
    if (item.source === "project" || item.source === "crm") {
      item.amount = (project.price || 0) / 100;
      item.subtotal = item.amount; item.discount = 0;
      item.items = [{ name: project.name, qty: 1, price: item.amount }];
      item.customerId = project.customerId || item.customerId;
      item.crmContactId = project.crmContactId || item.crmContactId;
      item.customer = project.customer ? { ...project.customer } : { ...item.customer, name: project.contacts?.[0]?.name || item.customer?.name || project.name,
        contactHandle: project.contacts?.map((entry) => [entry.name, entry.details].filter(Boolean).join(" · ")).join("; ") || "" };
      const stages = { "in-progress": "В работе", done: "Выполнен", canceled: "Отменён", planned: "Новый" };
      const remoteStages = { "В производстве": "В работе", "Готово": "Собран", "Доставка": "Отправлен клиенту", "Завершено": "Выполнен", "Отказ": "Отменён" };
      if (!item.adminClosed) item.fulfillmentStatus = remoteStages[remote?.stageName] || (project.shipmentDate && !["done", "canceled"].includes(project.status)
        ? "Отправлен клиенту" : stages[project.status] || item.fulfillmentStatus);
      item.trackingCode = project.waybill || "";
    }
    await saveOrders(orders);
  });
}

export async function saveOrderMail(message, orderId) {
  return withWriteLock(async () => {
    const orders = await readOrders();
    let order = orderId
      ? orders.find(item => item.id === orderId)
      : orders.find(item => item.source === "email" && item.originMailId === message.id);
    if (!order && orderId) return null;
    if (!order) {
      order = {
        id: randomUUID(), source: "email", originMailId: message.id, createdAt: new Date().toISOString(),
        customer: { name: message.name || message.email, email: message.email },
        items: [{ name: message.subject, qty: 1, price: 0 }],
        amount: 0, subtotal: 0, discount: 0,
        status: "pending_payment", fulfillmentStatus: "Новый",
      };
      orders.unshift(order);
    }
    const { source, ...metadata } = message;
    if (!(order.mailAttachments || []).some(item => item.id === message.id)) {
      order.mailAttachments = [...(order.mailAttachments || []), { ...metadata, source }];
      await saveOrders(orders);
    }
    return { id: order.id };
  });
}

export async function getOrderMail(orderId, mailId) {
  const orders = await readOrders();
  return orders.find(order => order.id === orderId)?.mailAttachments?.find(item => item.id === mailId);
}
