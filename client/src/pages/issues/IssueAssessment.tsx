import { Activity, ClipboardList, ListChecks, Search, TriangleAlert } from "lucide-react";
import type { AuditIssue } from "@/lib/api";

export default function IssueAssessment({ issue }: { issue: AuditIssue }) {
  const { scenario, observed_behavior, root_cause, business_impact, recommendations } = issue;
  if (!scenario && !observed_behavior && !root_cause && !business_impact && !recommendations.length) return null;

  return (
    <section className="@container" aria-label="Issue assessment">
      <dl className="grid gap-4 text-sm leading-relaxed @min-[30rem]:grid-cols-2">
        {scenario && (
          <div className="col-span-full">
            <dt className="flex items-center gap-2 font-semibold">
              <ClipboardList size={15} className="text-primary" aria-hidden="true" />
              Scenario
            </dt>
            <dd className="mt-1">{scenario}</dd>
          </div>
        )}
        {observed_behavior && (
          <div className="col-span-full rounded-md border-l-2 border-primary bg-primary/5 px-3 py-2.5">
            <dt className="flex items-center gap-2 font-semibold">
              <Activity size={15} className="text-primary" aria-hidden="true" />
              Observed behavior
            </dt>
            <dd className="mt-1 tabular-nums">{observed_behavior}</dd>
          </div>
        )}
        {root_cause && (
          <div className={root_cause && business_impact ? "min-w-0" : "col-span-full"}>
            <dt className="flex items-center gap-2 font-semibold">
              <Search size={15} className="text-warning" aria-hidden="true" />
              Possible root cause
            </dt>
            <dd className="mt-1">{root_cause}</dd>
          </div>
        )}
        {business_impact && (
          <div className={root_cause && business_impact ? "min-w-0" : "col-span-full"}>
            <dt className="flex items-center gap-2 font-semibold">
              <TriangleAlert size={15} className="text-danger" aria-hidden="true" />
              Potential impact
            </dt>
            <dd className="mt-1">{business_impact}</dd>
          </div>
        )}
        {recommendations.length > 0 && (
          <div className="col-span-full border-t pt-4">
            <dt className="flex items-center gap-2 font-semibold">
              <ListChecks size={16} className="text-success" aria-hidden="true" />
              Recommendations
            </dt>
            <dd>
              <ol className="mt-2 list-decimal space-y-2 pl-5 marker:font-mono marker:text-primary">
                {recommendations.map((action, i) => <li className="pl-1" key={i}>{action}</li>)}
              </ol>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
