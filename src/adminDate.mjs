const yekaterinburg = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit",
  calendar: "gregory", numberingSystem: "latn",
});

export function adminDateKey(date = new Date()) {
  const parts = Object.fromEntries(yekaterinburg.formatToParts(date).map(({type, value}) => [type, value]));
  return [parts.year, parts.month, parts.day].join("-");
}
