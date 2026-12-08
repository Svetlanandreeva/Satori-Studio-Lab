import { adminDateKey } from "./adminDate.mjs";
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ExternalLink, Plus, Search } from "lucide-react";
import "./AdminManager.css";
import { scriptFor, starterScripts } from "./adminManagerScripts.mjs";
import { isToday, managerNote, managerResult, outcomes } from "./adminManagerQueue.mjs";

const STATES = { write: "Написать", pause: "Ждём", clarify: "Уточнить", done: "Готово" } as const;
const CHANNELS = { mail: "Почта", telegram: "Telegram", vk: "ВКонтакте", phone: "Телефон", other: "Другой" } as const;
type State = keyof typeof STATES;
type Channel = keyof typeof CHANNELS;
type Draft = { title: string; contact: string; instruction: string; source: string; sourceUrl: string; dueDate: string; status: State; channel: Channel };
type Row = Draft & { id: string; createdAt: string; updatedAt: string };
type Filter = "active" | "due" | "done";

const blank: Draft = { title: "", contact: "", instruction: "", source: "", sourceUrl: "", dueDate: "", status: "write", channel: "other" };
const API = "/api/admin/manager";
const filters = { due: "На сегодня", active: "Все открытые", done: "Готово" } as const;
type Outcome = keyof typeof outcomes;
const quietMark = /ход за нами|^не писать|не писать повторно|не напоминать|только внутренн/i;
const today = adminDateKey;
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
  const [filter, setFilter] = useState<Filter>("due");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [result, setResult] = useState<{ id: string; key: Outcome | ""; note: string; when: string } | null>(null);
  const date = today();
  const stats = useMemo(() => ({
    active: rows.filter(row => row.status !== "done").length,
    due: rows.filter(row => isToday(row, date)).length,
  }), [rows, date]);
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("ru");
    return rows.filter(row => {
      if (filter === "active" && row.status === "done") return false;
      if (filter === "due" && !isToday(row, date)) return false;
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
    setResult(null);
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
      if (filter === "done" && row.status !== "done") setFilter("active");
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

  async function saveResult(event: FormEvent, row: Row) {
    event.preventDefault();
    if (busy || !result?.key || result.id !== row.id) return;
    setError(""); setNotice("");
    try {
      const patch = managerResult(row, result.key, date, result.note, result.when) as Partial<Draft>;
      setBusy(true);
      const saved = await request<Row>(token, `/${encodeURIComponent(row.id)}`, "PATCH", patch);
      setRows(old => old.map(item => item.id === saved.id ? saved : item));
      setResult(null);
      setNotice(`${saved.title}: результат сохранён.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось записать результат."); }
    finally { setBusy(false); }
  }

  return <section className="manager-queue" aria-label="Очередь менеджера">
    <header className="fa-page-head">
      <div><h1>Менеджер</h1><p>Открой переписку → сделай следующий шаг → запиши результат.</p></div>
      <button className="fa-outline-button" type="button" disabled={busy || loading} onClick={() => open()}><Plus size={16}/> Новая задача</button>
    </header>
    <div className="manager-summary" aria-label="Список задач">
      {Object.entries(filters).map(([id, label]) => <button key={id} type="button" className={filter === id ? "fa-primary" : "fa-outline-button"} aria-pressed={filter === id} onClick={() => {setFilter(id as Filter); setResult(null); setQuery("");}}>{label}{id === "due" ? ` · ${stats.due}` : id === "active" ? ` · ${stats.active}` : ""}</button>)}
    </div>
    <details className="fa-card manager-start">
      <summary>Как работать и где взять готовые тексты</summary>
      <ol>
        <li>Открой последнюю переписку. Если клиент уже ответил или кто-то из студии ему написал, не отправляй повторное сообщение.</li>
        <li>Сделай только то, что указано в карточке. Кнопка копирует текст, но ничего не отправляет.</li>
        <li>Нажми «Записать результат» и выбери, что произошло.</li>
      </ol>
      <p className="manager-escalate"><b>Передай Светлане:</b> цену, скидки, сроки, оплату, договор и претензии. Если нужно ответить: «Спасибо, уточню у Светланы и вернусь к вам».</p>
      {starterScripts.map(item => <ManagerScript key={item.label} {...item}/>)}
    </details>
    {error && !result && <p className="fa-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {editor && <form className="fa-card manager-editor" onSubmit={save} aria-label={editor === "new" ? "Новый контакт" : "Редактирование контакта"}>
      <h2>{editor === "new" ? "Новый контакт" : "Редактирование контакта"}</h2>
      <div className="manager-editor-grid">
        <label>Клиент или проект<input autoFocus required maxLength={200} value={draft.title} onChange={event => field("title",event.target.value)}/></label>
        <label>Контакт<input placeholder="Email, телефон или @username" maxLength={260} value={draft.contact} onChange={event => field("contact",event.target.value)}/></label>
        <label>Канал<select value={draft.channel} onChange={event => field("channel",event.target.value as Channel)}>{Object.entries(CHANNELS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Статус<select value={draft.status} onChange={event => field("status",event.target.value as State)}>{Object.entries(STATES).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Когда проверить снова<input type="date" value={draft.dueDate} onChange={event => field("dueDate",event.target.value)}/></label>
        <label>Источник<input placeholder="Например, переписка в рабочей почте" maxLength={200} value={draft.source} onChange={event => field("source",event.target.value)}/></label>
        <label className="manager-wide">Ссылка на источник<input type="url" maxLength={1000} placeholder="https://" value={draft.sourceUrl} onChange={event => field("sourceUrl",event.target.value)}/></label>
        <label className="manager-wide">Что сделать дальше и история<textarea rows={3} maxLength={2500} value={draft.instruction} onChange={event => field("instruction",event.target.value)}/></label>
      </div>
      <div className="manager-editor-actions">
        {editor !== "new" && <button className="fa-outline-button manager-delete" type="button" disabled={busy} onClick={remove}>Удалить</button>}
        <button className="fa-outline-button" type="button" disabled={busy} onClick={() => {setEditor(null); setError("");}}>Отмена</button>
        <button className="fa-primary" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</button>
      </div>
    </form>}
    <div className="manager-filters" id="manager-work-queue">
      <label><Search size={16}/><input aria-label="Поиск по очереди менеджера" placeholder="Найти клиента или задачу" value={query} onChange={event => setQuery(event.target.value)}/></label>
    </div>
    {loading ? <p role="status">Загружаем задачи…</p> : shown.length ? <ul className="manager-list" aria-label="Задачи">
      {shown.map(row => {
        const {instruction, results} = managerNote(row.instruction);
        const waiting = row.status === "pause" || (row.status !== "done" && !!row.dueDate && row.dueDate > date);
        const blocked = quietMark.test(instruction);
        const script = !waiting && !blocked ? scriptFor({...row, instruction}) : null;
        const summary = row.status === "done" ? "Задача закрыта" : waiting ? (row.dueDate ? "Не пиши повторно. Проверь переписку в указанную дату." : "Не пиши повторно. Пока задача на паузе.") : blocked ? "Не пиши клиенту. Сначала выполни внутренний шаг." : row.status === "clarify" ? "Сначала уточни, что нужно сделать. Если неясно, спроси Светлану." : "Открой переписку и проверь, нет ли свежего ответа.";
        return <li className="fa-card manager-row manager-simple-row" key={row.id}>
          <div className="manager-task-top">
            <h2>{row.title}</h2><strong>{STATES[row.status]}</strong>
          </div>
          <div className="manager-task-details">
            <p>{CHANNELS[row.channel]}{row.contact && ` · ${row.contact}`}{row.dueDate && ` · Проверить ${displayDate(row.dueDate)}`}</p>
            <p className="manager-next">{summary}</p>
            {!!results.length && <p><b>Последний результат:</b> {results.at(-1)}</p>}
            {instruction && <details className="manager-context" open={!waiting && row.status !== "done"}><summary>Что сделать по этой задаче</summary><p className="manager-instruction">{instruction}</p></details>}
            {row.sourceUrl ? <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">Открыть переписку / источник <ExternalLink size={14}/></a> : row.source && <p>{row.source}</p>}
            {script && <ManagerScript {...script}/>}
            {results.length > 0 && <details className="manager-context"><summary>Что уже сделали ({results.length})</summary><ul>{[...results].reverse().map((entry, index) => <li key={index}>{entry}</li>)}</ul></details>}
          </div>
          <div className="manager-task-actions">
            {row.status !== "done" && <button className="fa-primary" type="button" aria-label={`Записать результат: ${row.title}`} disabled={busy} onClick={() => {setEditor(null); setResult({id: row.id, key: "", note: "", when: ""}); setError("");}}>Записать результат</button>}
            <button className="fa-outline-button" type="button" aria-label={`Изменить карточку: ${row.title}`} disabled={busy} onClick={() => {open(row); document.querySelector(".manager-start")?.scrollIntoView({block: "start"});}}>Изменить карточку</button>
          </div>
          {result?.id === row.id && <form className="manager-result" onSubmit={event => saveResult(event, row)} aria-label={`Результат: ${row.title}`}>
            <label>Что произошло?<select required value={result.key} onChange={e => setResult({...result, key: e.target.value as Outcome | ""})}>
              <option value="">Выбери вариант</option>{Object.entries(outcomes).map(([key, data]) => <option value={key} key={key}>{data.label}</option>)}
            </select></label>
            {result.key && <p>{outcomes[result.key].hint}</p>}
            {result.key === "wait" && <label>Когда проверить снова<input type="date" required value={result.when} onChange={e => setResult({...result, when: e.target.value})}/></label>}
            <label>Комментарий <span>(необязательно)</span><textarea rows={2} maxLength={400} value={result.note} onChange={e => setResult({...result, note: e.target.value})}/></label>
            {error && <p role="alert" className="fa-error">{error}</p>}
            <div className="manager-task-actions"><button className="fa-primary" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить результат"}</button><button type="button" className="fa-outline-button" disabled={busy} onClick={() => {setResult(null); setError("");}}>Отмена</button></div>
          </form>}
        </li>;
      })}
    </ul> : !error && <p className="fa-card manager-empty">{query ? "Ничего не найдено." : filter === "due" ? "На сегодня задач нет. Если нужно, посмотри «Все открытые»." : filter === "done" ? "Закрытых задач пока нет." : "Открытых задач пока нет."}</p>}
  </section>;
}
