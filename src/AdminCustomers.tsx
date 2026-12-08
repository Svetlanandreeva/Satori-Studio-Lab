import { useEffect, useRef, useState } from "react";
import "./styles/admin-customers.css";
import { adminDateKey } from "./adminDate.mjs";
import { money } from "./AdminProjectsPage";
import type { Project } from "./AdminProjectsPage";
import { formatCycleDate, formatCycleDays, salesCycleBasis, useSalesCycle } from "./customerSalesCycle";

type ContactPerson = { name: string; role: string; email: string; phone: string };
type Milestone = { id: string; date: string; subject: string; body: string; link?: string };
type Forecast = { id: string; status: "approved" | "pending" | "paused"; low: number; high: number; title?: string };

type Customer = {
  id: string; name: string; email: string; phone: string; crmContactId: string;
  notes: { id: string; text: string; date: string }[];
  orders: { id: string; date: string }[];
  contacts?: ContactPerson[];
  events?: Milestone[];
  leadIds?: string[];
  forecasts?: Forecast[] | null;
};
type Order = { id: string; projectId?: string; projectName?: string; crmNumber?: string; crmContactId?: string; customer?: { name?: string }; items?: { name: string }[]; amount?: number };
type Thread = { id: string; name?: string; handle?: string };
type Entry = { id: string; timestamp: string; subject: string; body: string; sender?: string };
type MailHistory = { state: "no-address" | "not-connected" | "ready" | "inbox-only"; entries: Entry[] };
const amount = (value: number) => value.toLocaleString("ru-RU") + " ₽";
const forecastLabels = { approved: "Согласовано · ждём оплаты", pending: "На согласовании", paused: "На паузе" };
const blankContact = (): ContactPerson => ({ name: "", role: "", email: "", phone: "" });

const historyFields = ["Запрос", "Ответ", "Обсудили", "Срок / следующий шаг"] as const;
const linesForEvent = (body: string) => {
  const values = new Map<string, string>();
  body.split("\n").forEach(line => {
    const key = historyFields.find(name => line.startsWith(name + ": "));
    if (key) values.set(key, line.slice(key.length + 2));
  });
  return values;
};
const tel = (phone: string) => phone.replace(/[^+\d]/g, "");

export default function AdminCustomers({ initialId, token, orders, openOrder }: {
  initialId: string; token: string; orders: Order[]; openOrder: (id: string) => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectError, setProjectError] = useState(false);
  const [panel, setPanel] = useState<"overview" | "history" | "contacts">("overview");
  const [id, setId] = useState(initialId);
  const [search, setSearch] = useState("");
  const [newName, setNewName] = useState("");
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [timeline, setTimeline] = useState<Entry[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyView, setHistoryView] = useState<"events" | "mail" | "telegram">("events");
  const [mail, setMail] = useState<MailHistory | null>(null);
  const [mailError, setMailError] = useState("");
  const [mailVersion, refreshMail] = useState(0);
  const [editingEvent, setEditingEvent] = useState<Milestone | null>(null);
  const [eventOpen, setEventOpen] = useState(false);
  const [people, setPeople] = useState<ContactPerson[]>([]);
  const details = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const customer = customers.find(item => item.id === id);
  const salesCycle = useSalesCycle(token, customers);
  const cycle = customer ? salesCycle.data?.byCustomer[customer.id] : undefined;
  const crmContactId = customer?.crmContactId;
  const addressSignature = JSON.stringify([customer?.email, ...(customer?.contacts || []).map(person => person.email)]);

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
    setProjectError(false);
    fetch("/api/admin/projects", { signal: controller.signal, cache: "no-store", headers: { Authorization: `Bearer ${token}` } })
      .then(async response => {
        if (!response.ok) throw new Error();
        const value = await response.json();
        if (!Array.isArray(value)) throw new Error();
        if (!controller.signal.aborted) setProjects(value);
      })
      .catch(() => { if (!controller.signal.aborted) setProjectError(true); });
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

  useEffect(() => {
    setPanel("overview");
    setHistoryView("events");
    setEditingEvent(null); setEventOpen(false);
    if (customer && window.matchMedia("(max-width: 760px)").matches) {
      details.current?.scrollIntoView({ block: "start" });
    }
  }, [customer?.id]);

  useEffect(() => { setPeople(customer?.contacts || []); }, [customer?.id, customer?.contacts]);

  useEffect(() => {
    if (!id || panel !== "history" || historyView !== "mail") return;
    const controller = new AbortController();
    setMail(null); setMailError("");
    request<MailHistory>(`/${id}/correspondence`, "GET", undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setMail(result); })
      .catch(reason => { if (!controller.signal.aborted) setMailError(reason.message); });
    return () => controller.abort();
  }, [id, panel, historyView, token, addressSignature, mailVersion]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Ошибка сохранения."); }
    finally { setBusy(false); }
  }

  async function save(data: object) {
    const updated = await request<Customer>(`/${id}`, "PATCH", data);
    setCustomers(previous => previous.map(item => item.id === id ? { ...item, ...updated } : item));
  }

  const label = (order: Order) => [order.crmNumber || order.id.slice(0, 8), order.projectName || order.items?.[0]?.name || order.customer?.name].filter(Boolean).join(" · ");
  const linkedOrders = orders.filter(order => customer?.orders.some(link => link.id === order.id) || (crmContactId && order.crmContactId === crmContactId));
  const history: (Entry & { link?: string; dateOnly?: boolean })[] = [
    ...(customer?.events || []).map(event => ({ ...event, timestamp: event.date, dateOnly: true })),

  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const last = history.at(-1);
  const lastFields = linesForEvent(last?.body || "");
  const linkedProjectIds = new Set(linkedOrders.flatMap(order => order.projectId ? [order.projectId] : []));
  const orderIds = new Set(linkedOrders.map(order => order.id));
  const leadIds = new Set(customer?.leadIds ?? []);
  const clientProjects = (projects ?? []).filter(project => linkedProjectIds.has(project.id) ||
    (!!project.orderId && orderIds.has(project.orderId)) || (!!project.leadId && leadIds.has(project.leadId)));
  const paidTotal = (project: Project) => (project.payments ?? []).reduce((value, row) => value + row.amount, 0);
  const actualReceived = clientProjects.reduce((value, project) => value + paidTotal(project), 0);
  const activeProductions = clientProjects.filter(project => !["done","canceled","on-hold"].includes(project.status ?? "") && paidTotal(project) > 0);
  const recentRequest = [...history].reverse().map(entry => linesForEvent(entry.body).get("Запрос")).find(Boolean);
  const clientOrders = linkedOrders.filter(order => !order.projectId || !clientProjects.some(project => project.id === order.projectId || project.orderId === order.id));
  const startEvent = () => { setPanel("history"); setHistoryView("events"); setEditingEvent(null); setEventOpen(true); };
  const entries = historyView === "events" ? history : historyView === "mail" ? [...(mail?.entries || [])].sort((a,b) => a.timestamp.localeCompare(b.timestamp)) : [...timeline].sort((a,b) => a.timestamp.localeCompare(b.timestamp));
  const primaryAddress = customer?.email || customer?.contacts?.find(person => person.email)?.email;
  const visibleContacts = customer ? customer.contacts?.length ? customer.contacts :
    (customer.email || customer.phone ? [{ name: customer.name, role: "", email: customer.email, phone: customer.phone }] : []) : [];
  const eventValues = linesForEvent(editingEvent?.body || "");
  if (editingEvent && !eventValues.size) eventValues.set("Обсудили", editingEvent.body.replace(/\s+/g," ").trim());

  return <>
    <div className="fa-page-head"><div><h1>Клиенты</h1></div></div>
    {error && <p className="fa-error" role="alert">{error}</p>}
    <div className={`customer-tools${customer ? " customer-tools-selected" : ""}`}>
      <label className="fa-leads-search"><input aria-label="Поиск клиентов" placeholder="Поиск по имени, почте или телефону" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <details className="customer-create">
        <summary>Добавить клиента</summary>
        <form onSubmit={event => {
          event.preventDefault();
          void run(async () => {
            const created = await request<Customer>("", "POST", { name: newName });
            setCustomers(previous => [...previous, created]);
            setNewName("");
            setSearch("");
            setId(created.id);
          });
        }}>
          <label className="fa-field-label">Имя нового клиента<input required maxLength={200} value={newName} onChange={event => setNewName(event.target.value)} /></label>
          <button className="fa-primary" disabled={busy}>Сохранить клиента</button>
        </form>
      </details>
    </div>
    <div className={customer ? "fa-leads-split customer-split-selected" : "fa-leads-split fa-leads-empty"}>
      <section className="fa-card fa-inbox" aria-label="Список клиентов">
        {customers.length === 0 && <p className="fa-lead-empty">Добавьте клиента, чтобы собрать его заказы и переписку.</p>}
        {customers.filter(item => [item.name, item.email, item.phone, ...(item.contacts || []).flatMap(p => [p.name,p.email,p.phone])].join(" ").toLowerCase().includes(search.trim().toLowerCase())).map(item =>
          <div className={`fa-lead-row ${item.id === id ? "selected" : ""}`} key={item.id}>
            <button type="button" className="fa-lead-open" onClick={() => setId(item.id)}>
              <span className="fa-lead-summary"><b>{item.name}</b><small>{item.email || item.phone}</small></span>
            </button>
          </div>
        )}
      </section>
      {customer && <section ref={details} key={customer.id} className="fa-card fa-detail fa-customer-detail">
        <header className="customer-heading">
          <button type="button" className="fa-outline-button customer-back" onClick={() => setId("")}>← К списку клиентов</button>
          <h2>{customer.name}</h2>
        </header>
        <div className="customer-panel-switch" role="group" aria-label="Разделы карточки клиента">
          {([["overview","Сводка"],["history","Переписка"],["contacts","Контакты"]] as const).map(([key,label]) =>
            <button type="button" key={key} aria-pressed={panel === key} onClick={() => setPanel(key)}>{label}</button>)}
        </div>
        {panel === "overview" && <>
          <section className="customer-brief" aria-labelledby="customer-brief-title">
            <h3 id="customer-brief-title">Что хочет клиент</h3>
            <p>{recentRequest || "Запрос ещё не записан."}</p>
            {last && <p className="customer-last-event"><b>Последнее:</b> {last.subject}</p>}
            {lastFields.get("Срок / следующий шаг") && <p className="customer-next"><b>Следующий шаг</b>{lastFields.get("Срок / следующий шаг")}</p>}
            <button type="button" className="fa-primary" onClick={startEvent}>Записать договорённость</button>
          </section>
          <dl className="customer-key-figures">
            <div><dt>В работе</dt><dd>{projectError || !projects ? "—" : activeProductions.length}</dd><small>Проектов с оплатой</small></div>
            <div><dt>Получено</dt><dd>{projects && !projectError ? money(actualReceived) : "—"}</dd><small>По связанным проектам</small></div>
          </dl>
          {projectError && <p className="fa-helper" role="status">Проекты и оплаты сейчас недоступны.</p>}
          <h3>Ожидаемые поступления</h3>
          {customer.forecasts?.length ? <ul className="customer-finance">{customer.forecasts.map(f => <li key={f.id}>
            <span>{f.title ? `${f.title} · ` : ""}{forecastLabels[f.status]}</span><strong>{f.low === f.high ? amount(f.low) : amount(f.low) + " – " + amount(f.high)}</strong>
          </li>)}</ul> : <p className="fa-helper">{customer.forecasts === null ? "Прогноз из CRM пока недоступен." : "Суммы КП пока не указаны."}</p>}
          <p className="fa-helper">Полученные оплаты и закупки вносятся в карточке проекта.</p>
          <h3>Проекты {projects ? `· ${clientProjects.length}` : ""}</h3>
          {clientProjects.length > 0 ? <ul className="customer-project-links">{clientProjects.map(project => <li key={project.id}>
            <a href={`/admin?project=${encodeURIComponent(project.id)}`}>
              <b>{project.name}</b>
              <small>{project.status === "done" ? "Завершён" : project.status === "canceled" ? "Отменён" : project.status === "on-hold" ? "На паузе" : paidTotal(project) > 0 ? "В работе" : "Оплата не получена"}{project.price != null ? ` · ${money(project.price)}` : ""}</small>
            </a>
          </li>)}</ul> : projects && <p className="fa-helper">Связанных проектов пока нет.</p>}
          <h3>Заказы · {linkedOrders.length}</h3>
          {clientOrders.length ? clientOrders.map(order => <p key={order.id}>{order.projectId
            ? <a className="fa-outline-button" href={`/admin?project=${encodeURIComponent(order.projectId)}`}>{label(order)}</a>
            : <button className="fa-outline-button" type="button" onClick={() => openOrder(order.id)}>{label(order)}</button>}</p>)
            : <p className="fa-helper">{linkedOrders.length ? "Заказы открываются из списка проектов выше." : "Заказы пока не привязаны."}</p>}
          <details className="customer-link-order">
            <summary>Привязать существующий заказ</summary>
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
          </details>
          <details className="fa-customer-cycle">
            <summary>Время до сделки</summary>
            <p><strong>{salesCycle.failed ? "Данные недоступны" : !salesCycle.data ? "Загрузка…" :
              cycle?.days != null ? formatCycleDays(cycle.days) : "Недостаточно данных"}</strong></p>
            {cycle?.days != null && cycle.inbound && cycle.paid &&
              <p>{formatCycleDate(cycle.inbound)} → {formatCycleDate(cycle.paid)}</p>}
            <small>{salesCycleBasis}</small>
          </details>
        </>}
        {panel === "contacts" && <>
        <h3>Контакты</h3>
        {!visibleContacts.length && <p className="fa-helper">Контакты ещё не указаны.</p>}
        {!!visibleContacts.length && <ul className="customer-people">{visibleContacts.map((person, i) => <li key={i}>
          <strong>{person.name || person.email}</strong>{person.role && <small>{person.role}</small>}
          {person.email && <a href={`mailto:${person.email}`}>{person.email}</a>}{person.phone && <a href={`tel:${tel(person.phone)}`}>{person.phone}</a>}
        </li>)}</ul>}
        <details><summary>Редактировать контакты</summary>
        <form onSubmit={event => {
          event.preventDefault();
          const fields = Object.fromEntries(new FormData(event.currentTarget));
          void run(() => save({ ...fields, contacts: people, action: "profile" }));
        }}>
          <label className="fa-field-label">Имя<input name="name" required maxLength={200} defaultValue={customer.name} /></label>
          <label className="fa-field-label">Почта<input name="email" type="email" defaultValue={customer.email} /></label>
          <label className="fa-field-label">Телефон<input name="phone" type="tel" defaultValue={customer.phone} /></label>
          {people.map((person, index) => <fieldset className="customer-contact-edit" key={index}>
            <legend>Контакт {index + 1}</legend>
            {([["name","Имя контакта"],["role","Роль контакта"],["email","Почта контакта"],["phone","Телефон контакта"]] as const).map(([key,label]) =>
              <label className="fa-field-label" key={key}>{label}<input type={key === "email" ? "email" : key === "phone" ? "tel" : "text"} value={person[key]}
                onChange={event => setPeople(prev => prev.map((row,i) => i === index ? {...row,[key]:event.target.value} : row))} /></label>)}
            <button type="button" className="fa-outline-button" onClick={() => setPeople(prev => prev.filter((_,i) => i !== index))}>Убрать контакт {index + 1}</button>
          </fieldset>)}
          <button type="button" className="fa-outline-button" disabled={people.length >= 20} onClick={() => setPeople(prev => [...prev,blankContact()])}>Добавить контакт</button>
          <button className="fa-outline-button" disabled={busy}>Сохранить контакты</button>
        </form>
        </details>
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
        </>}
        {panel === "history" && <>
        <h3>История переписки и договорённостей</h3>
        <div className="customer-history-switch" role="group" aria-label="Источники истории">
          {([["events","Хронология"],["mail","Почта"],["telegram","Telegram"]] as const).map(([key,label]) =>
            <button key={key} type="button" className="fa-outline-button" aria-pressed={historyView === key} onClick={() => setHistoryView(key)}>{label}</button>)}
        </div>
        {historyView === "events" && <div className="customer-event-editor">
          <button type="button" className="fa-outline-button" onClick={() => {setEditingEvent(null);setEventOpen(!eventOpen || !!editingEvent);}}>{eventOpen && !editingEvent ? "Свернуть форму" : "Добавить событие"}</button>
          {eventOpen && <form key={editingEvent?.id || "create"} onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const body = historyFields.flatMap((name, index) => {
              const value = String(fields.get("part" + index) || "").replace(/\s+/g, " ").trim();
              return value ? [name + ": " + value] : [];
            }).join("\n");
            if (!body) { setError("Заполните хотя бы один пункт события."); return; }
            void run(async () => {
              await save({ action:"event", event: { id: editingEvent?.id, date: fields.get("date"), subject: fields.get("subject"), link: fields.get("link"), body } });
              setEditingEvent(null); setEventOpen(false);
            });
          }}>
            <p className="fa-helper">Запиши, что просит клиент, что уже ответила и что нужно сделать дальше.</p>
            <label className="fa-field-label">Дата события<input name="date" type="date" required defaultValue={editingEvent?.date || adminDateKey(new Date())} /></label>
            <label className="fa-field-label">Название события<input name="subject" required maxLength={250} placeholder="Например, отправили КП, ждём согласования" defaultValue={editingEvent?.subject} /></label>
            {historyFields.map((name,index) => <label key={name} className="fa-field-label">{name}<textarea name={"part" + index} rows={2} maxLength={850} defaultValue={eventValues.get(name)} /></label>)}
            <label className="fa-field-label">Ссылка на источник (необязательно)<input name="link" type="url" defaultValue={editingEvent?.link} /></label>
            <button className="fa-primary" disabled={busy}>Сохранить событие</button>
          </form>}
        </div>}
        {historyView === "mail" && <div className="customer-mail-actions">
          {!!primaryAddress && <a href={`https://mail.yandex.ru/#/search?request=${encodeURIComponent(primaryAddress)}`} target="_blank" rel="noreferrer">Искать переписку в Яндекс Почте ↗</a>}
          <button type="button" className="fa-outline-button" onClick={() => refreshMail(n => n + 1)}>Обновить почту</button>
          {mailError ? <p role="status">{mailError}</p> : !mail ? <p role="status">Загружаем письма…</p>
            : mail.state === "not-connected" ? <p>Почта не подключена в админке. Хронология доступна отдельно.</p>
            : mail.state === "no-address" ? <p>Добавьте адрес клиента.</p>
            : mail.state === "inbox-only" ? <p>Доступны входящие. Папка отправленных не распознана.</p> : null}
        </div>}
        {historyView === "telegram" && historyError && <p className="fa-error" role="alert">{historyError}</p>}
        {entries.length ? <ol className="customer-timeline">{entries.map(entry => <li key={entry.id}>
          <small>{("dateOnly" in entry && entry.dateOnly) ? new Date(entry.timestamp + "T12:00:00").toLocaleDateString("ru-RU") : new Date(entry.timestamp).toLocaleString("ru-RU")}{entry.sender ? ` · ${entry.sender}` : ""}</small>
          <h4>{entry.subject}</h4>
          {historyView === "events" && linesForEvent(entry.body).size ?
            <dl>{Array.from(linesForEvent(entry.body)).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p>{entry.body}</p>}
          {"link" in entry && typeof entry.link === "string" && /^https:\/\/(mail\.yandex\.ru|web\.telegram\.org|t\.me)\//.test(entry.link) && <a href={entry.link} target="_blank" rel="noreferrer">Открыть источник ↗</a>}
          {historyView === "events" && <button type="button" className="fa-outline-button fa-small" onClick={() => {
            setEditingEvent(customer.events?.find(row => row.id === entry.id) || null);
            setEventOpen(true);
            details.current?.querySelector(".customer-event-editor")?.scrollIntoView({block:"start"});
          }}>Редактировать событие</button>}
        </li>)}</ol> : historyView === "events" || (historyView === "mail" && mail?.state === "ready") ? <p className="fa-helper">Событий пока нет.</p> : null}
        {historyView === "events" && !!customer.notes.length && <details className="customer-previous-notes">
          <summary>Прежние заметки ({customer.notes.length})</summary>
          <ul>{customer.notes.map(note => <li key={note.id}><time>{new Date(note.date).toLocaleDateString("ru-RU")}</time><p>{note.text}</p></li>)}</ul>
        </details>}
        </>}
      </section>}
    </div>
  </>;
}
