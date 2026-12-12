import { afterEach, describe, expect, it, vi } from "vitest";
import { startSpreadsheetTask } from "./spreadsheet-task";

class FakeWorker extends EventTarget {
  terminate = vi.fn();
  postMessage = vi.fn();
}
const message = { id: 1, action: "excel-json", name: "a.xlsx", data: "a,b" };
afterEach(() => vi.useRealTimers());

describe("spreadsheet worker lifecycle", () => {
  it("terminates its worker after receiving a matching response", async () => {
    const worker = new FakeWorker();
    const task = startSpreadsheetTask(worker as unknown as Worker, message);
    worker.dispatchEvent(
      new MessageEvent("message", { data: { id: 9, ok: true } }),
    );
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.dispatchEvent(
      new MessageEvent("message", { data: { id: 1, ok: true } }),
    );
    await expect(task.promise).resolves.toMatchObject({ id: 1, ok: true });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("settles and terminates a cancelled task once", async () => {
    const worker = new FakeWorker();
    const task = startSpreadsheetTask(worker as unknown as Worker, message);
    const failure = expect(task.promise).rejects.toMatchObject({
      name: "AbortError",
    });
    task.cancel();
    task.cancel();
    await failure;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("times out an unresponsive worker and clears timers after failure", async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const task = startSpreadsheetTask(
      worker as unknown as Worker,
      message,
      100,
    );
    const failure = expect(task.promise).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(100);
    await failure;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up when worker startup throws", async () => {
    const worker = new FakeWorker();
    worker.postMessage.mockImplementation(() => {
      throw new Error("cannot clone");
    });
    const task = startSpreadsheetTask(worker as unknown as Worker, message);
    await expect(task.promise).rejects.toThrow("cannot clone");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
