import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { CalendarClock, ExternalLink, Plus, Search } from "lucide-react";
import "./AdminManager.css";
import { scriptFor, starterScripts } from "./adminManagerScripts.mjs";

const STATES = { write: "Написать", pause: "Пауза", clarify: "Уточнить", done: "Готово" } as const;
const CHANNELS = { mail: "Почта", telegram: "Telegram", vk: "ВКонтакте", phone: "Телефон", other: "Другой" } as const;
type State = keyof typeof STATES;
type Channel = keyof typeof CHANNELS;
type Draft = { title: string; contact: string; instruction: string; source: string; sourceUrl: string; dueDate: string; status: State; channel: Channel };
type Row = Draft & { id: string; createdAt: string; updatedAt: string };
type Filter = "active" | "due" | State;

const blank: Draft = { title: "", contact: "", instruction: "", source: "", sourceUrl: "", dueDate: "", status: "write", channel: "other" };
const API = "/api/admin/manager";
const filters: Record<Filter, string> = { active: "Открытые", due: "Пора связаться", write: "Написать", clarify: "Уточнить", pause: "Пауза", done: "Готово" };
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const displayDate = (date: string) => date ? new Date(date + "T00:00:00Z").toLocaleDateString("ru-RU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }) : "Без даты";
const draftFor = (row: Row): Draft => ({ title: row.title, contact: row.contact, instruction: row.instruction, source: row.source, sourceUrl: row.sourceUrl, dueDate: row.dueDate, status: row.status, channel: row.channel });

async function request<T>(token: string, suffix = "", method = "GET", data?: Partial<Draft>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(API + suffix, {
    method, signal, cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(data ? { "Content-Type": "application/json" } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  if (response.status === 401) throw new Error("Сессия истекла. Войди в админку снова.");
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "Не удалось выполнить действие.");
  }
  return response.status === 204 ? undefined as T : response.json();
}

function ManagerScript({ label, text }: { label: string; text: string }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setFeedback("Скопировано."); }
    catch { setFeedback("Не скопировалось. Выдели текст и скопируй вручную."); }
  }
  return <details className="manager-script">
    <summary>{label}</summary>
    <p>{text}</p>
    <button className="fa-outline-button" type="button" onClick={copy} aria-label={`Скопировать: ${label}`}>Скопировать текст</button>
    <span role="status">{feedback}</span>
  </details>;
}

export default function AdminManager({ token }: { token: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<Filter>("active");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const date = today();
  const stats = useMemo(() => ({
    active: rows.filter(row => row.status !== "done").length,
    due: rows.filter(row => row.status !== "done" && row.dueDate && row.dueDate <= date).length,
  }), [rows, date]);
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("ru");
    return rows.filter(row => {
      if (filter === "active" && row.status === "done") return false;
      if (filter === "due" && (row.status === "done" || !row.dueDate || row.dueDate > date)) return false;
      if (filter !== "active" && filter !== "due" && row.status !== filter) return false;
      return !q || [row.title,row.contact,row.source,row.instruction].some(text => (text || "").toLocaleLowerCase("ru").includes(q));
    }).sort((a,b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || b.updatedAt.localeCompare(a.updatedAt));
  }, [rows, filter, query, date]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    request<Row[]>(token, "", "GET", undefined, controller.signal).then(setRows)
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token]);

  function open(row?: Row) {
    setError(""); setNotice("");
    setDraft(row ? draftFor(row) : blank);
    setEditor(row ? row.id : "new");
  }

  function field<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(old => ({ ...old, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy || !draft.title.trim()) return;
    setError(""); setNotice(""); setBusy(true);
    try {
      const row = await request<Row>(token, editor === "new" ? "" : `/${encodeURIComponent(editor)}`, editor === "new" ? "POST" : "PATCH", draft);
      setRows(old => old.some(item => item.id === row.id) ? old.map(item => item.id === row.id ? row : item) : [...old,row]);
      setFilter(row.status === "done" ? "done" : "active");
      setQuery("");
      setEditor(null); setNotice("Запись сохранена.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось сохранить запись."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (busy || !editor || editor === "new" || !window.confirm("Удалить запись? Восстановить её не получится.")) return;
    const id = editor;
    setBusy(true); setError(""); setNotice("");
    try {
      await request<void>(token, `/${encodeURIComponent(id)}`, "DELETE");
      setRows(old => old.filter(row => row.id !== id)); setEditor(null); setNotice("Запись удалена.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось удалить запись."); }
    finally { setBusy(false); }
  }

  return <section className="manager-queue" aria-label="Очередь менеджера">
    <header className="fa-page-head">
      <div><h1>Менеджер</h1><p>Кому написать, что уточнить и когда вернуться к разговору.</p></div>
      <button className="fa-primary" type="button" disabled={busy || loading} onClick={() => open()}><Plus size={16}/> Добавить контакт</button>
    </header>
    <section className="fa-card manager-start" aria-labelledby="manager-start-title">
      <h2 id="manager-start-title">Что делать каждый день</h2>
      <ol>
        <li><button className="fa-outline-button" type="button" onClick={() => {setQuery(""); setFilter("due"); document.getElementById("manager-work-queue")?.scrollIntoView({ block: "start" });}}>Открыть «Пора связаться»</button> Если список пуст, сегодня напоминать никому не нужно.</li>
        <li><b>Открой последнюю переписку.</b> Нажми ссылку в карточке. Если клиент уже ответил или кто-то из студии уже написал, второе сообщение не отправляй.</li>
        <li><b>Сделай только то, что указано в карточке.</b> «Написать»: ответь в той же переписке. «Уточнить»: сначала проверь указанный вопрос. «Пауза»: не пиши, на назначенную дату только проверь, нет ли новостей. «Готово»: ничего не делать.</li>
        <li><b>Запиши результат.</b> Нажми «Записать результат». В поле «Следующий шаг или комментарий» допиши с новой строки дату, что произошло и кто теперь отвечает. Например: «5 декабря: клиент прислал размеры. Передала Светлане на расчёт». Обнови статус и дату следующего шага, если она известна. Нажми «Сохранить».</li>
      </ol>
      <p className="manager-escalate"><b>Передай Светлане:</b> запрос цены, скидки или срочного срока, вопрос по счёту, оплате, договору или претензии. Сама ничего не обещай. Можно ответить: «Спасибо, уточню у Светланы и вернусь к вам».</p>
      <details className="manager-starter-scripts"><summary>Готовые сообщения на каждый день</summary>
        <p>Выбирай текст только если он подходит к последнему сообщению клиента. «Скопировать текст» ничего не отправляет.</p>
        {starterScripts.map(item => <ManagerScript key={item.label} {...item}/>)}
      </details>
    </section>
    <div className="manager-summary"><span><CalendarClock size={16}/> Открыто: <b>{stats.active}</b></span><span>Пора связаться: <b>{stats.due}</b></span></div>
    {error && <p className="fa-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {editor && <form className="fa-card manager-editor" onSubmit={save} aria-label={editor === "new" ? "Новый контакт" : "Редактирование контакта"}>
      <h2>{editor === "new" ? "Новый контакт" : "Редактирование контакта"}</h2>
      <div className="manager-editor-grid">
        <label>Клиент или проект<input autoFocus required maxLength={200} value={draft.title} onChange={event => field("title",event.target.value)}/></label>
        <label>Контакт<input placeholder="Email, телефон или @username" maxLength={260} value={draft.contact} onChange={event => field("contact",event.target.value)}/></label>
        <label>Канал<select value={draft.channel} onChange={event => field("channel",event.target.value as Channel)}>{Object.entries(CHANNELS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Статус<select value={draft.status} onChange={event => field("status",event.target.value as State)}>{Object.entries(STATES).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Дата следующего касания<input type="date" value={draft.dueDate} onChange={event => field("dueDate",event.target.value)}/></label>
        <label>Источник<input placeholder="Например, переписка в рабочей почте" maxLength={200} value={draft.source} onChange={event => field("source",event.target.value)}/></label>
        <label className="manager-wide">Ссылка на источник<input type="url" maxLength={1000} placeholder="https://" value={draft.sourceUrl} onChange={event => field("sourceUrl",event.target.value)}/></label>
        <label className="manager-wide">Следующий шаг или комментарий<textarea rows={3} maxLength={2500} value={draft.instruction} onChange={event => field("instruction",event.target.value)}/></label>
      </div>
      <div className="manager-editor-actions">
        {editor !== "new" && <button className="fa-outline-button manager-delete" type="button" disabled={busy} onClick={remove}>Удалить</button>}
        <button className="fa-outline-button" type="button" disabled={busy} onClick={() => {setEditor(null); setError("");}}>Отмена</button>
        <button className="fa-primary" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</button>
      </div>
    </form>}
    <div className="manager-filters" id="manager-work-queue">
      <label><Search size={16}/><input aria-label="Поиск по очереди менеджера" placeholder="Поиск по клиенту или контакту" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <label>Статус<select aria-label="Фильтр очереди" value={filter} onChange={event => setFilter(event.target.value as Filter)}>{Object.entries(filters).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    {loading ? <p role="status">Загружаем очередь…</p> : shown.length ? <ul className="manager-list" aria-label="Контакты">
      {shown.map(row => { const script = scriptFor(row); return <li className="fa-card manager-row" key={row.id}>
        <div><h2>{row.title}</h2><p>{CHANNELS[row.channel]}{row.contact && ` · ${row.contact}`}</p>
          {row.instruction && <p className="manager-instruction"><b>Следующий шаг:</b> {row.instruction}</p>}
          {(row.sourceUrl || row.source) && <p>{row.sourceUrl ? <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">Переписка или документ{row.source && ` · ${row.source}`} <ExternalLink size={13}/></a> : row.source}</p>}
          {script && <ManagerScript {...script}/>}
        </div>
        <div className="manager-row-side">
          <span className={row.status !== "done" && row.dueDate && row.dueDate <= date ? "manager-due" : ""}>{displayDate(row.dueDate)}</span>
          <strong>{STATES[row.status]}</strong>
          <button className="fa-outline-button" type="button" aria-label={`Записать результат: ${row.title}`} disabled={busy} onClick={() => open(row)}>Записать результат</button>
        </div>
      </li>; })}
    </ul> : !error && <p className="fa-card manager-empty">{rows.length ? "Нет контактов по этому фильтру." : "Очередь пока пуста. Добавьте первый контакт."}</p>}
  </section>;
}
