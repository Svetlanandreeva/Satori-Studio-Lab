import { test } from "node:test";
import assert from "node:assert/strict";
import { managerForecast } from "../../src/payrollForecast.mjs";

const project = {
  id: "p1", name: "Плафоны", status: "in-progress",
  price: 10_925_000, budget: null,
  expenses: [{ amount: 626_000 }, { amount: 1_000_000, excludeFromPayroll: true }],
  payments: [{ amount: 10_925_000 }],
};
const advance = { id: "actual", projectId: "p1", recipient: "Лиза", amount: 1_000_000 };

test("excludes the already-paid advance from expense basis and subtracts it from Liza's share once", () => {
  const [row] = managerForecast([project], [advance, { ...advance, recipient: "Ваня" },
    { ...advance, projectId: "unrelated" }, { ...advance, projectId: undefined }]);
  assert.equal(row.spent, 626_000);
  assert.equal(row.paid, 1_000_000);
  assert.equal(row.estimated, 3_604_650);
  assert.equal(row.earned, 3_604_650);
  assert.equal(row.remaining, 2_604_650);
  assert.equal(row.remainingReceived, 2_604_650);
});

test("separates unpaid forecast from actual and uses the greater cost without double-counting", () => {
  const [row] = managerForecast([{ ...project, status: "planned", budget: 2_000_000, payments: [] }], []);
  assert.equal(row.cost, 2_000_000);
  assert.equal(row.estimated, 3_123_750);
  assert.equal(row.remainingReceived, 0);
  const [overBudget] = managerForecast([{ ...project, budget: 500_000 }], []);
  assert.equal(overBudget.cost, 626_000);
  const [unprofitable] = managerForecast([{ ...project, price: 500_000, payments: [{ amount: 500_000 }] }], [advance]);
  assert.equal(unprofitable.estimated, 0);
  assert.equal(unprofitable.remaining, 0);
  assert.equal(unprofitable.remainingReceived, 0);
});

test("does not turn missing inputs or payouts into known zero costs or an unpaid sum", () => {
  const [unpriced] = managerForecast([{ ...project, price: null }], []);
  const [withoutCosts] = managerForecast([{ ...project, expenses: [] }], []);
  const [withoutPayouts] = managerForecast([project], null);
  const [explicitZero] = managerForecast([{ ...project, expenses: [], budget: 0 }], []);
  assert.equal(unpriced.estimated, null);
  assert.equal(withoutCosts.cost, null);
  assert.equal(withoutCosts.earned, null);
  assert.equal(withoutPayouts.paid, null);
  assert.equal(withoutPayouts.remaining, null);
  assert.equal(withoutPayouts.remainingReceived, null);
  assert.equal(explicitZero.estimated, 3_823_750);
  assert.equal(managerForecast([{ ...project, status: "done" }, { ...project, status: "canceled" }, { ...project, status: "on-hold" }], []).length, 0);
});
