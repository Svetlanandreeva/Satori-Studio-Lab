"use strict";
const $=id=>document.getElementById(id);
const sections=["Сводка","Кампании","Поисковые запросы","Площадки","Метрика","CRM и заявки","Тесты","Журнал изменений","План действий"];
const icons=["◫","◉","⌕","▦","◬","◇","⚗","≡","✓"];
const metrics={spend:"Расход",limit:"Лимит",impressions:"Показы",clicks:"Клики",visits:"Визиты",cpc:"CPC",ctr:"CTR",leads:"Заявки",qualified:"Квалиф. лиды",quotes:"КП",paid:"Оплаты",cpl:"CPL",cpql:"CPQL",cac:"CAC"};
const derived=["cpc","ctr","cpl","cpql","cac"];
const fields=Object.keys(metrics).filter(k=>!derived.includes(k));
const rub=["spend","limit","cpc","cpl","cpql","cac"];
const scopes=["Итого","Кампании","Поисковые запросы","Площадки","Метрика","CRM и заявки"];
const checks=["Сверка целей Метрики с CRM","Успешная отправка формы","Мобильная форма и страница подтверждения","Источники, UTM и yclid","Релевантность поисковых запросов","Качество площадок"];
const status=["К проверке","В работе","Подтверждено","Проблема"];
const schema={
 tests:[["name","Эксперимент","text",true],["hypothesis","Гипотеза","textarea",true],["primary","Главная метрика и критерий успеха"],["guard","Защитные метрики и условия остановки"],["limit","Лимит расхода, ₽","number"],["start","Начало","date"],["end","Окончание","date"],["fact","Факт и результат","textarea"],["decision","Решение",["Масштаб","Повтор","Стоп"]]],
 log:[["name","Объект изменения","text",true],["date","Дата","date",true],["before","Было","textarea"],["after","Стало","textarea"],["reason","Причина"],["metric","Метрика"],["verification","Проверка","textarea"],["rollback","Условие и шаги отката","textarea"]],
 actions:[["name","Действие","text",true],["priority","Приоритет",["1","2","3"],true],["due","Срок","date"],["state","Статус",["К выполнению","В работе","Готово"],true],["criterion","Критерий проверки"]],
 checks:[["name","Проверка",checks,true],["date","Дата","date",true],["state","Статус",status,true],["scope","Объект / источник"],["fact","Наблюдение и результат","textarea"]],
 crm:[["name","ID заявки","text",true],["date","Дата заявки","date",true],["source","Источник / UTM / yclid"],["goal","Цель Метрики / время достижения"],["stage","Этап",["Заявка","Квалифицирован","КП","Оплата","Нецелевой"],true],["match","Сверка",["Совпало","Только в Метрике","Только в CRM","Дубль"],true]]
};
const evidence=[["link","Ссылка","url"],["comment","Комментарий / доказательство","textarea"],["file","Вложение","file"]];
const key="satori-ads-v1";
let data=JSON.parse(localStorage.getItem(key)||"null")||{reports:[],tests:[],log:[],actions:[],checks:[],crm:[]};
let page=0,mode="",editing=null,seed=null;
let minimum=Number(localStorage.getItem("satori-min-impressions"))||null;
const day=86400000;
const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Yekaterinburg"});
const shift=(date,n)=>new Date(Date.parse(date)+n*day).toISOString().slice(0,10);
let end=today,start=shift(end,-6);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=(n,unit="")=>n==null?"Нет данных":new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(n)+unit;
const format=(k,n)=>fmt(n,rub.includes(k)?" ₽":k==="ctr"?" %":"");
const range=()=>{const span=Math.round((Date.parse(end)-Date.parse(start))/day)+1;return [shift(start,-span),shift(start,-1)];};
const inRange=(row,a=start,b=end)=>row.date>=a&&row.date<=b;
const ratio=(a,b)=>a!=null&&b>0?a/b:null;
function totals(rows,first=start,last=end){
 const result={};
 const days=Math.round((Date.parse(last)-Date.parse(first))/day)+1;
 for(const k of fields){
  result[k]=new Set(rows.map(r=>r.date)).size===days&&rows.every(r=>r[k]!=null)?rows.reduce((sum,r)=>sum+r[k],0):null;
 }
 result.cpc=ratio(result.spend,result.clicks);
 result.ctr=ratio(result.clicks,result.impressions);
 if(result.ctr!=null)result.ctr*=100;
 result.cpl=ratio(result.spend,result.leads);
 result.cpql=ratio(result.spend,result.qualified);
 result.cac=ratio(result.spend,result.paid);
 return result;
}
const crmToken=document.documentElement.dataset.crm==="true"?localStorage.getItem("satori_admin_token"):null;
let yandexPeriods=null, yandexBalance=null, yandexState="", request=null;
function yandexGet(path,signal){
 return fetch("/api/admin/advertising"+path,{
  headers:{Authorization:"Bearer "+crmToken},cache:"no-store",signal,
 }).then(response=>{
  if(!response.ok)throw Error("Yandex report unavailable");
  return response.json();
 });
}
function refreshYandex(){
 if(!crmToken||page!==0)return;
 const [previousStart,previousEnd]=range();
 const selected=start+":"+end;
 if(request?.selected===selected)return;
 request?.controller.abort();
 const controller=new AbortController();
 request={selected,controller};
 yandexPeriods=[{},{}];
 yandexState="loading";
 const report=async(from,to,type)=>{
  const timeout=setTimeout(()=>controller.abort(),22000);
  try{
   return await yandexGet("?"+new URLSearchParams({from,to,report:type}),controller.signal);
  }finally{clearTimeout(timeout);}
 };
 const update=()=>{if(page===0)render();};
 async function loadTraffic(from,to,index){
  try{
   const result=await report(from,to,"traffic");
   if(request?.controller!==controller)return;
   Object.assign(yandexPeriods[index],{views:result.views,siteVisits:result.siteVisits,clicks:result.clicks,spend:result.spend});
   if(index===0)yandexState="ready";
  }catch{
   if(request?.controller!==controller)return;
   if(index===0)yandexState="error";
  }
  update();
 }
 async function loadProjectReceipts(from,to,index){
  try{
   const result=await yandexGet("/project-receipts?"+new URLSearchParams({from,to}),controller.signal);
   if(request?.controller!==controller)return;
   if(Number.isSafeInteger(result.count)&&result.count>=0&&Number.isSafeInteger(result.amountKopecks)&&result.amountKopecks>=0){
    yandexPeriods[index].projectReceipts=result;
   }
  }catch{
   if(request?.controller!==controller)return;
   yandexPeriods[index].projectReceipts=null;
  }
  update();
 }
 async function loadImpressions(from,to,index){
  for(let attempt=0;attempt<5;attempt++){
   let stats;
   try{stats=(await report(from,to,"impressions")).directStats;}
   catch{stats={status:"unavailable"};}
   if(request?.controller!==controller)return;
   yandexPeriods[index].directStats=stats??{status:"unavailable"};
   update();
   if(stats?.status!=="pending"||attempt===4)return;
   await new Promise(resolve=>setTimeout(resolve,(stats.retrySeconds||10)*1000+1000));
   if(controller.signal.aborted)return;
  }
 }
 [[start,end],[previousStart,previousEnd]].forEach(([from,to],index)=>{
  void loadTraffic(from,to,index);
  void loadImpressions(from,to,index);
  void loadProjectReceipts(from,to,index);
 });
}
const liveValue=metric=>metric?.status==="ok"&&Number.isFinite(metric.value)?metric.value:null;
function comparison(scope="Итого",name){
 const [a,b]=range();
 const rows=data.reports.filter(r=>r.scope===scope&&(name==null||name===r.name));
 const periods=[totals(rows.filter(r=>inRange(r)),start,end),totals(rows.filter(r=>inRange(r,a,b)),a,b)];
 if(scope==="Итого"&&name==null&&yandexPeriods){
  periods.forEach((total,index)=>{
   const report=yandexPeriods[index];
   total.projectReceipts=report?.projectReceipts;
   total.liveClicks=liveValue(report?.clicks);
   total.liveSpend=liveValue(report?.spend);
   const direct=report?.directStats;
   if(direct?.status==="ok"&&Number.isFinite(direct.impressions)&&Number.isFinite(direct.clicks)){
    total.liveImpressions=direct.impressions;
    total.impressions=direct.impressions;
    total.directCtr=ratio(direct.clicks,direct.impressions);
   }
   total.siteVisits=liveValue(report?.siteVisits);
   total.siteViews=liveValue(report?.views);
   total.clicks=total.liveClicks??total.clicks;
   total.spend=total.liveSpend??total.spend;
   if(total.liveClicks!=null||total.liveSpend!=null){
    total.cpc=ratio(total.liveSpend,total.liveClicks);
    total.ctr=null;
   }
   if(total.liveImpressions!=null)total.ctr=total.directCtr==null?null:total.directCtr*100;
   if(total.liveSpend!=null)total.cpl=total.cpql=total.cac=null;
  });
 }
 return periods;
}
function yandexStatus(m,p){
 if(!crmToken)return "";
 const report=yandexPeriods?.[0];
 const hasDirect=m.liveClicks!=null||m.liveSpend!=null;
 const hasMetrika=m.siteVisits!=null||m.siteViews!=null;
 const message=yandexState==="loading"?"Загружаем статистику Яндекса…":
  report?.views?.status==="setup"?"Подключение Метрики доступно в настройках Satori Admin.":
  hasDirect&&hasMetrika?"Директ и Метрика · данные за выбранный период":
  hasMetrika?"Метрика подключена. Клики и расходы Директа за этот период недоступны.":
  hasDirect?"Директ подключён. Данные Метрики за этот период недоступны.":
  "Яндекс не вернул статистику за выбранный период.";
 const reading=(label,value,previous,unit="")=>'<div class="stage"><span>'+label+'</span><strong>'+fmt(value,unit)+'</strong>'+
  (previous==null?"":'<small>Было '+fmt(previous,unit)+'</small>')+'</div>';
 const impressionsMessage={
  setup:"Для показов нужен доступ к отчётам API Директа. Подключение находится в настройках Satori Admin.",
  access:"Для показов подключите в настройках Satori Admin токен рекламного аккаунта с правом direct:api.",
  approval:"Яндекс ещё не одобрил доступ приложения к API Директа.",
  pending:"Директ готовит отчёт по показам. Кабинет проверяет его готовность.",
  unavailable:"Отчёт по показам временно недоступен.",
 }[report?.directStats?.status] || (!report?.directStats && yandexState!=="error" ? "Загружаем отчёт по показам…" : "");
 const balance=yandexBalance?.status==="ok"&&Number.isFinite(yandexBalance.value)?yandexBalance.value:null;
 return '<section class="panel"><h2>Яндекс Директ и Метрика</h2><p class="muted" role="status">'+message+'</p>'+
  '<div class="grid">'+reading("Визиты сайта",m.siteVisits,p.siteVisits)+reading("Просмотры сайта",m.siteViews,p.siteViews)+
  reading("Остаток в Директе",balance,null," "+esc(yandexBalance?.currency||"₽"))+'</div>'+
  (impressionsMessage?'<p class="muted">'+impressionsMessage+(report?.directStats?.code?' Код Яндекса: '+esc(report.directStats.code)+'.':'')+'</p>':"")+
  (yandexState==="loading"?"":button("Обновить данные","refresh-yandex"))+'</section>';
}
function diagnosis(m,p){
 const notes=[];
 if(m.impressions===0)notes.push(["Нет показов","Проверьте статус кампании и объявлений, расписание, географию и доступность бюджета."]);
 if(m.impressions>0&&minimum!=null&&m.impressions<minimum)notes.push(["Мало показов","Показов меньше заданного порога "+fmt(minimum)+". Сверьте охват, расписание и ограничения по кампаниям."]);
 if(m.impressions>0&&p.impressions>m.impressions)notes.push(["Меньше показов, чем в прошлом периоде","Сравните кампании по показам. Проверьте охват, расписание и ограничения."]);
 if(m.impressions>0&&m.liveImpressions==null&&m.liveClicks==null&&m.clicks===0)notes.push(["Показы без кликов","Сопоставьте объявления с поисковыми запросами и проверьте, где именно накопились показы."]);
 if(m.clicks>0&&m.liveClicks==null&&m.visits===0)notes.push(["Клики без визитов","Откройте посадочную с мобильного, проверьте редирект, счётчик, UTM и сохранение yclid."]);
 if(m.visits>0&&m.leads===0)notes.push(["Визиты без лидов","Отправьте тестовую заявку с мобильного и сверьте успешную отправку, достижение цели и запись в CRM."]);
 if(m.leads>0&&m.qualified===0)notes.push(["Лиды не квалифицированы","Сверьте причины отказа и статус обработки в CRM с запросами, площадками и источниками."]);
 if(m.qualified>0&&m.paid===0)notes.push(["Квалификация без оплат","Сверьте отправленные КП, сроки ответа и текущий этап сделок."]);
 return notes;
}
const button=(text,action,primary=false)=>'<button type="button" '+(primary?'class="primary" ':'')+'data-do="'+action+'">'+esc(text)+'</button>';
const heading=(title,actions="")=>'<div class="sectionhead"><h2>'+esc(title)+'</h2><div class="actions">'+actions+'</div></div>';
const blank=text=>'<p class="muted">'+esc(text)+'</p>';
function period(){
 const [a,b]=range();
 return '<div class="period"><label>Начало<input type="date" id="start" value="'+start+'"></label><label>Конец<input type="date" id="end" value="'+end+'"></label>'+button("7 дней","week")+button("Сегодня","today")+'<p class="muted">Сравнение с '+a+' — '+b+'</p></div>';
}
function dailySeries(key){
 const direct=yandexPeriods?.[0]?.directStats;
 if(key==="impressions"&&direct?.status==="ok")return direct.daily;
 const rows=data.reports.filter(row=>row.scope==="Итого"&&inRange(row));
 const byDate=new Map();
 for(const row of rows){
  const value=byDate.get(row.date)??0;
  byDate.set(row.date,(!byDate.has(row.date)||byDate.get(row.date)!=null)&&row[key]!=null?value+row[key]:null);
 }
 return [...byDate].filter(([,value])=>value!=null).sort(([a],[b])=>a.localeCompare(b));
}
function trend(key,bars=false){
 const series=dailySeries(key);
 if(!series.length)return '<div class="chart-empty">Нет дневных данных</div>';
 const max=series.reduce((highest,[,value])=>Math.max(highest,value),1);
 const first=Date.parse(start);
 const span=(Date.parse(end)-first)/day+1;
 const points=series.map(([date,value])=>[
  ((Date.parse(date)-first)/day+.5)*240/span,60-50*value/max
 ]);
 const marks=points.map((point,index)=>{
  if(!point)return "";
  const [x,y]=point;
  const color=index===points.length-1?"var(--accent)":"var(--ink)";
  if(bars)return '<path d="M '+x+' 60 V '+y+'" stroke="'+color+'" stroke-width="3" stroke-linecap="round" stroke-dasharray="0 5"/><circle cx="'+x+'" cy="'+y+'" r="1.6" fill="'+color+'"/>';
  const next=points[index+1];
  return '<circle cx="'+x+'" cy="'+y+'" r="2" fill="'+color+'"/>'+
   (next&&shift(series[index][0],1)===series[index+1][0]?'<path d="M '+x+' '+y+' L '+next.join(" ")+'" stroke="var(--ink)" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="0 4"/>':"");
 }).join("");
 return '<div class="chart-plot"><svg viewBox="0 0 240 68" role="img" aria-label="Динамика за дни с данными">'+marks+'</svg></div>';
}
function budgetDial(m){
 const pct=ratio(m.spend,m.limit);
 const dots=Array.from({length:48},(_,i)=>{
  const radians=(i/48-.25)*2*Math.PI;
  return '<circle cx="'+(50+42*Math.cos(radians))+'" cy="'+(50+42*Math.sin(radians))+'" r="1.6" fill="'+(pct!=null&&i<Math.round(48*pct)?"var(--accent)":"var(--track)")+'"/>';
 }).join("");
 return '<div class="budget-dial"><svg viewBox="0 0 100 100" aria-hidden="true">'+dots+'</svg><span>'+fmt(pct==null?null:pct*100," %")+'</span></div>';
}
function metricGrid(m,p){
 const primary=["spend","impressions","clicks","visits","leads","paid"];
 function card(k){
  const delta=m[k]!=null&&p[k]!=null?m[k]-p[k]:null;
  const unit=k==="ctr"?" п. п.":rub.includes(k)?" ₽":"";
  const label=k==="paid"&&crmToken?"Оплаты из рекламы":metrics[k];
  return '<span class="metric-label">'+label+'</span><strong class="reading">'+format(k,m[k])+'</strong>'+
   '<div class="metric-foot"><small>Было '+format(k,p[k])+'</small>'+
   (delta==null?"":'<small class="delta">Δ '+(delta>0?"+":"")+fmt(delta,unit)+'</small>')+'</div>';
 }
 const tiles=primary.map(k=>{
  const siteVisits=k==="visits"&&m.visits==null&&m.siteVisits!=null;
  const classes='instrument instrument-'+k+((siteVisits?m.siteVisits:m[k])==null?' missing':'');
  let graphic="";
  if(k==="spend")graphic='<div class="dial-unit">'+budgetDial(m)+'<small>От лимита</small></div>';
  if(k==="impressions"||k==="clicks"||k==="visits")graphic=trend(k,k!=="clicks");
  if(k==="impressions"&&m.liveImpressions!=null)graphic+='<small>Директ · рекламный аккаунт</small>';
  if(k==="clicks"&&m.liveClicks!=null)graphic='<div class="card-detail">Директ · итог за период</div>';
  if(k==="spend"&&m.liveSpend!=null)graphic+='<small>Директ · без НДС</small>';
  if(siteVisits)graphic='<div class="card-detail">Метрика · все источники</div>';
  if(k==="leads")graphic='<div class="card-detail"><span>Квалифицировано</span><b>'+format("qualified",m.qualified)+'</b></div>';
  if(k==="paid"){
   graphic='<div class="card-detail"><span>Стоимость оплаты</span><b>'+format("cac",m.cac)+'</b></div>';
   if(crmToken){
    const receipts=m.projectReceipts;
    graphic+='<div class="card-detail project-receipt-detail"><span>Оплаты по проектам</span>'+
     '<b>'+(receipts?fmt(receipts.count)+" · "+fmt(receipts.amountKopecks/100," ₽"):receipts===null?"Нет данных":"Загружаем…")+'</b>'+
     '<small>Все источники · CRM</small></div>';
   }
  }
  const reading=siteVisits
   ? '<span class="metric-label">Визиты сайта</span><strong class="reading">'+fmt(m.siteVisits)+'</strong><div class="metric-foot"><small>Было '+fmt(p.siteVisits)+'</small></div>'
   : card(k);
  return '<article class="'+classes+'">'+reading+graphic+'</article>';
 }).join("");
 return '<div class="instrument-grid">'+tiles+'</div>'+
  '<details class="all-metrics"><summary>Все показатели периода</summary><div class="grid secondary-grid">'+
  Object.keys(metrics).filter(k=>!primary.includes(k)).map(k=>'<article class="metric'+(m[k]==null?' missing':'')+'">'+card(k)+'</article>').join("")+'</div></details>';
}
function funnelRate(m,key,previous){
 if((m.liveClicks!=null||m.liveImpressions!=null)&&(key==="clicks"||previous==="clicks"))return null;
 const rate=ratio(m[key],m[previous]);
 return rate==null?null:rate*100;
}
function summary(){
 const [m,p]=comparison();
 const stages=["impressions","clicks","visits","leads","qualified","paid"];
 const notes=diagnosis(m,p);
 return period()+metricGrid(m,p)+yandexStatus(m,p)+
 '<p class="muted"><small>В сводке используются данные Яндекса и строки «Итого» за все дни периода. Остаток в Директе показан на текущий момент. Для воронки нужны визиты из рекламы, а визиты сайта по всем источникам показаны отдельно.</small></p>'+
 '<section class="panel funnel-panel"><h2>Диагностика воронки</h2><label>Минимум показов за выбранный период<input type="number" id="minimum" min="1" step="1" placeholder="Порог не задан" value="'+(minimum??"")+'"></label><div class="funnel">'+stages.map((k,i)=>'<div class="stage"><span>'+metrics[k]+'</span><strong>'+format(k,m[k])+'</strong>'+(i?'<small>'+fmt(funnelRate(m,k,stages[i-1])," %")+' от прошлого этапа</small>':'')+'</div>').join("")+'</div>'+
 (notes.length?notes.map(([title,hint],i)=>'<div class="note"><h3>'+title+'</h3><p>'+hint+'</p>'+button("В план действий","plan:"+i)+'</div>').join(""):blank(Object.values(m).every(v=>v==null)?"Для диагностики добавьте отчёты за выбранные даты.":"По заполненным этапам условия диагностики не сработали. Сравнение показов требует данных обоих периодов."))+'</section>'+
 heading("Очередь действий",button("Открыть план","page:8"))+cards("actions",data.actions.filter(r=>r.state!=="Готово").sort((a,b)=>a.priority-b.priority),"Добавьте до трёх действий по итогам диагностики.");
}
function reportTable(scope){
 const [a,b]=range();
 const relevant=data.reports.filter(r=>r.scope===scope&&(inRange(r)||inRange(r,a,b)));
 const names=[...new Set(relevant.map(r=>r.name))];
 const detail=scope==="Итого"?"Сводка":"Объект";
 const table=names.length?'<div class="scroll"><table><thead><tr><th>'+detail+'</th><th>Период</th>'+Object.values(metrics).map(l=>'<th>'+l+'</th>').join("")+'</tr></thead><tbody>'+names.map(name=>{
  const [m,p]=comparison(scope,name);
  return [m,p].map((t,i)=>'<tr><th>'+esc(name||"Итого")+'</th><td>'+(i?"Предыдущий":"Текущий")+'</td>'+Object.keys(metrics).map(k=>'<td>'+format(k,t[k])+'</td>').join("")+'</tr>').join("");
 }).join("")+'</tbody></table></div>':blank("За текущий и предыдущий периоды записей нет.");
 return period()+heading("Отчёты",button("Добавить отчёт","report",true))+table+(relevant.length?'<details class="panel"><summary>Строки отчёта и вложения ('+relevant.length+')</summary>'+cards("reports",relevant.sort((x,y)=>y.date.localeCompare(x.date)))+'</details>':"");
}
function attachment(r){
 return (r.link&&/^https?:\/\//i.test(r.link)?' <a href="'+esc(r.link)+'" target="_blank" rel="noopener noreferrer">Открыть ссылку</a>':"")+
  (r.file?' '+button(r.file.name,"download:"+r.id):"");
}
function cards(type,records,empty="Пока нет записей."){
 const def=type==="reports"?[["date","Дата"],["scope","Раздел"],...fields.map(k=>[k,metrics[k]])]:schema[type];
 if(!records.length)return '<div class="panel empty">'+blank(empty)+'</div>';
 return records.map(r=>'<article class="panel"><div class="actions"><h3>'+esc(r.name||"Итого")+'</h3>'+button("Изменить","edit:"+type+":"+r.id)+'</div><dl>'+
 def.filter(([k])=>k!=="name").map(([k,label])=>'<dt>'+esc(label)+'</dt><dd>'+esc(type==="reports"&&fields.includes(k)?format(k,r[k]):r[k]??"Нет данных")+'</dd>').join("")+
 (r.comment?'<dt>Комментарий</dt><dd>'+esc(r.comment)+'</dd>':"")+'</dl>'+attachment(r)+'</article>').join("");
}
const subtitles=["Ежедневный контроль расходов, воронки и качества заявок","Эффективность кампаний за равные периоды","Релевантность запросов и результат по каждому запросу","Расходы и заявки по площадкам","Посещения, цели и проверка сценариев","Качество заявок и сверка с целями Метрики","Гипотезы, ограничения и решения","История правок, проверок и условий отката","До трёх активных задач в порядке приоритета"];
function render(){
 refreshYandex();
 $("nav").innerHTML=sections.map((s,i)=>'<button type="button" data-do="page:'+i+'" '+(i===page?'class="active" aria-current="page"':'')+'><span aria-hidden="true">'+icons[i]+'</span>'+s+'</button>').join("");
 let body;
 if(page===0)body=summary()+heading("Исходные строки",button("CSV-шаблон","template"))+cards("reports",data.reports.filter(r=>r.scope==="Итого"&&inRange(r)));
 else if(page<=5){
  body=reportTable(scopes[page]);
  if(page===4)body+=heading("Проверки",button("Добавить проверку","checks",true))+
   '<div class="grid">'+checks.map(c=>{const r=data.checks.filter(r=>r.name===c&&inRange(r)).sort((x,y)=>y.date.localeCompare(x.date))[0];return '<div class="metric"><label>'+esc(c)+'</label><strong>'+esc(r?.state||"Нет данных")+'</strong><small>'+esc(r?.date||"")+'</small></div>';}).join("")+'</div>'+cards("checks",data.checks.filter(r=>inRange(r)));
  if(page===5)body+=reconcile()+heading("Реестр сверки",button("Добавить запись","crm",true))+cards("crm",data.crm.filter(r=>inRange(r)));
 }else{
  const type=["tests","log","actions"][page-6];
  const records=[...data[type]];
  if(type==="actions")records.sort((a,b)=>(a.state==="Готово")-(b.state==="Готово")||a.priority-b.priority);
  if(type==="log")records.sort((a,b)=>b.date.localeCompare(a.date));
  body=heading("Записи",button(["Новый эксперимент","Записать изменение","Добавить действие"][page-6],type,true))+cards(type,records);
 }
 $("view").innerHTML='<section class="hero'+(page===0?' dashboard-hero':'')+'"><div><div class="eyebrow">ЯНДЕКС ДИРЕКТ И МЕТРИКА</div><h1>'+sections[page]+'</h1><p class="muted">'+subtitles[page]+'</p></div>'+(page===0?button("Добавить отчёт","report",true):"")+'</section>'+body;
}
function reconcile(){
 const metrika=comparison("Метрика","Итого")[0].leads;
 const crm=comparison("CRM и заявки","Итого")[0].leads;
 const records=data.crm.filter(r=>inRange(r)&&r.match);
 const labels=schema.crm.find(([k])=>k==="match")[2];
 return '<section class="panel"><h2>Сверка целей с CRM</h2><p>Целевые заявки в Метрике: '+fmt(metrika)+' · Заявки в CRM: '+fmt(crm)+' · Разница: '+fmt(metrika!=null&&crm!=null?metrika-crm:null)+'</p><p class="muted">Для сравнения добавьте по одной дневной строке «Итого» в каждом разделе. Реестр ниже позволяет вручную сопоставить ID заявки, цель и источник.</p><div class="grid">'+labels.map(l=>'<div class="metric">'+l+'<strong>'+fmt(records.length?records.filter(r=>r.match===l).length:null)+'</strong></div>').join("")+'</div></section>';
}
const dateValid=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&shift(s,0)===s;
const id=()=>crypto.randomUUID();
const fieldDefs=[["date","Дата","date",true],["scope","Раздел",scopes,true],["name","Кампания, запрос, площадка или источник"],...fields.map(k=>[k,metrics[k]+(rub.includes(k)?", ₽":""),"number"])];
function input([k,label,type="text",required=false],value){
 const v=esc(value), req=required?" required":"";
 let control;
 if(Array.isArray(type))control='<select name="'+k+'"'+req+'><option value="">Не выбрано</option>'+type.map(o=>'<option'+(value===o?" selected":"")+'>'+esc(o)+'</option>').join("")+'</select>';
 else if(type==="textarea")control='<textarea name="'+k+'"'+req+'>'+v+'</textarea>';
 else control='<input name="'+k+'" type="'+type+'" '+(type==="file"?"":'value="'+v+'"')+(type==="number"?' min="0" step="'+(rub.includes(k)?"0.01":"1")+'"':"")+req+'>';
 return '<label class="'+(type==="textarea"?"wide":"")+'">'+esc(label)+control+'</label>';
}
function modal(type,record=null,prefill={}){
 mode=type;editing=record;seed=prefill;
 const titles={reports:"Дневной отчёт",tests:"Эксперимент",log:"Изменение",actions:"Действие",checks:"Проверка",crm:"Запись сверки",import:"Импорт CSV",backup:"Резервная копия"};
 $("modalTitle").textContent=titles[type];
 $("error").textContent="";
 if(type==="import")$("fields").innerHTML='<p class="wide muted">Используйте заголовки из шаблона. Одна строка на дату, раздел и объект. Пустая ячейка означает «Нет данных». Дубликаты пропускаются только при совпадении показателей, конфликтующие строки можно исправить вручную.</p>'+button("Скачать CSV-шаблон","template")+input(["upload","CSV-файл","file",true]);
 else if(type==="backup")$("fields").innerHTML='<p class="wide muted">Данные и вложения сохраняются в этом браузере. Скачайте копию для переноса или восстановления. Импорт копии добавляет новые записи и сохраняет существующие.</p>'+button("Скачать JSON","export")+input(["upload","Резервная копия JSON","file",true]);
 else {
  const values=record||{date:end,start,end,scope:scopes[page]||"Итого",priority:"1",state:type==="actions"?"К выполнению":"К проверке",...seed};
  const defs=type==="reports"?fieldDefs:schema[type];
  $("fields").innerHTML=defs.concat(evidence).map(def=>input(def,values[def[0]])).join("")+(record?.file?'<p class="wide muted">Текущее вложение: '+esc(record.file.name)+'</p>':"");
 }
 $("dialog").showModal();
}
const ordered=["date","scope","name",...fields];
function parseCSV(raw){
 const source=raw.replace(/^\uFEFF/,"");
 const delim=source.split(/\r?\n/,1)[0].includes(";")?";":",";
 const rows=[];let row=[],cell="",quoted=false;
 for(let i=0;i<source.length;i++){
  const c=source[i];
  if(c==='"'&&(quoted||!cell)){
   if(quoted&&source[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;
  }else if(!quoted&&(c===delim||c==="\n")){
   row.push(cell.replace(/\r$/,"").trim());cell="";
   if(c==="\n"){if(row.some(Boolean))rows.push(row);row=[];}
  }else cell+=c;
 }
 if(quoted)throw Error("CSV содержит незакрытые кавычки.");
 row.push(cell.trim());if(row.some(Boolean))rows.push(row);
 const header=rows.shift();
 if(!header||!header.includes("date")||!header.includes("scope")||!fields.some(k=>header.includes(k))||new Set(header).size!==header.length)throw Error("Нужны заголовки date, scope и хотя бы один показатель из шаблона.");
 if(!rows.length)throw Error("В CSV нет строк отчёта.");
 return rows.map((r,i)=>{
  try{
   if(r.length!==header.length)throw Error("Количество ячеек отличается от заголовка.");
   return report(Object.fromEntries(header.map((k,j)=>[k,r[j]])));
  }catch(e){throw Error("Строка "+(i+2)+". "+e.message);}
 });
}
function report(r){
 if(!dateValid(r.date)||!scopes.includes(r.scope))throw Error("Укажите дату ГГГГ-ММ-ДД и раздел из шаблона.");
 r.name=(r.scope==="Итого"?"":String(r.name||"").trim()||"Итого");
 if(r.scope!=="Итого"&&r.scope!=="Метрика"&&r.scope!=="CRM и заявки"&&r.name==="Итого")throw Error("Укажите название объекта.");
 for(const k of fields){
  const raw=String(r[k]??"").trim().replace(/[\s\u00a0]/g,"").replace(",",".");
  const n=raw===""?null:Number(raw);
  if(n!=null&&(!/^\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(n)||(!rub.includes(k)&&!Number.isSafeInteger(n))))throw Error("Проверьте значение «"+metrics[k]+"».");
  r[k]=n;
 }
 return r;
}
const sameReport=(a,b)=>a.date===b.date&&a.scope===b.scope&&a.name===b.name;
const clone=()=>structuredClone(data);
function save(next){
 localStorage.setItem(key,JSON.stringify(next));data=next;
}
function download(name,contents,type="text/plain"){
 const url=URL.createObjectURL(new Blob([contents],{type}));
 const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function toast(text){
 $("toast").textContent=text;$("toast").style.display="block";clearTimeout(toast.timer);
 toast.timer=setTimeout(()=>$("toast").style.display="none",3200);
}
const fileData=file=>new Promise((resolve,reject)=>{
 const reader=new FileReader();reader.onload=()=>resolve({name:file.name,data:reader.result});reader.onerror=()=>reject(Error("Ошибка чтения файла."));reader.readAsDataURL(file);
});
function validateRecord(type,r){
 if(!r||typeof r!=="object")throw Error("Неверная запись в копии.");
 if(type==="reports")report(r);
 else{
  for(const [k,l,t,required] of schema[type]){
   if(required&&!r[k])throw Error("Заполните поле «"+l+"».");
   if(r[k]&&Array.isArray(t)&&!t.includes(r[k]))throw Error("Проверьте поле «"+l+"».");
   if(r[k]&&t==="date"&&!dateValid(r[k]))throw Error("Проверьте дату.");
  }
 }
 if(r.start&&r.end&&r.start>r.end)throw Error("Дата окончания должна быть позже начала или совпадать с ним.");
 if(r.file&&(!/^data:[^,]*;base64,[A-Za-z0-9+/=]+$/i.test(r.file.data)||typeof r.file.name!=="string"))throw Error("Некорректное вложение.");
}
function validateQueue(next){
 if(next.actions.filter(r=>r.state!=="Готово").length>3)throw Error("В очереди уже три активных действия. Отметьте завершённое перед добавлением нового.");
}
function appendReport(next,r,merge=false){
 const old=next.reports.find(x=>sameReport(x,r)&&x.id!==r.id);
 if(old){
  if(merge&&fields.every(k=>r[k]===old[k]))return false;
  throw Error("Строка за "+r.date+" уже есть для «"+(r.name||r.scope)+"». Откройте её для редактирования.");
 }
 next.reports.push(r);return true;
}
$("form").addEventListener("submit",async e=>{
 e.preventDefault();
 const submit=e.submitter;submit.disabled=true;
 try{
  const args=Object.fromEntries(new FormData(e.currentTarget));
  const next=clone();
  let message="Сохранено";
  if(mode==="import"){
   const rows=parseCSV(await args.upload.text());
   let added=0;
   for(const r of rows)if(appendReport(next,{...r,id:id()},true))added++;
   message="Добавлено строк: "+added+". Совпало: "+(rows.length-added);
  }else if(mode==="backup"){
   const backup=JSON.parse(await args.upload.text());
   for(const type of Object.keys(next)){
    if(!Array.isArray(backup[type]))throw Error("Этот файл не является копией кабинета.");
    for(const r of backup[type]){
     validateRecord(type,r);
     if(typeof r.id!=="string"||!/^[a-zA-Z0-9-]+$/.test(r.id))throw Error("Некорректный ID записи.");
     if(next[type].some(x=>x.id===r.id))continue;
     if(type==="reports")appendReport(next,r,true);else next[type].push(r);
    }
   }
   message="Копия объединена с текущими записями";
  }else{
   const r=Object.fromEntries(Object.entries(args).filter(([k])=>k!=="file").map(([k,v])=>[k,v.trim()||null]));
   r.id=editing?.id||id();
   if(args.file?.size>2*1024*1024)throw Error("Размер вложения ограничен 2 МБ.");
   r.file=args.file?.size?await fileData(args.file):editing?.file||null;
   validateRecord(mode,r);
   next[mode]=next[mode].filter(x=>x.id!==r.id);
   if(mode==="reports")appendReport(next,r);else next[mode].push(r);
  }
  validateQueue(next);save(next);
  $("dialog").close();render();toast(message);
 }catch(e){$("error").textContent=e.name==="QuotaExceededError"?"Хранилище браузера заполнено. Используйте ссылку вместо файла или сохраните резервную копию.":e.message;}
 finally{submit.disabled=false;}
});
document.addEventListener("change",e=>{
 if(e.target.id==="minimum"){
  const value=Number(e.target.value);
  minimum=Number.isSafeInteger(value)&&value>0?value:null;
  localStorage.setItem("satori-min-impressions",minimum??"");render();return;
 }
 if(e.target.id!=="start"&&e.target.id!=="end")return;
 const value=e.target.value;
 if(!dateValid(value)){render();return;}
 if(e.target.id==="start"){start=value;if(start>end)end=start;}
 else{end=value;if(end<start)start=end;}
 render();
});
document.addEventListener("click",e=>{
 const target=e.target.closest("[data-do]");
 if(!target)return;
 const [action,a,b]=target.dataset.do.split(":");
 if(action==="page"){page=Number(a);$("menu").setAttribute("aria-expanded","false");render();window.scrollTo(0,0);}
 else if(action==="week"||action==="today"){end=today;start=shift(end,action==="week"?-6:0);render();}
 else if(action==="refresh-yandex"){request?.controller.abort();request=null;loadBalance();render();}
 else if(action==="close")$("dialog").close();
 else if(action==="template")download("satori-ads-template.csv","\uFEFF"+ordered.join(";")+"\n","text/csv;charset=utf-8");
 else if(action==="export")download("satori-ads-backup-"+today+".json",JSON.stringify(data,null,2),"application/json");
 else if(action==="report")modal("reports");
 else if(action==="edit"){const r=data[a].find(x=>x.id===b);if(r)modal(a,r);}
 else if(action==="plan"){
  const note=diagnosis(...comparison())[Number(a)];
  if(!note)return;
  const [title,hint]=note;
  modal("actions",null,{name:hint,comment:title+" · "+start+" — "+end});
 }else if(action==="download"){
  const r=Object.values(data).flat().find(x=>x.id===a);
  if(r?.file){const link=document.createElement("a");link.href=r.file.data;link.download=r.file.name;link.click();}
 }else modal(action);
});
$("menu").addEventListener("click",()=>{const menu=$("menu");menu.setAttribute("aria-expanded",menu.getAttribute("aria-expanded")==="false");});
const root=document.documentElement;
root.classList.toggle("light",localStorage.getItem("satori-theme")==="light");
$("theme").addEventListener("click",()=>localStorage.setItem("satori-theme",root.classList.toggle("light")?"light":"dark"));
render();

function loadBalance(){
 if(!crmToken)return;
 yandexGet("/balance",AbortSignal.timeout(15000)).then(result=>{
  yandexBalance=result;
  if(page===0)render();
 }).catch(()=>{});
}
loadBalance();
