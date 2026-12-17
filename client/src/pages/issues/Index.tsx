import { useSearchParams } from "react-router-dom";
import PageHeader from "@/components/PageHeader";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import IssueActivity, {
  StatusBadge,
  UndoNotice,
  type UndoTarget,
} from "./IssueActivity";
import type {
  AuditIssue,
  IssueHistory,
  IssueStatus,
  Reliability,
} from "@/lib/api";
import {
  AlertTriangle,
  Clock,
  FileDown,
  Filter,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
  Layers,
  Activity,
  Cpu,
} from "lucide-react";

export default function IssuesList() {
  const details = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [params] = useSearchParams();
  const [exportError, setExportError] = useState(false);
  const [metric, setMetric] = useState<Reliability>();
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [selectedIssue, setSelectedIssue] = useState<AuditIssue | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [statusFilter, setStatusFilter] = useState<IssueStatus | "">(
    params.get("status") === "open" ? "open" : "",
  );
  const [undo, setUndo] = useState<UndoTarget>();
  const [loadError, setLoadError] = useState("");

  // Filters State
  const [searchId, setSearchId] = useState(params.get("id") ?? "");
  const [severityFilter, setSeverityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [endpointFilter, setEndpointFilter] = useState("");

  const latestRequest = useRef(0);
  const loadIssues = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const filters = {
        status: statusFilter || undefined,
        id: searchId || undefined,
        severity: severityFilter || undefined,
        category: categoryFilter || undefined,
        endpoint: endpointFilter || undefined,
      };
      const data = await api.getAuditIssues(filters);

      if (request !== latestRequest.current) return;
      // Sort issues by risk score desc
      const sorted = data.sort(
        (a, b) => (b.risk_score ?? -1) - (a.risk_score ?? -1),
      );
      setLoadError("");
      setIssues(sorted);

      setSelectedIssue(
        (previous) =>
          sorted.find((issue) => issue.id === previous?.id) ??
          sorted[0] ??
          null,
      );
    } catch (err) {
      if (request === latestRequest.current) {
        setLoadError(
          err instanceof Error ? err.message : "Could not load issues.",
        );
      }
    } finally {
      if (request === latestRequest.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [searchId, severityFilter, categoryFilter, endpointFilter, statusFilter]);

  useEffect(() => {
    latestRequest.current += 1;
    const timer = window.setTimeout(loadIssues, 200);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loadIssues]);

  const loadMetric = () => {
    api
      .getReliability()
      .then(setMetric)
      .catch(() => setMetric(undefined));
  };

  useEffect(() => {
    loadMetric();
  }, []);

  const handleRefresh = () => {
    loadMetric();
    setRefreshing(true);
    loadIssues();
  };

  function onChanged(issue: AuditIssue, history: IssueHistory) {
    setUndo(
      history.undo_until
        ? { issue, version: history.version, until: history.undo_until }
        : undefined,
    );
    void loadIssues();
  }

  const resetFilters = () => {
    setStatusFilter("");
    setSearchId("");
    setSeverityFilter("");
    setCategoryFilter("");
    setEndpointFilter("");
  };

  const handleExportPdf = async (scope: "all" | "single") => {
    try {
      setExportError(false);
      setExporting(true);
      const payload: {
        filters?: Record<string, string | undefined>;
        issue_ids?: string[];
      } = {};

      if (scope === "single" && selectedIssue) {
        payload.issue_ids = [selectedIssue.id];
      } else {
        payload.filters = {
          status: statusFilter || undefined,
          id: searchId || undefined,
          severity: severityFilter || undefined,
          category: categoryFilter || undefined,
          endpoint: endpointFilter || undefined,
        };
      }

      const blob = await api.exportAuditPdf(payload);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        scope === "single" && selectedIssue
          ? `audit_report_${selectedIssue.id}.pdf`
          : `reliability_audit_report_${new Date().toISOString().split("T")[0]}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to export PDF:", err);
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  const getSeverityBadgeClass = (severity: string) => {
    switch (severity.toUpperCase()) {
      case "CRI":
        return "badge-danger text-danger bg-danger/10 border-danger/25";
      case "MED":
        return "badge-warning text-warning bg-warning/10 border-warning/25";
      case "LOW":
        return "badge-success text-success bg-success/10 border-success/25";
      default:
        return "badge-accent text-primary bg-primary/10 border-primary/25";
    }
  };

  const getCategoryLabel = (cat: string) => {
    switch (cat.toUpperCase()) {
      case "DI":
        return "Data Integrity";
      case "CON":
        return "Concurrency";
      case "FH":
        return "Failure Handling";
      case "OBS":
        return "Observability";
      case "SEC":
        return "Security";
      default:
        return "General Reliability";
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-7xl mx-auto w-full px-1">
      <PageHeader
        title="Issues"
        description="Review recurring errors, record fixes and export filtered results."
      >
        <button
          onClick={() => handleExportPdf("all")}
          disabled={exporting || issues.length === 0}
          className="button button-primary flex items-center gap-2 cursor-pointer"
          type="button"
        >
          {exporting ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <FileDown className="h-4 w-4" />
          )}
          <span>Export PDF</span>
        </button>
        <button
          onClick={handleRefresh}
          className="button button-outline flex items-center gap-2 cursor-pointer"
          disabled={refreshing}
          type="button"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>Refresh</span>
        </button>
      </PageHeader>
      {exportError && (
        <p role="alert">Unable to export the report. Try again.</p>
      )}

      {/* Audit Scorecard Summary Banner */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="card p-4 flex flex-col gap-1 bg-background/50 border border-border">
          <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
            Error-free logs · 24h
          </span>
          <span
            className={`text-2xl font-bold ${metric?.meets_target === false ? "text-danger" : "text-foreground"}`}
          >
            {metric?.percent == null
              ? "No data"
              : `${metric.percent.toFixed(3)}%`}
          </span>
          {metric && (
            <span className="text-xs text-muted-foreground">
              Target {metric.target}% · {metric.errors} errors in {metric.total}{" "}
              events
            </span>
          )}
        </div>
        <div className="card p-4 flex flex-col gap-1 bg-background/50 border border-border">
          <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
            Critical issues shown
          </span>
          <span className="text-2xl font-bold text-danger font-mono">
            {loading || loadError
              ? "—"
              : issues.filter((i) => i.severity === "CRI").length}
          </span>
        </div>
        <div className="card p-4 flex flex-col gap-1 bg-background/50 border border-border">
          <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
            Medium issues shown
          </span>
          <span className="text-2xl font-bold text-warning font-mono">
            {loading || loadError
              ? "—"
              : issues.filter((i) => i.severity === "MED").length}
          </span>
        </div>
        <div className="card p-4 flex flex-col gap-1 bg-background/50 border border-border">
          <span className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
            Low issues shown
          </span>
          <span className="text-2xl font-bold text-success font-mono">
            {loading || loadError
              ? "—"
              : issues.filter((i) => i.severity === "LOW").length}
          </span>
        </div>
      </div>

      {/* Explorer Filtering Row */}
      <div className="card p-4 flex flex-col gap-4 bg-background border border-border">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          <Filter className="h-3.5 w-3.5" />
          <span>Search & Filters</span>
          <div
            className="segmented-switcher ml-auto"
            role="group"
            aria-label="Issue status"
          >
            {(["", "open", "resolved"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`segmented-tab ${statusFilter === value ? "active" : ""}`}
                aria-pressed={statusFilter === value}
                onClick={() => setStatusFilter(value)}
              >
                {value === "" ? "All" : value === "open" ? "Open" : "Resolved"}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Search ID */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search Issue ID..."
              aria-label="Issue ID"
              value={searchId}
              onChange={(e) => setSearchId(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded bg-background border border-border text-foreground focus:outline-none focus:border-primary font-mono"
            />
          </div>

          {/* Severity */}
          <select
            aria-label="Severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="w-full px-3 py-1.5 text-sm rounded bg-background border border-border text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">All Severities</option>
            <option value="CRI">Critical (CRI)</option>
            <option value="MED">Medium (MED)</option>
            <option value="LOW">Low (LOW)</option>
          </select>

          {/* Category */}
          <select
            aria-label="Category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full px-3 py-1.5 text-sm rounded bg-background border border-border text-foreground focus:outline-none focus:border-primary"
          >
            <option value="">All Categories</option>
            <option value="DI">Data Integrity (DI)</option>
            <option value="CON">Concurrency (CON)</option>
            <option value="FH">Failure Handling (FH)</option>
            <option value="OBS">Observability (OBS)</option>
            <option value="SEC">Security (SEC)</option>
          </select>

          {/* Endpoint */}
          <div className="relative">
            <input
              type="text"
              placeholder="Filter by Endpoint..."
              aria-label="Endpoint"
              value={endpointFilter}
              onChange={(e) => setEndpointFilter(e.target.value)}
              className="w-full px-3 py-1.5 text-sm rounded bg-background border border-border text-foreground focus:outline-none focus:border-primary"
            />
            {endpointFilter && (
              <button
                type="button"
                onClick={() => setEndpointFilter("")}
                className="absolute right-3 top-2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {(statusFilter ||
          searchId ||
          severityFilter ||
          categoryFilter ||
          endpointFilter) && (
          <div className="flex justify-end">
            <button
              onClick={resetFilters}
              className="button button-outline text-xs py-1 px-3"
              type="button"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>

      {loadError && (
        <p role="alert" className="form-error">
          {loadError}
        </p>
      )}
      {undo && (
        <UndoNotice
          key={undo.issue.id + undo.version}
          target={undo}
          onClose={() => setUndo(undefined)}
          onUndo={() => {
            setUndo(undefined);
            void loadIssues();
          }}
        />
      )}

      {/* Main Grid: Left List Explorer, Right Detail Pane */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Side: Issues List (5 Cols) */}
        <div
          ref={list}
          tabIndex={-1}
          className="lg:col-span-5 flex flex-col gap-3"
        >
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">
            Issues ({issues.length})
          </div>

          {loading ? (
            <div className="flex h-64 items-center justify-center card bg-background border border-border">
              <RefreshCw className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : issues.length > 0 ? (
            <div className="flex flex-col gap-3 overflow-y-auto max-h-[600px] pr-1">
              {issues.map((issue) => (
                <button
                  key={issue.id}
                  aria-pressed={selectedIssue?.id === issue.id}
                  onClick={() => {
                    setSelectedIssue(issue);
                    if (window.matchMedia("(max-width: 1023px)").matches) {
                      requestAnimationFrame(() => {
                        details.current?.focus();
                        details.current?.scrollIntoView({ block: "start" });
                      });
                    }
                  }}
                  className={`card shrink-0 text-left transition-all p-4 border border-border cursor-pointer flex flex-col gap-2 ${
                    selectedIssue?.id === issue.id
                      ? "ring-1 ring-primary bg-primary/5 border-primary/45"
                      : "hover:border-primary/45"
                  }`}
                  type="button"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`badge text-[10px] px-1.5 py-0.5 border font-semibold ${getSeverityBadgeClass(issue.severity)}`}
                      >
                        {issue.severity}
                      </span>
                      <span className="text-[10px] font-mono bg-muted px-1.5 py-0.5 rounded text-muted-foreground font-semibold">
                        {issue.id}
                      </span>
                    </div>
                    <StatusBadge issue={issue} />
                    <span className="text-[11px] font-bold text-foreground">
                      Priority {issue.risk_score?.toFixed(1) ?? "Unscored"}
                    </span>
                  </div>

                  <h4 className="font-semibold text-sm text-foreground leading-tight">
                    {issue.title}
                  </h4>

                  <div className="flex items-center justify-between text-xs text-muted-foreground mt-1">
                    <span>{getCategoryLabel(issue.category)}</span>
                    <span className="font-mono text-[10px] truncate max-w-[150px]">
                      {issue.endpoint}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : loadError ? null : (
            <div className="card p-12 text-center flex flex-col items-center justify-center gap-3 bg-background border border-border">
              <AlertTriangle className="h-10 w-10 text-muted-foreground/40" />
              <h3 className="font-semibold text-lg">No matching issues</h3>
              <p className="text-muted-foreground text-sm max-w-xs">
                No reliability issues found matching the specified parameters.
                Reset filters to view all issues.
              </p>
            </div>
          )}
        </div>

        {/* Right Side: Issue Detail View (7 Cols) */}
        <div
          ref={details}
          tabIndex={-1}
          className="lg:col-span-7 min-w-0 [overflow-wrap:anywhere]"
        >
          {selectedIssue && (
            <button
              className="button button-outline mb-3 lg:hidden"
              onClick={() => {
                list.current
                  ?.querySelector<HTMLButtonElement>(
                    'button[aria-pressed="true"]',
                  )
                  ?.focus();
              }}
            >
              Back to issues
            </button>
          )}
          {selectedIssue ? (
            <div className="card bg-background border border-border p-6 flex flex-col gap-6">
              {/* Header Title Block */}
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-border pb-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`badge text-xs px-2 py-0.5 font-bold border ${getSeverityBadgeClass(selectedIssue.severity)}`}
                    >
                      {selectedIssue.severity}
                    </span>
                    <StatusBadge issue={selectedIssue} />
                    <span className="text-xs font-mono font-bold bg-muted px-2 py-0.5 rounded text-muted-foreground border">
                      {selectedIssue.id}
                    </span>
                    <span className="text-xs text-muted-foreground font-semibold font-mono">
                      Category: {getCategoryLabel(selectedIssue.category)} (
                      {selectedIssue.category})
                    </span>
                  </div>
                  <h3 className="text-xl font-bold text-foreground mt-1">
                    {selectedIssue.title}
                  </h3>
                </div>

                <div className="flex flex-col items-end shrink-0 gap-1">
                  <div className="text-xs text-muted-foreground font-semibold uppercase">
                    Priority / 10
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-3xl font-extrabold text-foreground font-mono">
                      {selectedIssue.risk_score?.toFixed(2) ?? "Unscored"}
                    </span>
                  </div>
                  {/* Risk Bar visualization */}
                  <div className="w-24 h-1.5 bg-muted rounded-full overflow-hidden mt-1">
                    <div
                      className={`h-full ${
                        (selectedIssue.risk_score ?? 0) >= 8
                          ? "bg-danger"
                          : (selectedIssue.risk_score ?? 0) >= 5
                            ? "bg-warning"
                            : "bg-success"
                      }`}
                      style={{
                        width: `${(selectedIssue.risk_score ?? 0) * 10}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Endpoint Context Bar */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-muted/20 p-4 rounded-lg border border-border">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground uppercase font-semibold">
                    Incident Endpoint
                  </span>
                  <span className="font-mono text-sm font-bold text-foreground">
                    <span className="text-primary mr-1.5">
                      {selectedIssue.method}
                    </span>
                    {selectedIssue.endpoint || "N/A"}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground uppercase font-semibold">
                    Latest occurrence
                  </span>
                  <span className="text-xs font-semibold text-foreground flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                    {new Date(selectedIssue.timestamp).toLocaleString()}
                  </span>
                </div>
              </div>

              <IssueActivity
                key={selectedIssue.id + ":" + selectedIssue.version}
                issue={selectedIssue}
                onChanged={onChanged}
              />

              {/* AI scenario Analysis */}
              <div className="flex flex-col gap-4">
                {selectedIssue.scenario && (
                  <div>
                    <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1.5">
                      <Layers className="h-4 w-4 text-primary" />
                      AI scenario
                    </h4>
                    <p className="text-sm text-foreground font-medium">
                      {selectedIssue.scenario}
                    </p>
                  </div>
                )}

                {selectedIssue.observed_behavior && (
                  <div>
                    <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1.5">
                      <Activity className="h-4 w-4 text-primary" />
                      Observed System Behavior
                    </h4>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {selectedIssue.observed_behavior}
                    </p>
                  </div>
                )}

                {selectedIssue.root_cause && (
                  <div>
                    <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1.5">
                      <Cpu className="h-4 w-4 text-primary" />
                      Possible cause · AI
                    </h4>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {selectedIssue.root_cause}
                    </p>
                  </div>
                )}

                {selectedIssue.business_impact && (
                  <div>
                    <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-warning" />
                      Potential impact · AI
                    </h4>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {selectedIssue.business_impact}
                    </p>
                  </div>
                )}
              </div>

              {selectedIssue.recommendations.length > 0 && (
                <div className="flex flex-col gap-3 border-t border-border pt-4">
                  <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-success" />
                    Suggested actions · AI
                  </h4>
                  <ul className="space-y-2">
                    {selectedIssue.recommendations.map((rec, index) => (
                      <li
                        key={index}
                        className="flex items-start gap-2.5 text-sm text-foreground"
                      >
                        <span className="h-5 w-5 rounded-full bg-success/15 text-success flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">
                          {index + 1}
                        </span>
                        <span className="leading-normal">{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* Supporting Telemetry Hash Evidence */}
              <div className="flex flex-col gap-3 border-t border-border pt-4">
                <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Terminal className="h-4 w-4 text-primary" />
                  Latest trace and attributes
                </h4>
                <div className="bg-muted p-4 rounded border border-border font-mono text-[11px] text-muted-foreground flex flex-col gap-2 max-h-[150px] overflow-y-auto">
                  <pre className="whitespace-pre-wrap break-all">
                    {JSON.stringify(
                      selectedIssue.evidence.attributes ?? {},
                      null,
                      2,
                    )}
                  </pre>
                  <div className="mt-1">
                    <span className="font-semibold text-foreground block mb-0.5">
                      Request Correlation Trace IDs (
                      {selectedIssue.evidence.request_ids.length})
                    </span>
                    {selectedIssue.evidence.request_ids.length > 0
                      ? selectedIssue.evidence.request_ids.join(", ")
                      : "Trace context was omitted or not available."}
                  </div>
                </div>
              </div>

              {/* Action Button Strip */}
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <button
                  onClick={() => handleExportPdf("single")}
                  disabled={exporting}
                  className="button button-outline flex items-center gap-2 cursor-pointer"
                  type="button"
                >
                  <FileDown className="h-4 w-4" />
                  <span>Download Report (PDF)</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="card bg-background border border-border p-12 text-center flex flex-col items-center justify-center gap-4 h-[500px]">
              <ShieldAlert className="h-12 w-12 text-muted-foreground/30 animate-pulse" />
              <h3 className="font-semibold text-lg text-foreground">
                No Issue Selected
              </h3>
              <p className="text-muted-foreground text-sm max-w-sm">
                Select a reliability anomaly from the explorer column on the
                left to read full diagnostic intelligence, business impacts, and
                code remedies.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
