import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PDFDocument,
  StandardFonts,
  clip,
  endPath,
  rectangle,
  rgb,
} from "pdf-lib";
import { strFromU8, unzipSync } from "fflate";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { convertPdf } from "./pdf-conversion";
import { createPdfTaskManager } from "./pdf-runtime";

// Use the real parser and operator list. Rendering is replaced with an encoded
// white page because these checks concern whether covered text is made editable.
vi.mock("./pdfjs-loader", () => ({
  pdfjsApi: async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    return {
      ...pdfjs,
      getDocument: (options: Parameters<typeof pdfjs.getDocument>[0]) => {
        const loading = pdfjs.getDocument(options);
        const promise = loading.promise.then((document) => {
          const getPage = document.getPage.bind(document);
          document.getPage = async (number: number) => {
            const page = await getPage(number);
            page.render = vi.fn(() => ({
              promise: Promise.resolve(),
              cancel: vi.fn(),
            })) as unknown as typeof page.render;
            return page;
          };
          return document;
        });
        return {
          promise,
          destroy: () => loading.destroy(),
        } as PDFDocumentLoadingTask;
      },
    };
  },
  pdfDocumentOptions: (data: ArrayBuffer) => ({ data, useSystemFonts: true }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function whiteCanvas() {
  vi.stubGlobal("document", {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({}),
      toBlob: (callback: (blob: Blob) => void, type: string) =>
        callback(new Blob([Uint8Array.of(137, 80, 78, 71)], { type })),
    }),
  });
}

describe("PDF to DOCX content fidelity", () => {
  it.each(["editable", "reflow"] as const)(
    "does not expose tiny clipped text near a paper edge in %s Word",
    async (wordMode) => {
      const source = await PDFDocument.create();
      const font = await source.embedFont(StandardFonts.Helvetica);
      const page = source.addPage([300, 200]);
      page.pushOperators(rectangle(0.0005, 0, 300, 200), clip(), endPath());
      page.drawText("TINY_SECRET", { x: 0.0001, y: 100, size: 0.00001, font });
      whiteCanvas();
      const manager = createPdfTaskManager();
      try {
        const result = await convertPdf(
          new File([new Uint8Array(await source.save())], "tiny-clipped.pdf", {
            type: "application/pdf",
          }),
          { kind: "word", wordMode, task: manager.start() },
        );
        const document = strFromU8(
          unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
            "word/document.xml"
          ],
        );
        expect(document).not.toContain("TINY_SECRET");
        expect(result.warnings).toContainEqual({
          code: "layout-fallback",
          pages: [1],
        });
      } finally {
        manager.cancel();
      }
    },
  );

  it("does not resurrect text covered by an opaque rectangle drawn later", async () => {
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    const page = source.addPage([300, 200]);
    page.drawText("MASKED-CONTENT", {
      x: 30,
      y: 100,
      size: 18,
      font,
    });
    // The visible source page is blank here. Its text layer still contains the
    // phrase; moving that phrase in front of this rectangle changes the content.
    page.drawRectangle({
      x: 25,
      y: 90,
      width: 240,
      height: 40,
      color: rgb(1, 1, 1),
    });
    whiteCanvas();
    const manager = createPdfTaskManager();
    try {
      const result = await convertPdf(
        new File([new Uint8Array(await source.save())], "covered.pdf", {
          type: "application/pdf",
        }),
        { kind: "word", wordMode: "editable", task: manager.start() },
      );
      const bytes = new Uint8Array(await result.outputs[0].blob.arrayBuffer());
      const document = strFromU8(unzipSync(bytes)["word/document.xml"]);
      expect(document).not.toContain("MASKED-CONTENT");
      expect(result.warnings).toContainEqual({
        code: "layout-fallback",
        pages: [1],
      });
    } finally {
      manager.cancel();
    }
  });
});
