import { useEffect, useState } from "react";

type Customer = {
  id: string; name: string; email: string; phone: string; crmContactId: string;
  notes: { id: string; text: string; date: string }[];
  orders: { id: string; date: string }[];
};
type Order = { id: string; crmNumber?: string; crmContactId?: string; customer?: { name?: string }; items?: { name: string }[] };
type Thread = { id: string; name?: string; handle?: string };
type Entry = { id: string; timestamp: string; subject: string; body: string; sender?: string };

export default function AdminCustomers({ initialId, token, orders, openOrder }: {
  initialId: string; token: string; orders: Order[]; openOrder: (id: string) => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [id, setId] = useState(initialId);
  const [search, setSearch] = useState("");
  const [newName, setNewName] = useState("");
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [timeline, setTimeline] = useState<Entry[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const customer = customers.find(item => item.id === id);
  const crmContactId = customer?.crmContactId;

  async function request<T>(suffix: string, method = "GET", data?: object, signal?: AbortSignal): Promise<T> {
    const response = await fetch("/api/admin/customers" + suffix, {
      method, signal, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: data ? JSON.stringify(data) : undefined,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result === null) throw new Error(result?.error || "Не удалось выполнить действие.");
    return result;
  }

  useEffect(() => {
    const controller = new AbortController();
    request<Customer[]>("", "GET", undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setCustomers(result);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    setTimeline([]);
    setHistoryError("");
    if (id && crmContactId) {
      request<Entry[]>(`/${id}/history`, "GET", undefined, controller.signal)
        .then(result => { if (!controller.signal.aborted) setTimeline(result); })
        .catch(reason => { if (!controller.signal.aborted) setHistoryError(reason.message); });
    }
    return () => controller.abort();
  }, [id, crmContactId, token]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Ошибка сохранения."); }
    finally { setBusy(false); }
  }

  async function save(data: object) {
    const updated = await request<Customer>(`/${id}`, "PATCH", data);
    setCustomers(previous => previous.map(item => item.id === id ? updated : item));
  }

  const label = (order: Order) => [order.crmNumber || order.id.slice(0, 8), order.customer?.name, order.items?.[0]?.name].filter(Boolean).join(" · ");
  const linkedOrders = orders.filter(order => customer?.orders.some(link => link.id === order.id) || (crmContactId && order.crmContactId === crmContactId));
  const history = [
    ...timeline,
    ...(customer?.notes.map(note => ({ id: note.id, timestamp: note.date, subject: "Заметка", body: note.text })) || []),
    ...(customer?.orders.map(link => ({ id: "order:" + link.id, timestamp: link.date, subject: "Заказ привязан", body: linkedOrders.find(order => order.id === link.id) ? label(linkedOrders.find(order => order.id === link.id)!) : link.id })) || []),
  ].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return <>
    <div className="fa-page-head"><div><h1>Клиенты</h1></div></div>
    {error && <p className="fa-error" role="alert">{error}</p>}
    <form className="fa-leads-toolbar" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        const created = await request<Customer>("", "POST", { name: newName });
        setCustomers(previous => [...previous, created]);
        setNewName("");
        setSearch("");
        setId(created.id);
      });
    }}>
      <label className="fa-leads-search"><input aria-label="Поиск клиентов" placeholder="Поиск по имени, почте или телефону" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label className="fa-leads-search"><input aria-label="Имя нового клиента" placeholder="Имя нового клиента" required maxLength={200} value={newName} onChange={event => setNewName(event.target.value)} /></label>
      <button className="fa-primary" disabled={busy}>Добавить клиента</button>
    </form>
    <div className={customer ? "fa-leads-split" : "fa-leads-split fa-leads-empty"}>
      <section className="fa-card fa-inbox" aria-label="Список клиентов">
        {customers.length === 0 && <p className="fa-lead-empty">Добавьте клиента, чтобы собрать его заказы и переписку.</p>}
        {customers.filter(item => `${item.name} ${item.email} ${item.phone}`.toLowerCase().includes(search.trim().toLowerCase())).map(item =>
          <div className={`fa-lead-row ${item.id === id ? "selected" : ""}`} key={item.id}>
            <button type="button" className="fa-lead-open" onClick={() => setId(item.id)}>
              <span className="fa-lead-summary"><b>{item.name}</b><small>{item.email || item.phone}</small></span>
            </button>
          </div>
        )}
      </section>
      {customer && <section key={customer.id} className="fa-card fa-detail fa-customer-detail">
        <h2>{customer.name}</h2>
        <form onSubmit={event => {
          event.preventDefault();
          const fields = Object.fromEntries(new FormData(event.currentTarget));
          void run(() => save({ ...fields, action: "profile" }));
        }}>
          <label className="fa-field-label">Имя<input name="name" required maxLength={200} defaultValue={customer.name} /></label>
          <label className="fa-field-label">Почта<input name="email" type="email" defaultValue={customer.email} /></label>
          <label className="fa-field-label">Телефон<input name="phone" type="tel" defaultValue={customer.phone} /></label>
          <button className="fa-outline-button" disabled={busy}>Сохранить контакты</button>
        </form>
        <h3>Заказы</h3>
        {linkedOrders.map(order => <p key={order.id}><button className="fa-outline-button" type="button" onClick={() => openOrder(order.id)}>{label(order)}</button></p>)}
        <form onSubmit={event => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("order");
          void run(() => save({ action: "order", value }));
        }}>
          <label className="fa-field-label">Привязать заказ<select name="order" required defaultValue="">
            <option value="">Выберите заказ</option>
            {orders.filter(order => !linkedOrders.includes(order)).map(order => <option key={order.id} value={order.id}>{label(order)}</option>)}
          </select></label>
          <button className="fa-outline-button" disabled={busy}>Привязать</button>
        </form>
        <h3>Telegram</h3>
        {crmContactId && <p>Диалог привязан.</p>}
        <button type="button" className="fa-outline-button" disabled={busy} onClick={() => void run(async () => setThreads(await request<Thread[]>("/telegram")))}>Загрузить диалоги из CRM</button>
        {threads && (threads.length ? <form onSubmit={event => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("thread");
          void run(() => save({ action: "telegram", value }));
        }}>
          <label className="fa-field-label">Диалог Telegram<select name="thread" required defaultValue={crmContactId || ""}>
            <option value="">Выберите диалог</option>
            {threads.map(thread => <option key={thread.id} value={thread.id}>{[thread.name, thread.handle].filter(Boolean).join(" · ") || thread.id}</option>)}
          </select></label>
          <button className="fa-outline-button" disabled={busy}>Связать с клиентом</button>
        </form> : <p>В подключённой CRM пока нет диалогов Telegram.</p>)}
        <h3>История</h3>
        <form onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const value = new FormData(form).get("note");
          void run(async () => { await save({ action: "note", value }); form.reset(); });
        }}>
          <label className="fa-field-label">Заметка<textarea name="note" rows={3} required maxLength={4000} /></label>
          <button className="fa-primary" disabled={busy}>Добавить заметку</button>
        </form>
        {historyError && <p className="fa-error" role="alert">{historyError}</p>}
        {history.map(entry => <article key={entry.id} style={{ marginTop: 16, overflowWrap: "anywhere" }}>
          <small>{new Date(entry.timestamp).toLocaleString("ru-RU")}{'sender' in entry && entry.sender ? ` · ${entry.sender}` : ""}</small>
          <h4>{entry.subject}</h4>
          <p style={{ whiteSpace: "pre-wrap" }}>{entry.body}</p>
        </article>)}
      </section>}
    </div>
  </>;
}
