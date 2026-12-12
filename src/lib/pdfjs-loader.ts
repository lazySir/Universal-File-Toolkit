/** Load the parser and every supporting asset from the app's own origin. */
export async function pdfjsApi() {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

export function pdfDocumentOptions(data: ArrayBuffer) {
  const root = import.meta.env.BASE_URL + "pdfjs/";
  return {
    data,
    cMapUrl: root + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: root + "standard_fonts/",
    wasmUrl: root + "wasm/",
    iccUrl: root + "iccs/",
  };
}
