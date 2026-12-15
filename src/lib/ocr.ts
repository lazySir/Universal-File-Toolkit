import { isPdfCancellation, pdfAbortError } from "./pdf-runtime";
import type { PdfTask } from "./pdf-runtime";

export type OcrLanguage = "eng" | "chi_sim+eng";
export interface OcrBox {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}
export interface OcrRectangle {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface OcrPage {
  text: string;
  confidence: number;
  lines: (OcrBox & { words?: OcrBox[] })[];
  /** The page reading is valid, but the optional grid evidence was unusable. */
  invalidWordLayout?: boolean;
}

export class OcrError extends Error {
  constructor(
    public readonly code:
      | "ocr-unavailable"
      | "ocr-failed"
      | "ocr-result-limit"
      | "ocr-invalid-result",
    message: string,
  ) {
    super(message);
    this.name = "OcrError";
  }
}

export const MAX_OCR_LINES = 10_000;
export const MAX_OCR_CHARACTERS = 500_000;
const STATUSES = new Set([
  "loading tesseract core",
  "initializing tesseract",
  "loading language traineddata",
  "initializing api",
  "recognizing text",
  "initialized api",
  "initialized tesseract",
  "loaded language traineddata",
  "loaded tesseract core",
]);

function invalidResult(): never {
  throw new OcrError(
    "ocr-invalid-result",
    "The OCR engine returned invalid page layout data. Try another page or resolution.",
  );
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalidResult();
  return value as Record<string, unknown>;
}
function confidence(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 100
  )
    invalidResult();
  return value;
}
function text(value: unknown): string {
  if (typeof value !== "string") invalidResult();
  if (value.length > MAX_OCR_CHARACTERS)
    throw new OcrError(
      "ocr-result-limit",
      "This page contains too much OCR text. Try a smaller page area.",
    );
  return value;
}
function parseBox(raw: unknown): OcrBox {
  const item = record(raw);
  const box = record(item.bbox);
  const coordinates = [box.x0, box.y0, box.x1, box.y1];
  if (
    !coordinates.every(
      (coordinate) =>
        typeof coordinate === "number" &&
        Number.isFinite(coordinate) &&
        coordinate >= 0 &&
        coordinate <= 10_000_000,
    )
  )
    invalidResult();
  const [x0, y0, x1, y1] = coordinates as number[];
  if (x1 <= x0 || y1 <= y0) invalidResult();
  return {
    text: text(item.text),
    confidence: confidence(item.confidence),
    bbox: { x0, y0, x1, y1 },
  };
}

function parsePage(value: unknown, includeWords: boolean): OcrPage {
  const page = record(value);
  const result: OcrPage = {
    text: text(page.text),
    confidence: confidence(page.confidence),
    lines: [],
  };
  let characters = 0;
  let words = 0,
    wordCharacters = 0;
  const blocks = page.blocks;
  if (blocks === null || blocks === undefined) {
    if (result.text.trim()) invalidResult();
    return result;
  }
  if (!Array.isArray(blocks)) invalidResult();
  for (const block of blocks) {
    const paragraphs = record(block).paragraphs;
    if (!Array.isArray(paragraphs)) invalidResult();
    for (const paragraph of paragraphs) {
      const lines = record(paragraph).lines;
      if (!Array.isArray(lines)) invalidResult();
      for (const raw of lines) {
        if (result.lines.length >= MAX_OCR_LINES)
          throw new OcrError(
            "ocr-result-limit",
            "This page contains too many OCR lines. Try a smaller page area.",
          );
        const line: OcrPage["lines"][number] = parseBox(raw);
        characters += line.text.length;
        if (characters > MAX_OCR_CHARACTERS)
          throw new OcrError(
            "ocr-result-limit",
            "This page contains too much OCR text. Try a smaller page area.",
          );
        if (includeWords && raw.words != null) {
          if (!Array.isArray(raw.words)) invalidResult();
          words += raw.words.length;
          if (words > MAX_OCR_LINES)
            throw new OcrError(
              "ocr-result-limit",
              "This table contains too many OCR words.",
            );
          line.words = raw.words.map((value: unknown) => {
            const word = parseBox(value);
            wordCharacters += word.text.length;
            if (wordCharacters > MAX_OCR_CHARACTERS)
              throw new OcrError(
                "ocr-result-limit",
                "This table contains too much OCR text.",
              );
            return word;
          });
        }
        result.lines.push(line);
      }
    }
  }
  if (result.text.trim() && !result.lines.some((line) => line.text.trim()))
    invalidResult();
  return result;
}

function resourcePaths() {
  if (typeof location === "undefined")
    throw new OcrError(
      "ocr-unavailable",
      "Local OCR is available in a browser.",
    );
  const base = new URL(import.meta.env.BASE_URL + "ocr/", location.href);
  if (base.origin !== location.origin)
    throw new OcrError(
      "ocr-unavailable",
      "OCR resources must be served from this application's own origin.",
    );
  return {
    workerPath: new URL("worker.min.js", base).href,
    corePath: new URL("core/", base).href,
    langPath: new URL("lang/", base).href,
  };
}

/**
 * Minimal adapter for the worker protocol in the pinned tesseract.js 7.0.0
 * src/createWorker.js and src/worker/browser/loadImage.js. Owning the native
 * worker from construction permits termination during core/language loading;
 * the public createWorker promise exposes that handle only after initialization.
 * Protocol and OEM/PSM constants must be rechecked when upgrading Tesseract.
 */
export function createOcrSession(
  task: PdfTask,
  language: OcrLanguage,
  onProgress?: (progress: number, status: string) => void,
) {
  let worker: Worker | undefined;
  let initialization: Promise<void> | undefined;
  let initialized = false;
  let disposed = false;
  let unregister: (() => void) | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let sequence = 0;
  const id =
    "local-ocr-" +
    (crypto.randomUUID?.() ?? String(Date.now()) + Math.random());
  const stop = new AbortController();
  const pending = new Map<
    string,
    {
      action: string;
      resolve: (value: unknown) => void;
      reject: (error: unknown) => void;
    }
  >();
  const assertActive = () => {
    task.assertCurrent();
    if (disposed || stop.signal.aborted)
      throw stop.signal.reason ?? pdfAbortError();
  };
  const wait = <T>(promise: Promise<T>): Promise<T> => {
    const pending = task.wait(promise);
    return new Promise<T>((resolve, reject) => {
      const aborted = () => reject(stop.signal.reason ?? pdfAbortError());
      if (stop.signal.aborted) {
        pending.catch(() => undefined);
        aborted();
        return;
      }
      stop.signal.addEventListener("abort", aborted, { once: true });
      pending.then(
        (value) => {
          stop.signal.removeEventListener("abort", aborted);
          resolve(value);
        },
        (error: unknown) => {
          stop.signal.removeEventListener("abort", aborted);
          reject(error);
        },
      );
    });
  };
  const dispose = (): Promise<void> => {
    if (!disposed) {
      disposed = true;
      unregister?.();
      if (!stop.signal.aborted) stop.abort(pdfAbortError());
      for (const job of pending.values()) job.reject(stop.signal.reason);
      pending.clear();
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
        worker = undefined;
      }
    }
    return Promise.resolve();
  };
  const report = (progress: unknown, status: unknown) => {
    if (!task.isCurrent() || disposed) return;
    const safeProgress =
      typeof progress === "number" && Number.isFinite(progress)
        ? Math.max(0, Math.min(1, progress))
        : 0;
    const safeStatus =
      typeof status === "string" && STATUSES.has(status)
        ? status
        : "processing OCR";
    try {
      onProgress?.(safeProgress, safeStatus);
    } catch {
      /* A view callback must not interrupt the engine event handler. */
    }
  };
  const failure = () => {
    const error = new OcrError(
      "ocr-failed",
      "The local OCR engine stopped unexpectedly. Check its local resources or try another file.",
    );
    if (!stop.signal.aborted) stop.abort(error);
    void dispose();
  };
  const send = (
    action: string,
    payload: unknown,
    transfer: Transferable[] = [],
  ): Promise<unknown> => {
    assertActive();
    if (!worker)
      throw new OcrError(
        "ocr-unavailable",
        "Local OCR could not start in this browser.",
      );
    const target = worker;
    const jobId = id + "-" + ++sequence;
    return wait(
      new Promise((resolve, reject) => {
        pending.set(jobId, { action, resolve, reject });
        try {
          target.postMessage(
            { workerId: id, jobId, action, payload },
            transfer,
          );
        } catch {
          pending.delete(jobId);
          reject(
            new OcrError(
              "ocr-failed",
              "The page image could not be sent to the local OCR engine.",
            ),
          );
        }
      }),
    );
  };
  const initialize = (): Promise<void> => {
    if (!initialization) {
      initialization = (async () => {
        assertActive();
        if (language !== "eng" && language !== "chi_sim+eng")
          throw new OcrError(
            "ocr-unavailable",
            "Choose English or Simplified Chinese with English for OCR.",
          );
        const paths = resourcePaths();
        report(0, "initializing tesseract");
        if (typeof Worker === "undefined")
          throw new OcrError(
            "ocr-unavailable",
            "Local OCR requires browser worker support.",
          );
        worker = new Worker(paths.workerPath);
        worker.onmessage = (event: MessageEvent<unknown>) => {
          if (disposed || !event.data || typeof event.data !== "object") return;
          const packet = event.data as {
            workerId?: unknown;
            jobId?: unknown;
            action?: unknown;
            status?: unknown;
            data?: unknown;
          };
          if (packet.workerId !== id || typeof packet.jobId !== "string")
            return;
          const job = pending.get(packet.jobId);
          if (!job || packet.action !== job.action) return;
          if (packet.status === "progress") {
            if (packet.data && typeof packet.data === "object") {
              const progress = packet.data as {
                progress?: unknown;
                status?: unknown;
              };
              report(progress.progress, progress.status);
            }
          } else if (packet.status === "resolve") {
            pending.delete(packet.jobId);
            job.resolve(packet.data);
          } else if (packet.status === "reject") {
            pending.delete(packet.jobId);
            job.reject(
              new OcrError(
                job.action === "recognize" ? "ocr-failed" : "ocr-unavailable",
                "The local OCR engine could not complete this page. Check its local resources or try another file.",
              ),
            );
          }
        };
        worker.onerror = (event) => {
          event.preventDefault();
          failure();
        };
        worker.onmessageerror = failure;
        // These payloads mirror tesseract.js 7.0.0 createWorker exactly.
        await send("load", {
          options: { lstmOnly: true, corePath: paths.corePath, logging: false },
        });
        assertActive();
        await send("loadLanguage", {
          langs: language,
          options: {
            langPath: paths.langPath,
            gzip: false,
            lstmOnly: true,
            cacheMethod: "none",
          },
        });
        assertActive();
        await send("initialize", { langs: language, oem: 1, config: {} }); // OEM.LSTM_ONLY
        assertActive();
        await send("setParameters", { params: { tessedit_pageseg_mode: "3" } }); // PSM.AUTO
        assertActive();
        initialized = true;
      })();
    }
    return initialization;
  };
  unregister = task.onCancel(() => {
    void dispose();
  });
  const recognize = (
    image: Blob,
    layout: "page" | "grid-page" | "table" | OcrRectangle = "page",
  ): Promise<OcrPage> => {
    const running = queue.then(async () => {
      try {
        assertActive();
        if (!(image instanceof Blob) || !image.size)
          throw new OcrError(
            "ocr-failed",
            "Choose a non-empty page image for OCR.",
          );
        await wait(initialize());
        assertActive();
        // The official browser loadImage adapter also sends encoded image bytes.
        const bytes = new Uint8Array(await wait(image.arrayBuffer()));
        assertActive();
        const result = await send(
          "recognize",
          // The pinned worker restores per-job parameters after recognition.
          {
            image: bytes,
            options:
              layout === "page" || layout === "grid-page"
                ? {}
                : {
                    tessedit_pageseg_mode: "6",
                    ...(typeof layout === "object"
                      ? { rectangle: layout }
                      : {}),
                  },
            output: { blocks: true, text: true },
          },
          [bytes.buffer],
        );
        assertActive();
        let page: OcrPage;
        try {
          page = parsePage(
            result,
            layout === "table" || layout === "grid-page",
          );
        } catch (error) {
          // Optional first-pass word boxes must never cost us a valid page.
          // Re-read the same payload without them, not the image.
          if (layout !== "grid-page" || !(error instanceof OcrError))
            throw error;
          page = parsePage(result, false);
          page.invalidWordLayout = true;
        }
        assertActive();
        return page;
      } catch (error) {
        const code = initialized ? "ocr-failed" : "ocr-unavailable";
        await dispose();
        if (
          isPdfCancellation(error) ||
          (error instanceof Error && error.name === "TimeoutError") ||
          error instanceof OcrError
        )
          throw error;
        throw new OcrError(
          code,
          "The local OCR engine could not complete this page. Check its local resources or try another file.",
        );
      }
    });
    queue = running.catch(() => undefined);
    return running;
  };
  return { recognize, dispose };
}
