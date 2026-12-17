import { DEFAULT_BASE_URL as API_BASE_URL, fetchApi, http } from "./http";
import {
  getDummyLogs,
  getDummyLog,
  deleteDummyLog,
  getDummyStats,
  getDummyTrends,
  getDummyIssues,
  getDummyAuditIssues,
  exportDummyAuditPdf,
  getDummyAlerts,
  getDummyReports,
} from "./dummyData";

export const isDemoMode = import.meta.env.VITE_APP_ENV === "demo";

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
  limit: number;
  offset: number;
  next: string | null;
  prev: string | null;
  total: number;
}

export interface Reliability {
  total: number;
  errors: number;
  percent: number | null;
  target: number;
  meets_target: boolean | null;
}

export interface Stats {
  errors_by_service?: Record<string,number>;
  reliability?: Reliability;
  total_count: number;
  by_level: Record<string, number>;
  by_service: Record<string, number>;
  by_environment: Record<string, number>;
  error_rate: number;
}

export interface TrendPoint {
  timestamp: string;
  info_count: number;
  warning_count: number;
  fatal_count?: number;
  requests?: number;
  failures?: number;
  error_count: number;
  total_count: number;
}

export interface Issue {
  id: string;
  service: string;
  level: string;
  environment: string;
  message: string;
  count: number;
  first_seen: string;
  last_seen: string;
  status: string;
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
  observed_behavior: string;
  root_cause: string;
  business_impact: string;
  recommendations: string[];
  evidence: IssueEvidence;
  timestamp: string;
}

export type NotificationKind = "degradation" | "recovery" | "regression";
export type Preferences = Record<NotificationKind, { in_app: boolean; email: boolean }>;
export interface Inbox {
  preferences: Preferences;
  email_available: boolean;
  items: { id: string; created_at: string; kind: NotificationKind; message: string }[];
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
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
}

export interface BurnSignal {
  state: "critical" | "warning" | "below_threshold" | "unknown";
  rates: Record<"5" | "30" | "60" | "360", number | null>;
}

export interface AnnualReport {
  year: number;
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
    title: string;
    service: string;
    status: string;
    occurrences: number;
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

export const api = {
  inbox: () => fetchApi<Inbox>("/notifications"),
  savePreferences: (body: Preferences) =>
    fetchApi<Preferences>("/notifications/preferences", { method: "PUT", body }),
  getIncidents: async (status: "active" | "resolved", offset: number): Promise<IncidentPage> => {
    if (isDemoMode) return { items: [], has_more: false, recovery_checks: 5 };
    return fetchApi<IncidentPage>("/incidents", { params: { status, offset } });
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
  ): Promise<PaginatedLogs> => {
    if (isDemoMode) return getDummyLogs(service, level);
    const services = registered ?? (await api.getLogServices());
    const serviceId = services.find((item) => item.slug === service)?.id;
    if (service && !serviceId) throw new Error("Unknown service");
    const result = await fetchApi<{
      items: EventRecord[];
      size: number;
      page: number;
      total: number;
      next: string | null;
      prev: string | null;
    }>("/events", {
      params: { service_id: serviceId, level: level && eventLevel(level) },
    });
    return {
      data: result.items.map((event) => toLog(event, services)),
      limit: result.size,
      offset: (result.page - 1) * result.size,
      total: result.total,
      next: result.next,
      prev: result.prev,
    };
  },

  getLog: async (id: string): Promise<Log> => {
    if (isDemoMode) return getDummyLog(id);
    const [event, services] = await Promise.all([
      fetchApi<EventRecord>(`/events/${id}`),
      api.getLogServices(),
    ]);
    return toLog(event, services);
  },

  deleteLog: (id: string): Promise<{ status: string }> => {
    if (isDemoMode) {
      return deleteDummyLog(id);
    }
    return fetchApi<{ status: string }>(`/events/${id}`, {
      method: "DELETE",
    });
  },

  getReliability: async (): Promise<Reliability | undefined> =>
    isDemoMode ? (await getDummyStats()).reliability : fetchApi<Reliability>("/events/reliability"),

  getStats: (): Promise<Stats> => {
    if (isDemoMode) {
      return getDummyStats();
    }
    return fetchApi<Stats>("/events/stats");
  },

  getTrends: (): Promise<TrendPoint[]> => {
    if (isDemoMode) {
      return getDummyTrends();
    }
    return fetchApi<TrendPoint[]>("/events/trends");
  },

  getIssues: (): Promise<Issue[]> => {
    if (isDemoMode) {
      return getDummyIssues();
    }
    return fetchApi<Issue[]>("/events/issues");
  },

  annualReport: (year: number, serviceId: string) =>
    fetchApi<AnnualReport>("/events/reports/annual", {
      params: { year, service_id: serviceId || undefined },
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
    status?: IssueStatus;
    id?: string;
    severity?: string;
    category?: string;
    endpoint?: string;
  }): Promise<AuditIssue[]> => {
    if (isDemoMode) {
      return getDummyAuditIssues(filters);
    }
    const params = new URLSearchParams();
    if (filters) {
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
    if (isDemoMode) {
      return exportDummyAuditPdf();
    }
    const response = await http.post<Blob>("/audit/export/pdf", payload, {
      responseType: "blob",
      headers: { Accept: "application/pdf" },
    });
    return response.data;
  },

  getAlerts: (): Promise<Alert[]> => {
    if (isDemoMode) {
      return getDummyAlerts();
    }
    return fetchApi<Alert[]>("/events/alerts");
  },

  getReports: (period: ReportPeriod = "30d", serviceId?: string): Promise<Report> => {
    if (isDemoMode) return getDummyReports(period, serviceId);
    return fetchApi<Report>("/events/reports", {
      params: { period, service_id: serviceId || undefined },
    });
  },

  searchIssues: (
    query: string,
    limit = 20,
  ): Promise<{ items: AuditIssue[]; query: string }> => {
    if (isDemoMode) {
      return Promise.resolve({ items: [], query });
    }
    return fetchApi<{ items: AuditIssue[]; query: string }>("/issues/search", {
      method: "POST",
      body: JSON.stringify({ query, limit }),
    });
  },

  subscribeToLogStream: (
    onMessage: (data: Record<string, unknown>) => void,
    onError?: (err: Event) => void,
  ): (() => void) => {
    if (isDemoMode || typeof EventSource === "undefined" || !API_BASE_URL) {
      return () => {};
    }
    const source = new EventSource(`${API_BASE_URL}/events/stream`);
    source.onmessage = (event) => {
      try {
        onMessage(JSON.parse(event.data));
      } catch {
        onMessage({ raw: event.data });
      }
    };
    if (onError) {
      source.onerror = onError;
    }
    return () => source.close();
  },

  listServices: (workspaceId: string) =>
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
  deleteService: (id: string) =>
    fetchApi<void>(`/services/${id}`, { method: "DELETE" }),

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
    body: Omit<WorkspaceUser, "id" | "created_at" | "is_active"> & {
      password: string;
      is_active?: boolean;
    },
  ) => fetchApi<WorkspaceUser>("/users", { method: "POST", body }),
  updateUser: (
    id: string,
    body: Partial<Omit<WorkspaceUser, "id" | "workspace_id" | "created_at">>,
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
  email: string;
  first_name: string;
  last_name: string;
  role: "owner" | "admin" | "member";
  is_active: boolean;
}
