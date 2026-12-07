import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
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

export default function AdminPayroll({ token }: { token: string }) {
  const [general, setGeneral] = useState<Payment[]>([]);
  const [projectPayments, setProjectPayments] = useState<Payment[]>([]);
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
      ]);
      if (controller.signal.aborted) return;
      const [a, b] = results;
      if (a.status === "fulfilled") setGeneral(a.value);
      if (b.status === "fulfilled") setProjectPayments(b.value);
      const failures = [a.status === "rejected" && "общие выплаты", b.status === "rejected" && "выплаты по проектам"].filter(Boolean);
      setLoadError(failures.length ? "Не загрузились: " + failures.join(", ") + ". Показаны доступные записи." : "");
      setLoading(false);
    }
    void load();
    return () => controller.abort();
  }, [token]);
  const all = useMemo(() => [...general, ...projectPayments].sort((a, b) => b.date.localeCompare(a.date) || a.recipient.localeCompare(b.recipient, "ru")), [general, projectPayments]);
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
  return <section className="payroll-ledger" aria-label="Фактические выплаты">
    <div className="fa-page-head">
      <div><h1>Выплаты по ЗП</h1><p>Только уже выплаченные суммы. Расчётные доли по-прежнему находятся в карточках проектов.</p></div>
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
