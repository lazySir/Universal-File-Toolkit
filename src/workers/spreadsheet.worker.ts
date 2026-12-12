/// <reference lib="webworker" />
import { processSpreadsheet } from "../lib/spreadsheet-processing";

type Request = {
  id: number;
  action: string;
  name: string;
  data: ArrayBuffer | string;
};
self.onmessage = (event: MessageEvent<Request>) => {
  const { id, action, name, data } = event.data;
  try {
    const files = processSpreadsheet(action, name, data).map((file) => ({
      ...file,
      data: file.data.buffer.slice(
        file.data.byteOffset,
        file.data.byteOffset + file.data.byteLength,
      ) as ArrayBuffer,
    }));
    self.postMessage(
      { id, ok: true, files },
      files.map((file) => file.data),
    );
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error:
        error instanceof Error ? error.message : "Unable to process this file.",
    });
  }
};
