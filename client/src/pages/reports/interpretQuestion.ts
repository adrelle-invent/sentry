import type { HistoryRequest, HistoryScope, Service } from "@/lib/api";

export const iso = (date: Date) => date.toISOString().slice(0, 10);
export const utc = (day: string) => new Date(day + "T00:00:00Z");
export function shift(day: string, days: number) {
  const date = utc(day);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
}

export function validateRange(start: string, end: string, today: string) {
  for (const day of [start, end]) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || isNaN(+utc(day)) || iso(utc(day)) !== day || day.startsWith("0000"))
      throw Error("Enter valid start and end dates.");
  }
  if (end < start) throw Error("The end date must be on or after the start date.");
  if (end > today) throw Error("Choose a period ending today or earlier.");
  const anniversary = utc(start);
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
  if (end >= iso(anniversary)) throw Error("Date range too large. Select up to one year at a time.");
}

const months = "january february march april may june july august september october november december".split(" ");
export function dates(input: string, scope: HistoryScope, today: string) {
  let text = input.toLowerCase();
  let { start, end } = scope;
  const year = Number(today.slice(0, 4));
  const day = (y: number, m: number, d = 1) => iso(new Date(Date.UTC(y, m, d)));
  const exact = text.match(/\b\d{4}-\d\d-\d\d\b/g);
  const rolling = text.match(/\b(?:(?:last|past|in|previous)\s+)?(\d+)\s+(days?|weeks?|months?|years?)\b/);
  const relative = text.match(/\b(yesterday|today|(?:last|this|previous) (?:week|month|year))\b/);
  const years = text.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const month = months.findIndex((name) => new RegExp("\\b" + name + "\\b").test(text));
  const quarter = text.match(/\bq([1-4])\b/);
  const firstWeek = /\b(?:first|1st) week\b/.test(text);
  const calendar = (y: number, m: number, length: number) => {
    start = day(y, m);
    end = shift(day(y, m + length), -1);
    if (start <= today && end > today) end = today;
  };
  if (exact) {
    if (exact.length > 2) throw Error("Choose one date range.");
    start = exact[0];
    end = exact[1] ?? start;
    text = text.replace(/\b\d{4}-\d\d-\d\d\b/g, "");
  } else if (rolling) {
    const n = Number(rolling[1]);
    const unit = rolling[2];
    if (!n || n > 366 || (unit.startsWith("year") && n > 1) || (unit.startsWith("month") && n > 12))
      throw Error("Choose a range between one day and one year.");
    end = today;
    if (/^(month|year)/.test(unit)) {
      const next = utc(shift(today, 1));
      const d = next.getUTCDate();
      next.setUTCMonth(next.getUTCMonth() - (unit.startsWith("year") ? 12 : n), 1);
      start = day(next.getUTCFullYear(), next.getUTCMonth(), Math.min(d,
        new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
    } else start = shift(today, 1 - n * (unit.startsWith("week") ? 7 : 1));
    text = text.replace(rolling[0], "");
  } else if (relative) {
    const period = relative[0];
    const prior = period.startsWith("this") ? 0 : 1;
    if (period.endsWith("year")) calendar(year - prior, 0, 12);
    else if (period.endsWith("month")) calendar(year, utc(today).getUTCMonth() - prior, 1);
    else if (period.endsWith("week")) {
      start = shift(today, -(utc(today).getUTCDay() + 6) % 7 - 7 * prior);
      end = prior ? shift(start, 6) : today;
    } else start = end = period === "today" ? today : shift(today, -1);
    text = text.replace(relative[0], "");
  } else if (years.length || quarter || month >= 0) {
    if (years.length > 1) throw Error("Choose one calendar year or enter a custom date range.");
    const y = Number(years[0] ?? year);
    if (month >= 0) {
      calendar(y, month, 1);
      text = text.replace(months[month], "");
    } else if (quarter) {
      calendar(y, (Number(quarter[1]) - 1) * 3, 3);
      text = text.replace(quarter[0], "");
    } else calendar(y, 0, 12);
    if (years[0]) text = text.replace(years[0], "");
    if (firstWeek) {
      end = shift(start, 6);
      text = text.replace(/(?:first|1st) week( of)?/, "");
    }
  }
  if (/\b(?:next (?:week|month|year)|tomorrow|(?:19|20)\d{2}|\d+ years?|decade)\b/.test(text))
    throw Error("Select a single historical date range of up to one year.");
  validateRange(start, end, today);
  return { start, end, text: text.replace(/[,?.]+/g, " ").replace(/\s+/g, " ").trim() };
}

export function interpret(input: string, scope: HistoryScope, services: Pick<Service,"id"|"name"|"slug">[], today: string): HistoryRequest {
  const parsed = dates(input, scope, today);
  let text = parsed.text;
  const matches = services.flatMap((service) => {
    const name = service.name.toLowerCase().replace(/^demo\s*·\s*/, "");
    const alias = [name, name.replace(/ api$/, ""), service.slug.toLowerCase()]
      .find((s) => s && (" " + text + " ").includes(" " + s + " "));
    return alias ? [{ service, alias }] : [];
  });
  if (matches.length > 1 && !matches.some((m) => m.service.id === scope.service_id))
    throw Error("Several services match. Select one service above.");
  const match = matches.find((m) => m.service.id === scope.service_id) ?? matches[0];
  if (match) text = text.replace(match.alias, "");
  const range = { start: parsed.start, end: parsed.end, service_id: match?.service.id ?? scope.service_id };
  text = text.replace(/\s+/g, " ").replace(/^(?:(?:in|during|for|on|the) )+|(?: (?:in|during|for|on|the|from|to|of))+$/g, "").trim();
  if (/\b(incident|incidents|outages?)\b/.test(text)) return { ...range, intent: "incidents" };
  if (/\b(most (common|frequent)|top|recurring) (errors|issues)\b/.test(text))
    return { ...range, intent: "issues" };
  const fixes = text.match(/^(?:show (?:me )?)?(?:previous fixes|recorded fixes|past resolutions)(?: for (.+))?$/);
  if (fixes) return { ...range, intent: "fixes", query: fixes[1] };
  if (/\b(summarize|summarise|summary|reliability|reliable|what happened|performance)\b/.test(text))
    return { ...range, intent: "summary" };
  if (text.length < 2) throw Error("Describe an issue or choose a suggested question.");
  return { ...range, intent: "search", query: text };
}
