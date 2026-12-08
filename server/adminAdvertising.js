import express from "express";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { requireAdmin } from "./auth.js";
import { COUNTER_ID } from "./metrika.js";

const reportURL = "https://api-metrika.yandex.net/stat/v1/data";
const clientsURL = "https://api-metrika.yandex.net/management/v1/clients";
const directURL = "https://api.direct.yandex.ru/live/v4/json/";
const periods = new Map([["today", "today"], ["7", "6daysAgo"], ["30", "29daysAgo"]]);
const cacheMs = 5 * 60_000;
const unavailable = (status) => ({ status, value: null });

async function metrikaRequest(base, token, query) {
  const url = new URL(base);
  url.search = new URLSearchParams(query);
  try {
    const response = await fetch(url, {
      headers: { Authorization: `OAuth ${token}` },
      signal: AbortSignal.timeout(6000),
      redirect: "error",
    });
    if (response.status === 401 || response.status === 403) return { status: "access" };
    if (!response.ok) return { status: "unavailable" };
    return { status: "ok", data: await response.json() };
  } catch {
    return { status: "unavailable" };
  }
}

function report(token, start, parameters) {
  return metrikaRequest(reportURL, token, {
    ids: String(COUNTER_ID),
    date1: start,
    date2: "today",
    accuracy: "full",
    limit: "1",
    ...parameters,
  });
}

function metric(result, index, isCount = true) {
  if (result.status !== "ok") return unavailable(result.status);
  const value = result.data?.totals?.[index];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return unavailable("unavailable");
  return { status: "ok", value: isCount ? Math.round(value) : value, sampled: Boolean(result.data.sampled) };
}

async function directReport(token, start, end) {
  const result = await metrikaRequest(clientsURL, token, { counters: String(COUNTER_ID) });
  if (result.status !== "ok") return result;
  if (!Array.isArray(result.data?.clients)) return { status: "unavailable" };
  const logins = [...new Set(result.data.clients.map((client) => client?.chief_login).filter((login) => typeof login === "string" && login))];
  if (!logins.length) return { status: "access" };
  return report(token, start, {
    date2: end,
    preset: "sources_direct_clicks",
    metrics: "ym:ad:clicks,ym:ad:RUBConvertedAdCost",
    dimensions: "ym:ad:automaticDirectOrder",
    include_undefined: "false",
    direct_client_logins: logins.join(","),
  });
}

async function directImpressions(token, from, to) {
  if (!token) return { status: "setup" };
  try {
    const response = await fetch("https://api.direct.yandex.ru/json/v5/reports", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        processingMode: "auto",
        skipReportHeader: "true",
        skipReportSummary: "true",
      },
      body: JSON.stringify({ params: {
        SelectionCriteria: { DateFrom: from, DateTo: to },
        FieldNames: ["Date", "Impressions", "Clicks"],
        ReportName: `Satori performance ${from} ${to}`,
        ReportType: "ACCOUNT_PERFORMANCE_REPORT",
        DateRangeType: "CUSTOM_DATE",
        Format: "TSV",
        IncludeVAT: "NO",
      } }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (response.status === 201 || response.status === 202) {
      const retrySeconds = Number(response.headers.get("retryIn")) || 10;
      return { status: "pending", retrySeconds: Math.max(2, retrySeconds) };
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const code = Number(payload?.error?.error_code) || null;
      const status = code === 58 ? "approval"
        : [53, 54, 3000, 3001, 513].includes(code) || [401, 403].includes(response.status) ? "access"
        : "unavailable";
      return { status, code };
    }
    const [header, ...lines] = (await response.text()).trim().split(/\r?\n/);
    if (header !== "Date\tImpressions\tClicks") return { status: "unavailable" };
    const daily = [];
    let impressions = 0;
    let clicks = 0;
    for (const line of lines) {
      const [date, shown, clicked] = line.split("\t");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d+$/.test(shown) || !/^\d+$/.test(clicked)) {
        return { status: "unavailable" };
      }
      impressions += Number(shown);
      clicks += Number(clicked);
      daily.push([date, Number(shown)]);
    }
    return { status: "ok", impressions, clicks, daily };
  } catch {
    return { status: "unavailable" };
  }
}

async function directBalance(token) {
  try {
    const response = await fetch(directURL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        method: "AccountManagement",
        token,
        locale: "ru",
        param: { Action: "Get", SelectionCriteria: {} },
      }),
      signal: AbortSignal.timeout(6000),
      redirect: "error",
    });
    const payload = await response.json().catch(() => null);
    const code = Number(payload?.error_code);
    if (code === 58) return unavailable("approval");
    if ([53, 54, 513, 3000, 3001].includes(code) || [401, 403].includes(response.status)) return unavailable("access");
    if (!response.ok || payload?.error_code) return unavailable("unavailable");
    const accounts = payload?.data?.Accounts;
    if (!Array.isArray(accounts)) return unavailable("unavailable");
    if (accounts.length !== 1) return unavailable("account");
    const { Amount, Currency } = accounts[0] ?? {};
    const value = typeof Amount === "string" && Amount.trim() ? Number(Amount) : Amount;
    if (typeof value !== "number" || !Number.isFinite(value) || !/^[A-Z]{3}$/.test(Currency ?? "")) {
      return unavailable("unavailable");
    }
    return { status: "ok", value, currency: Currency, checkedAt: new Date().toISOString() };
  } catch {
    return unavailable("unavailable");
  }
}

export function createAdminAdvertisingRouter(dataDir) {
  const router = express.Router();
  const tokenFile = path.join(dataDir, "metrika-report-token");
  const directTokenFile = path.join(dataDir, "direct-balance-token");
  const cache = new Map();
  let connectionVersion = 0;
  let balanceCache;

  async function readToken(file, fallback) {
    try {
      const token = (await readFile(file, "utf8")).trim();
      if (token) return token;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return fallback?.trim();
  }

  async function saveToken(file, token) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await mkdir(dataDir, { recursive: true });
      await writeFile(temporary, token, { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  function tokenFrom(req) {
    const value = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    return /^[\w.~+-]{20,512}$/.test(value) ? value : "";
  }

  router.use(requireAdmin, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  router.get("/project-receipts", async (req, res) => {
    const { from, to } = req.query;
    const validDate = (date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    if (!validDate(from) || !validDate(to) || to < from) {
      return res.status(400).json({ error: "Выберите период поступлений." });
    }
    try {
      const file = path.join(dataDir, "projects.json");
      const projects = JSON.parse(await readFile(file, "utf8").catch(error => {
        if (error.code === "ENOENT") return "[]";
        throw error;
      }));
      if (!Array.isArray(projects)) throw new Error("Invalid projects file");
      let count = 0, amountKopecks = 0;
      for (const project of projects) {
        for (const payment of Array.isArray(project?.payments) ? project.payments : []) {
          if (!validDate(payment?.date) || payment.date < from || payment.date > to
            || !Number.isSafeInteger(payment.amount) || payment.amount <= 0) continue;
          count++;
          amountKopecks += payment.amount;
        }
      }
      if (!Number.isSafeInteger(amountKopecks)) throw new Error("Invalid receipt total");
      return res.json({ count, amountKopecks });
    } catch {
      return res.status(503).json({ error: "Поступления по проектам временно недоступны." });
    }
  });

  router.get("/connections", async (_req, res) => {
    try {
      const metrika = await readToken(tokenFile, process.env.YANDEX_METRIKA_REPORT_TOKEN || process.env.YANDEX_METRIKA_TOKEN);
      const direct = await readToken(directTokenFile, process.env.YANDEX_DIRECT_BALANCE_TOKEN);
      res.json({ metrika: Boolean(metrika), direct: Boolean(direct) });
    } catch {
      res.status(500).json({ error: "Не удалось проверить настройки подключений." });
    }
  });

  router.get("/", async (req, res) => {
    const period = req.query.period ?? "7";
    const { from, to } = req.query;
    const validDate = (date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    const custom = from !== undefined || to !== undefined;
    const start = custom ? from : periods.get(period);
    const end = custom ? to : "today";
    if (!start || (custom && (!validDate(start) || !validDate(end) || end < start))) return res.status(400).json({ error: "Выберите период отчёта." });

    const impressionsOnly = custom && req.query.report === "impressions";
    const includeImpressions = custom && (impressionsOnly || req.query.report !== "traffic");
    const cacheKey = custom ? `${start}:${end}:${impressionsOnly ? "impressions" : includeImpressions ? "all" : "traffic"}` : period;
    try {
      const version = connectionVersion;
      const token = await readToken(tokenFile, process.env.YANDEX_METRIKA_REPORT_TOKEN || process.env.YANDEX_METRIKA_TOKEN);
      const trafficToken = impressionsOnly ? null : token;

      let entry = cache.get(cacheKey);
      if (!entry || entry.version !== version || entry.expiresAt <= Date.now()) {
        const result = Promise.all([
          trafficToken ? report(trafficToken, start, { date2: end, metrics: "ym:s:pageviews,ym:s:visits" }) : { status: "setup" },
          trafficToken ? directReport(trafficToken, start, end) : { status: "setup" },
          includeImpressions ? readToken(directTokenFile, process.env.YANDEX_DIRECT_BALANCE_TOKEN)
            .then((directToken) => directImpressions(directToken || token, start, end)) : null,
        ]).then(([traffic, ads, directStats]) => {
          const views = metric(traffic, 0);
          const siteVisits = metric(traffic, 1);
          const clicks = metric(ads, 0);
          const spend = metric(ads, 1, false);
          if ([views, clicks, spend, directStats].some((item) => item?.status === "unavailable" || item?.status === "pending")) {
            if (cache.get(cacheKey) === entry) entry.expiresAt = Date.now() + (directStats?.retrySeconds ?? 10) * 1000;
          }
          return { views, siteVisits, clicks, spend, directStats };
        });
        entry = { result, version, expiresAt: Date.now() + cacheMs };
        if (version === connectionVersion) {
          if (cache.size >= 100) cache.delete(cache.keys().next().value);
          cache.set(cacheKey, entry);
        }
      }
      res.json(await entry.result);
    } catch {
      res.status(500).json({ error: "Не удалось загрузить статистику рекламы." });
    }
  });

  router.put("/connection", async (req, res) => {
    const token = tokenFrom(req);
    if (!token) {
      return res.status(400).json({ error: "Проверьте OAuth-токен Яндекс Метрики." });
    }
    const verification = metric(await report(token, "today", { metrics: "ym:s:pageviews" }), 0);
    if (verification.status === "access") {
      return res.status(400).json({ error: "У токена нет доступа на чтение к счётчику Satori." });
    }
    if (verification.status !== "ok") {
      return res.status(502).json({ error: "Метрика временно не отвечает. Попробуйте ещё раз." });
    }

    try {
      await saveToken(tokenFile, token);
      connectionVersion++;
      cache.clear();
      res.sendStatus(204);
    } catch {
      res.status(500).json({ error: "Не удалось сохранить подключение." });
    }
  });

  router.get("/balance", async (_req, res) => {
    if (!balanceCache || balanceCache.expiresAt <= Date.now()) {
      const entry = { expiresAt: Date.now() + cacheMs };
      entry.result = readToken(directTokenFile, process.env.YANDEX_DIRECT_BALANCE_TOKEN)
        .then((token) => token ? directBalance(token) : unavailable("setup"))
        .catch(() => unavailable("unavailable"))
        .then((balance) => {
          if (balance.status === "unavailable") entry.expiresAt = Date.now() + 10_000;
          return balance;
        });
      balanceCache = entry;
    }
    res.json(await balanceCache.result);
  });

  router.put("/direct-connection", async (req, res) => {
    const token = tokenFrom(req);
    if (!token) return res.status(400).json({ error: "Проверьте OAuth-токен Яндекс Директа." });
    const balance = await directBalance(token);
    const reportDay = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const stats = balance.status === "ok" ? null : await directImpressions(token, reportDay, reportDay);
    if (balance.status !== "ok" && stats?.status !== "ok" && stats?.status !== "pending") {
      const messages = {
        approval: "Яндекс ещё не одобрил доступ приложения к API Директа.",
        access: "Проверьте право direct:api и доступ к рекламному аккаунту.",
        account: "Нужен токен рекламного аккаунта с одним общим счётом.",
        unavailable: "Не удалось получить баланс от Директа. Попробуйте ещё раз.",
      };
      return res.status(balance.status === "unavailable" ? 502 : 400).json({ error: messages[balance.status] });
    }
    try {
      await saveToken(directTokenFile, token);
      connectionVersion++;
      cache.clear();
      balanceCache = { result: Promise.resolve(balance), expiresAt: Date.now() + cacheMs };
      res.sendStatus(204);
    } catch {
      res.status(500).json({ error: "Не удалось сохранить подключение Директа." });
    }
  });

  return router;
}
