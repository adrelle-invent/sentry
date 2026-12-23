import { fetchApi, http } from "./http";

export interface Log {
  id: string;
  service: string;
  environment: string;
  level: string;
  log_message: string;
  trace_id?: string;
  span_id?: string;
  event_type?: string;
  occurred_at?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface PaginatedLogs {
  data: Log[];
  next_cursor: string | null;
}

export interface Reliability {
  total: number;
  errors: number;
  percent: number | null;
  target: number;
  meets_target: boolean | null;
}

export interface TrendPoint {
  timestamp: string;
  info_count: number;
  warning_count: number;
  fatal_count?: number;
  requests: number;
  failures: number;
  slow_requests: number;
  error_count: number;
  total_count: number;
}

export interface IssueEvidence {
  log_ids?: string[];
  attributes?: Record<string, unknown>;
  request_ids: string[];
}

export type IssueStatus = "open" | "resolved";
export type IssueAction = "resolve" | "reopen" | "undo";
export interface IssueHistory {
  status: IssueStatus;
  version: number;
  is_regression: boolean;
  can_manage: boolean;
  undo_until: string | null;
  first_seen_at: string;
  has_more: boolean;
  items: {
    version: number;
    action: IssueAction | "regression";
    actor: string | null;
    note: string | null;
    created_at: string;
  }[];
}

export interface AuditIssue {
  status?: IssueStatus;
  is_regression?: boolean;
  version?: number;
  id: string;
  title: string;
  category: string;
  severity: string;
  risk_score: number | null;
  endpoint?: string;
  method?: string;
  scenario: string;
  demo_assessment?: boolean;
  observed_behavior: string;
  root_cause: string;
  business_impact: string;
  recommendations: string[];
  evidence: IssueEvidence;
  timestamp: string;
}

export type NotificationKind = "degradation" | "recovery" | "regression" | "new_issue";
export type Preferences = Record<NotificationKind, { in_app: boolean; email: boolean }>;
export interface Inbox {
  unread_count: number;
  preferences: Preferences;
  email_available: boolean;
  items: { id: string; created_at: string; kind: NotificationKind; message: string; read_at: string | null; issue_id?: string | null; incident_id?: string | null }[];
}

export interface Alert {
  id: string;
  service: string;
  title: string;
  description: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  timestamp: string;
  status: string;
}

export type ReportPeriod = "24h" | "7d" | "30d";
export interface Measurements {
  events: number;
  errors: number;
  requests: number;
  failures: number;
  client_errors: number;
  success_percent: number | null;
  latency_percent: number | null;
  success_met: boolean | null;
  latency_met: boolean | null;
  budget_used_percent: number | null;
  failures_allowed: number | null;
  slow_requests: number;
  slow_requests_allowed: number | null;
  latency_budget_used_percent: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
}

export interface BurnSignal {
  state: "critical" | "warning" | "below_threshold" | "unknown";
  rates: Record<"5" | "30" | "60" | "360", number | null>;
}

export interface HistoryScope {
  start: string;
  end: string;
  service_id?: string;
}
export interface HistoryRequest extends HistoryScope {
  intent: "overview" | "summary" | "incidents" | "issues" | "search" | "fixes";
  query?: string;
}
export interface HistoryReport extends HistoryScope {
  intent: "overview" | "summary" | "incidents" | "issues";
  summary: string | null;
  previous?: { requests: number; failures: number; fast: number } | null;
  daily: { day: string; requests: number; failures: number; fast: number }[];
  incidents: {
    id: string;
    service: string;
    objective: "latency" | "success";
    severity: string;
    opened_at: string;
    resolved_at: string | null;
  }[];
  events: number;
  requests: number;
  failures: number;
  success_percent: number | null;
  latency_percent: number | null;
  opened: number;
  recovered: number;
  issue_count: number;
  occurrences: number;
  issues: {
    id: string;
    service_id: string;
    title: string;
    service: string;
    status: string;
    occurrences: number;
  }[];
}

export interface HistoryResults extends HistoryScope {
  intent: "search" | "fixes";
  mode: "recorded" | "keywords" | "keyword_fallback" | "hybrid";
  items: {
    id: string;
    title: string;
    status: string;
    service_id: string;
    service: string;
    note: string | null;
    root_cause: string | null;
    created_at: string | null;
  }[];
}

export interface RelatedFix {
  id: string;
  issue_number: number;
  title: string;
  status: string;
  note: string;
  created_at: string;
  similarity: number;
}

export interface ServiceReport {
  objectives?: Report["objectives"];
  burn?: { success: BurnSignal; latency: BurnSignal };
  service_id: string;
  name: string;
  slug: string;
  environment: string;
  current: Measurements;
  previous: Measurements;
}

export interface Report {
  period: ReportPeriod;
  start: string;
  end: string;
  objectives: {
    success_percent: number;
    latency_percent: number;
    latency_ms: number;
    window_days: number;
  };
  current: Measurements;
  previous: Measurements;
  services: ServiceReport[];
  trend: TrendPoint[];
}

interface EventRecord {
  id: string;
  service_id: string;
  message: string;
  attributes: Record<string, unknown>;
  trace_id: string | null;
  span_id: string | null;
  event_type: string;
  occurred_at: string;
  level: string;
  created_at: string;
}

type LogService = Pick<Service, "id" | "workspace_id" | "slug"> & {
  environment: string;
  status: string;
};

function eventLevel(level: string) {
  if (level === "WARNING") return "warn";
  if (level === "CRITICAL") return "fatal";
  return level.toLowerCase();
}

function toLog(event: EventRecord, services: LogService[]): Log {
  const service = services.find((item) => item.id === event.service_id);
  return {
    id: event.id,
    service: service?.slug ?? event.service_id,
    environment: service?.environment ?? "unknown",
    level:
      event.level === "warn"
        ? "WARNING"
        : event.level === "fatal"
          ? "CRITICAL"
          : event.level.toUpperCase(),
    log_message: event.message,
    metadata: event.attributes,
    trace_id: event.trace_id ?? undefined,
    span_id: event.span_id ?? undefined,
    event_type: event.event_type,
    occurred_at: event.occurred_at,
    created_at: event.created_at,
  };
}

export interface Incident {
  paused?: boolean;
  related_issues: { id: string; title: string; requests: number }[];
  service_id: string;
  id: string;
  service: string;
  environment: string;
  objective: "success" | "latency";
  severity: "warning" | "critical";
  target: number;
  healthy_checks: number;
  resolved_at: string | null;
  timeline: {
    action: "opened" | "escalated" | "resolved";
    at: string;
    rates: BurnSignal["rates"];
    requests_5m: number;
  }[];
}

export interface IncidentPage {
  items: Incident[];
  has_more: boolean;
  recovery_checks: number;
}

export type SessionUser = Pick<WorkspaceUser, "id" | "workspace_id" | "email" | "role" | "first_name" | "last_name">;

export interface DashboardOverview {
  trend: Pick<TrendPoint, "timestamp" | "requests" | "failures">[];
  evaluated_at: string | null;
  current: Pick<Measurements, "requests" | "failures" | "slow_requests">;
  services: Array<Pick<ServiceReport, "service_id" | "name" | "environment"> & {
    objectives: Report["objectives"];
    current: Pick<Measurements, "requests" | "success_percent" | "success_met"
      | "latency_percent" | "latency_met" | "budget_used_percent">;
  }>;
  incident_count: number;
  incidents: Pick<Incident, "id" | "service" | "environment" | "objective"
    | "severity" | "target" | "healthy_checks">[];
  issues: Pick<AuditIssue, "id" | "title" | "severity">[];
}

export const api = {
  getOverview: () => fetchApi<DashboardOverview>("/dashboard/overview"),
  me: () => fetchApi<SessionUser>("/auth/me"),
  forgotPassword: (email: string) => fetchApi<{delivery:"log"|"email"}>("/auth/forgot-password", {method:"POST",body:{email}}),
  resetPassword: (token:string, new_password:string) => fetchApi("/auth/reset-password",{method:"POST",body:{token,new_password}}),
  changePassword: (current_password:string,new_password:string) => fetchApi("/auth/change-password",{method:"POST",body:{current_password,new_password}}),
  updateProfile: (first_name:string,last_name:string) => fetchApi<SessionUser>("/auth/me",{method:"PATCH",body:{first_name,last_name}}),
  resendVerification: (token: string) =>
    fetchApi<{ accepted: boolean }>("/auth/resend-verification", { method: "POST", body: { token } }),
  verifyEmail: (token: string) =>
    fetchApi<{ verified: boolean }>("/auth/verify-email", { method: "POST", body: { token } }),
  readNotifications: (id?: string) => fetchApi<{ updated: number }>(
    id ? "/notifications/" + encodeURIComponent(id) + "/read" : "/notifications/read-all",
    { method: "PUT" },
  ),
  inbox: () => fetchApi<Inbox>("/notifications"),
  savePreferences: (body: Preferences) =>
    fetchApi<Preferences>("/notifications/preferences", { method: "PUT", body }),
  getIncidents: async (status: "active" | "paused" | "resolved", offset: number, incidentId?: string): Promise<IncidentPage> => {
    return fetchApi<IncidentPage>("/incidents", { params: { status, offset, incident_id: incidentId } });
  },
  login: (email: string, password: string) =>
    fetchApi<{ access_token: string }>("/auth/login", {
      method: "POST",
      body: { email, password },
    }),
  getWorkspace: () => fetchApi<{ id: string }>("/workspace"),

  getLogServices: async (): Promise<LogService[]> => {
    const workspace = await api.getWorkspace();
    return api.listServices(workspace.id);
  },

  getLogs: async (
    service?: string,
    level?: string,
    registered?: LogService[],
    cursor = "start",
  ): Promise<PaginatedLogs> => {
    const services = registered ?? (await api.getLogServices());
    const serviceId = services.find((item) => item.slug === service)?.id;
    if (service && !serviceId) throw new Error("Unknown service");
    const result = await fetchApi<{
      items: EventRecord[];
      next_cursor: string | null;
    }>("/events", {
      params: { service_id: serviceId, level: level && eventLevel(level), cursor },
    });
    return {
      data: result.items.map((event) => toLog(event, services)),
      next_cursor: result.next_cursor,
    };
  },

  getReliability: async (): Promise<Reliability | undefined> =>
    fetchApi<Reliability>("/events/reliability"),

  history: (request: HistoryRequest) =>
    fetchApi<HistoryReport | HistoryResults>("/events/reports/history", {
      method: "POST",
      body: JSON.stringify(request),
    }),

  relatedFixes: (id: string) =>
    fetchApi<{ ready: boolean; items: RelatedFix[] }>(`/issues/${id}/related-fixes`),

  getIssueHistory: (id: string, before?: number) =>
    fetchApi<IssueHistory>(`/issues/${id}/activity`, { params: { before } }),

  changeIssue: (id: string, action: IssueAction, version: number, note?: string) =>
    fetchApi<IssueHistory>(`/issues/${id}/activity`, {
      method: "POST",
      body: { action, version, note },
    }),

  getAuditIssues: (filters?: {
    service_id?: string;
    status?: IssueStatus;
    id?: string;
    severity?: string;
    category?: string;
    endpoint?: string;
  }): Promise<AuditIssue[]> => {
    const params = new URLSearchParams();
    if (filters) {
      if (filters.service_id) params.set("service_id", filters.service_id);
      if (filters.status) params.append("status", filters.status);
      if (filters.id) params.append("id", filters.id);
      if (filters.severity) params.append("severity", filters.severity);
      if (filters.category) params.append("category", filters.category);
      if (filters.endpoint) params.append("endpoint", filters.endpoint);
    }
    const queryString = params.toString() ? `?${params.toString()}` : "";
    return fetchApi<{ items: AuditIssue[] }>(`/issues${queryString}`).then(
      ({ items }) => items,
    );
  },

  exportAuditPdf: async (payload: {
    filters?: Record<string, unknown>;
    issue_ids?: string[];
  }): Promise<Blob> => {
    const response = await http.post<Blob>("/audit/export/pdf", payload, {
      responseType: "blob",
      headers: { Accept: "application/pdf" },
    });
    return response.data;
  },

  getAlerts: (): Promise<Alert[]> => {
    return fetchApi<Alert[]>("/events/alerts");
  },

  getReports: (period: ReportPeriod = "30d", serviceId?: string): Promise<Report> => {
    return fetchApi<Report>("/events/reports", {
      params: { period, service_id: serviceId || undefined },
    });
  },

  searchIssues: (
    query: string,
    limit = 20,
  ): Promise<{ items: AuditIssue[]; query: string }> => {
    return fetchApi<{ items: AuditIssue[]; query: string }>("/issues/search", {
      method: "POST",
      body: JSON.stringify({ query, limit }),
    });
  },

  listServices: (workspaceId?: string) =>
    fetchApi<Service[]>("/services", { params: { workspace_id: workspaceId } }),
  createService: (
    body: Omit<Service, "id" | "created_at" | "slug" | "status"> & {
      slug?: string;
      status?: Service["status"];
    },
  ) => fetchApi<Service>("/services", { method: "POST", body }),
  updateService: (
    id: string,
    body: Partial<Pick<Service, "name" | "slug" | "environment" | "status" | "success_target" | "latency_target">>,
  ) => fetchApi<Service>(`/services/${id}`, { method: "PATCH", body }),

  listAccessKeys: (workspaceId: string) =>
    fetchApi<AccessKey[]>("/access-keys", {
      params: { workspace_id: workspaceId },
    }),
  createAccessKey: (
    body: Pick<AccessKey, "workspace_id" | "name" | "service_ids">,
  ) =>
    fetchApi<AccessKey & { raw_key: string }>("/access-keys", {
      method: "POST",
      body,
    }),
  updateAccessKey: (id: string, service_ids: string[]) =>
    fetchApi<AccessKey>(`/access-keys/${id}`, {
      method: "PATCH",
      body: { service_ids },
    }),
  deleteAccessKey: (id: string) =>
    fetchApi<void>(`/access-keys/${id}`, { method: "DELETE" }),

  listUsers: (workspaceId: string) =>
    fetchApi<WorkspaceUser[]>("/users", {
      params: { workspace_id: workspaceId },
    }),
  createUser: (
    body: Omit<WorkspaceUser, "id" | "created_at" | "is_active" | "email_verified_at"> & {
      password: string;
      is_active?: boolean;
    },
  ) => fetchApi<WorkspaceUser>("/users", { method: "POST", body }),
  updateUser: (
    id: string,
    body: Partial<Pick<WorkspaceUser, "first_name" | "last_name" | "role" | "is_active">>,
  ) => fetchApi<WorkspaceUser>(`/users/${id}`, { method: "PATCH", body }),
  deleteUser: (id: string) =>
    fetchApi<void>(`/users/${id}`, { method: "DELETE" }),
};

interface WorkspaceRecord {
  id: string;
  workspace_id: string;
  created_at: string;
}

export interface Service extends WorkspaceRecord {
  success_target?: number | null;
  latency_target?: number | null;
  name: string;
  slug: string;
  environment: "development" | "staging" | "production";
  status: "active" | "inactive";
}

export interface AccessKey extends WorkspaceRecord {
  name: string;
  key_prefix: string;
  is_active: boolean;
  service_ids: string[];
}

export interface WorkspaceUser extends WorkspaceRecord {
  email_verified_at: string | null;
  email: string;
  first_name: string;
  last_name: string;
  role: "owner" | "admin" | "member";
  is_active: boolean;
}
