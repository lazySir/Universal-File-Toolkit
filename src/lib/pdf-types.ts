export type PdfOperation =
  | "merge"
  | "split"
  | "extract"
  | "delete"
  | "rotate"
  | "reorder"
  | "images-to-pdf";

export interface PdfWorkerRequest {
  id: string;
  operation: PdfOperation;
  files: File[];
  options: {
    ranges?: string;
    angle?: number;
    order?: string;
    imageBytes?: ArrayBuffer[];
  };
}

export interface PdfWorkerOutput {
  name: string;
  mimeType: string;
  buffer: ArrayBuffer;
}

export type PdfWorkerResponse =
  | { id: string; type: "progress"; progress: number; message: string }
  | { id: string; type: "success"; outputs: PdfWorkerOutput[] }
  | { id: string; type: "error"; message: string };
