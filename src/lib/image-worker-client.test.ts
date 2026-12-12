import { afterEach, describe, expect, it, vi } from "vitest";
import { runImageWorker } from "./image-worker-client";
import type { ImageOptions } from "./image";

const options: ImageOptions = {
  format: "image/png",
  quality: 0.8,
  width: 0,
  height: 0,
  keepRatio: true,
  rotation: 0,
  cropPercent: 0,
  watermark: "",
};
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() {
    workers.push(this);
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  workers.length = 0;
});

describe("image worker lifecycle", () => {
  it("terminates the worker and removes its timeout after cancellation", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
    const controller = new AbortController();
    const result = runImageWorker(
      new File(["image"], "image.png"),
      options,
      controller.signal,
    );
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(workers[0].onmessage).toBeNull();
  });

  it("cleans up timeout and successful jobs", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
    const result = runImageWorker(
      new File(["image"], "image.png"),
      options,
      new AbortController().signal,
    );
    workers[0].onmessage?.({
      data: { buffer: new Uint8Array([1, 2]).buffer, type: "image/png" },
    } as MessageEvent);
    expect((await result).size).toBe(2);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("terminates timed out jobs and rejects them", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
    const result = runImageWorker(
      new File(["image"], "image.png"),
      options,
      new AbortController().signal,
    );
    const rejection = expect(result).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(120_000);
    await rejection;
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
