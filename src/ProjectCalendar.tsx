import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import type { Project } from "./AdminProjectsPage";

const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const todayKey = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Yekaterinburg" });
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
  const events = new Map<string, { project: Project; label: string }[]>();
  for (const project of projects) {
    for (const [field, label] of milestones) {
      const date = project[field];
      if (!date) continue;
      const list = events.get(date) ?? [];
      list.push({ project, label });
      events.set(date, list);
    }
  }

  function goMonth(direction: number) {
    const next = dateKey(new Date(Date.UTC(year, monthIndex + direction, 1)));
    setMonth(next.slice(0, 7));
    setSelected(next.slice(0, 7) === today.slice(0, 7) ? today : next);
  }

  const selectedDate = new Date(`${selected}T00:00:00Z`);
  const selectedWeekend = [0, 6].includes(selectedDate.getUTCDay());
  const selectedEvents = events.get(selected) ?? [];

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
      {weekdays.map((label, index) => <span className={index >= 5 ? "weekend" : ""} key={label}>{label}</span>)}
      {Array.from({ length: offset }, (_, index) => <span aria-hidden="true" key={`blank-${index}`} />)}
      {Array.from({ length: monthLength }, (_, index) => {
        const date = new Date(Date.UTC(year, monthIndex, index + 1));
        const key = dateKey(date);
        const weekend = (index + offset) % 7 >= 5;
        const count = events.get(key)?.length ?? 0;
        return <button key={key} type="button" className={weekend ? "weekend" : ""}
          aria-pressed={key === selected} aria-current={key === today ? "date" : undefined}
          aria-label={`${dayLabel.format(date)}, ${weekend ? "выходной" : "рабочий день"}, событий: ${count}`}
          onClick={() => setSelected(key)}>
          {index + 1}{count > 0 && <small aria-hidden="true">{count}</small>}
        </button>;
      })}
    </div>
    <p className="project-muted project-calendar-legend">Пн–пт — рабочие дни. Сб–вс выделены как выходные.</p>
    <div className="project-calendar-events">
      <h3>{dayLabel.format(selectedDate)} · {selectedWeekend ? "выходной" : "рабочий день"}</h3>
      {busy ? <p className="project-muted" role="status">Загружаем проекты…</p> :
        selectedEvents.length === 0 ? <p className="project-muted">На этот день нет запланированных событий.</p> :
          <ul>{selectedEvents.map(({ project, label }) => <li key={`${project.id}:${label}`}>
            <button type="button" className="fa-outline-button" onClick={() => onOpen(project)}>
              <span>{label}</span><strong>{project.name}</strong>
            </button>
          </li>)}</ul>}
    </div>
  </section>;
}
