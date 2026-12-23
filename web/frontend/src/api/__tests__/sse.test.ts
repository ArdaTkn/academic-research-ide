import { describe, expect, it, vi } from "vitest";
import { subscribeToJob } from "@/api/sse";
import type { IngestionJob } from "@/types/contracts";

function makeSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe("subscribeToJob authenticated fetch SSE resilience", () => {
  it("streams status events over authenticated ReadableStream and resolves cleanly on terminal state", async () => {
    const job1: IngestionJob = {
      id: "job-1",
      paper_id: "p-1",
      file_path: "paper.pdf",
      status: "parsing_llm",
      progress_percent: 45,
      current_stage_message: "Parsing",
      error_detail: null,
      started_at: "2026-11-24T12:00:00Z",
      completed_at: null,
      created_at: "2026-11-24T12:00:00Z",
    };
    const job2: IngestionJob = {
      ...job1,
      status: "completed",
      progress_percent: 100,
      current_stage_message: "Done",
      completed_at: "2026-11-24T12:00:10Z",
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        makeSseStream([
          `event: status\ndata: ${JSON.stringify(job1)}\n\n`,
          `event: status\ndata: ${JSON.stringify(job2)}\n\n`,
        ]),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );

    const updates: IngestionJob[] = [];
    const completed: IngestionJob[] = [];

    const unsub = subscribeToJob("job-1", {
      onUpdate: (j) => updates.push(j),
      onComplete: (j) => completed.push(j),
      onError: () => {
        throw new Error("Unexpected error");
      },
    });

    await vi.waitFor(() => expect(completed).toHaveLength(1));
    expect(updates).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/jobs\/job-1\/stream$/),
      expect.objectContaining({ headers: expect.any(Headers) }),
    );

    unsub();
    fetchSpy.mockRestore();
  });

  it("falls back to HTTP job polling when SSE reconnects are exhausted", async () => {
    let streamAttempts = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/stream")) {
        streamAttempts += 1;
        return Promise.reject(new Error("stream disconnected"));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: "job-2",
            paper_id: "p-2",
            file_path: "paper2.pdf",
            status: "completed",
            progress_percent: 100,
            current_stage_message: "Done",
            error_detail: null,
            started_at: "2026-11-24T12:00:00Z",
            completed_at: "2026-11-24T12:00:05Z",
            created_at: "2026-11-24T12:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    const completed: IngestionJob[] = [];
    const unsub = subscribeToJob(
      "job-2",
      {
        onUpdate: () => {},
        onComplete: (j) => completed.push(j),
        onError: () => {},
      },
      { maxReconnects: 1, baseDelayMs: 10, pollIntervalMs: 40 },
    );

    await vi.waitFor(() => expect(completed).toHaveLength(1));
    expect(streamAttempts).toBe(2);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/jobs\/job-2$/),
      expect.objectContaining({ headers: expect.any(Headers) }),
    );

    unsub();
    fetchSpy.mockRestore();
  });
});
