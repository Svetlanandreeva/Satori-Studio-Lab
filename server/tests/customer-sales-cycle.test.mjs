import { test } from "node:test";
import assert from "node:assert/strict";
import { customerSalesCycle } from "../customerSalesCycle.js";

const now = new Date("2026-12-10T00:00:00Z");
const paid = { status: "paid", paymentId: "mock", amount: 5, paidAt: "2026-12-04T20:01:00Z" };
const input = () => ({
  now, customers: [{ id: "c", orders: [{ id: "o", date: "2026-12-09" }], leadIds: ["l"] }],
  orders: [{ id: "o", ...paid }],
  leads: [{ id: "l", type: "business", createdAt: "2026-12-01T22:00:00Z" }], projects: [],
});

test("calendar dates use Ekaterinburg cutoff; count each customer once", () => {
  const x = input();
  x.customers[0].orders.push({ id: "more" });
  x.orders.push({ id: "more", ...paid, paidAt: "2026-12-07" });
  const result = customerSalesCycle(x);
  assert.deepEqual(result.byCustomer.c, { inbound: "2026-12-02", paid: "2026-12-05", days: 3 });
  assert.equal(result.count, 1);
  assert.equal(result.averageDays, 3);
});

test("only a real dated direct receipt, never project or quote dates", () => {
  const x = input();
  x.orders[0] = { id: "o", status: "manual", createdAt: "2026-12-03", crmStatus: "Согласовано" };
  x.projects.push({ orderId: "o", status: "done", startDate: "2026-12-03",
    payments: [{ date: "2026-12-04", amount: 50, syncSource: "crm" }, { date: "", amount: 20 }] });
  assert.equal(customerSalesCycle(x).averageDays, null);
  x.projects[0].payments.push({ date: "2026-12-06", amount: 100 }, { date: "2026-12-03", amount: 100, label: "Возврат" });
  assert.equal(customerSalesCycle(x).averageDays, 4);
  x.projects[0].status = "canceled";
  assert.equal(customerSalesCycle(x).count, 0);
});

test("import timestamp, invalid and future dates, spam, reversed dates and declined deals are excluded", () => {
  const x = input();
  x.leads[0].type = "email";
  assert.equal(customerSalesCycle(x).count, 0);
  x.orders[0].mailAttachments = [{ date: "2026-11-31" }, { date: "2026-12-11" }, { date: "2026-12-06" }];
  assert.equal(customerSalesCycle(x).count, 0);
  x.orders[0].mailAttachments.push({ date: "2026-12-05" });
  assert.equal(customerSalesCycle(x).averageDays, 0);
  x.stages = { o: "Отказ" };
  assert.equal(customerSalesCycle(x).count, 0);
  x.leads[0].isSpam = true;
  assert.equal(customerSalesCycle(x).count, 0);
});

test("the admin endpoint authenticates, hides source records and prevents caching", async () => {
  const { default: express } = await import("express");
  const { login } = await import("../auth.js");
  const { createAdminCustomersRouter } = await import("../adminCustomers.js");
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "satori-cycle-"));
  const app = express();
  const data = join(dir, "server", "data");
  const previous = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = "a-fictional-test-only-password";
  let server;
  try {
    await mkdir(data, { recursive: true });
    const sample = input();
    sample.leads[0].createdAt = "2024-12-01T22:00:00Z";
    sample.orders[0].paidAt = "2024-12-04T20:01:00Z";
    await Promise.all(Object.entries({ "admin-customers": sample.customers, orders: sample.orders, leads: sample.leads }).map(
      ([filename, records]) => writeFile(join(data, filename + ".json"), JSON.stringify(records)),
    ));
    app.use("/api/admin/customers", createAdminCustomersRouter(data));
    await new Promise(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
    const url = `http://127.0.0.1:${server.address().port}/api/admin/customers/sales-cycle`;
    assert.equal((await fetch(url)).status, 401);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${login(process.env.ADMIN_PASSWORD)}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      byCustomer: { c: { inbound: "2024-12-02", paid: "2024-12-05", days: 3 } }, count: 1, averageDays: 3,
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous;
  }
});
