const terminalProjects = new Set(["done", "canceled", "on-hold"]);
const terminalOrderStages = new Set(["Завершено", "Отказ", "Отменён", "Приостановлен", "На паузе"]);
const terminalFulfillment = new Set(["Закрыт (выполнен)", "Выполнен", "Отменён", "Отменен"]);
const stoppedLeads = new Set(["Отказ", "Отменён"]);
const paymentStages = new Set(["Ожидаем оплату", "Согласовано"]);

const idFor = (type,id) => id ? type + ":" + id : "";
const asKopecks = value => {
  const number = typeof value === "number" ? Math.round(value * 100) : 0;
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
};

export function projectReceipts(project) {
  return (project.payments ?? []).reduce((value, row) =>
    value + (Number.isSafeInteger(row?.amount) ? row.amount : 0), 0);
}

export function productionProjects(projects) {
  return projects.filter(project => !terminalProjects.has(project.status) && projectReceipts(project) > 0);
}

export function groupProjectPipeline({ projects, customers = [], orders = [], leads = [] }) {
  const production = productionProjects(projects);
  const orderMap = new Map(orders.map(order => [idFor("web", order.id), order]));
  const leadMap = new Map(leads.map(lead => [idFor("lead", lead.id), lead]));
  const ordersByOrigin = new Map();
  for (const order of orders) {
    if (!order.originMailId) continue;
    if (ordersByOrigin.has(order.originMailId)) ordersByOrigin.set(order.originMailId, null);
    else ordersByOrigin.set(order.originMailId, idFor("web", order.id));
  }
  const exactOrderByLead = new Map(leads.flatMap(lead => {
    const orderKey = lead.mailId && ordersByOrigin.get(lead.mailId);
    return orderKey ? [[idFor("lead",lead.id), orderKey]] : [];
  }));
  const byProject = new Map(projects.map(project => [project.id, project]));
  const byCrmDeal = new Map(projects.filter(project => project.crmDealId).map(project => [project.crmDealId, project]));
  const projectKeys = new Map();
  function link(key, project) {
    if (!key || !project) return;
    if (!projectKeys.has(key)) projectKeys.set(key, new Map());
    projectKeys.get(key).set(project.id, project);
  }
  for (const project of projects) {
    link(idFor("web", project.orderId), project);
    link(idFor("lead", project.leadId), project);
    link(idFor("manual", project.crmDealId), project);
  }
  for (const order of orders) {
    link(idFor("web", order.id), byProject.get(order.projectId) ?? byCrmDeal.get(order.crmDealId));
  }
  const picks = new Map();
  const paymentKeys = new Set();
  const stop = new Set();
  function add(candidate, priority) {
    const { id } = candidate;
    if (!id) return;
    const orderKey = exactOrderByLead.get(id) || id;
    const matches = projectKeys.get(id) ?? projectKeys.get(orderKey);
    // A lead associated with several jobs is not itself an additional job.
    if (matches && matches.size !== 1) return;
    const project = matches?.values().next().value;
    const order = orderMap.get(orderKey);
    const lead = leadMap.get(id);
    const key = project ? "project:" + project.id : orderKey;
    if ((project && (terminalProjects.has(project.status) || projectReceipts(project) > 0)) ||
        (order && (order.adminClosed || order.status === "paid" || terminalOrderStages.has(order.crmStatus) || terminalFulfillment.has(order.fulfillmentStatus))) ||
        (lead && (lead.isSpam || stoppedLeads.has(lead.status))) ||
        candidate.status === "paused") { stop.add(key); return; }
    if (!["approved", "pending"].includes(candidate.status) ||
        !Number.isSafeInteger(candidate.low) || !Number.isSafeInteger(candidate.high) ||
        candidate.low <= 0 || candidate.high < candidate.low) return;
    const linkedOrder = project?.orderId ? orderMap.get(idFor("web",project.orderId)) : undefined;
    const linkedLead = project?.leadId ? leadMap.get(idFor("lead",project.leadId)) : undefined;
    const quoteSent = candidate.quoteSent === true ||
      [order?.crmStatus, lead?.crmStatus, linkedOrder?.crmStatus, linkedLead?.crmStatus].includes("Отправлено КП");
    const entry = { ...candidate, id: key, sourceId: orderKey, projectId: project?.id, name: project?.name || candidate.name, quoteSent };
    if (!picks.has(key) || picks.get(key).priority < priority) picks.set(key,{entry,priority});
  }
  for (const customer of customers) {
    for (const f of customer.forecasts ?? []) {
      add({ ...f, low: asKopecks(f.low), high: asKopecks(f.high), name: f.title || customer.name }, f.id?.startsWith("web:") ? 3 : 2);
    }
  }
  for (const order of orders) {
    const status = paymentStages.has(order.crmStatus) ? "approved" : order.crmStatus === "Отправлено КП" ? "pending" : "";
    const id = idFor("web", order.id);
    const matches = projectKeys.get(id);
    const project = matches?.size === 1 ? matches.values().next().value : null;
    const amount = asKopecks(order.amount) || (Number.isSafeInteger(project?.price) ? project.price : 0);
    if (status === "approved" && id && (!matches || matches.size === 1)) paymentKeys.add(project ? "project:" + project.id : id);
    const name = order.customer?.name || order.projectName || order.items?.find(item => item.name)?.name || "Заказ";
    add({ id, status, low: amount, high: amount, name }, 1);
  }
  const rows = [...picks].filter(([key]) => !stop.has(key)).map(([key, {entry}]) =>
    paymentKeys.has(key) && entry.low === entry.high ? { ...entry, status: "approved" } : entry);
  return {
    production,
    pending: rows.filter(row => row.status === "pending" && row.quoteSent),
    estimates: rows.filter(row => row.status === "pending" && !row.quoteSent),
    approved: rows.filter(row => row.status === "approved"),
  };
}
