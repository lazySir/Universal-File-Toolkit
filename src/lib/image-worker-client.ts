import type { ImageOptions } from "./image";

export function runImageWorker(
  source: File,
  options: ImageOptions,
  signal: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(
        new URL("../workers/image.worker.ts", import.meta.url),
        { type: "module" },
      );
    } catch {
      reject(new Error("worker-unavailable"));
      return;
    }
    let settled = false;
    const finish = (error?: Error, result?: Blob) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      if (error) reject(error);
      else if (result) resolve(result);
    };
    const abort = () => finish(new DOMException("Cancelled", "AbortError"));
    const timeout = setTimeout(
      () =>
        finish(new Error("Image processing timed out. Try a smaller image.")),
      120_000,
    );
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (
      event: MessageEvent<{
        buffer?: ArrayBuffer;
        type?: string;
        error?: string;
      }>,
    ) => {
      const data = event.data;
      if (data.error) finish(new Error(data.error));
      else if (
        data.buffer instanceof ArrayBuffer &&
        data.type === options.format
      )
        finish(undefined, new Blob([data.buffer], { type: data.type }));
      else finish(new Error("Image worker returned an invalid result."));
    };
    worker.onerror = () => finish(new Error("Background processing failed."));
    worker.onmessageerror = () =>
      finish(new Error("Image worker returned an invalid result."));
    try {
      worker.postMessage({ file: source, options });
    } catch {
      finish(new Error("Background processing failed."));
    }
  });
}
