const stages = new Map([
  ["Отправлено КП","pending"], ["Согласовано","approved"], ["Ожидаем оплату","approved"],
  ["На паузе","paused"], ["Приостановлен","paused"],
]);
const allowed = new Set(["approved","pending","paused"]);
const email = value => String(value || "").trim().toLowerCase();
const valid = amount => Number.isSafeInteger(amount) && amount > 0 && amount <= 100_000_000_000;
const nonEmpty = list => [...new Set(list.filter(Boolean))];

export function projectionsForCustomers(customers, crm) {
  if (!crm) return customers.map(customer => ({...customer,forecasts:null}));
  const forecasts = crm.forecasts || {};
  const identity = new Map();
  const candidates = new Map();
  const add = (key,id) => {
    if (!key || !id) return;
    if (!identity.has(key)) identity.set(key,new Set());
    identity.get(key).add(id);
  };
  for (const customer of customers) {
    for (const order of customer.orders || []) if (order.id) add("order:" + order.id,customer.id);
    for (const id of customer.leadIds || []) add("lead:" + id,customer.id);
    for (const value of nonEmpty([customer.email,...(customer.contacts || []).map(person => person.email)].map(email))) add("email:" + value,customer.id);
    candidates.set(customer.id,[]);
  }
  for (const client of Array.isArray(crm.clients) ? crm.clients : []) {
    const matches = identity.get("email:" + email(client.email));
    if (client.id && matches?.size === 1) add(client.id,matches.values().next().value);
  }
  for (const deal of Array.isArray(crm.deals) ? crm.deals : []) {
    // Only attach a standalone quote through an unambiguous linked customer ID.
    // Originated orders and leads are handled by their existing forecast keys.
    if (deal?.source !== "manual" || !deal.id || !stages.has(deal.stage)) continue;
    const matches = identity.get(deal.clientId);
    if (matches?.size !== 1) continue;
    const f = forecasts[deal.id];
    const status = f && allowed.has(f.status) ? f.status : stages.get(deal.stage);
    const paid = typeof deal.paid === "number" && Number.isFinite(deal.paid) ? Math.max(0,deal.paid) : 0;
    const low = (f && valid(f.low) ? f.low : deal.amount) - paid;
    const high = (f && valid(f.high) ? f.high : deal.amount) - paid;
    if (!valid(low) || !valid(high) || high < low) continue;
    candidates.get(matches.values().next().value).push({
      id: "manual:" + deal.id, status, low, high, quoteSent: deal.stage === "Отправлено КП", title: typeof deal.title === "string" ? deal.title.slice(0,250) : "",
    });
  }
  return customers.map(customer => ({
    ...customer,
    forecasts: [...nonEmpty([
      ...(customer.orders || []).map(order=>order.id && "web:" + order.id),
      ...(customer.leadIds || []).map(id=>id && "lead:" + id),
    ]).flatMap(id=>{
      const f=forecasts[id];
      return f && allowed.has(f.status) && valid(f.low) && valid(f.high) && f.high>=f.low
        ? [{id,status:f.status,low:f.low,high:f.high}] : [];
    }),...(candidates.get(customer.id) || [])],
  }));
}
