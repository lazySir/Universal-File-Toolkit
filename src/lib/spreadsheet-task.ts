export interface SpreadsheetResponse {
  id: number;
  ok: boolean;
  error?: string;
  files?: { name: string; data: ArrayBuffer; type: string }[];
}

export function startSpreadsheetTask(
  worker: Worker,
  message: {
    id: number;
    action: string;
    name: string;
    data: ArrayBuffer | string;
  },
  timeoutMs = 120_000,
): { promise: Promise<SpreadsheetResponse>; cancel: () => void } {
  let cancel = () => {};
  const promise = new Promise<SpreadsheetResponse>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function finish(response?: SpreadsheetResponse, error?: Error) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", onMessageError);
      worker.terminate();
      if (error) reject(error);
      else resolve(response!);
    }
    const onMessage = (event: MessageEvent<SpreadsheetResponse>) => {
      if (event.data?.id === message.id) finish(event.data);
    };
    const onError = () =>
      finish(
        undefined,
        new Error("The spreadsheet worker stopped unexpectedly."),
      );
    const onMessageError = () =>
      finish(undefined, new Error("The spreadsheet result could not be read."));
    cancel = () =>
      finish(
        undefined,
        new DOMException("Processing cancelled.", "AbortError"),
      );
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.addEventListener("messageerror", onMessageError);
    timer = setTimeout(
      () =>
        finish(
          undefined,
          new Error("Processing timed out. Try a smaller workbook."),
        ),
      timeoutMs,
    );
    try {
      worker.postMessage(
        message,
        message.data instanceof ArrayBuffer ? [message.data] : [],
      );
    } catch (error) {
      finish(
        undefined,
        error instanceof Error
          ? error
          : new Error("Unable to start spreadsheet processing."),
      );
    }
  });
  return { promise, cancel: () => cancel() };
}
