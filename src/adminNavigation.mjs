const sections = new Set(["payroll", "manager", "cost", "customers", "mail", "advertising", "settings", "orders", "leads", "projects", "portfolio", "products", "home", "promocodes"]);

export function readAdminRoute(search) {
  const params = new URLSearchParams(search);
  const projectId = params.get("project") || undefined;
  if (params.get("settings") === "crm") return { tab: "settings", projectId: undefined };
  if (projectId) return { tab: "projects", projectId };
  const section = params.get("section");
  return { tab: section && sections.has(section) ? section : "overview", projectId: undefined };
}

export function adminDestination(tab, projectId, orderId) {
  const path = "/admin";
  if (tab === "projects" && projectId) return path + "?project=" + encodeURIComponent(projectId);
  if (tab === "orders" && orderId) return path + "?section=orders&order=" + encodeURIComponent(orderId);
  return tab === "overview" || !sections.has(tab) ? path : path + "?section=" + tab;
}

export function putAdminRoute(browser, tab, projectId) {
  const url = adminDestination(tab, projectId);
  if (browser.location.pathname + browser.location.search !== url) {
    browser.history.pushState(tab === "projects" && projectId ? { satoriProjectHasList: true } : null, "", url);
  }
}

export function addListBeforeDirectProject(browser) {
  const { projectId } = readAdminRoute(browser.location.search);
  if (!projectId || browser.history.state?.satoriProjectHasList) return;
  browser.history.replaceState(null, "", adminDestination("projects"));
  putAdminRoute(browser, "projects", projectId);
}
