import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { login } from "../auth.js";
import { createAdminManagerRouter } from "../adminManager.js";

test("Admin Manager HTTP path authorizes, validates, saves and reloads a follow-up queue", async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "admin-manager-"));
  const oldPassword = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = randomUUID();
  const token = login(process.env.ADMIN_PASSWORD);
  t.after(() => {
    if (oldPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = oldPassword;
  });
  t.after(() => rm(temp, { recursive: true, force: true }));
  async function listen() {
    const app = express();
    app.use(express.json());
    const base = "/api/admin/manager";
    app.use(base, createAdminManagerRouter(temp));
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port + base;
    t.after(() => new Promise(resolve => server.close(resolve)));
    return (method = "GET", suffix = "", payload, authorized = true) => fetch(url + suffix, {
      method, headers: { ...(authorized ? { Authorization: "Bearer " + token } : {}), ...(payload ? { "Content-Type": "application/json" } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
  }

  const api = await listen();
  assert.equal((await api("GET", "", undefined, false)).status, 401);
  assert.equal((await api("POST", "", { title: "Тест" }, false)).status, 401);
  assert.deepEqual(await (await api()).json(), []);
  assert.equal((await api("POST", "", { title: "  " })).status, 400);
  assert.equal((await api("POST", "", { title: "Тест", dueDate: "2026-02-31" })).status, 400);
  assert.equal((await api("POST", "", { title: "Тест", channel: "not-valid" })).status, 400);
  assert.equal((await api("POST", "", { title: "Тест", sourceUrl: "javascript:1" })).status, 400);
  assert.equal((await api("POST", "", { title: "Тест", sourceUrl: "https://user:pass@example.org" })).status, 400);
  const post = await api("POST", "", {
    title: " Тестовый проект ", status: "pause", dueDate: "2026-12-10", channel: "telegram",
    instruction: "Уточнить статус", contact: "@example", source: "Переписка", sourceUrl: "https://example.org/thread",
  });
  assert.equal(post.status, 201);
  assert.equal(post.headers.get("cache-control"), "no-store");
  const created = await post.json();
  assert.equal(created.title, "Тестовый проект");
  assert.equal(created.dueDate, "2026-12-10");
  assert.equal(created.sourceUrl, "https://example.org/thread");
  const filename = path.join(temp, "admin-manager.json");
  assert.equal((await stat(filename)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(filename, "utf8"))[0].id, created.id);

  const reopened = await listen();
  assert.equal((await reopened("PATCH", "/bad", { status: "clarify" })).status, 404);
  assert.equal((await reopened("PATCH", "/" + created.id, { status: "bad" })).status, 400);
  const done = await (await reopened("PATCH", "/" + created.id, { status: "done" })).json();
  assert.equal(done.status, "done");
  assert.equal(done.instruction, created.instruction);
  assert.equal(done.createdAt, created.createdAt);
  assert.equal((await reopened("DELETE", "/" + created.id)).status, 204);
  assert.equal((await reopened("DELETE", "/" + created.id)).status, 404);
  assert.deepEqual(await (await reopened()).json(), []);

  const attempts = await Promise.all(Array.from({ length: 5 }, (_, i) => reopened("POST", "", { title: "Тест " + i })));
  assert.ok(attempts.every(res => res.status === 201));
  assert.equal((await (await reopened()).json()).length, 5);
});
