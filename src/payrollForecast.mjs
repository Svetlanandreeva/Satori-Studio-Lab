const isMoney = (value) => Number.isSafeInteger(value) && value >= 0;
const managerShare = (basis) => Math.round(Math.max(0, basis) * 35 / 100);
const isLiza = (recipient) => /(?:^|[^\p{L}])(?:лиз[ае]|елизавет[ае])(?=$|[^\p{L}])/iu.test(recipient || "");
const sum = (values) => values.reduce((total, value) => total + value, 0);

// All amounts are in kopecks, rounded per project to match the project calculator.
// A general payout cannot safely be assigned to any individual project.
export function managerForecast(projects, projectPayments) {
  const paymentsKnown = Array.isArray(projectPayments);
  const paidByProject = new Map();
  for (const payment of projectPayments ?? []) {
    if (payment.projectId && isMoney(payment.amount) && isLiza(payment.recipient)) {
      paidByProject.set(payment.projectId, (paidByProject.get(payment.projectId) ?? 0) + payment.amount);
    }
  }

  return projects.filter((project) => project.status !== "done" && project.status !== "canceled" && project.status !== "on-hold")
    .map((project) => {
      const expenses = Array.isArray(project.expenses) ? project.expenses.filter((item) => item.excludeFromPayroll !== true) : [];
      const spentKnown = expenses.length > 0 && expenses.every((item) => isMoney(item.amount));
      const spent = sum(expenses.filter((item) => isMoney(item.amount)).map((item) => item.amount));
      const budget = isMoney(project.budget) ? project.budget : null;
      const price = isMoney(project.price) && project.price > 0 ? project.price : null;
      const received = sum((project.payments ?? []).filter((item) => isMoney(item.amount)).map((item) => item.amount));
      // Never show a planned project as more profitable just because some planned
      // purchases have not been made. A zero budget is an explicitly entered value.
      const cost = spentKnown || budget !== null ? Math.max(budget ?? 0, spent) : null;
      const estimated = price !== null && cost !== null ? managerShare(price - cost) : null;
      const earned = received === 0 ? 0
        : spentKnown || budget === 0 ? managerShare(received - spent) : null;
      const paid = paymentsKnown ? (paidByProject.get(project.id) ?? 0) : null;
      return {
        id: project.id, name: project.name, budget, price, received, paid, spent, spentKnown, cost, estimated, earned,
        remaining: estimated !== null && paid !== null ? Math.max(0, estimated - paid) : null,
        remainingReceived: earned !== null && paid !== null ? Math.max(0, earned - paid) : null,
      };
    });
}
