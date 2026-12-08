import { adminDateKey } from "./adminDate.mjs";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, MoveHorizontal } from "lucide-react";
import type { BatchPlan, Project } from "./AdminProjectsPage";

export const STANDARD_PRODUCTION_DAYS = 21;
const DAILY_CAPACITY = 3;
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
function dailyCapacity(ranges: ScheduleRange[]) {
  let confirmed = 0;
  let reserved = 0;
  for (const { project, kind } of ranges) {
    if (project.takesProductionSlot === false) continue;
    if (project.takesProductionSlot === true && kind === "confirmed" && project.status === "in-progress") confirmed++;
    else reserved++;
  }
  const excess = Math.max(0, confirmed + reserved - DAILY_CAPACITY);
  const free = Math.max(0, DAILY_CAPACITY - confirmed - reserved);
  const slots = Array.from({ length: DAILY_CAPACITY }, (_, index) =>
    index < confirmed ? "confirmed" : index < confirmed + reserved ? "plan" : "free");
  const summary = `Занято: ${confirmed} · В резерве: ${reserved} · Свободно: ${free}`;
  return { slots, excess, summary };
}

function deadlineUrgency(project: Project, today: string) {
  const days = calendarDays(today, project.dueDate);
  if (!Number.isFinite(days)) return undefined;
  return days <= 3 ? "urgent" : days <= 7 ? "near" : "normal";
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

function placeTimelineDate(scroller: HTMLDivElement | null, date: string) {
  if (!scroller) return;
  const target = scroller.querySelector<HTMLElement>(`[data-date="${date}"]`);
  const pinned = scroller.querySelector<HTMLElement>(".project-timeline-corner");
  if (target && pinned) {
    scroller.scrollLeft += target.getBoundingClientRect().left - scroller.getBoundingClientRect().left
      - scroller.clientLeft - pinned.offsetWidth;
  } else scroller.scrollLeft = 0;
}

export default function ProjectCalendar({ projects, busy, onOpen }: {
  projects: Project[];
  busy: boolean;
  onOpen: (project: Project) => void;
}) {
  const today = todayKey();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [view, setView] = useState<"timeline" | "month">("timeline");
  const [anchor, setAnchor] = useState(today);
  const timelineRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (view === "timeline") placeTimelineDate(timelineRef.current, anchor);
  }, [anchor, month, view]);
  const first = new Date(`${month}-01T00:00:00Z`);
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const offset = (first.getUTCDay() + 6) % 7;
  const monthLength = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const daysFromToday = month === today.slice(0, 7) ? monthLength - Number(today.slice(-2)) + 1 : monthLength;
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
    const date = next.slice(0, 7) === today.slice(0, 7) ? today : next;
    setSelected(date);
    setAnchor(date);
  }

  const days = Array.from({ length: monthLength }, (_, index) => {
    const date = new Date(Date.UTC(year, monthIndex, index + 1));
    const key = dateKey(date);
    const weekday = (index + offset) % 7;
    const dayEvents = events.get(key) ?? [];
    const checks = checkCounts.get(key) ?? 0;
    const capacity = dailyCapacity(ranged.filter(range => coversDay(range, key)));
    return {
      date, key, weekday, dayEvents, checks, capacity,
      label: `${dayLabel.format(date)}, ${weekday >= 5 ? "выходной" : "рабочий день"}, ${capacity.summary}${capacity.excess ? `, сверх лимита: ${capacity.excess}` : ""}, событий: ${dayEvents.length}${checks ? `, проверок готовности: ${checks}` : ""}`,
    };
  });
  const weeks = Array.from({ length: Math.ceil((offset + monthLength) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => days[week * 7 + weekday - offset] ?? null));
  const timelineProjects = projects.filter(project => openSchedule(project) && (
    days.some(day => day.dayEvents.some(event => event.project.id === project.id))
    || ranged.some(range => range.project.id === project.id && range.start <= last && range.end >= start)
  )).sort((a, b) => (a.startDate || "9999").localeCompare(b.startDate || "9999") || a.name.localeCompare(b.name, "ru"));
  const projectsWithoutDates = projects.filter(project =>
    openSchedule(project) && (project.status === "in-progress" || project.status === "planned")
    && !project.startDate && !project.dueDate && !project.shipmentDate && !project.batchPlans?.length);
  const selectedDate = new Date(`${selected}T00:00:00Z`);
  const selectedWeekend = [0, 6].includes(selectedDate.getUTCDay());
  const selectedEvents = events.get(selected) ?? [];
  const selectedProjects = ranged.filter(project => coversDay(project, selected));
  const selectedCapacity = dailyCapacity(selectedProjects);
  const hasUnscheduledCapacity = monthBatches.some(({ project, plan }) =>
    project.takesProductionSlot !== false && !plan.checkDate && !hasRange(project))
    || projects.some(project => project.takesProductionSlot === true && openSchedule(project) && !rangesByProject.has(project.id)
      && (!project.startDate || project.startDate.slice(0, 7) === month
        || (project.status === "in-progress" && month === today.slice(0, 7) && project.startDate <= today)));
  const inProgressOnSelected = selectedProjects.filter(({ project }) => !selectedEvents.some(event => event.project.id === project.id));

  return <section className="fa-card project-card project-calendar" aria-labelledby="project-calendar-title">
    <div className="project-calendar-header">
      <h2 id="project-calendar-title"><CalendarDays size={18} /> Календарь проектов</h2>
      <button className="fa-outline-button" type="button" onClick={() => {
        setMonth(today.slice(0, 7));
        setSelected(today);
        setAnchor(today);
        if (anchor === today && month === today.slice(0, 7)) placeTimelineDate(timelineRef.current, today);
      }}>Сегодня</button>
    </div>
    <div className="project-calendar-header project-calendar-controls">
      <button className="fa-outline-button" type="button" aria-label="Предыдущий месяц" onClick={() => goMonth(-1)}><ChevronLeft size={18} /></button>
      <strong aria-live="polite">{monthLabel.format(first)}</strong>
      <button className="fa-outline-button" type="button" aria-label="Следующий месяц" onClick={() => goMonth(1)}><ChevronRight size={18} /></button>
    </div>
    <div className="project-timeline-toolbar">
      <div className="project-timeline-views" role="group" aria-label="Вид календаря">
        <button type="button" aria-pressed={view === "timeline"} onClick={() => { setAnchor(selected); setView("timeline"); }}>График</button>
        <button type="button" aria-pressed={view === "month"} onClick={() => setView("month")}>Месяц</button>
      </div>
      {view === "timeline" && <p className="project-timeline-hint"><MoveHorizontal size={14} aria-hidden="true" /> Листай даты</p>}
    </div>
    {view === "timeline" ? <>
      <div ref={timelineRef} className="project-timeline-scroll"
        style={{ "--timeline-days-ahead": daysFromToday } as CSSProperties}
        tabIndex={0} role="region" aria-label="График проектов по дням">
        <table className="project-timeline-table" aria-label={`График проектов: ${monthLabel.format(first)}`}>
          <thead><tr>
            <th scope="col" className="project-timeline-corner"><span>Проекты</span><small>3 места в день</small></th>
            {days.map(day => <th scope="col" key={day.key} data-date={day.key} data-weekend={day.weekday >= 5} data-week-start={day.weekday === 0}>
              <button type="button" data-over-capacity={day.capacity.excess > 0}
                aria-pressed={day.key === selected} aria-current={day.key === today ? "date" : undefined}
                aria-label={day.label} onClick={() => setSelected(day.key)}>
                <span>{day.date.getUTCDate()}</span>
                <small aria-hidden="true">{weekdays[day.weekday]}</small>
                <span className="project-timeline-day-slots" aria-hidden="true">
                  {day.capacity.slots.map((state, index) => <i key={index} data-slot={state} />)}
                </span>
              </button>
            </th>)}
          </tr></thead>
          <tbody>{timelineProjects.map(project => {
            const range = rangesByProject.get(project.id);
            const urgency = deadlineUrgency(project, today);
            const label = range
              ? `${range.kind === "plan" ? "План: " : ""}${compactDate(range.start)} – ${compactDate(range.end)}`
              : urgency ? `Сдача: ${compactDate(project.dueDate)}` : "Только отдельные даты";
            return <tr key={project.id}>
              <th scope="row" className="project-timeline-project">
                <button type="button" onClick={() => onOpen(project)}>
                  <strong>{project.name}</strong><small>{label}</small>
                  {urgency && <small className="project-timeline-deadline-text" data-urgency={urgency}>{remainingLabel(project, today)}</small>}
                </button>
              </th>
              {days.map(day => {
                const active = range && coversDay(range, day.key);
                const dayEvents = day.dayEvents.filter(event => event.project.id === project.id);
                const check = dayEvents.some(event => event.key?.startsWith("batch-check-"));
                const eventLabels = dayEvents.map(event => event.label).join(", ");
                return <td key={day.key} data-weekend={day.weekday >= 5} data-week-start={day.weekday === 0} data-selected={day.key === selected} title={eventLabels || undefined}>
                  {active && <span aria-hidden="true" className="project-timeline-bar" data-kind={range.kind} data-urgency={urgency}
                    data-start={day.key === range.start || day.key === start} data-end={day.key === range.end || day.key === last} />}
                  {dayEvents.length > 0 && <span className="project-timeline-milestone" data-check={check} data-deadline={day.key === project.dueDate ? urgency : undefined} role="img" aria-label={eventLabels} />}
                </td>;
              })}
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!busy && timelineProjects.length === 0 && <p className="project-timeline-empty">Нет проектов с датами в этом месяце.</p>}
    </> : <div className="project-calendar-grid">
      <div className="project-calendar-weekdays" aria-hidden="true">
        {weekdays.map((label, index) => <span className={index >= 5 ? "weekend" : ""} key={label}>{label}</span>)}
      </div>
      {weeks.map((weekDays, week) => <div className="project-calendar-week" key={week}>
        {weekDays.map((day, weekday) => !day ? <span key={weekday} aria-hidden="true" /> :
          <button key={day.key} type="button" className={weekday >= 5 ? "weekend" : ""} data-over-capacity={day.capacity.excess > 0}
            aria-pressed={day.key === selected} aria-current={day.key === today ? "date" : undefined}
            aria-label={day.label} onClick={() => setSelected(day.key)}>
            <span className="project-calendar-day-slots" aria-hidden="true">{day.capacity.slots.map((state, index) =>
              <i key={index} data-slot={state} />
            )}</span>
            <span className="project-calendar-day-number">{day.date.getUTCDate()}</span>
            {day.dayEvents.length > 0 && <span aria-hidden="true" className="project-calendar-day-dot" data-check={day.checks > 0} />}
          </button>)}
      </div>)}
    </div>}
    <div className="project-calendar-legend" aria-label="Обозначения в календаре">
      <span><i aria-hidden="true" />Занято</span>
      <span data-legend="plan"><i aria-hidden="true" />Резерв</span>
      <span data-legend="free"><i aria-hidden="true" />Свободно</span>
      <span data-legend="check"><i aria-hidden="true" />Контроль</span>
    </div>
    {view === "timeline" && <div className="project-timeline-deadline-key" aria-label="Сколько осталось до срока сдачи">
      <strong>До сдачи:</strong>
      <span data-urgency="normal"><i aria-hidden="true" />8+ дней</span>
      <span data-urgency="near"><i aria-hidden="true" />4–7 дней</span>
      <span data-urgency="urgent"><i aria-hidden="true" />до 3 дней или просрочено</span>
    </div>}
    <div className="project-calendar-events">
      <h3>{dayLabel.format(selectedDate)} · {selectedWeekend ? "выходной" : "рабочий день"}</h3>
      {!busy && <div className="project-calendar-capacity-summary" aria-live="polite">
        <span>{selectedCapacity.summary}</span>
        {selectedCapacity.excess > 0 && <strong>Сверх лимита: {selectedCapacity.excess}</strong>}
        {hasUnscheduledCapacity && <small>Проекты и партии без точных дат не занимают слоты в сетке.</small>}
      </div>}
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
            <span className="project-calendar-remaining" data-urgency={invalidRange || provisional ? undefined : deadlineUrgency(project, today)} data-warning={!invalidRange && !provisional && calendarDays(today, project.dueDate) < 0}>{invalidRange ? "Проверь даты: сдача раньше старта" : provisional ? (toEnd > 0 ? `До контроля ${formatDays(toEnd)}` : toEnd === 0 ? "Контроль сегодня" : "Дата контроля прошла") : remainingLabel(project, today)}</span>
          </button>
        </li>;
      })}</ul>

    </section>}
    {!busy && view === "timeline" && projectsWithoutDates.length > 0 && <section className="project-calendar-schedule" aria-label="Проекты без дат">
      <h3>Без дат</h3>
      <ul>{projectsWithoutDates.map(project => <li key={project.id}>
        <button type="button" className="fa-outline-button" onClick={() => onOpen(project)}><strong>{project.name}</strong></button>
      </li>)}</ul>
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
