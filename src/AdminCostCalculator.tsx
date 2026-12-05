import { useState } from "react";
import "./AdminCostCalculator.css";

type Product = { sku: string; name: string; price: string };
type Row = Product & { id: string; quantity: string };
type Draft = { catalog: Product[]; materials: Row[]; labor: string; shipping: string; packing: string; units: string; revenue: string; otherCosts: string; masters: string };
const key = "satori-manager-cost-v1";
const initial: Draft = { catalog: [], materials: [], labor: "", shipping: "", packing: "", units: "1", revenue: "", otherCosts: "", masters: "" };
const number = (value: string) => Number(value.replace(/\s/g, "").replace(",", "."));
const money = (value: number) => value.toLocaleString("ru-RU", { style: "currency", currency: "RUB" });
const sum = (value: string) => Math.max(0, number(value) || 0);

const orderPolicy = { manager: 35, eachMaster: 15, companyReserve: 15, adsAndServers: 10_000 } as const;

export function calculateOrderSplit(revenue: number, direct: number, other: number, masters: number) {
  if ([revenue, direct, other].some(value => !Number.isFinite(value) || value < 0 || value > 1e10)
      || !Number.isSafeInteger(masters) || masters < 0 || masters > 1000) return null;
  const cents = (value: number) => Math.round(value * 100);
  const fixed = cents(orderPolicy.adsAndServers);
  const costs = cents(direct) + cents(other) + fixed;
  const profit = cents(revenue) - costs;
  const percentage = (rate: number) => Math.round(Math.max(profit, 0) * rate / 100);
  const manager = percentage(orderPolicy.manager);
  const master = percentage(orderPolicy.eachMaster);
  const companyReserve = percentage(orderPolicy.companyReserve);
  const allMasters = master * masters;
  const rateTotal = orderPolicy.manager + masters * orderPolicy.eachMaster + orderPolicy.companyReserve;
  return {
    costs: costs / 100, profit: profit / 100, manager: manager / 100, master: master / 100,
    allMasters: allMasters / 100, companyReserve: companyReserve / 100,
    retained: (profit - manager - allMasters - companyReserve) / 100, rateTotal
  };
}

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
  const split = draft.revenue.trim() && draft.masters.trim()
    ? calculateOrderSplit(number(draft.revenue), total, number(draft.otherCosts), number(draft.masters))
    : null;
  const matches = query.trim() ? draft.catalog.filter(product => `${product.sku} ${product.name}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12) : [];

  return <div className="fa-manager-cost">
    <div className="fa-page-head"><div><h1>Себестоимость</h1><p>Расчёт затрат на изделие или партию.</p></div></div>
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
        {([["labor", "Работа по фиксированной оплате, ₽"], ["shipping", "Доставка, ₽"], ["packing", "Упаковка, ₽"], ["units", "Изделий в партии"]] as const).map(([field, label]) =>
          <label className="fa-field-label" key={field}>{label}<input type="number" min={field === "units" ? 1 : 0} step={field === "units" ? 1 : "any"} value={draft[field]} onChange={event => change({ [field]: event.target.value })} /></label>)}
      </div>
      <p>Себестоимость партии: <strong>{money(total)}</strong></p>
      <p>На одно изделие: <strong>{Number.isInteger(units) && units > 0 ? money(total / units) : "Укажите количество изделий"}</strong></p>
    </section>
    <section className="fa-card" style={{ padding: 18, marginTop: 16 }}>
      <h2>Распределение прибыли по заказу</h2>
      <p>Менеджеру <strong>{orderPolicy.manager}%</strong>, каждому мастеру <strong>{orderPolicy.eachMaster}%</strong>, в резерв компании на кредитное плечо <strong>{orderPolicy.companyReserve}%</strong>. Все доли считаются с одной суммы: выручка минус себестоимость, налоги, прочие расходы и <strong>{money(orderPolicy.adsAndServers)}</strong> на рекламу и серверы. Это фиксированный расход на заказ, не на изделие.</p>
      <div className="fa-leads-toolbar">
        <label className="fa-field-label">Выручка за весь заказ, ₽<input type="number" min="0" max="10000000000" step="0.01" value={draft.revenue} onChange={event => change({ revenue: event.target.value })} /></label>
        <label className="fa-field-label">Налоги и прочие расходы, ₽<input type="number" min="0" max="10000000000" step="0.01" value={draft.otherCosts} onChange={event => change({ otherCosts: event.target.value })} /></label>
        <label className="fa-field-label">Мастеров с долей 15%<input type="number" min="0" max="1000" step="1" value={draft.masters} onChange={event => change({ masters: event.target.value })} /></label>
      </div>
      <p>Не добавляй рекламу, серверы и процентные выплаты в другие расходы повторно. Здесь считается план по заказу, деньги не начисляются и не переводятся.</p>
      {!draft.revenue.trim() || !draft.masters.trim() ? <p>Укажи выручку и число мастеров (0, если их долей в заказе нет).</p>
        : !split ? <p className="fa-error" role="alert">Проверь суммы и целое число мастеров.</p>
          : <div aria-live="polite">
              <p>Расходы до распределения: <strong>{money(split.costs)}</strong></p>
              <p>Прибыль до распределения: <strong>{money(split.profit)}</strong></p>
              <p>Менеджеру: <strong>{money(split.manager)}</strong></p>
              <p>{number(draft.masters) > 0 ? <>Каждому мастеру: <strong>{money(split.master)}</strong> · всем мастерам: <strong>{money(split.allMasters)}</strong></> : <>Мастерам: <strong>{money(0)}</strong></>}</p>
              <p>Кредитное плечо компании: <strong>{money(split.companyReserve)}</strong></p>
              <p>{split.retained < 0 ? "Не хватает" : "Свободный остаток"}: <strong>{money(Math.abs(split.retained))}</strong></p>
              {split.rateTotal > 100 && <p className="fa-error" role="alert">Доли дают {split.rateTotal}% прибыли. С этим числом мастеров ставки превышают 100%: расчёт нельзя использовать для выплат без изменения условий.</p>}
              {split.profit <= 0 && <p>Нет положительной прибыли для процентных выплат.</p>}
            </div>}
    </section>
  </div>;
}
