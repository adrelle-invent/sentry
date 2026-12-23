import { useEffect, useRef, useState } from "react";
import { api, type Inbox } from "./api";
import { ApiError, http } from "./http";

export function useInbox() {
  const [inbox, setInbox] = useState<Inbox>();
  const [signedOut, setSignedOut] = useState(false);
  const [failed, setFailed] = useState(false);
  const refreshInbox = useRef<() => void>(() => {});

  const [readError, setReadError] = useState(false);
  const [saving, setSaving] = useState(false);

  async function markRead(id?: string) {
    setSaving(true);
    try {
      await api.readNotifications(id);
      setReadError(false);
      refreshInbox.current();
    } catch {
      setReadError(true);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    let stopped = false;
    let pending = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      clearTimeout(timer);
      if (document.hidden || stopped) return;
      if (pending) {
        queued = true;
        return;
      }
      queued = false;
      pending = true;
      try {
        const data = await api.inbox();
        if (stopped) return;
        setInbox(data);
        setFailed(false);
      } catch (error) {
        if (stopped) return;
        if (error instanceof ApiError && error.status === 401) {
          setSignedOut(true);
          return;
        }
        setFailed(true);
      } finally {
        pending = false;
      }
      if (!stopped) timer = setTimeout(refresh, queued ? 200 : 30000);
    }
    refreshInbox.current = refresh;
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let reconnect: ReturnType<typeof setTimeout>;
    let update: ReturnType<typeof setTimeout> | undefined;
    async function listen() {
      try {
        const { data } = await http.get<ReadableStream<Uint8Array>>("/notifications/stream", {
          adapter: "fetch", responseType: "stream", timeout: 0, signal,
        });
        const reader = data.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          const frames = (buffer + decoder.decode(value, { stream: true })).split("\n\n");
          buffer = frames.pop() ?? "";
          if (!update && frames.includes("data: changed")) {
            update = setTimeout(() => {
              update = undefined;
              refreshInbox.current();
            }, 250);
          }
        }
      } catch {
        // Periodic refresh keeps the inbox usable during stream outages.
      }
      if (!signal.aborted) reconnect = setTimeout(listen, 5000);
    }
    void listen();
    return () => {
      controller.abort();
      clearTimeout(reconnect);
      clearTimeout(update);
    };
  }, []);

  return { markRead, saving, readError, inbox, setInbox, failed, signedOut, retry: () => refreshInbox.current() };
}

export type InboxState = ReturnType<typeof useInbox>;
