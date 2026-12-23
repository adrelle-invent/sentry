import type { AuditIssue } from "@/lib/api";

export default function IssueAssessment({ issue }: { issue: AuditIssue }) {
  const sections = [
    ["Scenario", issue.scenario],
    ["Observed behavior", issue.observed_behavior],
    ["Possible root cause", issue.root_cause],
    ["Potential impact", issue.business_impact],
  ];
  const suggestions = issue.recommendations;
  const assisted = issue.scenario || issue.root_cause || issue.business_impact || suggestions.length;
  if (!assisted && !issue.observed_behavior) return null;

  return (
    <section className="space-y-4 border-t pt-4">
      {assisted ? (
        <h4 className="card-title">
          {issue.demo_assessment ? "Demo assessment" : "AI-assisted assessment"}
        </h4>
      ) : null}
      <dl className="space-y-3 text-sm">
        {sections.map(([label, text]) => text && (
          <div key={label}>
            <dt className="font-semibold">{label}</dt>
            <dd className="mt-1 leading-relaxed text-neutral-foreground">{text}</dd>
          </div>
        ))}
        {suggestions.length > 0 && (
          <div>
            <dt className="font-semibold">Recommendations</dt>
            <dd>
              <ul className="mt-1 list-disc space-y-1 pl-5 leading-relaxed text-neutral-foreground marker:text-primary">
                {suggestions.map((action, index) => <li key={index}>{action}</li>)}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
