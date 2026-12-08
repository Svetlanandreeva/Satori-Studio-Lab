const resultMarker = "\n\nРезультат ";
export const outcomes = {
  reply: { label: "Клиент ответил", status: "clarify", hint: "В двух словах: что ответил клиент и что сделать дальше?" },
  wait: { label: "Написала, жду ответа", status: "pause", hint: "Не отправляй повторное сообщение до выбранной даты." },
  handoff: { label: "Передала Светлане", status: "pause", hint: "Запиши, что нужно решить Светлане. Пока клиенту повторно не пишем." },
  done: { label: "Задача закрыта", status: "done", hint: "Напиши, чем закончилось, если это нужно сохранить." },
};
export const isToday = (row, date) => row.status !== "done" && (
  row.dueDate ? row.dueDate <= date : row.status === "write" || row.status === "clarify"
);
export function managerNote(note = "") {
  const [instruction, ...results] = note.split(resultMarker);
  return { instruction, results };
}
export function managerResult(row, key, date, detail, followup) {
  const outcome = outcomes[key];
  if (!outcome) throw new Error("Выбери, что произошло.");
  if (key === "wait" && (!followup || followup <= date)) throw new Error("Выбери дату проверки после сегодняшнего дня.");
  const clean = detail.trim().replace(/\n+/g, " ");
  const { instruction, results } = managerNote(row.instruction);
  const added = `${date}: ${outcome.label}${clean ? ". " + clean : ""}`;
  const previous = [...results, added];
  const compose = () => instruction + resultMarker + previous.join(resultMarker);
  // Preserve the original instruction and at least the new entry. Do not truncate silently.
  const next = compose();
  if (next.length > 2500) throw new Error("В карточке закончилась длина заметки. Открой «Изменить карточку» и сократи старую запись.");
  return { status: outcome.status, dueDate: key === "wait" ? followup : "", instruction: next };
}
