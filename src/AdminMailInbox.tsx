import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Mail } from "lucide-react";

type SavedLead = { id: string; status: string };
type Message = {
  id: string;
  email: string;
  name: string;
  subject: string;
  date: string | null;
  lead?: SavedLead;
};
type Inbox = { connected: boolean; email?: string; messages: Message[] };

export default function AdminMailInbox({ token, statuses, orders, onOpenLead, onOpenOrder }: {
  token: string;
  statuses: readonly string[];
  orders: { id: string; customer?: { name?: string; email?: string } }[];
  onOpenOrder: (id: string) => void;
  onOpenLead: (id: string) => void;
}) {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [status, setStatus] = useState(statuses[0]);
  const [orderId, setOrderId] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const selected = inbox?.messages.find(message => message.id === selectedId);
  const auth = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError("");
    fetch("/api/admin/mail", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: controller.signal,
    }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось загрузить почту.");
      if (!controller.signal.aborted) setInbox(result);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message || "Не удалось загрузить почту.");
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [token, refresh]);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/mail/connection", {
        method: "PUT",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ email: values.get("email"), password: values.get("password") }),
      });
      if (!response.ok) throw new Error((await response.json()).error || "Не удалось подключить почту.");
      form.reset();
      setEditing(false);
      setRefresh(value => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось подключить почту.");
      setBusy(false);
    }
  }

  async function saveLead() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/mail/lead", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ mailId: selected.id, email: selected.email, name: selected.name, subject: selected.subject, status }),
      });
      const lead = await response.json();
      if (!response.ok) throw new Error(lead.error || "Не удалось создать заявку.");
      onOpenLead(lead.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось создать заявку.");
    } finally { setBusy(false); }
  }

  async function saveOrder(targetOrderId?: string) {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/mail/order", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ mailId: selected.id, orderId: targetOrderId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось сохранить письмо.");
      onOpenOrder(result.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить письмо.");
    } finally { setBusy(false); }
  }

  const showConnection = editing || inbox?.connected === false;
  return <section className="fa-card" style={{ padding: 18, marginBottom: 16 }} aria-labelledby="admin-mail-title">
    <header className="fa-page-head">
      <div><h2 id="admin-mail-title"><Mail size={18} /> Яндекс Почта</h2>{inbox?.email && <p>{inbox.email}</p>}</div>
      <div className="fa-actions">
        <button type="button" className="fa-outline-button" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Обновить</button>
        {!showConnection && <button type="button" className="fa-outline-button" disabled={busy} onClick={() => setEditing(true)}>Подключение</button>}
      </div>
    </header>
    {busy && <p role="status">Загрузка…</p>}
    {error && <p className="fa-error" role="alert">{error}</p>}
    {showConnection && <form onSubmit={connect}>
      <label className="fa-field-label">Адрес ящика
        <input type="email" name="email" defaultValue={inbox?.email} maxLength={254} required disabled={busy} />
      </label>
      <label className="fa-field-label">Пароль приложения Яндекса
        <input type="password" name="password" autoComplete="new-password" maxLength={256} required disabled={busy} />
      </label>
      <button className="fa-primary" type="submit" disabled={busy}>Подключить почту</button>
    </form>}
    {inbox?.connected && !editing && <>
      {inbox.messages.length === 0 && <p>Во входящих пока нет писем с адресом отправителя.</p>}
      <div className="fa-leads-split">
        <div className="fa-inbox">
          {inbox.messages.map(message => <div key={message.id} className={`fa-lead-row ${selected?.id === message.id ? "selected" : ""}`}>
            <button type="button" className="fa-lead-open" disabled={busy} onClick={() => {
              setSelectedId(message.id);
              setOrderId("");
              setStatus(statuses[0]);
            }}>
              <span className="fa-lead-summary">
                <b>{message.subject}</b>
                <small>{message.name || message.email}{message.date ? ` · ${new Date(message.date).toLocaleDateString("ru-RU")}` : ""}</small>
                {message.lead && <small>{message.lead.status}</small>}
              </span>
            </button>
          </div>)}
        </div>
        {selected && <div className="fa-detail">
          <h3>{selected.subject}</h3>
          <p>{selected.name && `${selected.name} · `}{selected.email}</p>
          <label className="fa-field-label">Заказ для прикрепления письма
            <select value={orderId} disabled={busy} onChange={event => setOrderId(event.target.value)}>
              <option value="">Выберите заказ</option>
              {orders.map(order => <option key={order.id} value={order.id}>
                {order.customer?.name || order.customer?.email || "Заказ"} · {order.id}
              </option>)}
            </select>
          </label>
          <div className="fa-actions">
            <button type="button" className="fa-outline-button" disabled={busy || !orderId} onClick={() => void saveOrder(orderId)}>Прикрепить к заказу</button>
            <button type="button" className="fa-primary" disabled={busy} onClick={() => void saveOrder()}>Создать заказ из письма</button>
          </div>
          {selected.lead ? <button className="fa-primary" type="button" onClick={() => onOpenLead(selected.lead!.id)}>Открыть заявку</button> : <>
            <label className="fa-field-label">Статус заявки
              <select value={status} disabled={busy} onChange={event => setStatus(event.target.value)}>
                {statuses.map(value => <option key={value}>{value}</option>)}
              </select>
            </label>
            <button className="fa-primary" type="button" disabled={busy} onClick={() => void saveLead()}>Создать заявку</button>
          </>}
        </div>}
      </div>
    </>}
  </section>;
}
