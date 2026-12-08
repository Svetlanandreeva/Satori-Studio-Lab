import { useEffect, useState } from "react";

type CustomerCycle = { inbound: string | null; paid: string | null; days: number | null };
type SalesCycle = { byCustomer: Record<string, CustomerCycle>; count: number; averageDays: number | null };

export const salesCycleBasis = "От первого связанного входящего письма или заявки сайта до первой фактической оплаты. Календарные дни.";
export const formatCycleDays = (days: number) => days.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + " календ. дн.";
export const formatCycleDate = (key: string) => key.split("-").reverse().join(".");

export function useSalesCycle(token: string, refresh?: unknown) {
  const [data, setData] = useState<SalesCycle | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch("/api/admin/customers/sales-cycle", {
      signal: controller.signal, cache: "no-store", headers: { Authorization: `Bearer ${token}` },
    }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json() as SalesCycle;
      if (!result.byCustomer || !Number.isInteger(result.count)) throw new Error();
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) { setFailed(true); setData(null); } });
    return () => controller.abort();
  }, [token, refresh]);
  return { data, failed };
}
