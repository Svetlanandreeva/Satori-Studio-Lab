const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const base = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(base, file), "utf8");
const stageModule = import("../../server/crmOrderStages.js");

test("Legacy stages keep their positions and fulfillment mappings; commercial stages do not change fulfillment", async () => {
  const { CRM_STAGES, COMMERCIAL_ORDER_STAGES, mapCrmStageToOrder } = await stageModule;
  const legacy = ["Новый запрос", "Расчёт", "Согласовано", "В производстве", "Готово", "Доставка", "Завершено"];
  assert.deepEqual(CRM_STAGES.filter(stage => !COMMERCIAL_ORDER_STAGES.includes(stage)), legacy);
  assert.deepEqual(legacy.map(mapCrmStageToOrder), ["Новый", "В работе", "В работе", "В работе", "Собран", "Отправлен", "Выполнен"]);
  assert.deepEqual(COMMERCIAL_ORDER_STAGES.map(mapCrmStageToOrder), [null, null, null, null]);
  assert.equal(new Set(CRM_STAGES).size, CRM_STAGES.length);
});

test("Pipeline renders all four new columns with their deals", async () => {
  const { CRM_STAGES, COMMERCIAL_ORDER_STAGES } = await stageModule;
  const root = {
    innerHTML: "",
    querySelectorAll: () => [],
    querySelector: () => ({ addEventListener() {} }),
  };
  const deals = COMMERCIAL_ORDER_STAGES.map((stage, index) => ({ id: "web:" + index, stage }));
  vm.runInNewContext(read("crm/public/app.js") + `
    data = { stages: ${JSON.stringify(CRM_STAGES)}, contacts:[], tasks:[], stats:{}, deals: ${JSON.stringify(deals)} };
    pipelineView();
  `, { document: { querySelector: () => root }, localStorage: { getItem: () => "" } });
  for (const [index, stage] of COMMERCIAL_ORDER_STAGES.entries()) {
    assert.ok(root.innerHTML.includes(`data-stage="${stage}"`), stage);
    assert.ok(root.innerHTML.includes(`data-deal-id="web:${index}"`), stage);
  }
  assert.ok(root.innerHTML.includes('data-stage="Завершено"'));
});

test("Authenticated web deal PATCH persists the commercial stage and brief, not fulfillment or payment", async () => {
  const { CRM_STAGES: STAGES, mapCrmStageToOrder } = await stageModule;
  const source = read("crm/server.js");
  const route = source.slice(source.indexOf('app.patch("/api/deals/:id"'), source.indexOf('app.delete("/api/deals/:id"'));
  let registered;
  const requireAdmin = Symbol("requireAdmin");
  const data = { webOrderStages: {}, webOrderBriefs: {}, forecasts: { a: 42 } };
  const updates = [];
  const order = { id: "abc", trackingCode: "TRACK", fulfillmentStatus: "Собран", status: "pending_payment" };
  Function("app", "requireAdmin", "STAGES", "mapCrmStageToOrder", "getOrder", "listOrderOptions", "updateOrder", "mutate", route)(
    { patch(path, auth, handler) { assert.equal(path, "/api/deals/:id"); assert.equal(auth, requireAdmin); registered = handler; } },
    requireAdmin, STAGES, mapCrmStageToOrder, async id => id === order.id ? order : null,
    async () => ({ orders: [{ ...order, id: "remote" }] }), async (id, patch) => { updates.push([id, patch]); return order; }, async fn => fn(data),
  );
  const run = async (id, body) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(value) { this.value = value; } };
    await registered({ params: { id: `web:${id}` }, body }, res);
    return res;
  };
  assert.equal((await run("abc", { stage: "Ожидаем оплату", trackingCode: "TRACK", brief: { notes: "kept" } })).code, 200);
  assert.equal(data.webOrderStages.abc, "Ожидаем оплату");
  assert.deepEqual(data.webOrderBriefs.abc, { notes: "kept" });
  assert.equal(data.forecasts.a, 42);
  assert.deepEqual(updates, []);
  assert.equal((await run("remote", { stage: "На тесте" })).code, 200);
  assert.equal(data.webOrderStages.remote, "На тесте");
  assert.equal((await run("absent", { stage: "На тесте" })).code, 404);
  assert.equal(data.webOrderStages.absent, undefined);
  assert.equal((await run("abc", { stage: "invalid" })).code, 400);
  assert.equal((await run("abc", { stage: "Готово", trackingCode: "NEW" })).code, 200);
  assert.deepEqual(updates, [["abc", { fulfillmentStatus: "Собран", trackingCode: "NEW" }]]);
  assert.equal(data.webOrderStages.abc, "Готово");
});

test("Admin order API presents explicit commercial stages for local and CRM-matched orders without replacing other mappings", async () => {
  const { isCommercialOrderStage } = await stageModule;
  const source = read("server/orders.js");
  const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end)).replace(/^export /, "");
  const functions = extract("function crmNumber(", "async function syncOrderToCrmV2(")
    + extract("export async function listOrderOptions(", "export async function getOrder(");
  const local = [
    { id: "local", crmSyncState: "local", fulfillmentStatus: "Собран", status: "pending_payment" },
    { id: "match", crmDealId: "m1", crmSyncState: "local", fulfillmentStatus: "В работе" },
    { id: "legacy", crmDealId: "m2", fulfillmentStatus: "В работе", mailAttachments: [{ id: "mail", source: "raw" }] },
  ];
  const remote = [
    { id: "match", crmDealId: "m1", crmStatus: "В производстве" },
    { id: "legacy", crmDealId: "m2", crmStatus: "Готово" },
    { id: "remote", crmDealId: "m3", crmStatus: "Расчёт" },
  ];
  const stages = { local: "Ожидаем оплату", match: "На тесте", legacy: "Расчёт", remote: "Отправлено КП" };
  const fn = Function("isCommercialOrderStage", "readOrders", "readCrmStages", "crmConnectionInfo", "crmOrders",
    functions + "\nreturn listOrderOptions;")(
    isCommercialOrderStage, async () => local, async () => stages, async () => ({ enabled: true }), async () => remote);
  const { orders } = await fn();
  assert.deepEqual(orders.map(order => order.crmStatus), ["Ожидаем оплату", "На тесте", "Готово", "Отправлено КП"]);
  assert.equal(orders[0].fulfillmentStatus, "Собран");
  assert.equal(orders[0].status, "pending_payment");
  assert.deepEqual(orders[2].mailAttachments, [{ id: "mail" }]);
});

test("Order list archive continues to respect closed fulfillment where new stage metadata is applied", async () => {
  const { isCommercialOrderStage } = await stageModule;
  const source = read("src/adminCrmSummary.ts");
  const text = source.slice(source.indexOf("export function isArchivedOrder("), source.indexOf("function esc("))
    .replace(/^export /, "").replace(/order: Pick<[^>]+>/, "order");
  const archived = Function("isCommercialOrderStage", text + "\nreturn isArchivedOrder;")(isCommercialOrderStage);
  assert.equal(archived({ crmStatus: "Ожидаем оплату", fulfillmentStatus: "Собран" }), false);
  assert.equal(archived({ crmStatus: "На тесте", fulfillmentStatus: "Выполнен" }), true);
  assert.equal(archived({ crmStatus: "Отправлено КП", adminClosed: true }), true);
  assert.equal(archived({ crmStatus: "Завершено", fulfillmentStatus: "Новый" }), true);
  assert.equal(archived({ crmStatus: "В производстве", fulfillmentStatus: "Собран" }), false);
});
