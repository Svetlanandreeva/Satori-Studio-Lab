import { useState } from "react";
import "./AdminCostCalculator.css";

type Product = { sku: string; name: string; price: string };
type Row = Product & { id: string; quantity: string };
type Draft = { catalog: Product[]; materials: Row[]; labor: string; shipping: string; packing: string; units: string };
const key = "satori-manager-cost-v1";
const initial: Draft = { catalog: [], materials: [], labor: "", shipping: "", packing: "", units: "1" };
const number = (value: string) => Number(value.replace(/\s/g, "").replace(",", "."));
const money = (value: number) => value.toLocaleString("ru-RU", { style: "currency", currency: "RUB" });
const sum = (value: string) => Math.max(0, number(value) || 0);

function restore(): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved && Array.isArray(saved.catalog) && Array.isArray(saved.materials)) return { ...initial, ...saved };
  } catch { /* Start with an empty calculation if browser storage is unavailable. */ }
  return initial;
}

function readCatalog(content: string): Product[] {
  const lines = content.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const delimiter = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
  const result = new Map<string, Product>();
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const columns = line.match(new RegExp(`(?:^|${delimiter})(?:"(?:[^"]|"")*"|[^${delimiter}]*)`, "g"))
      ?.map((column, i) => (i ? column.slice(1) : column).trim().replace(/^"(.*)"$/, "$1").replace(/""/g, '"')) || [];
    const [sku, name, price] = columns;
    if (index === 0 && /^(артикул|sku)$/i.test(sku || "")) continue;
    if (columns.length !== 3 || !sku || !name || !price || !Number.isFinite(number(price)) || number(price) < 0) {
      throw new Error(`Строка ${index + 1}: нужны артикул, название и числовая цена в рублях.`);
    }
    result.set(sku, { sku, name, price: String(number(price)) });
  }
  if (!result.size) throw new Error("В прайсе нет позиций.");
  return [...result.values()];
}

export default function AdminCostCalculator() {
  const [draft, setDraft] = useState(restore);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { setError("Браузер не смог сохранить расчёт между визитами."); }
  }

  function add(product: Product = { sku: "", name: "", price: "" }) {
    change({ materials: [...draft.materials, { ...product, id: crypto.randomUUID(), quantity: "1" }] });
    setQuery("");
  }

  function update(id: string, patch: Partial<Row>) {
    change({ materials: draft.materials.map(row => row.id === id ? { ...row, ...patch } : row) });
  }

  const materials = draft.materials.reduce((total, row) => total + sum(row.price) * sum(row.quantity), 0);
  const total = materials + sum(draft.labor) + sum(draft.shipping) + sum(draft.packing);
  const units = number(draft.units);
  const matches = query.trim() ? draft.catalog.filter(product => `${product.sku} ${product.name}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12) : [];

  return <div className="fa-manager-cost">
    <div className="fa-page-head"><div><h1>Себестоимость</h1><p>Расчёт затрат на изделие или партию. Выплаты по фактическим оплатам и расходам смотри в разделе «Зарплаты» в <a href="/admin?section=projects">карточке проекта</a>.</p></div></div>
    {error && <p className="fa-error" role="alert">{error}</p>}
    <section className="fa-card" style={{ padding: 18, marginBottom: 16 }}>
      <h2>Прайс Лемана ПРО</h2>
      <label className="fa-field-label">Загрузить CSV или TSV
        <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={async event => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          if (!file) return;
          setError(""); setNotice("");
          try {
            if (file.size > 2 * 1024 * 1024) throw new Error("Выберите прайс до 2 МБ.");
            const catalog = readCatalog(await file.text());
            change({ catalog });
            setNotice(`Загружено позиций: ${catalog.length}`);
          } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось прочитать прайс."); }
          finally { input.value = ""; }
        }} />
      </label>
      <p>Столбцы файла в UTF-8: артикул, название, цена в ₽. В списке {draft.catalog.length} позиций.</p>
      {notice && <p role="status">{notice}</p>}
      <label className="fa-field-label">Найти материал<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Название или артикул" /></label>
      {query.trim() && (matches.length ? <ul>{matches.map(item => <li key={item.sku}><button type="button" className="fa-outline-button" onClick={() => add(item)}>{item.sku} · {item.name} · {money(sum(item.price))}</button></li>)}</ul> : <p>Позиции не найдены.</p>)}
    </section>
    <section className="fa-card" style={{ padding: 18, marginBottom: 16 }}>
      <h2>Материалы</h2>
      {draft.materials.map((row, i) => <fieldset key={row.id} className="fa-leads-toolbar">
        <legend>Позиция {i + 1}{row.sku && ` · ${row.sku}`}</legend>
        <label className="fa-field-label">Название<input value={row.name} onChange={event => update(row.id, { name: event.target.value })} /></label>
        <label className="fa-field-label">Количество<input type="number" min="0" step="any" value={row.quantity} onChange={event => update(row.id, { quantity: event.target.value })} /></label>
        <label className="fa-field-label">Цена за единицу, ₽<input type="number" min="0" step="any" value={row.price} onChange={event => update(row.id, { price: event.target.value })} /></label>
        <strong>{money(sum(row.price) * sum(row.quantity))}</strong>
        <button type="button" className="fa-outline-button" aria-label={`Убрать позицию ${i + 1}`} onClick={() => change({ materials: draft.materials.filter(item => item.id !== row.id) })}>Убрать</button>
      </fieldset>)}
      <button type="button" className="fa-outline-button" onClick={() => add()}>Добавить вручную</button>
      <p>Материалы: <strong>{money(materials)}</strong></p>
    </section>
    <section className="fa-card" style={{ padding: 18 }}>
      <h2>Расходы и итог</h2>
      <div className="fa-leads-toolbar">
        {([["labor", "Работа, ₽"], ["shipping", "Доставка, ₽"], ["packing", "Упаковка, ₽"], ["units", "Изделий в партии"]] as const).map(([field, label]) =>
          <label className="fa-field-label" key={field}>{label}<input type="number" min={field === "units" ? 1 : 0} step={field === "units" ? 1 : "any"} value={draft[field]} onChange={event => change({ [field]: event.target.value })} /></label>)}
      </div>
      <p>Себестоимость партии: <strong>{money(total)}</strong></p>
      <p>На одно изделие: <strong>{Number.isInteger(units) && units > 0 ? money(total / units) : "Укажите количество изделий"}</strong></p>
    </section>
  </div>;
}
