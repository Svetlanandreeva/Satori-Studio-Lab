import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { createProjectsRouter } from "../projects.js";
import { login } from "../auth.js";

test("project capacity choice is saved, preserved for older clients, and validated", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "satori-project-capacity-"));
  const previous = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = "local-fixture-password";
  t.after(async () => {
    if (previous === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const fixture = { id: "test-project", name: "Fixture", status: "in-progress", startDate: "2026-12-08",
    dueDate: "2026-12-30", leadId: "", contacts: [], budget: null, price: null, expenses: [], payments: [], revision: 1, documents: [] };
  await writeFile(join(dir, "projects.json"), JSON.stringify([fixture]));
  const app = express();
  app.use("/projects", createProjectsRouter(dir));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/projects`;
  const auth = { Authorization: `Bearer ${login(process.env.ADMIN_PASSWORD)}`, "Content-Type": "application/json" };
  const update = (revision, changes) => fetch(`${url}/test-project`, {
    method: "PUT", headers: auth, body: JSON.stringify({ ...fixture, revision, ...changes }),
  });
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await update(1, { takesProductionSlot: "true" })).status, 400);
  assert.equal((await (await update(1, { takesProductionSlot: true })).json()).takesProductionSlot, true);
  assert.equal((await (await update(2, {})).json()).takesProductionSlot, true);
  assert.equal((await (await update(3, { takesProductionSlot: false })).json()).takesProductionSlot, false);
  assert.equal((await (await fetch(url, { headers: auth })).json())[0].takesProductionSlot, false);
  assert.equal((await (await update(4, { takesProductionSlot: null })).json()).takesProductionSlot, null);
});
