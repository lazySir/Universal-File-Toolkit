export const PDF_TASK_TIMEOUT_MS = 120_000;
export const PDF_RENDER_LIMITS = {
  maxDimension: 4096,
  maxPixels: 8_000_000,
  maxDocumentPages: 1000,
  maxExportPages: 50,
  maxTotalExportPixels: 100_000_000,
  maxExportBytes: 200 * 1024 * 1024,
} as const;

export function pdfAbortError(): DOMException {
  return new DOMException("The PDF task was cancelled.", "AbortError");
}

export function isPdfCancellation(error: unknown): boolean {
  return (
    error instanceof Error &&
    ["AbortError", "AbortException", "RenderingCancelledException"].includes(
      error.name,
    )
  );
}

export function validatePdfPageCount(
  count: number,
  purpose: "document" | "export",
) {
  const maximum =
    purpose === "export"
      ? PDF_RENDER_LIMITS.maxExportPages
      : PDF_RENDER_LIMITS.maxDocumentPages;
  if (!Number.isInteger(count) || count < 1 || count > maximum) {
    throw new Error(
      "This PDF task supports between 1 and " +
        maximum +
        " pages. Use a smaller document.",
    );
  }
}

/** Fit a PDF viewport before allocating a potentially very large canvas. */
export function getSafePdfViewport<T extends { width: number; height: number }>(
  page: { getViewport: (options: { scale: number }) => T },
  requestedScale: number,
): T {
  const viewport = page.getViewport({ scale: requestedScale });
  if (
    ![viewport.width, viewport.height, requestedScale].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  ) {
    throw new Error("This PDF page has invalid dimensions.");
  }
  const factor = Math.min(
    1,
    (PDF_RENDER_LIMITS.maxDimension - 1) / viewport.width,
    (PDF_RENDER_LIMITS.maxDimension - 1) / viewport.height,
    Math.sqrt(
      (PDF_RENDER_LIMITS.maxPixels - 2 * PDF_RENDER_LIMITS.maxDimension) /
        (viewport.width * viewport.height),
    ),
  );
  const fitted =
    factor < 1
      ? page.getViewport({ scale: requestedScale * factor })
      : viewport;
  if (
    !Number.isFinite(fitted.width) ||
    !Number.isFinite(fitted.height) ||
    fitted.width <= 0 ||
    fitted.height <= 0
  ) {
    throw new Error("This PDF page has invalid dimensions.");
  }
  if (
    Math.ceil(fitted.width) > PDF_RENDER_LIMITS.maxDimension ||
    Math.ceil(fitted.height) > PDF_RENDER_LIMITS.maxDimension ||
    Math.ceil(fitted.width) * Math.ceil(fitted.height) >
      PDF_RENDER_LIMITS.maxPixels
  ) {
    throw new Error("This PDF page exceeds the rendering dimensions limit.");
  }
  return fitted;
}

export interface PdfTask {
  signal: AbortSignal;
  isCurrent: () => boolean;
  ownsState: () => boolean;
  assertCurrent: () => void;
  wait: <T>(promise: Promise<T>) => Promise<T>;
  onCancel: (cleanup: () => void) => () => void;
  finish: () => void;
}

/** Every UI mutation is guarded by the task that owns it. */
export function createPdfTaskManager() {
  let active: PdfTask | null = null;
  let abortActive: (() => void) | null = null;
  const cancel = () => abortActive?.();
  const start = (timeoutMs = PDF_TASK_TIMEOUT_MS): PdfTask => {
    cancel();
    const controller = new AbortController();
    const cleanups = new Set<() => void>();
    let timer: ReturnType<typeof setTimeout>;
    const abort = (reason = pdfAbortError()) => {
      if (controller.signal.aborted) return;
      controller.abort(reason);
      clearTimeout(timer);
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch {
          /* Remaining resources still need cleanup. */
        }
      }
      cleanups.clear();
    };
    const task: PdfTask = {
      signal: controller.signal,
      isCurrent: () => active === task && !controller.signal.aborted,
      ownsState: () => active === task,
      assertCurrent: () => {
        if (!task.isCurrent())
          throw controller.signal.reason ?? pdfAbortError();
      },
      wait: <T>(promise: Promise<T>) =>
        new Promise<T>((resolve, reject) => {
          const signal = controller.signal;
          const stop = () => reject(signal.reason ?? pdfAbortError());
          if (signal.aborted) {
            promise.catch(() => undefined);
            stop();
            return;
          }
          signal.addEventListener("abort", stop, { once: true });
          promise
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", stop));
        }),
      onCancel: (cleanup) => {
        if (controller.signal.aborted) cleanup();
        else cleanups.add(cleanup);
        return () => cleanups.delete(cleanup);
      },
      finish: () => {
        clearTimeout(timer);
        cleanups.clear();
        if (active === task) {
          active = null;
          abortActive = null;
        }
      },
    };
    active = task;
    abortActive = () => abort();
    timer = setTimeout(
      () =>
        abort(
          new DOMException(
            "PDF processing timed out. Try a smaller file or fewer pages.",
            "TimeoutError",
          ),
        ),
      timeoutMs,
    );
    return task;
  };
  return { start, cancel };
}

interface PdfLoadingTask<T> {
  promise: Promise<T>;
  destroy: () => Promise<void>;
}

/** A document stays alive across page renders; file replacement owns destruction. */
export function createPdfDocumentCache<T, TFile extends Blob>(
  load: (file: TFile) => Promise<PdfLoadingTask<T>>,
) {
  interface Entry {
    file: TFile;
    cancelled: boolean;
    loading?: PdfLoadingTask<T>;
    destroyed: boolean;
    promise: Promise<T>;
  }
  let current: Entry | null = null;
  const destroy = (entry: Entry) => {
    if (!entry.loading || entry.destroyed) return;
    entry.destroyed = true;
    void entry.loading.destroy().catch(() => undefined);
  };
  const clear = () => {
    if (!current) return;
    current.cancelled = true;
    destroy(current);
    current = null;
  };
  const get = (file: TFile): Promise<T> => {
    if (current?.file === file) return current.promise;
    clear();
    const entry: Entry = {
      file,
      cancelled: false,
      destroyed: false,
      promise: Promise.resolve(null as T),
    };
    current = entry;
    entry.promise = load(file)
      .then(async (loading) => {
        entry.loading = loading;
        if (entry.cancelled) {
          loading.promise.catch(() => undefined);
          destroy(entry);
          throw pdfAbortError();
        }
        const document = await loading.promise;
        if (entry.cancelled) {
          destroy(entry);
          throw pdfAbortError();
        }
        return document;
      })
      .catch((error: unknown) => {
        if (current === entry) clear();
        throw error;
      });
    return entry.promise;
  };
  return { get, clear };
}
