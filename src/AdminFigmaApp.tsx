import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { createPortal } from "react-dom";
import PortfolioAdminPage from "./PortfolioAdminPage";
import AdminProjectsPage from "./AdminProjectsPage";
import AdminOverview from "./AdminOverview";
import { addListBeforeDirectProject, adminDestination, putAdminRoute, readAdminRoute } from "./adminNavigation.mjs";
import AdminCostCalculator from "./AdminCostCalculator";
import AdminCustomers from "./AdminCustomers";
import AdminManager from "./AdminManager";
import AdminPayroll from "./AdminPayroll";
import AdminMailInbox from "./AdminMailInbox";
import "./AdminLeadsToolbar.css";
import AdminAdvertisingCabinet from "./AdminAdvertisingCabinet";
import AdminSettings from "./AdminSettings";
import {
  ArrowLeft, BarChart3, ChevronDown, Copy, ExternalLink, Home, Inbox, LogOut, Menu,
  PackageSearch, Pencil, Plus, Save, Search, Tag, Trash2, Upload, X,
  ClipboardList, FolderOpen, LayoutDashboard, Settings, Image as ImageIcon, Film, Check, Mail, Users, Calculator, CalendarClock,
} from "lucide-react";

const TOKEN_KEY = "satori_admin_token";
const CATEGORIES = ["Декор", "Лампы", "Украшения"];
const FULFILLMENT_STATUSES = ["Новый", "В работе", "Собран", "Отправлен клиенту", "Выполнен", "Отменён"];
const LEAD_STATUSES = ["Новая", "Связаться", "В работе", "Ожидаем ответ", "Завершена", "Отказ"] as const;

type AdminTab = "payroll" | "manager" | "cost" | "customers" | "mail" | "advertising" | "settings" | "overview" | "orders" | "leads" | "projects" | "portfolio" | "products" | "home" | "promocodes";
type HeroSlide = { type: "image" | "video"; url: string };
type GalleryItem = { id: string; url: string };

type Product = {
  id: number; name: string; nameEn?: string; category: string; price: number; img: string;
  imgs?: string[]; badge?: string; inStock: boolean; lead?: string; material?: string;
  dims?: string; weight?: string; description?: string; watt?: string;
  colorSwatches?: { color: string; img?: string }[]; createdAt?: number;
  limitedEdition?: boolean; editionNumber?: number; editionTotal?: number;
};

const fulfillmentLabel = (status: string) => status === "Выполнен" ? "Закрыт (выполнен)" : status;

type Order = {
  mailAttachments?: { id: string; subject: string; email: string }[];
  adminComments?: { id: string; text: string; createdAt: string }[];
  id: string; createdAt: string; status: string; fulfillmentStatus?: string; trackingCode?: string;
  amount: number; subtotal?: number; discount?: number; promoCode?: string;
  items?: Array<{ name: string; qty: number; price?: number; img?: string }>;
  customer?: Record<string, any>;
};

type Lead = {
  convertedCustomerId?: string;
  adminComments?: { id: string; text: string; createdAt: string }[];
  id: string; type: "custom" | "business" | "email"; createdAt: string; read?: boolean;
  name?: string; company?: string; phone?: string; email?: string; contact?: string;
  budget?: string; idea?: string; inquiryType?: string; volume?: string; comment?: string;
  referenceName?: string; referenceDataUrl?: string;
  status?: string; isSpam?: boolean; crmStatus?: string; crmNumber?: string;
};

type Promo = {
  code: string; type: "percent" | "fixed"; value: number; usageLimit?: number | null;
  usedCount?: number; active: boolean; createdAt?: string; applyTo?: string; minAmount?: number;
  startsAt?: string | null; endsAt?: string | null; oncePerClient?: boolean;
};

const fmtMoney = (n = 0) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(n);
const fmtDate = (value?: string | number) => value ? new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const normalGallery = (items: GalleryItem[]) => items.filter((x) => !x.url.includes("#home-cover-") && !x.url.includes("#inspiration-cover-"));

async function uploadFile(file: File, token: string) {
  const body = new FormData();
  body.append("photo", file);
  const res = await fetch("/api/admin/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось загрузить файл");
  return String(data.url);
}

function AdminLogin({ onLogin }: { onLogin: (token: string) => void }) {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); setLoading(true); setError("");
    try {
      const res = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка входа");
      localStorage.setItem(TOKEN_KEY, data.token); onLogin(data.token);
    } catch (e) { setError(e instanceof Error ? e.message : "Ошибка входа"); }
    finally { setLoading(false); }
  }
  return <div className="fa-login"><form onSubmit={submit} className="fa-login-card">
    <div className="fa-brand fa-brand-dark">SATORI</div><div className="fa-kicker">LAB / ADMIN</div>
    <h1>Вход в управление</h1><p>Каталог, заказы, заявки и главная витрина.</p>
    <input autoFocus type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Пароль" />
    {error && <div className="fa-error">{error}</div>}
    <button className="fa-primary" disabled={loading}>{loading ? "Входим…" : "Войти"}</button>
  </form></div>;
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <div className="fa-stat"><span>{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>;
}

function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "green" | "sand" | "red" }) {
  return <span className={`fa-badge fa-badge-${tone}`}>{children}</span>;
}

function ProductEditor({ initial, token, onCancel, onSaved, onDelete }: {
  initial: Product | null; token: string; onCancel: () => void; onSaved: () => void; onDelete?: () => void;
}) {
  const [form, setForm] = useState({
    name: initial?.name ?? "", nameEn: initial?.nameEn ?? "", category: initial?.category ?? "Декор",
    price: String(initial?.price ?? ""), img: initial?.img ?? "", imgs: initial?.imgs ?? [], badge: initial?.badge ?? "",
    inStock: initial?.inStock ?? true, lead: initial?.lead ?? "", material: initial?.material ?? "",
    dims: initial?.dims ?? "", weight: initial?.weight ?? "", watt: initial?.watt ?? "", description: initial?.description ?? "",
    limitedEdition: initial?.limitedEdition ?? false, editionNumber: String(initial?.editionNumber ?? ""), editionTotal: String(initial?.editionTotal ?? ""),
    colorSwatches: initial?.colorSwatches ?? [] as { color: string; img?: string }[],
  });
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const patch = (key: string, value: any) => setForm((f) => ({ ...f, [key]: value }));
  async function pickMain(e: ChangeEvent<HTMLInputElement>) { const file = e.target.files?.[0]; e.target.value=""; if (!file) return; setBusy(true); try { patch("img", await uploadFile(file, token)); } catch(e){setError(e instanceof Error?e.message:"Ошибка");} finally{setBusy(false);} }
  async function pickExtra(e: ChangeEvent<HTMLInputElement>) { const files=Array.from(e.target.files??[]); e.target.value=""; if(!files.length)return; setBusy(true); try { const urls=[]; for(const f of files) urls.push(await uploadFile(f,token)); patch("imgs", [...form.imgs,...urls]); } catch(e){setError(e instanceof Error?e.message:"Ошибка");} finally{setBusy(false);} }
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    const payload = { ...form, price: Number(form.price)||0, imgs: form.imgs, lead: form.inStock ? undefined : form.lead || undefined,
      editionNumber: form.limitedEdition ? Number(form.editionNumber)||undefined : undefined,
      editionTotal: form.limitedEdition ? Number(form.editionTotal)||undefined : undefined };
    const url = initial ? `/api/admin/products/${initial.id}` : "/api/admin/products";
    try { const res=await fetch(url,{method:initial?"PUT":"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(payload)}); if(!res.ok) throw new Error("Не удалось сохранить товар"); onSaved(); }
    catch(e){setError(e instanceof Error?e.message:"Ошибка");} finally{setBusy(false);}
  }
  return <div className="fa-editor-page">
    <button className="fa-back" onClick={onCancel}><ArrowLeft size={14}/> Все товары</button>
    <div className="fa-page-head"><div><h1>{initial?.name || "Новый товар"}</h1><p>{initial ? `Редактирование товара #${initial.id}` : "Добавление новой позиции в каталог"}</p></div><button className="fa-primary fa-desktop-save" form="product-editor"><Save size={14}/> Сохранить товар</button></div>
    <form id="product-editor" onSubmit={save} className="fa-product-editor">
      <section className="fa-card fa-form-card"><div className="fa-section-label">ОСНОВНАЯ ИНФОРМАЦИЯ</div>
        <div className="fa-form-grid">
          <label>НАЗВАНИЕ<input required value={form.name} onChange={e=>patch("name",e.target.value)}/></label>
          <label>НАЗВАНИЕ EN<input value={form.nameEn} onChange={e=>patch("nameEn",e.target.value)}/></label>
          <label>КАТЕГОРИЯ<select value={form.category} onChange={e=>patch("category",e.target.value)}>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>
          <label>ЦЕНА, ₽<input type="number" min="0" required value={form.price} onChange={e=>patch("price",e.target.value)}/></label>
          <label>БЕЙДЖ<select value={form.badge} onChange={e=>patch("badge",e.target.value)}><option value="">Нет</option><option>Хит</option><option>Новинка</option><option>Лимит</option></select></label>
          <label>СРОК<input value={form.inStock?"В наличии":form.lead} onChange={e=>{patch("inStock",e.target.value==="В наличии");patch("lead",e.target.value)}} placeholder="В наличии / 14 дней"/></label>
          <label>МАТЕРИАЛ<input value={form.material} onChange={e=>patch("material",e.target.value)}/></label>
          <label>РАЗМЕРЫ<input value={form.dims} onChange={e=>patch("dims",e.target.value)}/></label>
          <label>ВЕС<input value={form.weight} onChange={e=>patch("weight",e.target.value)}/></label>
          <label>МОЩНОСТЬ<input value={form.watt} onChange={e=>patch("watt",e.target.value)}/></label>
          <label className="fa-span-2">ОПИСАНИЕ<textarea rows={5} value={form.description} onChange={e=>patch("description",e.target.value)}/></label>
        </div>
        <div className="fa-inline-toggles"><button type="button" className={form.inStock?"is-on":""} onClick={()=>patch("inStock",!form.inStock)}>● <span>В наличии</span></button><button type="button" className={form.limitedEdition?"is-on":""} onClick={()=>patch("limitedEdition",!form.limitedEdition)}>○ <span>Лимитированная серия</span></button></div>
        {form.limitedEdition && <div className="fa-form-grid fa-edition"><label>НОМЕР ЭКЗЕМПЛЯРА<input type="number" value={form.editionNumber} onChange={e=>patch("editionNumber",e.target.value)}/></label><label>ВСЕГО В СЕРИИ<input type="number" value={form.editionTotal} onChange={e=>patch("editionTotal",e.target.value)}/></label></div>}
      </section>
      <aside className="fa-card fa-media-card"><div className="fa-section-label">МЕДИА</div><b>Главное фото</b>
        <label className="fa-main-upload">{form.img?<img src={form.img} alt=""/>:<><Upload size={22}/><span>Перетащите фото сюда</span><small>PNG · JPG · WEBP</small></>}<input type="file" accept="image/*" onChange={pickMain}/></label>
        <label className="fa-outline-button">{busy?"Загрузка…":"Заменить фото"}<input type="file" accept="image/*" onChange={pickMain}/></label>
        <b>Дополнительные фото</b><div className="fa-thumbs">{form.imgs.map((u,i)=><div key={`${u}-${i}`} className="fa-thumb"><img src={u} alt=""/><button type="button" onClick={()=>patch("imgs",form.imgs.filter((_,x)=>x!==i))}><X size={12}/></button></div>)}<label className="fa-thumb fa-thumb-add"><Plus size={18}/><input multiple type="file" accept="image/*" onChange={pickExtra}/></label></div>
        <div className="fa-section-label fa-media-label">ЦВЕТА</div><div className="fa-swatches">{form.colorSwatches.map((c,i)=><div key={i} className="fa-swatch" style={{background:c.color}} title={c.color}/>) }<input type="color" onChange={e=>patch("colorSwatches",[...form.colorSwatches,{color:e.target.value}])}/></div>
        {form.img && <div className="fa-product-preview"><img src={form.img} alt=""/><div><b>{form.name||"Название товара"}</b><span>{fmtMoney(Number(form.price)||0)}</span></div></div>}
        {onDelete && <button type="button" className="fa-danger-link" onClick={onDelete}>Удалить товар</button>}
      </aside>
      <button className="fa-primary fa-mobile-save" disabled={busy}><Save size={14}/> Сохранить товар</button>
      {error && <div className="fa-error fa-span-all">{error}</div>}
    </form>
  </div>;
}

function Dashboard({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [tab,setTab]=useState<AdminTab>(() => readAdminRoute(window.location.search).tab as AdminTab); const [mobileMenu,setMobileMenu]=useState(false);
  const [products,setProducts]=useState<Product[]>([]); const [orders,setOrders]=useState<Order[]>([]); const [leads,setLeads]=useState<Lead[]>([]);
  const [gallery,setGallery]=useState<GalleryItem[]>([]); const [hero,setHero]=useState<{type?:string|null;url?:string|null;slides?:HeroSlide[]}>({slides:[]}); const [promos,setPromos]=useState<Promo[]>([]);
  const [loading,setLoading]=useState(true); const [error,setError]=useState(""); const [editing,setEditing]=useState<Product|"new"|null>(null);
  const [selectedCustomer,setSelectedCustomer]=useState("");
  const [selectedOrder,setSelectedOrder]=useState<string>("");
  const [orderDetailId,setOrderDetailId]=useState(() => new URLSearchParams(window.location.search).get("order") || ""); const [selectedLead,setSelectedLead]=useState<string>("");
  const [portfolioDirty,setPortfolioDirty]=useState(false);
  const [projectsDirty, setProjectsDirty] = useState(false);
  const [initialProjectId, setInitialProjectId] = useState<string | undefined>(() => readAdminRoute(window.location.search).projectId);
  const [orderSearch,setOrderSearch]=useState(""); const [leadSearch,setLeadSearch]=useState(""); const [productSearch,setProductSearch]=useState(""); const [productCategory,setProductCategory]=useState("Все");
  const auth={Authorization:`Bearer ${token}`,"Content-Type":"application/json"};
  const authOnly={Authorization:`Bearer ${token}`};
  async function refreshProjectOrders() {
    try {
      const response = await fetch("/api/admin/orders", { headers: authOnly, cache: "no-store" });
      if (authFail(response)) return;
      if (!response.ok) throw new Error();
      setOrders(await response.json());
    } catch {
      setError("Проект сохранён. Не удалось обновить список заказов — обновите страницу.");
    }
  }
  function authFail(res:Response){ if(res.status===401){localStorage.removeItem(TOKEN_KEY);onLogout();return true;} return false; }
  async function reload(){ setLoading(true); setError(""); try { const [pr,or,lr,gr,hr,cr]=await Promise.all([fetch("/api/products"),fetch("/api/admin/orders",{headers:auth}),fetch("/api/admin/leads",{headers:auth,cache:"no-store"}),fetch("/api/gallery"),fetch("/api/hero"),fetch("/api/admin/promocodes",{headers:auth})]); if(authFail(or)||authFail(lr)||authFail(cr))return; if(!lr.ok)throw new Error("Не удалось загрузить заявки"); const [p,o,l,g,h,c]=await Promise.all([pr.json(),or.json(),lr.json(),gr.json(),hr.json(),cr.json()]); setProducts(p);setOrders(o);setLeads(l);setGallery(g);setHero(h);setPromos(c);setSelectedOrder(x=>x||o[0]?.id||"");setSelectedLead(x=>x||l[0]?.id||""); } catch(e){setError(e instanceof Error?e.message:"Не удалось загрузить данные");} finally{setLoading(false);} }
  useEffect(()=>{void reload(); addListBeforeDirectProject(window);},[]);
  useEffect(() => {
    function restoreRoute() {
      const route = readAdminRoute(window.location.search);
      if (tab === "projects" && projectsDirty) {
        if (!window.confirm("В проекте есть несохранённые изменения. Перейти без сохранения?")) {
          // A popstate has already moved the history cursor; add back the active route
          // instead of replacing its predecessor, so the next Back can still leave it.
          window.history.pushState(initialProjectId ? { satoriProjectHasList: true } : null, "", adminDestination(tab, initialProjectId));
          return;
        }
        setProjectsDirty(false);
      }
      setTab(route.tab as AdminTab);
      setOrderDetailId(route.tab === "orders" ? new URLSearchParams(window.location.search).get("order") || "" : "");
      setInitialProjectId(route.projectId);
      setMobileMenu(false);
      setEditing(null);
    }
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, [tab, projectsDirty, initialProjectId]);
  async function upload(file:File){return uploadFile(file,token)}
  async function saveProduct(data:Partial<Product>, current:Product|"new"){const url=current==="new"?"/api/admin/products":`/api/admin/products/${current.id}`;const res=await fetch(url,{method:current==="new"?"POST":"PUT",headers:auth,body:JSON.stringify(data)});if(authFail(res))return;if(!res.ok)throw new Error("Не удалось сохранить товар");await reload();setEditing(null);}
  async function deleteProduct(p:Product){if(!confirm(`Удалить «${p.name}»?`))return;const res=await fetch(`/api/admin/products/${p.id}`,{method:"DELETE",headers:auth});if(authFail(res))return;await reload();setEditing(null);}

  const nav:[AdminTab,string,any][]=[["overview","Дашборд",LayoutDashboard],["leads","Заявки",Inbox],["mail","Почта",Mail],["orders","Заказы",ClipboardList],["customers","Клиенты",Users],["manager","Менеджер",CalendarClock],["projects","Проекты",FolderOpen],["cost","Себестоимость",Calculator],["payroll","Выплаты по ЗП",ClipboardList],["advertising","Реклама",BarChart3],["products","Товары",PackageSearch],["home","Главная",Home],["promocodes","Промокоды",Tag],["settings","Настройки",Settings]];
  const newOrders=orders.filter(o=>(o.fulfillmentStatus??"Новый")==="Новый").length;
  const unread=leads.filter(l=>!l.read&&!l.isSpam&&!l.convertedCustomerId).length;
  const countFor=(t:AdminTab)=>t==="orders"?orders.length:t==="leads"?unread:t==="products"?products.length:t==="promocodes"?promos.filter(p=>p.active).length:0;
  function go(destination: AdminTab, projectId?: string) {
    if (tab === "projects" && projectsDirty && (destination !== "projects" || projectId !== initialProjectId)) {
      if (!window.confirm("В проекте есть несохранённые изменения. Перейти без сохранения?")) return;
      setProjectsDirty(false);
    }
    if (tab === "portfolio" && destination !== "portfolio" && portfolioDirty) {
      if (!window.confirm("В редакторе есть неопубликованные изменения. Перейти без сохранения?")) return;
      setPortfolioDirty(false);
    }
    if (destination === "projects") {
      if (!projectId || tab !== "projects") putAdminRoute(window, "projects");
      if (projectId) putAdminRoute(window, "projects", projectId);
    } else {
      putAdminRoute(window, destination);
    }
    setInitialProjectId(destination === "projects" ? projectId : undefined);
    setTab(destination);
    setOrderDetailId("");
    setMobileMenu(false);
    setEditing(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if(editing){ const initial=editing==="new"?null:editing; return <div className="admin-figma"><Shell tab="products" nav={nav} countFor={countFor} go={go} onLogout={onLogout} mobileMenu={mobileMenu} setMobileMenu={setMobileMenu}><ProductEditor initial={initial} token={token} onCancel={()=>setEditing(null)} onSaved={async()=>{await reload();setEditing(null)}} onDelete={initial?()=>deleteProduct(initial):undefined}/></Shell></div>; }

  return <div className="admin-figma"><Shell tab={tab} nav={nav} countFor={countFor} go={go} onLogout={onLogout} mobileMenu={mobileMenu} setMobileMenu={setMobileMenu}>
    {loading?<div className="fa-loading">Загрузка…</div>:<>{error&&<div className="fa-error">{error}</div>}
      {tab==="orders"&&<OrdersPage orders={orders} detailId={orderDetailId} selectedId={selectedOrder} setSelectedId={setSelectedOrder} search={orderSearch} setSearch={setOrderSearch} token={token} onChanged={reload}/>} 
      {tab==="manager"&&<AdminManager token={token}/>}
      {tab==="payroll"&&<AdminPayroll token={token}/>}
      {tab==="advertising"&&<AdminAdvertisingCabinet/>}
      {tab==="settings"&&<AdminSettings token={token}/>}
      {tab==="overview"&&<AdminOverview token={token} unread={unread} newOrders={newOrders} go={go} openProject={(id)=>go("projects",id)} openSettings={()=>go("settings")}/>}
      {tab==="projects"&&<AdminProjectsPage token={token} leads={leads} orders={orders} onOrderChanged={()=>void refreshProjectOrders()} initialProjectId={initialProjectId} onDirtyChange={setProjectsDirty}
        onOpenProject={id => { putAdminRoute(window, "projects", id); setInitialProjectId(id); }}
        onProjectList={() => {
          // Stay in Satori Admin, even if the previous external page was the old CRM.
          window.history.replaceState(null, "", adminDestination("projects"));
          setInitialProjectId(undefined);
        }}/>}
      {tab==="portfolio"&&<PortfolioAdminPage token={token} onDirtyChange={setPortfolioDirty}/>} 
      {tab==="cost" && <AdminCostCalculator/>}
      {tab==="customers" && <AdminCustomers initialId={selectedCustomer} token={token} orders={orders} openOrder={id=>{
        setOrderSearch(""); setSelectedOrder(id); go("orders");
      }}/>}
      {tab==="mail" && <AdminMailInbox token={token} statuses={LEAD_STATUSES} orders={orders}
        onOpenLead={id=>{setLeadSearch("");setSelectedLead(id);go("leads");void reload()}}
        onOpenOrder={id=>{setOrderSearch("");setSelectedOrder(id);go("orders");void reload()}}/>}
      {tab==="leads"&&<LeadsPage leads={leads} selectedId={selectedLead} setSelectedId={setSelectedLead} search={leadSearch} setSearch={setLeadSearch} token={token} onChanged={reload} onUpdated={updated=>setLeads(prev=>prev.map(lead=>lead.id===updated.id?{...lead,...updated}:lead))} onDeleted={id=>setLeads(prev=>prev.filter(lead=>lead.id!==id))} onOpenCustomer={id=>{setSelectedCustomer(id);go("customers")}}/>} 
      {tab==="products"&&<ProductsPage products={products} search={productSearch} setSearch={setProductSearch} category={productCategory} setCategory={setProductCategory} onEdit={setEditing}/>} 
      {tab==="home"&&<HomePage hero={hero} gallery={gallery} token={token} onChanged={reload} onPromos={()=>go("promocodes")}/>} 
      {tab==="promocodes"&&<PromosPage promos={promos} token={token} onChanged={reload}/>} 
    </>}
  </Shell></div>;
}

function Shell({tab,nav,countFor,go,onLogout,mobileMenu,setMobileMenu,children}:{tab:AdminTab;nav:[AdminTab,string,any][];countFor:(t:AdminTab)=>number;go:(t:AdminTab)=>void;onLogout:()=>void;mobileMenu:boolean;setMobileMenu:(v:boolean)=>void;children:React.ReactNode}){
  const menuToggle = useRef<HTMLButtonElement>(null);
  const mobileClose = useRef<HTMLButtonElement>(null);
  function closeMenu() {
    setMobileMenu(false);
    menuToggle.current?.focus();
  }
  useEffect(() => {
    if (!mobileMenu) return;
    mobileClose.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenu(false);
        menuToggle.current?.focus();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [mobileMenu, setMobileMenu]);
  return <div className="fa-shell">
    {mobileMenu && <button className="fa-mobile-scrim" type="button" tabIndex={-1} onClick={closeMenu} aria-label="Закрыть боковое меню"/>}
    <aside className={`fa-sidebar ${mobileMenu ? "is-open" : ""}`} id="admin-sidebar">
      <div className="fa-sidebar-brand"><div><div className="fa-brand">SATORI</div><div className="fa-kicker">LAB / ADMIN</div></div>
        <button ref={mobileClose} className="fa-mobile-menu-close" type="button" aria-label="Закрыть меню" onClick={closeMenu}><X size={20}/></button>
      </div>
      <nav aria-label="Разделы админки">{nav.map(([id, label, Icon]) =>
        <button type="button" key={id} className={tab === id ? "active" : ""} aria-current={tab === id || undefined} onClick={() => go(id)}>
          <Icon size={15} /><span>{label}</span>{countFor(id) > 0 && <b>{countFor(id)}</b>}
        </button>
      )}</nav>
      <div className="fa-side-extra">
        <span>ДОПОЛНИТЕЛЬНО</span>
        <button className="fa-extra-edit" type="button" aria-current={tab === "portfolio" || undefined} onClick={() => go("portfolio")}>
          <Pencil size={15} /> Редактирование сайта
        </button>
        <a href="/" target="_blank" rel="noreferrer">Открыть сайт <ExternalLink size={12} /></a>
      </div>
      <div className="fa-user"><i>S</i><div><b>Светлана</b><span>Администратор</span></div><button onClick={onLogout}>Выйти</button></div>
    </aside>
    <div className="fa-work">
      <header className="fa-top"><span>SATORI / Управление</span><a href="/" target="_blank" rel="noreferrer">Витрина <ExternalLink size={12} /></a></header>
      <header className="fa-mobile-head">
        <button ref={menuToggle} type="button" onClick={() => setMobileMenu(!mobileMenu)} aria-controls="admin-sidebar" aria-expanded={mobileMenu} aria-label={mobileMenu ? "Закрыть меню" : "Открыть меню"}>{mobileMenu ? <X /> : <Menu />}</button>
        <b>SATORI LAB / ADMIN</b><i>S</i>
      </header>
      <main>{children}</main>
    </div>
    {/* Keep the mobile bar outside the scrolling admin shell and its stacking context. */}
    {createPortal(<div className="admin-figma fa-mobile-nav-layer">
      <nav className="fa-bottom-nav" aria-label="Быстрый доступ">{nav.slice(0, 5).map(([id, label, Icon]) =>
        <button type="button" key={id} className={tab === id ? "active" : ""} aria-current={tab === id || undefined} onClick={() => go(id)}>
          <Icon size={19} /><span>{label}</span>
        </button>
      )}</nav>
    </div>, document.body)}
  </div>;
}

function OrdersPage({orders,detailId,selectedId,setSelectedId,search,setSearch,token,onChanged}:{orders:Order[];detailId:string;selectedId:string;setSelectedId:(x:string)=>void;search:string;setSearch:(x:string)=>void;token:string;onChanged:()=>void}){
  const filtered=orders.filter(o=>`${o.id} ${o.customer?.name||""} ${o.customer?.phone||""}`.toLowerCase().includes(search.toLowerCase())); const selected=detailId ? orders.find(o=>o.id===detailId) : orders.find(o=>o.id===selectedId)||filtered[0];
  const paid=orders.filter(o=>o.status==="paid"); const revenue=paid.reduce((s,o)=>s+o.amount,0); const ship=orders.filter(o=>(o.fulfillmentStatus||"")==="Собран").length;
  const selectedStatus = selected?.fulfillmentStatus === "Отправлен" ? "Отправлен клиенту" : selected?.fulfillmentStatus || "Новый";
  const [status, setStatus] = useState(selectedStatus);
  const [track, setTrack] = useState(selected?.trackingCode || "");
  const [comment, setComment] = useState("");
  const [commentId, setCommentId] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    setStatus(selectedStatus);
    setTrack(selected?.trackingCode || "");
    setComment("");
    setCommentId("");
    setSaveError("");
  }, [selected?.id, selectedStatus, selected?.trackingCode]);

  async function save(nextStatus = status) {
    if (!selected || saving) return;
    const commentText = comment.trim();
    const id = commentText ? commentId || crypto.randomUUID() : "";
    if (id) setCommentId(id);
    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(selected.id)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          fulfillmentStatus: nextStatus !== selectedStatus ? nextStatus : undefined,
          trackingCode: track !== (selected.trackingCode || "") ? track : undefined,
          adminComment: id ? { id, text: commentText } : undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось сохранить заказ.");
      if (id && !result.adminComments?.some((item: { id: string }) => item.id === id)) {
        throw new Error("Сервер не сохранил комментарий. Попробуйте ещё раз.");
      }
      setComment("");
      setCommentId("");
      await onChanged();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Не удалось сохранить заказ.");
    } finally {
      setSaving(false);
    }
  }
  if (detailId && !selected) return <><a className="fa-back" href="/admin?section=orders"><ArrowLeft size={15}/> К списку заказов</a><p className="fa-error" role="alert">Заказ не найден.</p></>;
  return <>{detailId && <a className="fa-back" href="/admin?section=orders"><ArrowLeft size={15}/> К списку заказов</a>}<div className="fa-page-head"><div><h1>Заказы</h1><p>Оплата, комплектация и отправка заказов.</p></div></div><div className="fa-stats"><Stat label="НОВЫЕ" value={orders.filter(o=>(o.fulfillmentStatus??"Новый")==="Новый").length} note="требуют внимания"/><Stat label="ОПЛАЧЕНО" value={paid.length} note="за всё время"/><Stat label="К ОТПРАВКЕ" value={ship} note="статус «Собран»"/><Stat label="ВЫРУЧКА" value={fmtMoney(revenue)} note="оплаченные заказы"/></div><div className="fa-toolbar"><label><Search size={15}/><input placeholder="Поиск по заказу или клиенту" value={search} onChange={e=>setSearch(e.target.value)}/></label></div><div className={detailId ? "fa-order-direct" : "fa-split"}><section className="fa-card fa-table-card"><div className="fa-table-wrap"><table><thead><tr><th>ЗАКАЗ</th><th>КЛИЕНТ</th><th>ТОВАРЫ</th><th>СУММА</th><th>ОПЛАТА</th><th>ДОСТАВКА</th><th>ДАТА</th></tr></thead><tbody>{filtered.map(o=><tr key={o.id} className={selected?.id===o.id?"selected":""} onClick={()=>{if(!saving)setSelectedId(o.id)}}><td><b>#{o.id.slice(0,8)}</b></td><td>{o.customer?.name||"—"}</td><td>{o.items?.map(i=>`${i.name} ×${i.qty}`).join(", ")||"—"}</td><td><b>{fmtMoney(o.amount)}</b></td><td><Badge tone={o.status==="paid"?"green":o.status==="canceled"?"red":"neutral"}>{o.status==="paid"?"Оплачен":o.status==="canceled"?"Отменён":"Ожидает"}</Badge></td><td><Badge tone={(o.fulfillmentStatus||"Новый")==="Отправлен"?"green":(o.fulfillmentStatus||"")==="Собран"?"sand":"neutral"}>{fulfillmentLabel(o.fulfillmentStatus||"Новый")}</Badge></td><td>{fmtDate(o.createdAt)}</td></tr>)}</tbody></table></div></section>{selected&&<aside className="fa-card fa-detail"><div className="fa-detail-title"><h2>Заказ #{selected.id.slice(0,8)}</h2><Badge tone={selected.status==="paid"?"green":"neutral"}>{selected.status==="paid"?"Оплачен":"Ожидает"}</Badge></div><p>{fmtDate(selected.createdAt)}</p><hr/><div className="fa-section-label">КЛИЕНТ</div><h3>{selected.customer?.name||"—"}</h3><p>{[selected.customer?.phone,selected.customer?.contactMethod,selected.customer?.contactHandle].filter(Boolean).join(" · ")}</p><div className="fa-section-label">ДОСТАВКА</div><h3>{selected.customer?.delivery||"—"}</h3><p>{[selected.customer?.address,selected.customer?.apartment,selected.customer?.postalCode].filter(Boolean).join(", ")}</p><div className="fa-section-label">СОСТАВ ЗАКАЗА</div>{selected.items?.map((i,n)=><div className="fa-order-item" key={n}>{i.img&&<img src={i.img}/>}<div><b>{i.name}</b><span>{i.qty} × {fmtMoney(i.price||0)}</span></div><b>{fmtMoney((i.price||0)*i.qty)}</b></div>)}<label className="fa-field-label">СТАТУС ИСПОЛНЕНИЯ<select value={status} onChange={e=>setStatus(e.target.value)}>{FULFILLMENT_STATUSES.map(s=><option key={s} value={s}>{fulfillmentLabel(s)}</option>)}</select></label><label className="fa-field-label">ТРЕК-НОМЕР<input value={track} onChange={e=>setTrack(e.target.value)} placeholder="Будет доступен после отправки"/></label><div className="fa-section-label">ВНУТРЕННИЕ КОММЕНТАРИИ</div>
  {selected.mailAttachments?.length ? <section>
  <h4>Прикреплённые письма</h4>
  <ul>{selected.mailAttachments.map(letter => <li key={letter.id}>
    <button type="button" className="fa-outline-button" onClick={async () => {
      try {
        const response = await fetch(`/api/admin/mail/order/${encodeURIComponent(selected.id)}/${letter.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error();
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = "letter.eml";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        window.alert("Не удалось скачать письмо.");
      }
    }}>{letter.subject} · {letter.email} · Скачать EML</button>
  </li>)}</ul>
</section> : null}
  {selected.adminComments?.length ? <ul aria-label="История комментариев" style={{ listStyle: "none", padding: 0 }}>
    {selected.adminComments.map(item => <li key={item.id} style={{ marginBottom: 10 }}>
      <small>{fmtDate(item.createdAt)}</small>
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "4px 0" }}>{item.text}</p>
    </li>)}
  </ul> : <p>Комментариев пока нет.</p>}
  <label className="fa-field-label">Новый комментарий
    <textarea rows={3} maxLength={2000} value={comment} disabled={saving} onChange={event => {
      setComment(event.target.value);
      setCommentId("");
    }} placeholder="Например, заказ передан клиенту" />
  </label>
  {saveError && <p className="fa-error" role="alert">{saveError}</p>}
  <div className="fa-actions">
    <button className="fa-primary" disabled={saving} onClick={() => void save()}>{saving ? "Сохраняем…" : "Сохранить изменения"}</button>
    {selectedStatus !== "Выполнен" && selectedStatus !== "Отменён" && <button className="fa-outline-button" type="button" disabled={saving} onClick={() => void save("Выполнен")}>Закрыть заказ</button>}<button className="fa-outline-button" onClick={()=>navigator.clipboard?.writeText(`${selected.customer?.name||""} ${selected.customer?.phone||""}`)}><Copy size={13}/> Скопировать данные</button></div></aside>}</div></>;
}

function LeadComments({ lead, token, onSaved }: {
  lead: Lead;
  token: string;
  onSaved: (comments: NonNullable<Lead["adminComments"]>) => void;
}) {
  const [value, setValue] = useState("");
  const [commentId, setCommentId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim() || saving) return;
    const id = commentId || crypto.randomUUID();
    setCommentId(id);
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/leads/${encodeURIComponent(lead.id)}/comments`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id, text: value.trim() }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(result?.adminComments)) {
        throw new Error(result?.error || "Не удалось сохранить комментарий.");
      }
      onSaved(result.adminComments);
      setValue("");
      setCommentId("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить комментарий.");
    } finally { setSaving(false); }
  }
  return <section className="fa-lead-comments" aria-label="Внутренние комментарии">
    <h3>Внутренние комментарии</h3>
    {lead.adminComments?.length ? <ul>
      {lead.adminComments.map(comment => <li key={comment.id}>
        <small>{fmtDate(comment.createdAt)}</small>
        <p>{comment.text}</p>
      </li>)}
    </ul> : <p>Комментариев пока нет.</p>}
    <form onSubmit={submit}>
      <label className="fa-field-label">Новый комментарий
        <textarea rows={3} maxLength={2000} value={value} disabled={saving} onChange={event=>{
          setValue(event.target.value);
          setCommentId("");
        }} />
      </label>
      {error && <p className="fa-error" role="alert">{error}</p>}
      <button className="fa-outline-button" type="submit" disabled={saving || !value.trim()}>
        {saving ? "Сохраняем…" : "Добавить комментарий"}
      </button>
    </form>
  </section>;
}

function LeadsPage({leads,selectedId,setSelectedId,search,setSearch,token,onChanged,onUpdated,onDeleted,onOpenCustomer}:{
  leads:Lead[];selectedId:string;setSelectedId:(x:string)=>void;search:string;setSearch:(x:string)=>void;
  token:string;onChanged:()=>void;onUpdated:(lead:Partial<Lead> & Pick<Lead,"id">)=>void;onDeleted:(id:string)=>void;onOpenCustomer:(id:string)=>void;
}){
  type LeadFilter = "active" | "unread" | "custom" | "business" | "spam" | "converted";
  const [filter,setFilter]=useState<LeadFilter>("active");
  const [statusFilter,setStatusFilter]=useState("");
  const [busyId,setBusyId]=useState("");
  const [actionError,setActionError]=useState("");
  const [saveNotice,setSaveNotice]=useState("");
  const activeLeads=leads.filter(lead=>!lead.isSpam&&!lead.convertedCustomerId);
  const spamLeads=leads.filter(lead=>lead.isSpam);
  const unread=activeLeads.filter(lead=>!lead.read);
  const normalizedQuery=search.trim().toLowerCase();
  const list=leads.filter(lead=>{
    if(filter==="spam"){if(!lead.isSpam)return false;}
    else if(filter==="converted"){if(!lead.convertedCustomerId||lead.isSpam)return false;}
    else {
      if(lead.isSpam||lead.convertedCustomerId)return false;
      if(filter==="unread"&&lead.read)return false;
      if((filter==="custom"||filter==="business")&&lead.type!==filter)return false;
    }
    if(statusFilter&&(lead.status||"Новая")!==statusFilter)return false;
    return !normalizedQuery || `${lead.name||""} ${lead.company||""} ${lead.phone||""} ${lead.email||""} ${lead.contact||""} ${lead.idea||""} ${lead.comment||""} ${lead.crmNumber||""}`.toLowerCase().includes(normalizedQuery);
  });
  const selected=list.find(lead=>lead.id===selectedId)||list[0]||null;

  async function patchLead(lead:Lead, patch:Pick<Lead,"status"|"isSpam"|"read">){
    if(busyId)return;
    setBusyId(lead.id);
    setActionError("");
    setSaveNotice("");
    try{
      const res=await fetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`,{
        method:"PATCH",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},
        body:JSON.stringify(patch),
      });
      const result=await res.json().catch(()=>({}));
      if(!res.ok)throw new Error(result.error||(res.status===404?"Нужна публикация серверного обновления":"Не удалось обновить заявку"));
      if(result.id!==lead.id||Object.entries(patch).some(([field,value])=>result[field]!==value)){
        throw new Error("Сервер не подтвердил сохранение. Попробуйте ещё раз.");
      }
      onUpdated({id:lead.id,status:result.status,isSpam:result.isSpam,read:result.read});
      setSaveNotice(patch.isSpam === true ? "Заявка сохранена в папке «Спам»."
        : patch.isSpam === false ? "Заявка возвращена во входящие." : "Изменения сохранены.");
    }catch(err){setActionError(err instanceof Error?err.message:"Ошибка сохранения");}
    finally{setBusyId("");}
  }
  async function convertLead(lead:Lead){
    if(busyId)return;
    setBusyId(lead.id);
    setActionError("");
    try {
      const response=await fetch(`/api/admin/customers/from-lead/${encodeURIComponent(lead.id)}`,{
        method:"POST",headers:{Authorization:`Bearer ${token}`},
      });
      const result=await response.json().catch(()=>({}));
      if(!response.ok||!result.customerId)throw new Error(result.error||"Не удалось перенести заявку.");
      onUpdated({id:lead.id,convertedCustomerId:result.customerId,read:true});
      onOpenCustomer(result.customerId);
    } catch (reason) {setActionError(reason instanceof Error?reason.message:"Не удалось перенести заявку.");}
    finally {setBusyId("");}
  }

  async function removeLead(lead:Lead){
    if(busyId||!lead.isSpam)return;
    if(!window.confirm(`Удалить заявку «${lead.company||lead.name||"Без имени"}» навсегда? Восстановить её после удаления нельзя.`))return;
    setBusyId(lead.id);
    setActionError("");
    try{
      const res=await fetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`,{
        method:"DELETE",headers:{Authorization:`Bearer ${token}`},
      });
      if(!res.ok){
        const result=await res.json().catch(()=>null);
        throw new Error(result?.error||"Не удалось удалить заявку");
      }
      onDeleted(lead.id);
      if(selectedId===lead.id)setSelectedId("");
    }catch(err){setActionError(err instanceof Error?err.message:"Ошибка удаления");}
    finally{setBusyId("");}
  }
  async function readAll(){
    if(busyId)return;
    setBusyId("read-all");
    setActionError("");
    setSaveNotice("");
    try{
      const res=await fetch("/api/admin/leads/read-all",{method:"POST",headers:{Authorization:`Bearer ${token}`}});
      if(!res.ok)throw new Error("Не удалось отметить заявки прочитанными");
      onChanged();
    }catch(err){setActionError(err instanceof Error?err.message:"Ошибка сохранения");}
    finally{setBusyId("");}
  }
  function statusSelect(lead:Lead,description:string){
    return <select className="fa-lead-status" aria-label={description} title={description}
      value={LEAD_STATUSES.includes((lead.status||"Новая") as typeof LEAD_STATUSES[number])?lead.status||"Новая":"Новая"}
      disabled={busyId===lead.id||Boolean(busyId)}
      onChange={event=>void patchLead(lead,{status:event.target.value})}>
      {LEAD_STATUSES.map(status=><option key={status} value={status}>{status}</option>)}
    </select>;
  }
  return <>
    <div className="fa-page-head">
      <div><h1>Заявки</h1><p>Быстрая обработка обращений. Статусы сохраняются, спам убирается из входящих одним нажатием.</p></div>
      <div className="fa-actions">
        <button className="fa-outline-button" onClick={()=>void readAll()} disabled={Boolean(busyId)}>Прочитать все</button>
      </div>
    </div>
    <div className="fa-stats">
      <Stat label="НОВЫЕ" value={unread.length} note="непрочитанных"/>
      <Stat label="АКТИВНЫЕ" value={activeLeads.filter(lead=>!["Завершена","Отказ"].includes(lead.status||"Новая")).length} note="без спама"/>
      <Stat label="В РАБОТЕ" value={activeLeads.filter(lead=>lead.status==="В работе").length} note="текущие проекты"/>
      <Stat label="СПАМ" value={spamLeads.length} note="убраны из входящих"/>
    </div>
    <div className="fa-leads-toolbar" role="group" aria-label="Фильтры заявок">
      <label className="fa-leads-search"><Search size={15} aria-hidden="true"/><input aria-label="Поиск заявок" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Имя, контакт или номер"/></label>
      <select className="fa-leads-status" aria-label="Статус заявки" value={statusFilter} onChange={event=>{setStatusFilter(event.target.value);setSelectedId("");}}>
          <option value="">Все статусы</option>
          {LEAD_STATUSES.map(value=><option key={value}>{value}</option>)}
      </select>
      <div className="fa-chips fa-lead-filters">
        {([["active","Все"],["unread","Новые"],["custom","На заказ"],["business","Бизнесу"],["converted","В клиентах"],["spam",`Спам (${spamLeads.length})`]] as [LeadFilter,string][]).map(([id,label])=>
          <button key={id} className={filter===id?"active":""} onClick={()=>{setFilter(id);setSelectedId("");}}>{label}</button>)}
      </div>
    </div>
    {actionError&&<div className="fa-error fa-lead-action-error" role="alert">{actionError}</div>}
    {saveNotice&&<p role="status">{saveNotice}</p>}
    <div className={`fa-leads-split${list.length === 0 ? " fa-leads-empty" : ""}`}>
      <section className="fa-card fa-inbox fa-lead-inbox">
        <div className="fa-inbox-head"><span>{filter==="spam"?"СПАМ":"ВХОДЯЩИЕ"}</span><b>{filter==="spam"?`${spamLeads.length} в папке`:`${unread.length} новых`}</b></div>
        {list.length===0&&<p className="fa-lead-empty">{filter==="spam"?"В папке «Спам» пока нет обращений.":"В этом разделе пока нет заявок."}</p>}
        {list.map(lead=>
          <div className={`fa-lead-row ${selected?.id===lead.id?"selected":""} ${!lead.read?"unread":""}`} key={lead.id}>
            <button type="button" className="fa-lead-open" onClick={()=>setSelectedId(lead.id)} aria-label={`Открыть заявку ${lead.company||lead.name||""}`}>
              <i></i>
              <span className="fa-lead-summary"><b>{lead.type==="business"?lead.company||lead.name:lead.name}</b>
                <small>{lead.type==="email"?"Почта":lead.type==="business"?"Бизнесу":"На заказ"} · {fmtDate(lead.createdAt)}</small>
                <span>{lead.type==="business"?(lead.comment||lead.inquiryType):(lead.idea||"")}</span>
              </span>
            </button>
            <div className="fa-lead-quick-actions">
              {!lead.isSpam&&statusSelect(lead,`Статус заявки ${lead.company||lead.name||""}`)}
              <button type="button" className={"fa-lead-spam-btn"+(lead.isSpam?" fa-lead-restore":"")}
                title={lead.isSpam?"Вернуть заявку в работу":"Убрать заявку из входящих в спам"}
                disabled={Boolean(busyId)}
                onClick={()=>void patchLead(lead,{isSpam:!lead.isSpam})}>{lead.isSpam?"Вернуть":"Спам"}</button>
              {lead.isSpam&&<button type="button" className="fa-lead-delete-btn" disabled={Boolean(busyId)}
                onClick={()=>void removeLead(lead)} title="Удалить навсегда"><Trash2 size={14}/><span>Удалить</span></button>}
            </div>
          </div>)}
      </section>
      {selected&&<aside className="fa-card fa-detail fa-lead-detail">
        <div className="fa-section-label">ЗАЯВКА / {selected.type==="email"?"ПОЧТА":selected.type==="business"?"БИЗНЕСУ":"НА ЗАКАЗ"}</div>
        <h2>{selected.type==="business"?selected.company||selected.name:selected.name}</h2>
        <p>{fmtDate(selected.createdAt)}{selected.crmNumber?` · ${selected.crmNumber}`:""}</p>
        <hr/>
        <div className="fa-section-label">КОНТАКТ</div>
        <h3>{[selected.phone,selected.email,selected.contact].filter(Boolean).join(" · ")||"—"}</h3>
        {selected.budget&&<><div className="fa-section-label">БЮДЖЕТ</div><h3>{selected.budget}</h3></>}
        <div className="fa-section-label">ИДЕЯ</div>
        <div className="fa-idea">{selected.type==="business"?[selected.inquiryType,selected.volume,selected.comment].filter(Boolean).join(" · "):selected.idea||"—"}</div>
        <LeadReference lead={selected}/>
        {!selected.isSpam&&<label className="fa-lead-detail-status-label">Статус заявки
          {statusSelect(selected,"Изменить статус выбранной заявки")}
        </label>}
        {selected.crmStatus&&<p className="fa-lead-crm-stage">Этап в CRM: {selected.crmStatus}</p>}
        <LeadComments key={selected.id} lead={selected} token={token}
          onSaved={adminComments=>onUpdated({id:selected.id,adminComments})}/>
        <div className="fa-actions">
          <button className="fa-outline-button" onClick={()=>navigator.clipboard?.writeText([selected.phone,selected.email,selected.contact].filter(Boolean).join(" "))}><Copy size={13}/> Скопировать контакт</button>
          <button className="fa-outline-button" disabled={Boolean(busyId)}
            onClick={()=>void patchLead(selected,{isSpam:!selected.isSpam})}>{selected.isSpam?"Вернуть из спама":"В спам"}</button>
          {!selected.isSpam && <button className="fa-primary" type="button" disabled={Boolean(busyId)}
            onClick={()=>selected.convertedCustomerId?onOpenCustomer(selected.convertedCustomerId):void convertLead(selected)}>
            {selected.convertedCustomerId?"Открыть клиента":"Перенести в клиенты"}
          </button>}
          {selected.isSpam&&<button className="fa-outline-button fa-lead-danger" disabled={Boolean(busyId)} onClick={()=>void removeLead(selected)}>
            <Trash2 size={13}/> Удалить навсегда
          </button>}
        </div>
        {selected.isSpam&&<p className="fa-lead-note">Перемещение в спам обратимо. Удаление навсегда необратимо и не удаляет отдельную сделку в CRM.</p>}
      </aside>}
    </div>
  </>;
}

function LeadReference({ lead }: { lead: Lead }) {
  const image = lead.referenceDataUrl;
  if (typeof image !== "string" || !/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(image)) {
    return null;
  }

  return (
    <div className="fa-lead-reference">
      <div className="fa-section-label">ФОТО К ЗАЯВКЕ</div>
      <a href={image} download={lead.referenceName || "reference.jpg"}>
        <img key={lead.id} src={image} alt={lead.referenceName || "Фото к заявке"} />
        <span>Скачать фото</span>
      </a>
    </div>
  );
}

function ProductsPage({products,search,setSearch,category,setCategory,onEdit}:{products:Product[];search:string;setSearch:(x:string)=>void;category:string;setCategory:(x:string)=>void;onEdit:(p:Product|"new")=>void}){
  const list=products.filter(p=>(category==="Все"||p.category===category)&&`${p.name} ${p.nameEn||""}`.toLowerCase().includes(search.toLowerCase())); return <><div className="fa-page-head"><div><h1>Товары</h1><p>Каталог, цены, наличие и карточки изделий.</p></div><button className="fa-primary" onClick={()=>onEdit("new")}><Plus size={14}/> Добавить товар</button></div><div className="fa-toolbar"><label><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Поиск по названию"/></label><div className="fa-chips">{["Все",...CATEGORIES,"Лимит"].map(c=><button key={c} className={category===c?"active":""} onClick={()=>setCategory(c)}>{c}</button>)}</div></div><section className="fa-card fa-table-card fa-products-table"><div className="fa-table-wrap"><table><thead><tr><th>ФОТО</th><th>ТОВАР</th><th>КАТЕГОРИЯ</th><th>ЦЕНА</th><th>НАЛИЧИЕ</th><th>БЕЙДЖ</th><th>ОБНОВЛЕНО</th><th></th></tr></thead><tbody>{list.map(p=><tr key={p.id}><td>{p.img && <img className="fa-product-mini" src={p.img} alt="" />}</td><td><b>{p.name}</b><small>{p.nameEn}</small></td><td data-label="Категория">{p.category}</td><td data-label="Цена"><b>{fmtMoney(p.price)}</b></td><td data-label="Наличие"><Badge tone={p.inStock?"green":"sand"}>{p.inStock?"В наличии":p.lead||"Под заказ"}</Badge></td><td data-label="Бейдж">{p.badge?<Badge tone="neutral">{p.badge}</Badge>:"—"}</td><td data-label="Обновлено">{p.createdAt?new Date(p.createdAt).toLocaleDateString("ru-RU",{day:"2-digit",month:"short"}):"—"}</td><td><button className="fa-outline-button fa-small" onClick={()=>onEdit(p)}><Pencil size={13}/> Изменить</button></td></tr>)}</tbody></table></div><div className="fa-table-foot"><span>{products.length} товаров</span><span>Изменения карточки сразу попадают в витрину.</span></div></section></>;
}

function HomePage({hero,gallery,token,onChanged,onPromos}:{hero:{type?:string|null;url?:string|null;slides?:HeroSlide[]};gallery:GalleryItem[];token:string;onChanged:()=>void;onPromos:()=>void}){
  const slides=hero.slides?.length?hero.slides:(hero.url&&hero.type?[{type:hero.type as "image"|"video",url:hero.url}]:[]);const publicGallery=normalGallery(gallery);const [busy,setBusy]=useState(false);
  async function addHero(e:ChangeEvent<HTMLInputElement>){const files=Array.from(e.target.files??[]);e.target.value="";if(!files.length)return;setBusy(true);try{for(const f of [...files].reverse()){const url=await uploadFile(f,token);await fetch("/api/admin/hero",{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({type:f.type.startsWith("video/")?"video":"image",url})});}onChanged();}finally{setBusy(false)}}
  async function clearHero(){if(!confirm("Очистить всю карусель первого экрана?"))return;await fetch("/api/admin/hero",{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({type:null,url:null})});onChanged();}
  async function addGallery(e:ChangeEvent<HTMLInputElement>){const files=Array.from(e.target.files??[]);e.target.value="";if(!files.length)return;setBusy(true);try{for(const f of files){const url=await uploadFile(f,token);await fetch("/api/admin/gallery",{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({url})});}onChanged();}finally{setBusy(false)}}
  async function delGallery(id:string){await fetch(`/api/admin/gallery/${id}`,{method:"DELETE",headers:{Authorization:`Bearer ${token}`}});onChanged();}
  return <><div className="fa-page-head"><div><h1>Главная</h1><p>Управление первым экраном витрины</p></div></div><div className="fa-home-grid"><section className="fa-card fa-hero-admin"><div className="fa-card-title"><h2>Первый экран</h2><Badge>{slides.some(s=>s.type==="video")?"Фото + видео":"Фото"}</Badge></div><div className="fa-hero-preview">{slides[0]?.type==="video"?<video src={slides[0].url} muted playsInline controls/>:slides[0]?<img src={slides[0].url}/>:<div className="fa-empty-media"><ImageIcon/><span>Заставка не загружена</span></div>}<span className="fa-media-tag">ЗАСТАВКА</span></div><div className="fa-hero-strip">{slides.map((s,i)=><div key={`${s.url}-${i}`}>{s.type==="video"?<video src={s.url} muted/>:<img src={s.url}/>}<small>{String(i+1).padStart(2,"0")} · {s.type==="video"?"Видео":"Фото"}</small></div>)}{slides.length<8&&<label className="fa-add-tile"><Plus/><input multiple type="file" accept="image/*,video/mp4,video/webm,video/quicktime" onChange={addHero}/></label>}</div><div className="fa-actions"><label className="fa-outline-button"><Upload size={13}/>{busy?"Загрузка…":"Добавить фото/видео"}<input multiple type="file" accept="image/*,video/mp4,video/webm,video/quicktime" onChange={addHero}/></label>{slides.length>0&&<button className="fa-outline-button" onClick={clearHero}><Trash2 size={13}/> Очистить</button>}</div><p className="fa-helper">Фото и видео для карусели главного экрана. Фото переключаются автоматически, а видео проигрываются полностью до конца.</p></section><section className="fa-card fa-gallery-admin"><h2>Галерея / Вдохновение</h2><div className="fa-gallery-grid">{publicGallery.slice(0,8).map(x=><div key={x.id}><img src={x.url}/><button onClick={()=>delGallery(x.id)}><X size={13}/></button><span>ФОТО</span></div>)}</div><label className="fa-outline-button fa-full"><Plus size={14}/>{busy?"Загрузка…":"Добавить фото"}<input multiple type="file" accept="image/*" onChange={addGallery}/></label><p>Обычная галерея сайта. Отдельные заставки блоков ниже управляются следующими карточками.</p></section></div><div id="satori-admin-extra-host" className="fa-extra-host"><p>Фото и видео для карусели главного экрана.</p></div><button className="fa-promo-link" onClick={onPromos}><b>Промокоды</b><span>Открыть →</span></button></>;
}

function PromosPage({promos,token,onChanged}:{promos:Promo[];token:string;onChanged:()=>void}){
  const [form,setForm]=useState({code:"",type:"percent",value:"20",applyTo:"Следующей покупке",minAmount:"0",usageLimit:"100",startsAt:"",endsAt:"",oncePerClient:true,active:true});const [error,setError]=useState("");const patch=(k:string,v:any)=>setForm(f=>({...f,[k]:v}));
  async function create(e:FormEvent){e.preventDefault();setError("");const res=await fetch("/api/admin/promocodes",{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({code:form.code,type:form.type,value:Number(form.value),usageLimit:Number(form.usageLimit)||undefined,applyTo:form.applyTo,minAmount:Number(form.minAmount)||0,startsAt:form.startsAt||null,endsAt:form.endsAt||null,oncePerClient:form.oncePerClient,active:form.active})});const data=await res.json().catch(()=>({}));if(!res.ok){setError(data.error||"Не удалось создать промокод");return;}setForm(f=>({...f,code:""}));onChanged();}
  async function toggle(p:Promo){await fetch(`/api/admin/promocodes/${p.code}`,{method:"PUT",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({active:!p.active})});onChanged();}async function del(p:Promo){if(!confirm(`Удалить ${p.code}?`))return;await fetch(`/api/admin/promocodes/${p.code}`,{method:"DELETE",headers:{Authorization:`Bearer ${token}`}});onChanged();}
  const active=promos.filter(p=>p.active).length;const used=promos.reduce((s,p)=>s+(p.usedCount||0),0);return <><div className="fa-page-head"><div><h1>Промокоды</h1><p>Скидки, подарки и персональные предложения.</p></div></div><div className="fa-promo-stats"><Stat label="АКТИВНЫЕ" value={active} note="сейчас работают"/><Stat label="ИСПОЛЬЗОВАНО" value={used} note="за всё время"/><Stat label="ИСТЕКЛИ" value={promos.filter(p=>!p.active).length} note="нужно проверить"/></div><div className="fa-promo-layout"><section className="fa-card fa-promo-list"><div className="fa-table-wrap"><table><thead><tr><th>КОД</th><th>СКИДКА</th><th>УСЛОВИЕ</th><th>ИСП.</th><th>СТАТУС</th><th></th></tr></thead><tbody>{promos.map(p=><tr key={p.code}><td><b>{p.code}</b></td><td>{p.type==="percent"?`${p.value}%`:fmtMoney(p.value)}</td><td>{p.applyTo||"—"}</td><td>{p.usedCount||0} / {p.usageLimit??"∞"}</td><td><button onClick={()=>toggle(p)}><Badge tone={p.active?"green":"neutral"}>{p.active?"Активен":"Черновик"}</Badge></button></td><td><button className="fa-icon-danger" onClick={()=>del(p)}><Trash2 size={14}/></button></td></tr>)}</tbody></table></div></section><form onSubmit={create} className="fa-card fa-promo-form"><h2>Новый промокод</h2><p>Можно создать вручную или сгенерировать код.</p><div className="fa-section-label">БЫСТРЫЕ ШАБЛОНЫ</div><div className="fa-template-chips"><button type="button" onClick={()=>setForm({...form,code:"WELCOME10",type:"percent",value:"10",applyTo:"Первый заказ"})}>−10% первый заказ</button><button type="button" onClick={()=>setForm({...form,code:"SATORI20",type:"percent",value:"20",applyTo:"Следующей покупке"})}>−20% следующий</button><button type="button" onClick={()=>setForm({...form,code:"SATORI500",type:"fixed",value:"500",minAmount:"5000"})}>500 ₽ от 5000</button></div><label>КОД<div className="fa-code-row"><input required value={form.code} onChange={e=>patch("code",e.target.value.toUpperCase())}/><button type="button" className="fa-outline-button" onClick={()=>patch("code",`SATORI-${Math.random().toString(36).slice(2,7).toUpperCase()}`)}>Сгенерировать</button></div></label><div className="fa-form-grid"><label>Тип скидки<select value={form.type} onChange={e=>patch("type",e.target.value)}><option value="percent">Процент, %</option><option value="fixed">Сумма, ₽</option></select></label><label>Размер скидки<input type="number" value={form.value} onChange={e=>patch("value",e.target.value)}/></label><label className="fa-span-2">Применить к<input value={form.applyTo} onChange={e=>patch("applyTo",e.target.value)}/></label><label>Минимальная сумма<input type="number" value={form.minAmount} onChange={e=>patch("minAmount",e.target.value)}/></label><label>Лимит использований<input type="number" value={form.usageLimit} onChange={e=>patch("usageLimit",e.target.value)}/></label><label>Дата начала<input type="date" value={form.startsAt} onChange={e=>patch("startsAt",e.target.value)}/></label><label>Дата окончания<input type="date" value={form.endsAt} onChange={e=>patch("endsAt",e.target.value)}/></label></div><Toggle label="Один раз на клиента" value={form.oncePerClient} onChange={v=>patch("oncePerClient",v)}/><Toggle label="Активен сразу после сохранения" value={form.active} onChange={v=>patch("active",v)}/>{error&&<div className="fa-error">{error}</div>}<button className="fa-primary fa-full">Сохранить промокод</button></form></div></>;
}

function Toggle({label,value,onChange}:{label:string;value:boolean;onChange:(v:boolean)=>void}){return <button type="button" className="fa-toggle-row" onClick={()=>onChange(!value)}><span>{label}</span><i className={value?"on":""}><b/></i></button>}

export default function AdminFigmaApp(){const [token,setToken]=useState<string|null>(()=>localStorage.getItem(TOKEN_KEY));const logout=()=>{localStorage.removeItem(TOKEN_KEY);setToken(null)};return token?<Dashboard token={token} onLogout={logout}/>:<AdminLogin onLogin={setToken}/>}
