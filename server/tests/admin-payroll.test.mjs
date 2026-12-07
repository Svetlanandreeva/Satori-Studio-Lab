import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { login } from "../auth.js";
import { actualProjectPayments, createAdminPayrollRouter } from "../adminPayroll.js";

test("Only positively marked, paid project salary expenses are shown once per source entry", () => {
  const rows = actualProjectPayments([{ id: "p", name: "Заказ", expenses: [
    { date: "2026-01-03", amount: 150_000, label: "Мастер — выплаченный аванс по зарплате (часть 1)", excludeFromPayroll: true },
    { date: "2026-01-03", amount: 230_000, label: "Мастер — расчёт зарплаты", excludeFromPayroll: true },
    { date: "2026-01-03", amount: 999_000, label: "Логистика", excludeFromPayroll: true },
    { date: "2026-01-03", amount: 320_000, label: "Мастер — выплаченная зарплата", excludeFromPayroll: false },
  ] }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recipient, "Мастер");
  assert.equal(rows[0].amount, 150_000);
  assert.equal(rows[0].projectId, "p");
  assert.equal(rows[0].projectName, "Заказ");
});

test("Payroll API protects and persists general payouts separately without modifying projects", async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "admin-payroll-"));
  const oldPassword = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = randomUUID();
  const token = login(process.env.ADMIN_PASSWORD);
  t.after(() => {
    if (oldPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = oldPassword;
  });
  t.after(() => rm(temp, { recursive: true, force: true }));
  const privateProjects = JSON.stringify([{ id:"p", name:"Заказ", notes:"Приватные заметки", expenses:[
    { date:"2026-01-03", amount:150_000, label:"Мастер — выплаченный аванс по зарплате", excludeFromPayroll:true }
  ] }]);
  await writeFile(path.join(temp, "projects.json"), privateProjects);

  async function listen() {
    const app = express(); app.use(express.json());
    const base = "/api/admin/payroll";
    app.use(base, createAdminPayrollRouter(temp));
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port + base;
    t.after(() => new Promise(resolve => server.close(resolve)));
    return (method = "GET", suffix = "", payload, auth = true) => fetch(url + suffix, {
      method, headers: { ...(auth ? { Authorization:"Bearer " + token } : {}), ...(payload ? { "Content-Type":"application/json" } : {}) },
      ...(payload ? { body:JSON.stringify(payload) } : {}),
    });
  }
  const api = await listen();
  assert.equal((await api("GET", "", undefined, false)).status, 401);
  assert.equal((await api("GET", "/projects", undefined, false)).status, 401);
  const projects = await api("GET", "/projects");
  assert.equal(projects.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await projects.text(), /Приватные заметки/);
  const payment = { recipient:"Сотрудник", date:"2026-02-01", amount:50_000, purpose:"За работу" };
  assert.equal((await api("POST", "", {...payment, amount: 1.5})).status, 400);
  assert.equal((await api("POST", "", {...payment, date: "2026-02-31"})).status, 400);
  const attempts = await Promise.all([api("POST", "", payment), api("POST", "", payment)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 201]);
  const reopened = await listen();
  const rows = await (await reopened()).json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 50_000);
  assert.equal(rows[0].projectId, undefined);
  assert.equal(await readFile(path.join(temp, "projects.json"), "utf8"), privateProjects);
  assert.equal((await stat(path.join(temp, "admin-payroll-actual.json"))).mode & 0o777, 0o600);
});
