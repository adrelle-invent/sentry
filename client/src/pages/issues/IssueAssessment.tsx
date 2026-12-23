import { Activity, ClipboardList, ListChecks, Search, Sparkles, TriangleAlert } from "lucide-react";
import type { AuditIssue } from "@/lib/api";

export default function IssueAssessment({ issue }: { issue: AuditIssue }) {
  const sections = [
    { label: "Scenario", text: issue.scenario, icon: ClipboardList, tone: "bg-primary/10 text-primary" },
    { label: "Observed behavior", text: issue.observed_behavior, icon: Activity, tone: "bg-info/10 text-info" },
    { label: "Possible root cause", text: issue.root_cause, icon: Search, tone: "bg-warning/10 text-warning" },
    { label: "Potential impact", text: issue.business_impact, icon: TriangleAlert, tone: "bg-danger/10 text-danger" },
  ];
  const suggestions = issue.recommendations;
  const assisted = issue.scenario || issue.root_cause || issue.business_impact || suggestions.length;
  if (!assisted && !issue.observed_behavior) return null;

  return (
    <section className="space-y-4 border-t pt-4">
      {assisted ? (
        <h4 className="card-title flex items-center gap-2">
          <Sparkles size={16} className="text-primary" aria-hidden="true" />
          {issue.demo_assessment ? "Demo assessment" : "AI-assisted assessment"}
        </h4>
      ) : null}
      <dl className="space-y-4 text-sm">
        {sections.map(({ label, text, icon: Icon, tone }) => text && (
          <div key={label} className="relative pl-10">
            <dt className="font-semibold">
              <span className={`absolute left-0 top-0 grid size-8 place-items-center rounded-lg ${tone}`}>
                <Icon size={16} aria-hidden="true" />
              </span>
              {label}
            </dt>
            <dd className="mt-1 leading-relaxed text-neutral-foreground">{text}</dd>
          </div>
        ))}
        {suggestions.length > 0 && (
          <div className="rounded-lg border border-success/20 bg-success/5 p-3">
            <dt className="flex items-center gap-2 font-semibold">
              <ListChecks size={16} className="text-success" aria-hidden="true" />
              Recommendations
            </dt>
            <dd>
              <ul className="mt-2 list-disc space-y-1.5 pl-6 leading-relaxed marker:text-success">
                {suggestions.map((action, index) => <li key={index}>{action}</li>)}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
