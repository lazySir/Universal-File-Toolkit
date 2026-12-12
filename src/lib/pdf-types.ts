export type PdfOperation =
  | "merge"
  | "split"
  | "extract"
  | "delete"
  | "rotate"
  | "watermark"
  | "reorder"
  | "images-to-pdf";

export interface PdfWatermarkSettings {
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  angle: number;
  placement: "center" | "tile";
}

export interface PdfWatermarkStamp {
  bytes: ArrayBuffer;
  /** Unrotated display dimensions in PDF points. */
  width: number;
  height: number;
}

export interface PdfWatermarkOptions {
  stamp: PdfWatermarkStamp;
  opacity: number;
  angle: number;
  placement: "center" | "tile";
}

export interface PdfWorkerOptions {
  ranges?: string;
  angle?: number;
  order?: string;
  imageBytes?: ArrayBuffer[];
  watermark?: PdfWatermarkOptions;
}

export interface PdfWorkerRequest {
  id: string;
  operation: PdfOperation;
  files: File[];
  options: PdfWorkerOptions;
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
