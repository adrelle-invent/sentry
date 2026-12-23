import type { AnnualReport } from "@/lib/api";

export function interpret(question: string, data: AnnualReport) {
  const current = new Date().getUTCFullYear();
  const years = [...question.matchAll(/\b(?:(last|this) year|((?:19|20)\d{2}))\b/gi)]
    .map(([, relative, year]) => year ? Number(year) : current - Number(relative.toLowerCase() === "last"));
  if (years.some((year) => year !== data.year)) {
    return { answer: "Select the requested calendar year above, then ask again." };
  }
  const query = question.replace(/\b(in |during |for )?(last year|this year|(?:19|20)\d{2})\b/gi, "")
    .trim().replace(/[?.]+$/, "").trim();
  if (/^(how many incidents( (opened|recovered|were resolved|were there))?|incident count)$/i.test(query)) {
    return { answer: `In ${data.year}, ${data.opened} incidents opened and ${data.recovered} recovered. Each count uses the date of that transition.` };
  }
  if (/^(what (were|are) (the |our )?)?(most (frequent|common)|top) issues$/i.test(query)) {
    return { answer: data.issues.length
      ? `Most frequent in ${data.year} — ${data.issues[0].title} (${data.issues[0].occurrences.toLocaleString()} occurrences). See the ranking below.`
      : `No issues recorded in ${data.year}.` };
  }
  if (/^summarize( (our )?(reliability|issues|incidents))?$/i.test(query)) {
    return { answer: `In ${data.year}, ${data.issue_count} distinct issues accounted for ${data.occurrences.toLocaleString()} occurrences. ${data.opened} incidents opened and ${data.recovered} recovered.` };
  }
  if (query.length < 2) return { answer: "Enter an issue description or choose a question below." };
  return { query };
}
