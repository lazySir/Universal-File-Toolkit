/// <reference lib="webworker" />
import { processPdf } from "../lib/pdf-processing";
import type { PdfWorkerRequest, PdfWorkerResponse } from "../lib/pdf-types";

const workerScope = self as DedicatedWorkerGlobalScope;

workerScope.addEventListener(
  "message",
  async (event: MessageEvent<PdfWorkerRequest>) => {
    const request = event.data;
    const send = (message: PdfWorkerResponse, transfer: Transferable[] = []) =>
      workerScope.postMessage(message, transfer);
    try {
      const outputs = await processPdf(
        request.operation,
        request.files,
        request.options,
        (progress, message) => {
          send({ id: request.id, type: "progress", progress, message });
        },
      );
      send(
        { id: request.id, type: "success", outputs },
        outputs.map((output) => output.buffer),
      );
    } catch (error) {
      send({
        id: request.id,
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "The PDF could not be processed.",
      });
    }
  },
);
