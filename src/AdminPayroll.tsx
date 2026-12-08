import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { Project } from "./AdminProjectsPage";
import { managerForecast } from "./payrollForecast.mjs";
import "./AdminPayroll.css";

type Payment = { id: string; recipient: string; date: string; amount: number; purpose: string; projectId?: string; projectName?: string };
const money = (kopecks: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(kopecks / 100);
const asDate = (date: string) => new Date(date + "T00:00:00Z").toLocaleDateString("ru-RU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const currentDate = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function authenticated<T>(url: string, token: string, signal?: AbortSignal, payload?: object): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store",
    headers: { Authorization: "Bearer " + token, ...(payload ? { "Content-Type": "application/json" } : {}) },
    ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}) });
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) throw new Error(result?.error || "Не удалось загрузить или сохранить выплаты.");
  return result;
}

type ForecastRow = ReturnType<typeof managerForecast>[number];

function Forecast({ rows, loading, failed, projectPaymentsKnown }: {
  rows: ForecastRow[]; loading: boolean; failed: boolean; projectPaymentsKnown: boolean;
}) {
  const unknown = rows.filter(row => row.estimated === null).length;
  const total = (key: "estimated" | "remaining" | "remainingReceived") => {
    const values: number[] = rows.map(row => row[key]).filter((value): value is number => value !== null);
    return values.length ? money(values.reduce((sum, value) => sum + value, 0)) : "—";
  };
  return <section className="fa-card payroll-forecast" aria-labelledby="manager-payroll-forecast">
    <div><h2 id="manager-payroll-forecast">Прогноз зарплаты Лизы · 35%</h2>
      <p>Считаем 35% от положительного остатка после закупок и других учитываемых расходов проекта. В прогнозе только активные проекты, это не выплата.</p></div>
    {loading ? <p role="status">Загружаем проекты…</p> : failed ? <p className="fa-error" role="alert">Проекты для прогноза не загрузились.</p> :
      !rows.length ? <p>Нет открытых проектов для расчёта.</p> : <>
        <dl className="payroll-forecast-totals" aria-label="Итого по проектам с данными">
          <div><dt>Прогноз до выплат</dt><dd>{total("estimated")}</dd></div>
          <div><dt>Останется по прогнозу</dt><dd>{total("remaining")}</dd></div>
          <div><dt>Остаток по полученным оплатам</dt><dd>{total("remainingReceived")}</dd></div>
        </dl>
        {unknown > 0 && <p className="payroll-forecast-note">Не включено в прогноз: {unknown} из {rows.length} проектов. Не хватает цены или данных о расходах.</p>}
        {!projectPaymentsKnown && <p className="payroll-forecast-note">Авансы по проектам не загрузились, остатки не рассчитаны.</p>}
        <ul className="payroll-forecast-list">
          {rows.map(row => <li key={row.id}><details>
            <summary><span><strong>{row.name}</strong>
              <small>{row.estimated === null ? row.price === null ? "Нет цены проекта" : "Нет данных о расходах"
                : row.budget !== null && row.cost === row.budget ? "Прогноз по бюджету расходов"
                : "Прогноз по внесённым расходам"}</small></span><b>{row.remaining !== null ? money(row.remaining) : "—"}</b></summary>
            <dl className="payroll-breakdown">
              <div><dt>Цена проекта</dt><dd>{row.price !== null ? money(row.price) : "—"}</dd></div>
              <div><dt>Внесено расходов для расчёта</dt><dd>{row.spentKnown ? money(row.spent) : "Не внесены"}</dd></div>
              <div><dt>Бюджет расходов</dt><dd>{row.budget !== null ? money(row.budget) : "—"}</dd></div>
              <div><dt>Расходы в прогнозе</dt><dd>{row.cost !== null ? money(row.cost) : "—"}</dd></div>
              <div><dt>35% по прогнозу до выплат</dt><dd>{row.estimated !== null ? money(row.estimated) : "—"}</dd></div>
              <div><dt>Получено от клиента</dt><dd>{money(row.received)}</dd></div>
              <div><dt>35% от полученного за вычетом внесённых расходов</dt><dd>{row.earned !== null ? money(row.earned) : "—"}</dd></div>
              <div><dt>Уже выплачено Лизе по проекту</dt><dd>{row.paid !== null ? money(row.paid) : "—"}</dd></div>
              <div><dt>Остаток по полученным оплатам</dt><dd>{row.remainingReceived !== null ? money(row.remainingReceived) : "—"}</dd></div>
            </dl>
            <a className="payroll-breakdown-link" href={"/admin?project=" + encodeURIComponent(row.id)}>Открыть проект</a>
          </details></li>)}
        </ul>
        <p className="payroll-forecast-note">Если есть бюджет расходов, в прогнозе учитываем его или внесённые расходы, если они уже выше. Новые закупки изменят расчёт. Из доли вычитаем только выплаты Лизе, привязанные к проекту. Общие выплаты ниже.</p>
      </>}
  </section>;
}

export default function AdminPayroll({ token }: { token: string }) {
  const [general, setGeneral] = useState<Payment[]>([]);
  const [projectPayments, setProjectPayments] = useState<Payment[] | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [recipient, setRecipient] = useState("");
  const [date, setDate] = useState(currentDate);
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const results = await Promise.allSettled([
        authenticated<Payment[]>("/api/admin/payroll", token, controller.signal),
        authenticated<Payment[]>("/api/admin/payroll/projects", token, controller.signal),
        authenticated<Project[]>("/api/admin/projects", token, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const [a, b, p] = results;
      if (a.status === "fulfilled") setGeneral(a.value);
      const payoutLoaded = b.status === "fulfilled" && Array.isArray(b.value);
      setProjectPayments(payoutLoaded ? b.value : null);
      setProjects(p.status === "fulfilled" && Array.isArray(p.value) ? p.value : null);
      const failures = [a.status === "rejected" && "общие выплаты", !payoutLoaded && "выплаты по проектам"].filter(Boolean);
      setLoadError(failures.length ? "Не загрузились: " + failures.join(", ") + ". Показаны доступные записи." : "");
      setLoading(false);
    }
    void load();
    return () => controller.abort();
  }, [token]);
  const all = useMemo(() => [...general, ...(projectPayments ?? [])].sort((a, b) => b.date.localeCompare(a.date) || a.recipient.localeCompare(b.recipient, "ru")), [general, projectPayments]);
  const forecast = useMemo(() => managerForecast(projects ?? [], projectPayments), [projects, projectPayments]);
  const recipients = useMemo(() => [...new Set(all.map(payment => payment.recipient))].sort((a,b) => a.localeCompare(b, "ru")), [all]);
  const shown = filter ? all.filter(payment => payment.recipient === filter) : all;
  const total = shown.reduce((sum, payment) => sum + payment.amount, 0);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const value = amount.trim().replace(",", ".");
    if (!/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) <= 0) { setError("Укажите сумму в рублях, до двух знаков после запятой."); return; }
    setError(""); setNotice(""); setSaving(true);
    try {
      const row = await authenticated<Payment>("/api/admin/payroll", token, undefined, { recipient, date, amount: Math.round(Number(value) * 100), purpose });
      setGeneral(previous => previous.some(payment => payment.id === row.id) ? previous : [...previous, row]);
      setFilter(""); setRecipient(""); setAmount(""); setPurpose(""); setAdding(false);
      setNotice("Фактическая выплата сохранена.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось сохранить выплату."); }
    finally { setSaving(false); }
  }
  return <section className="payroll-ledger" aria-label="Зарплата и выплаты">
    <div className="fa-page-head">
      <div><h1>Выплаты по ЗП</h1><p>Прогноз для менеджера и история фактических выплат.</p></div>
      <button className="fa-primary" type="button" disabled={saving} onClick={() => {setAdding(true); setNotice("");}}>Добавить общую выплату</button>
    </div>
    {loadError && <p className="fa-error" role="alert">{loadError}</p>}
    {error && <p className="fa-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {adding && <form className="fa-card payroll-form" aria-label="Общая выплата без проекта" onSubmit={save}>
      <h2>Выплата без проекта</h2><p>Запись не меняет расходы или расчёты по заказам и не отправляет деньги.</p>
      <label>Кому<input required maxLength={120} value={recipient} onChange={event => setRecipient(event.target.value)} /></label>
      <label>Дата выплаты<input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
      <label>Сумма, ₽<input required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <label>За что или способ оплаты<input maxLength={280} value={purpose} onChange={event => setPurpose(event.target.value)} /></label>
      <div className="payroll-form-actions"><button type="button" className="fa-outline-button" disabled={saving} onClick={() => {setAdding(false);setError("");}}>Отмена</button>
      <button className="fa-primary" disabled={saving}>{saving ? "Сохраняем…" : "Сохранить выплату"}</button></div>
    </form>}
    <Forecast rows={forecast} loading={loading} failed={projects === null} projectPaymentsKnown={projectPayments !== null} />
    <h2 className="payroll-history-heading">История выплат</h2>
    <div className="payroll-filters">
      <label>Сотрудник<select value={filter} onChange={event => setFilter(event.target.value)}><option value="">Все сотрудники</option>{recipients.map(name => <option key={name}>{name}</option>)}</select></label>
      <div><strong>{loadError ? "Сумма видимых выплат" : "Фактически выплачено"}</strong><b>{loading ? "Загрузка…" : money(total)}</b></div>
    </div>
    {!loading && (shown.length ? <ul className="payroll-list">
      {shown.map(row => <li className="fa-card payroll-row" key={row.id}>
        <div><strong>{row.recipient}</strong><p>{row.purpose || "Выплата по зарплате"}</p><small>
          {row.projectId ? <a href={"/admin?project=" + encodeURIComponent(row.projectId)}>{row.projectName || "Карточка проекта"}</a> : "Общая выплата · без проекта"}
        </small></div>
        <div><b>{money(row.amount)}</b><small>{asDate(row.date)}</small></div>
      </li>)}
    </ul> : <p>{loadError ? "Доступных записей о выплатах нет." : "Пока нет записей о фактических выплатах."}</p>)}
  </section>;
}
