import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPdfDocumentCache,
  createPdfTaskManager,
  getSafePdfViewport,
  PDF_RENDER_LIMITS,
  validatePdfPageCount,
} from "./pdf-runtime";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => vi.useRealTimers());

describe("PDF document lifetime", () => {
  it("keeps the loaded document alive when changing preview page or zoom", async () => {
    const document = { numPages: 3 };
    const destroy = vi.fn(async () => undefined);
    const load = vi.fn(async () => ({
      promise: Promise.resolve(document),
      destroy,
    }));
    const cache = createPdfDocumentCache(load);
    const file = new Blob(["pdf"]);
    expect(await cache.get(file)).toBe(document);
    expect(await cache.get(file)).toBe(document);
    expect(load).toHaveBeenCalledTimes(1);
    expect(destroy).not.toHaveBeenCalled();
    cache.clear();
    await Promise.resolve();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("destroys an old pending load without replacing a newer file's cache", async () => {
    const pending = deferred<{
      promise: Promise<{ id: string }>;
      destroy: () => Promise<void>;
    }>();
    const destroyOld = vi.fn(async () => undefined);
    const destroyNew = vi.fn(async () => undefined);
    const first = new Blob(["old"]);
    const second = new Blob(["new"]);
    const load = vi.fn((file: Blob) =>
      file === first
        ? pending.promise
        : Promise.resolve({
            promise: Promise.resolve({ id: "new" }),
            destroy: destroyNew,
          }),
    );
    const cache = createPdfDocumentCache(load);
    const oldResult = cache.get(first).catch((error: unknown) => error);
    expect(await cache.get(second)).toEqual({ id: "new" });
    pending.resolve({
      promise: Promise.resolve({ id: "old" }),
      destroy: destroyOld,
    });
    expect(await oldResult).toMatchObject({ name: "AbortError" });
    expect(await cache.get(second)).toEqual({ id: "new" });
    expect(destroyOld).toHaveBeenCalledTimes(1);
    expect(destroyNew).not.toHaveBeenCalled();
    cache.clear();
  });
});

describe("PDF task ownership", () => {
  it("prevents cancelled callbacks and finally blocks from changing a replacement task", async () => {
    const manager = createPdfTaskManager();
    const first = manager.start();
    const pending = first
      .wait(new Promise<void>(() => undefined))
      .catch((error: unknown) => error);
    const second = manager.start();
    expect(await pending).toMatchObject({ name: "AbortError" });
    expect(first.isCurrent()).toBe(false);
    first.finish();
    expect(second.isCurrent()).toBe(true);
    second.finish();
    expect(second.isCurrent()).toBe(false);
  });

  it("times out a stuck task, runs resource cleanup, and permits retry", async () => {
    vi.useFakeTimers();
    const manager = createPdfTaskManager();
    const task = manager.start(100);
    const cleanup = vi.fn();
    task.onCancel(cleanup);
    const result = task
      .wait(new Promise<void>(() => undefined))
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(101);
    expect(await result).toMatchObject({ name: "TimeoutError" });
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(task.isCurrent()).toBe(false);
    expect(manager.start().isCurrent()).toBe(true);
    manager.cancel();
  });
});

describe("PDF rendering budgets", () => {
  const page = (width: number, height: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: width * scale,
      height: height * scale,
    }),
  });
  it("downscales oversized PDF pages before allocating a canvas", () => {
    const viewport = getSafePdfViewport(page(100000, 100000), 1.5);
    expect(Math.ceil(viewport.width)).toBeLessThanOrEqual(
      PDF_RENDER_LIMITS.maxDimension,
    );
    expect(Math.ceil(viewport.height)).toBeLessThanOrEqual(
      PDF_RENDER_LIMITS.maxDimension,
    );
    expect(
      Math.ceil(viewport.width) * Math.ceil(viewport.height),
    ).toBeLessThanOrEqual(PDF_RENDER_LIMITS.maxPixels);
  });
  it("rejects non-finite page dimensions and excessive page counts", () => {
    expect(() => getSafePdfViewport(page(Infinity, 200), 1)).toThrow(
      /dimensions/,
    );
    expect(() => getSafePdfViewport(page(0, 200), 1)).toThrow(/dimensions/);
    expect(() => validatePdfPageCount(51, "export")).toThrow(/50 pages/);
    expect(() => validatePdfPageCount(1001, "document")).toThrow(/1000 pages/);
    expect(() => validatePdfPageCount(1, "export")).not.toThrow();
  });
});
