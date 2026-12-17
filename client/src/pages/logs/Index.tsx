import PageHeader from "@/components/PageHeader";
import { Dialog } from "radix-ui";
import { canManage, useSession } from "@/lib/session";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, isDemoMode } from "@/lib/api";
import type { Log } from "@/lib/api";
import { Info, RefreshCw, Search, Trash2, X } from "lucide-react";

export default function LogsExplorer() {
  const user = useSession();
  const [logs, setLogs] = useState<Log[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedLog, setSelectedLog] = useState<Log | null>(null);

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const request = useRef(0);
  const opener = useRef<HTMLElement | null>(null);

  function close() {
    if (deleting) return;
    setSelectedLog(null);
    setConfirming(false);
    setDeleteError(false);
  }

  // Trace logs (logs with same trace_id)
  const traceLogs = selectedLog?.trace_id
    ? logs.filter(
        (log) =>
          log.trace_id === selectedLog.trace_id && log.id !== selectedLog.id,
      )
    : [];

  // Filtering states
  const [serviceFilter, setServiceFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  // Extract unique services from logs for filters
  const [availableServices, setAvailableServices] = useState<string[]>([]);

  const loadLogs = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    setFailed(false);
    try {
      const registered = isDemoMode ? [] : await api.getLogServices();
      const response = await api.getLogs(
        serviceFilter || undefined,
        levelFilter || undefined,
        registered,
        page,
      );
      if (request.current !== current) return;
      setTotal(response.total);
      setHasNext(Boolean(response.next));
      const data = response.data;
      setLogs(data);

      // Collect unique services for filter list
      const svcs = new Set(registered.map((item) => item.slug));
      data.forEach((l) => {
        if (l.service) svcs.add(l.service);
      });
      setAvailableServices(Array.from(svcs));
    } catch {
      if (request.current === current) setFailed(true);
    } finally {
      if (request.current === current) setLoading(false);
    }
  }, [serviceFilter, levelFilter, page]);

  useEffect(() => {
    const timer = window.setTimeout(loadLogs, 0);
    return () => {
      window.clearTimeout(timer);
      request.current += 1;
    };
  }, [loadLogs]);

  const handleDelete = async (id: string) => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setDeleting(true);
    try {
      await api.deleteLog(id);
      setSelectedLog(null);
      setConfirming(false);
      setDeleteError(false);
      if (logs.length === 1 && page > 1) setPage(page - 1);
      else await loadLogs();
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  };

  // Filter logs locally based on search query
  const filteredLogs = logs.filter((log) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const msg = log.log_message?.toLowerCase() || "";
    const trace = log.trace_id?.toLowerCase() || "";
    const service = log.service?.toLowerCase() || "";
    return msg.includes(q) || trace.includes(q) || service.includes(q);
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Event explorer"
        description="Inspect application events and trace IDs across services."
      >
        <button
          onClick={loadLogs}
          disabled={loading}
          className="button button-outline"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />{" "}
          Refresh
        </button>
      </PageHeader>
      <div className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
        <div className="form-group">
          <label htmlFor="event-search" className="form-label">
            Search this page
          </label>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Message or trace ID…"
              id="event-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="form-input pl-8"
            />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="event-service" className="form-label">
            Service
          </label>
          <select
            id="event-service"
            value={serviceFilter}
            onChange={(e) => {
              setPage(1);
              setServiceFilter(e.target.value);
            }}
            className="form-select"
          >
            <option value="">All Services</option>
            {availableServices.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label htmlFor="event-severity" className="form-label">
            Severity
          </label>
          <select
            id="event-severity"
            value={levelFilter}
            onChange={(e) => {
              setPage(1);
              setLevelFilter(e.target.value);
            }}
            className="form-select"
          >
            <option value="">All Levels</option>
            <option value="INFO">INFO</option>
            <option value="WARNING">WARNING</option>
            <option value="ERROR">ERROR</option>
            <option value="CRITICAL">CRITICAL</option>
          </select>
        </div>
      </div>
      <section className="card">
        <div className="card-content p-0 overflow-y-auto max-h-[70vh]">
          {loading ? (
            <div
              role="status"
              className="flex justify-center items-center gap-2 py-20"
            >
              Loading events…
              <RefreshCw className="h-8 w-8 animate-spin" />
            </div>
          ) : failed ? (
            <p role="alert" className="p-6">
              Couldn’t load events. Refresh to try again.
            </p>
          ) : filteredLogs.length > 0 ? (
            <div className="table-container border-0 rounded-none">
              <table className="table table-hover table-striped max-md:block max-md:min-w-0">
                <thead className="max-md:sr-only">
                  <tr>
                    <th className="w-[10%]">Level</th>
                    <th className="w-[20%]">Timestamp</th>
                    <th className="w-[15%]">Service</th>
                    <th className="w-[45%]">Message</th>
                    <th className="w-[10%]">Trace ID</th>
                  </tr>
                </thead>
                <tbody className="max-md:block">
                  {filteredLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="cursor-pointer max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)] max-md:p-4 max-md:gap-2 max-md:[&>td]:p-0 max-md:[&>td]:border-0"
                      onClick={(e) => {
                        opener.current =
                          e.currentTarget.querySelector("button");
                        setSelectedLog(log);
                      }}
                    >
                      <td>
                        <span
                          className={`badge ${
                            log.level === "ERROR" || log.level === "CRITICAL"
                              ? "badge-danger"
                              : log.level === "WARNING"
                                ? "badge-warning"
                                : log.level === "INFO"
                                  ? "badge-info"
                                  : ""
                          }`}
                        >
                          {log.level}
                        </span>
                      </td>
                      <td className="text-xs font-mono text-muted-foreground whitespace-nowrap max-md:col-span-2 max-md:order-last">
                        {new Date(
                          log.occurred_at ?? log.created_at,
                        ).toLocaleString()}
                      </td>
                      <td className="font-semibold text-sm truncate">
                        {log.service}
                      </td>
                      <td className="font-mono text-xs truncate max-md:col-span-2 md:max-w-[300px]">
                        <button className="block truncate w-full text-left hover:underline">
                          {log.log_message || "Inspect event"}
                        </button>
                      </td>
                      <td className="font-mono text-xs text-muted-foreground whitespace-nowrap max-md:hidden">
                        {log.trace_id || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-center py-20 text-muted-foreground text-sm flex flex-col items-center gap-2">
              <Info className="h-10 w-10 text-muted-foreground/50" />
              <span>No matching events on this page.</span>
            </div>
          )}
        </div>
        {!loading && !failed && (
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t p-4">
            <span role="status" className="text-sm text-neutral-foreground">
              Page {page} · {filteredLogs.length} shown · {total} total
            </span>
            <div className="flex gap-2">
              <button
                className="button button-outline button-sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <button
                className="button button-outline button-sm"
                disabled={!hasNext}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </footer>
        )}
      </section>
      {selectedLog && (
        <Dialog.Root open onOpenChange={close}>
          <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay p-3">
              <Dialog.Content
                className="dialog md:max-w-2xl overflow-y-auto max-h-[85dvh] p-5 [overflow-wrap:anywhere]"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  opener.current?.focus();
                }}
              >
                <div className="dialog-header flex-row justify-between items-start">
                  <div>
                    <Dialog.Title className="dialog-title text-base flex items-center gap-2">
                      <span>Event details</span>
                      <span
                        className={`badge ${
                          selectedLog.level === "ERROR" ||
                          selectedLog.level === "CRITICAL"
                            ? "badge-danger"
                            : selectedLog.level === "WARNING"
                              ? "badge-warning"
                              : "badge-info"
                        }`}
                      >
                        {selectedLog.level}
                      </span>
                    </Dialog.Title>
                    <Dialog.Description className="dialog-description mt-1">
                      ID {selectedLog.id}
                    </Dialog.Description>
                  </div>
                  <button
                    onClick={close}
                    disabled={deleting}
                    aria-label="Close event details"
                    className="button button-outline p-1 rounded-full border-none hover:bg-muted"
                    type="button"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex flex-col gap-4 mt-2">
                  {/* Event Info */}
                  <div className="grid grid-cols-2 gap-4 p-3 bg-muted/30 border rounded-lg">
                    <div>
                      <span className="text-xs text-muted-foreground block">
                        Service
                      </span>
                      <span className="font-semibold text-sm">
                        {selectedLog.service}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block">
                        Environment
                      </span>
                      <span className="font-semibold text-sm">
                        {selectedLog.environment}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block">
                        Persisted
                      </span>
                      <span className="font-mono text-xs">
                        {new Date(selectedLog.created_at).toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block">
                        Trace ID
                      </span>
                      <span className="font-mono text-xs">
                        {selectedLog.trace_id || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block">
                        Occurred
                      </span>
                      <span className="font-mono text-xs">
                        {new Date(
                          selectedLog.occurred_at ?? selectedLog.created_at,
                        ).toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground block">
                        Span ID
                      </span>
                      <span className="font-mono text-xs break-all">
                        {selectedLog.span_id ?? "—"}
                      </span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-xs text-muted-foreground block">
                        Event type
                      </span>
                      <span className="font-mono text-xs">
                        {selectedLog.event_type ?? "log"}
                      </span>
                    </div>
                  </div>

                  {/* Message */}
                  <div>
                    <span className="text-xs font-semibold text-muted-foreground uppercase block mb-1">
                      Message
                    </span>
                    <div className="p-3 bg-muted rounded border font-mono text-xs whitespace-pre-wrap break-all">
                      {selectedLog.log_message}
                    </div>
                  </div>

                  {/* Metadata */}
                  {selectedLog.metadata && (
                    <div>
                      <span className="text-xs font-semibold text-muted-foreground uppercase block mb-1">
                        Structured Metadata
                      </span>
                      <pre className="p-3 bg-card rounded border font-mono text-xs overflow-x-auto">
                        {JSON.stringify(selectedLog.metadata, null, 2)}
                      </pre>
                    </div>
                  )}

                  {/* Related events on this page */}
                  {selectedLog.trace_id && (
                    <div>
                      <span className="text-xs font-semibold text-muted-foreground uppercase block mb-2">
                        Related events on this page
                      </span>
                      <div className="flex flex-col gap-2 pl-2 border-l-2 ml-1">
                        {traceLogs.length > 0 ? (
                          [selectedLog, ...traceLogs]
                            .sort(
                              (a, b) =>
                                new Date(
                                  a.occurred_at ?? a.created_at,
                                ).getTime() -
                                new Date(
                                  b.occurred_at ?? b.created_at,
                                ).getTime(),
                            )
                            .map((tLog) => (
                              <div key={tLog.id} className="relative py-1">
                                <div className="absolute -left-[14px] top-2.5 h-2 w-2 rounded-full" />
                                <div className="pl-4">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`text-[10px] font-semibold badge px-1.5 py-0.25 ${
                                        tLog.level === "ERROR"
                                          ? "badge-danger"
                                          : tLog.level === "WARNING"
                                            ? "badge-warning"
                                            : "badge-info"
                                      }`}
                                    >
                                      {tLog.level}
                                    </span>
                                    <span className="text-xs font-bold">
                                      {tLog.service}
                                    </span>
                                    <span className="text-[10px] text-muted-foreground font-mono">
                                      {new Date(
                                        tLog.occurred_at ?? tLog.created_at,
                                      ).toLocaleTimeString()}
                                    </span>
                                  </div>
                                  <p className="text-xs text-muted-foreground font-mono mt-0.5 truncate">
                                    {tLog.log_message}
                                  </p>
                                </div>
                              </div>
                            ))
                        ) : (
                          <p className="text-xs text-muted-foreground italic pl-3">
                            No other logs found sharing trace ID "
                            {selectedLog.trace_id}".
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {confirming && (
                  <p role="status" className="my-3 text-sm">
                    Delete this event permanently? This cannot be undone.
                  </p>
                )}
                {deleteError && (
                  <p role="alert">
                    Couldn’t delete this event. Please try again.
                  </p>
                )}
                <div className="dialog-footer">
                  <button
                    onClick={close}
                    disabled={deleting}
                    className="button button-outline cursor-pointer"
                    type="button"
                  >
                    Close
                  </button>
                  {(isDemoMode || canManage(user)) && (
                    <button
                      disabled={deleting}
                      onClick={() => handleDelete(selectedLog.id)}
                      className="button bg-rose-500 hover:bg-rose-600 border-none text-white cursor-pointer flex items-center gap-1"
                      type="button"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>
                        {deleting
                          ? "Deleting…"
                          : confirming
                            ? "Confirm deletion"
                            : "Delete event"}
                      </span>
                    </button>
                  )}
                </div>
              </Dialog.Content>
            </Dialog.Overlay>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
