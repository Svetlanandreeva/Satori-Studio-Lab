const dayMs = 86_400_000;
const timezone = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit" });

function dateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|T.*(?:Z|[+-]\d{2}:\d{2})$)/.test(value)) return null;
  const day = value.slice(0, 10);
  const parsedDay = new Date(day);
  if (!Number.isFinite(+parsedDay) || parsedDay.toISOString().slice(0, 10) !== day) return null;
  if (value === day) return day;
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed)) return null;
  const parts = Object.fromEntries(timezone.formatToParts(parsed).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join("-");
}

const clean = value => String(value ?? "").trim().toLowerCase().replaceAll("ё", "е");
const declined = values => values.some(value => /^(?:отказ|отказано|отменен[ао]?|возврат|потеряно|canceled|cancelled|refunded|reversed|lost)$/.test(clean(value)));
const earliest = dates => dates.filter(Boolean).sort()[0] ?? null;

export function customerSalesCycle({ customers, orders, leads, projects, stages = {}, leadStages = {}, now = new Date() }) {
  // A customer's first known inbound and first qualifying payment count once, not once per order.
  const today = dateKey(now.toISOString());
  const byCustomer = Object.create(null);
  let totalDays = 0, count = 0;
  for (const customer of customers) {
    const linkedLeadIds = new Set(customer.leadIds || []);
    const linkedOrders = orders.filter(order => customer.orders?.some(link => link.id === order.id) ||
      (customer.crmContactId && customer.crmContactId === order.crmContactId) ||
      (customer.id && customer.id === order.customerId));
    const inbound = earliest([
      ...leads.filter(lead => !lead.isSpam && !declined([lead.status, leadStages[lead.id]]) &&
        (linkedLeadIds.has(lead.id) || lead.convertedCustomerId === customer.id))
        .map(lead => dateKey(lead.type === "email" ? lead.receivedAt : ["custom", "business"].includes(lead.type) ? lead.createdAt : null)),
      ...linkedOrders.flatMap(order => (order.mailAttachments || []).map(message => dateKey(message.date))),
    ].filter(day => day && day <= today));

    const qualifyingPayments = linkedOrders.flatMap(order => {
      if (declined([order.status, order.fulfillmentStatus, order.crmStatus, stages[order.id]])) return [];
      const match = projects.find(project => project.orderId === order.id || (order.crmDealId && project.crmDealId === order.crmDealId));
      if (match && declined([match.status])) return [];
      return [
        ...(!order.source && order.status === "paid" && order.paymentId && order.amount > 0 ? [dateKey(order.paidAt)] : []),
        ...(match?.payments || []).filter(payment => payment.syncSource !== "crm" && Number.isSafeInteger(payment.amount) && payment.amount > 0 &&
          !declined([payment.status]) && !/возврат|сторно/.test(clean(payment.label))).map(payment => dateKey(payment.date)),
      ];
    });
    const paid = earliest(qualifyingPayments.filter(day => day && day <= today));
    const days = inbound && paid && paid >= inbound ? (Date.parse(paid) - Date.parse(inbound)) / dayMs : null;
    byCustomer[customer.id] = { inbound, paid, days };
    if (days !== null) { count += 1; totalDays += days; }
  }
  return { byCustomer, count, averageDays: count ? totalDays / count : null };
}
