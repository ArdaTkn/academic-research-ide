import { apiClient, buildAuthAndByokHeaders, resolveApiBaseUrl } from "@/api/client";
import { translate } from "@/i18n";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { IngestionJob } from "@/types/contracts";

export interface JobSubscriptionCallbacks {
  onUpdate: (job: IngestionJob) => void;
  onComplete: (job: IngestionJob) => void;
  onError: (err: Error) => void;
}

export interface JobSubscriptionOptions {
  maxReconnects?: number;
  baseDelayMs?: number;
  pollIntervalMs?: number;
}

const TERMINAL_STATUSES = new Set<IngestionJob["status"]>(["completed", "failed"]);

/**
 * Subscribe to authenticated FastAPI SSE `/jobs/{id}/stream` using fetch + ReadableStream
 * with exponential-backoff reconnection and HTTP polling fallback.
 */
export function subscribeToJob(
  jobId: string,
  callbacks: JobSubscriptionCallbacks,
  options: JobSubscriptionOptions = {},
): () => void {
  const maxReconnects = options.maxReconnects ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 400;
  const pollIntervalMs = options.pollIntervalMs ?? 1500;

  let closed = false;
  let reconnectCount = 0;
  let controller: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const cleanup = () => {
    closed = true;
    if (controller) {
      controller.abort();
      controller = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const handleJobPayload = (job: IngestionJob) => {
    if (closed) return;
    callbacks.onUpdate(job);
    if (TERMINAL_STATUSES.has(job.status)) {
      cleanup();
      callbacks.onComplete(job);
    }
  };

  const startPollingFallback = () => {
    if (closed || pollTimer) return;
    const pollOnce = async () => {
      if (closed) return;
      try {
        const job = await apiClient.getJob(jobId);
        handleJobPayload(job);
      } catch (err) {
        if (!closed) {
          cleanup();
          callbacks.onError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    };
    void pollOnce();
    pollTimer = setInterval(() => {
      void pollOnce();
    }, pollIntervalMs);
  };

  const connect = async () => {
    if (closed) return;
    controller = new AbortController();

    try {
      const baseUrl = await resolveApiBaseUrl();
      if (closed) return;

      const headers = await buildAuthAndByokHeaders({ Accept: "text/event-stream" });
      const res = await fetch(`${baseUrl}/jobs/${encodeURIComponent(jobId)}/stream`, {
        headers,
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";

        for (const block of blocks) {
          const dataLines: string[] = [];
          for (const line of block.split("\n")) {
            if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;
          try {
            const job = JSON.parse(dataLines.join("\n")) as IngestionJob;
            reconnectCount = 0;
            handleJobPayload(job);
            if (closed) return;
          } catch (err) {
            callbacks.onError(
              err instanceof Error
                ? err
                : new Error(translate(useWorkspaceStore.getState().locale, "err.sseParseFailed")),
            );
          }
        }
      }

      if (!closed) {
        startPollingFallback();
      }
    } catch {
      if (closed) return;
      if (reconnectCount < maxReconnects) {
        const delay = baseDelayMs * Math.pow(2, reconnectCount);
        reconnectCount += 1;
        reconnectTimer = setTimeout(() => {
          void connect();
        }, delay);
      } else {
        startPollingFallback();
      }
    }
  };

  void connect();
  return cleanup;
}
