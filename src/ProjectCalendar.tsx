import { adminDateKey } from "./adminDate.mjs";
import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import type { BatchPlan, Project } from "./AdminProjectsPage";

export const STANDARD_PRODUCTION_DAYS = 21;
const genitiveMonths = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const prepMonths = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];
export function batchPlanLabel(plan: BatchPlan) {
  const [year, month] = plan.month.split("-");
  const index = Number(month) - 1;
  return `${plan.quantity} шт. ${plan.timing === "by-month-end" ? "до конца " + genitiveMonths[index] : "в " + prepMonths[index]} ${year}`;
}

const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const todayKey = adminDateKey;
const DAY_MS = 86_400_000;
const dayMs = (date: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(parsed) && dateKey(new Date(parsed)) === date ? parsed : NaN;
};
const calendarDays = (from: string, to: string) => (dayMs(to) - dayMs(from)) / DAY_MS;
const shortDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
const compactDate = (date: string) => shortDate.format(new Date(dayMs(date)));
const formatDayCount = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "day", unitDisplay: "short" });
const formatDays = (days: number) => formatDayCount.format(days);
const openSchedule = (p: Project) => !["done", "canceled", "on-hold"].includes(p.status ?? "");
const hasRange = (p: Project) => calendarDays(p.startDate, p.dueDate) >= 0;
type ScheduleRange = { project: Project; start: string; end: string; kind: "confirmed" | "plan"; batch?: BatchPlan };
function scheduleRange(project: Project): ScheduleRange | null {
  if (!openSchedule(project) || !Number.isFinite(dayMs(project.startDate))) return null;
  if (hasRange(project)) return { project, start: project.startDate, end: project.dueDate, kind: "confirmed" };
  if (project.dueDate) return null;
  const batch = (project.batchPlans ?? []).filter(plan => plan.checkDate && plan.checkDate.slice(0, 7) === plan.month && calendarDays(project.startDate, plan.checkDate) >= 0)
    .sort((a, b) => a.checkDate!.localeCompare(b.checkDate!))[0];
  return batch?.checkDate ? { project, start: project.startDate, end: batch.checkDate, kind: "plan", batch } : null;
}
const coversDay = (range: ScheduleRange, date: string) => range.start <= date && date <= range.end;
const rangeKinds = ["confirmed", "plan"] as const;

function weeklySegments(days: (string | null)[], ranges: ScheduleRange[]) {
  return rangeKinds.flatMap(kind => {
    const segments: { kind: ScheduleRange["kind"]; start: number; end: number }[] = [];
    const matching = ranges.filter(range => range.kind === kind);
    days.forEach((day, index) => {
      if (!day) return;
      const active = matching.filter(range => coversDay(range, day));
      if (!active.length) return;
      const previous = segments[segments.length - 1];
      if (previous?.end === index - 1 && active.some(range => range.start < day)) previous.end = index;
      else segments.push({ kind, start: index, end: index });
    });
    return segments;
  });
}

function remainingLabel(project: Project, today: string) {
  const d = calendarDays(today, project.dueDate);
  if (!Number.isFinite(d)) return "Срок сдачи не задан";
  if (d === 0) return "Сдача сегодня";
  if (d < 0) return `Просрочено на ${formatDays(-d)}`;
  return `Осталось ${formatDays(d)}`;
}
const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" });
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const milestones = [["startDate", "Старт"], ["dueDate", "Сдача"], ["shipmentDate", "Отгрузка"]] as const;

export default function ProjectCalendar({ projects, busy, onOpen }: {
  projects: Project[];
  busy: boolean;
  onOpen: (project: Project) => void;
}) {
  const today = todayKey();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const first = new Date(`${month}-01T00:00:00Z`);
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const offset = (first.getUTCDay() + 6) % 7;
  const monthLength = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const events = new Map<string, { project: Project; label: string; key?: string }[]>();
  const checkCounts = new Map<string, number>();
  for (const project of projects) {
    for (const [field, label] of milestones) {
      const date = project[field];
      if (!date) continue;
      const list = events.get(date) ?? [];
      list.push({ project, label });
      events.set(date, list);
    }
    if (!openSchedule(project)) continue;
    (project.batchPlans ?? []).forEach((plan, index) => {
      const date = plan.checkDate;
      if (!date || date.slice(0, 7) !== plan.month || !Number.isFinite(dayMs(date))) return;
      const list = events.get(date) ?? [];
      list.push({ project, label: `Проверка готовности: ${plan.quantity} шт.`, key: `batch-check-${index}` });
      events.set(date, list);
      checkCounts.set(date, (checkCounts.get(date) ?? 0) + 1);
    });
  }

  const last = dateKey(new Date(Date.UTC(year, monthIndex, monthLength)));
  const start = dateKey(first);
  const ranged = projects.map(scheduleRange).filter((range): range is ScheduleRange => range !== null);
  const rangesByProject = new Map(ranged.map(range => [range.project.id, range]));
  const monthProjects = projects.filter(project => {
    if (!openSchedule(project)) return false;
    if (hasRange(project)) return project.startDate <= last && (project.dueDate >= start || (month === today.slice(0, 7) && project.status === "in-progress"));
    const range = rangesByProject.get(project.id);
    if (range && range.start <= last && range.end >= start) return true;
    if (Number.isFinite(dayMs(project.startDate))) {
      return project.startDate.slice(0, 7) === month || (month === today.slice(0, 7) && project.startDate <= today);
    }
    return Number.isFinite(dayMs(project.dueDate)) && project.dueDate.slice(0, 7) === month;
  }).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || a.name.localeCompare(b.name, "ru"));

  const monthBatches = projects.filter(openSchedule).flatMap(project =>
    (project.batchPlans ?? [])
      .filter(plan => plan.month === month && rangesByProject.get(project.id)?.batch !== plan)
      .map(plan => ({ project, plan })));

  function goMonth(direction: number) {
    const next = dateKey(new Date(Date.UTC(year, monthIndex + direction, 1)));
    setMonth(next.slice(0, 7));
    setSelected(next.slice(0, 7) === today.slice(0, 7) ? today : next);
  }

  const weeks = Array.from({ length: Math.ceil((offset + monthLength) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = week * 7 + weekday - offset + 1;
      return day > 0 && day <= monthLength ? dateKey(new Date(Date.UTC(year, monthIndex, day))) : null;
    }));
  const selectedDate = new Date(`${selected}T00:00:00Z`);
  const selectedWeekend = [0, 6].includes(selectedDate.getUTCDay());
  const selectedEvents = events.get(selected) ?? [];
  const selectedProjects = ranged.filter(project => coversDay(project, selected));
  const inProgressOnSelected = selectedProjects.filter(({ project }) => !selectedEvents.some(event => event.project.id === project.id));

  return <section className="fa-card project-card project-calendar" aria-labelledby="project-calendar-title">
    <div className="project-calendar-header">
      <h2 id="project-calendar-title"><CalendarDays size={18} /> Календарь проектов</h2>
      <button className="fa-outline-button" type="button" onClick={() => {
        setMonth(today.slice(0, 7));
        setSelected(today);
      }}>Сегодня</button>
    </div>
    <div className="project-calendar-header project-calendar-controls">
      <button className="fa-outline-button" type="button" aria-label="Предыдущий месяц" onClick={() => goMonth(-1)}><ChevronLeft size={18} /></button>
      <strong aria-live="polite">{monthLabel.format(first)}</strong>
      <button className="fa-outline-button" type="button" aria-label="Следующий месяц" onClick={() => goMonth(1)}><ChevronRight size={18} /></button>
    </div>
    <div className="project-calendar-grid">
      <div className="project-calendar-weekdays" aria-hidden="true">
        {weekdays.map((label, index) => <span className={index >= 5 ? "weekend" : ""} key={label}>{label}</span>)}
      </div>
      {weeks.map((days, week) => {
        const segments = weeklySegments(days, ranged);
        return <div className="project-calendar-week" key={week}>
          {days.map((key, weekday) => {
            if (!key) return <span key={weekday} aria-hidden="true" />;
            const date = new Date(dayMs(key));
            const weekend = weekday >= 5;
            const count = events.get(key)?.length ?? 0;
            const checks = checkCounts.get(key) ?? 0;
            const timed = ranged.filter(range => coversDay(range, key));
            return <button key={key} type="button" className={weekend ? "weekend" : ""}
              aria-pressed={key === selected} aria-current={key === today ? "date" : undefined}
              aria-label={`${dayLabel.format(date)}, ${weekend ? "выходной" : "рабочий день"}, событий: ${count}${timed.length ? `, проектов в графике: ${timed.length}${timed.some(range => range.kind === "plan") ? ", есть предварительный план" : ""}` : ""}${checks ? `, проверок готовности: ${checks}` : ""}`}
              onClick={() => setSelected(key)}>
              <span className="project-calendar-day-number">{date.getUTCDate()}</span>
              {count > 0 && <span aria-hidden="true" className="project-calendar-day-dot" data-check={checks > 0} />}
            </button>;
          })}
          {segments.length > 0 && <div className="project-calendar-week-bands" aria-hidden="true">
            {segments.map(({ kind, start, end }) => <span key={`${kind}:${start}`} className="project-calendar-occupancy-band" data-kind={kind}
              style={{ gridColumn: `${start + 1} / ${end + 2}` }} />)}
          </div>}
        </div>;
      })}
    </div>
    <div className="project-calendar-legend" aria-label="Обозначения в календаре">
      <span><i aria-hidden="true" />Занято</span>
      <span data-legend="plan"><i aria-hidden="true" />План</span>
      <span data-legend="check"><i aria-hidden="true" />Контроль</span>
    </div>
    <div className="project-calendar-events">
      <h3>{dayLabel.format(selectedDate)} · {selectedWeekend ? "выходной" : "рабочий день"}</h3>
      {busy ? <p className="project-muted" role="status">Загружаем проекты…</p> :
        selectedEvents.length === 0 && inProgressOnSelected.length === 0 ? <p className="project-muted">На этот день нет запланированных событий.</p> :
          <ul>{[
            ...selectedEvents,
            ...inProgressOnSelected.map(({ project, kind }) => ({ project, label: kind === "plan" ? "В предварительном плане" : "В графике", key: undefined })),
          ].map(({ project, label, key }) => <li key={`${project.id}:${key ?? label}`}>
            <button type="button" className="fa-outline-button" onClick={() => onOpen(project)}>
              <span>{label}</span><strong>{project.name}</strong>
            </button>
          </li>)}</ul>}
    </div>
    {!busy && monthProjects.length > 0 && <section className="project-calendar-schedule" aria-label="Сроки проектов в этом месяце">
      <h3>Сроки проектов</h3>
      <ul>{monthProjects.map(project => {
        const duration = calendarDays(project.startDate, project.dueDate);
        const invalidRange = Number.isFinite(duration) && duration < 0;
        const range = rangesByProject.get(project.id);
        const spanDays = range ? calendarDays(range.start, range.end) + 1 : 0;
        const elapsed = range ? Math.max(0, Math.min(spanDays, calendarDays(range.start, today))) : 0;
        const toEnd = range ? calendarDays(today, range.end) : 0;
        const provisional = range?.kind === "plan";
        return <li key={project.id}>
          <button type="button" className="fa-outline-button" onClick={() => onOpen(project)}>
            <strong>{project.name}</strong>
            <span className="project-calendar-schedule-meta">{range ? `${compactDate(range.start)} – ${compactDate(range.end)} · ${formatDays(spanDays)}` : Number.isFinite(dayMs(project.startDate)) ? `Старт: ${compactDate(project.startDate)}` : "Дата начала не задана"}</span>
            {range && <span className="project-calendar-project-timeline" data-kind={range.kind}>
              <span className="project-calendar-timeline-track" aria-hidden="true">
                <span className="project-calendar-timeline-fill" style={{ width: `${100 * elapsed / spanDays}%` }} />
              </span>
              <span>{range.batch ? `План: ${batchPlanLabel(range.batch)} · контроль ${compactDate(range.end)}` : `Прошло ${formatDays(elapsed)} из ${formatDays(spanDays)}`}</span>
            </span>}
            <span className="project-calendar-remaining" data-warning={!invalidRange && !provisional && calendarDays(today, project.dueDate) < 0}>{invalidRange ? "Проверь даты: сдача раньше старта" : provisional ? (toEnd > 0 ? `До контроля ${formatDays(toEnd)}` : toEnd === 0 ? "Контроль сегодня" : "Дата контроля прошла") : remainingLabel(project, today)}</span>
          </button>
        </li>;
      })}</ul>

    </section>}
    {!busy && monthBatches.length > 0 && <section className="project-calendar-schedule project-calendar-batches" aria-label="Готовность партий в этом месяце">
      <h3>План готовности партий</h3>
      <ul>{monthBatches.map(({ project, plan }, index) => <li key={`${project.id}:${index}`}>
        <button type="button" className="fa-outline-button" onClick={() => onOpen(project)}>
          <strong>{project.name}</strong>
          <span className="project-calendar-schedule-meta">{batchPlanLabel(plan)}{plan.checkDate ? ` · контроль ${compactDate(plan.checkDate)}` : ""}</span>
        </button>
      </li>)}</ul>
      <p className="project-muted">План по месяцам, не подтверждённая дата сдачи или доставки.</p>
    </section>}
  </section>;
}
