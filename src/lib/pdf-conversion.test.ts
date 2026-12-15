import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  TextContent,
  RenderParameters,
  PDFOperatorList,
} from "pdfjs-dist/types/src/display/api";
import { unzipSync, strFromU8 } from "fflate";
import { createPdfTaskManager, PDF_RENDER_LIMITS } from "./pdf-runtime";
import { OcrError } from "./ocr";
import * as pictures from "./pdf-pictures";
import {
  convertPdf,
  extractPdfText,
  positionOcrText,
  getOcrRenderPlan,
  selectConversionPages,
} from "./pdf-conversion";

const boundary = vi.hoisted(() => ({
  getDocument: vi.fn(),
  createOcrSession: vi.fn(),
}));
vi.mock("./ocr", async (original) => ({
  ...(await original<typeof import("./ocr")>()),
  createOcrSession: boundary.createOcrSession,
}));
const OPS = {
  save: 10,
  restore: 11,
  transform: 12,
  showText: 44,
  showSpacedText: 45,
  nextLineShowText: 46,
  nextLineSetSpacingShowText: 47,
  paintImageXObject: 85,
  setFillRGBColor: 59,
  setStrokeRGBColor: 58,
  setTextRenderingMode: 38,
  setGState: 9,
  setFont: 37,
  clip: 29,
  eoClip: 30,
  beginMarkedContent: 69,
  beginMarkedContentProps: 70,
  endMarkedContent: 71,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  beginGroup: 76,
  endGroup: 77,
  beginAnnotation: 80,
  constructPath: 91,
  endPath: 28,
  fill: 22,
};
vi.mock("./pdfjs-loader", () => ({
  pdfjsApi: async () => ({
    getDocument: boundary.getDocument,
    OPS: {
      save: 10,
      restore: 11,
      transform: 12,
      showText: 44,
      showSpacedText: 45,
      nextLineShowText: 46,
      nextLineSetSpacingShowText: 47,
      paintImageXObject: 85,
      setFillRGBColor: 59,
      setStrokeRGBColor: 58,
      setTextRenderingMode: 38,
      setGState: 9,
      setFont: 37,
      clip: 29,
      eoClip: 30,
      beginMarkedContent: 69,
      beginMarkedContentProps: 70,
      endMarkedContent: 71,
      paintFormXObjectBegin: 74,
      paintFormXObjectEnd: 75,
      beginGroup: 76,
      endGroup: 77,
      beginAnnotation: 80,
      constructPath: 91,
      endPath: 28,
      fill: 22,
    },
  }),
  pdfDocumentOptions: (data: ArrayBuffer) => ({ data }),
}));

const managers: ReturnType<typeof createPdfTaskManager>[] = [];
const start = () => {
  const manager = createPdfTaskManager();
  managers.push(manager);
  return manager;
};
afterEach(() => {
  managers.forEach((manager) => manager.cancel());
  managers.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  boundary.createOcrSession.mockReset();
});

function content(
  text: string,
  transform = [12, 0, 0, 12, 40, 700],
): TextContent {
  return {
    items: [
      {
        str: text,
        dir: "ltr",
        transform,
        width: 72,
        height: 12,
        fontName: "body",
        hasEOL: true,
      },
    ],
    styles: {
      body: {
        fontFamily: "Noto Sans Bold Italic",
        ascent: 0.8,
        descent: -0.2,
        vertical: false,
      },
    },
    lang: "zh-CN",
  };
}
function fixture(texts: string[]) {
  const cleanups = texts.map(() => vi.fn());
  const pages = texts.map((text, index) => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
      scale,
      transform: [scale, 0, 0, -scale, 0, 800 * scale],
    }),
    getTextContent: async () => content(text),
    getOperatorList: async (): Promise<PDFOperatorList> => ({
      fnArray: [OPS.setFillRGBColor, OPS.showText],
      argsArray: [["#123abc"], [[{ unicode: text }]]],
    }),
    commonObjs: {
      has: (_name: string) => true,
      get: (_name: string) => ({ name: "ABCDEF+SourceHanSerif-Bold" }),
    },
    render: vi.fn((_parameters: RenderParameters) => ({
      promise: Promise.resolve(),
      cancel: vi.fn(),
    })),
    cleanup: cleanups[index],
  }));
  const destroy = vi.fn(async () => undefined);
  const getPage = vi.fn(async (number: number) => pages[number - 1]);
  boundary.getDocument.mockReturnValue({
    promise: Promise.resolve({ numPages: pages.length, getPage }),
    destroy,
  });
  return { pages, getPage, destroy, cleanups };
}
const file = () =>
  new File(["%PDF-1.7"], "报告.pdf", { type: "application/pdf" });
function browserCanvas() {
  const canvases: { width: number; height: number }[] = [];
  const jpeg = new Uint8Array([255, 216, 255, 224, 0, 0, 255, 217]);
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: vi.fn(),
          getImageData: () => ({
            data: new Uint8ClampedArray([50, 100, 150, 255]),
          }),
        }),
        toBlob: (callback: (blob: Blob) => void, type: string) =>
          callback(new Blob([jpeg], { type })),
      };
      canvases.push(canvas);
      return canvas;
    },
  });
  return canvases;
}

function ocrFixture() {
  const page = {
    text: "Recognized 中文\n",
    confidence: 92,
    lines: [
      {
        text: "Recognized 中文",
        confidence: 92,
        bbox: { x0: 120, y0: 240, x1: 900, y1: 300 },
      },
    ],
  };
  const session = {
    recognize: vi.fn(async () => structuredClone(page)),
    dispose: vi.fn(async () => undefined),
  };
  boundary.createOcrSession.mockReturnValue(session);
  return { page, session };
}

function scanLayoutFixture(complex = false, holdBackgroundEncoding = false) {
  const width = 100;
  const height = 70;
  const original = new Uint8ClampedArray(width * height * 4).fill(255);
  const paint = (
    left: number,
    top: number,
    w: number,
    h: number,
    color: number[],
  ) => {
    for (let y = top; y < top + h; y++)
      for (let x = left; x < left + w; x++)
        original.set(color, (y * width + x) * 4);
  };
  for (const left of [20, 34]) {
    paint(left, 18, 2, 18, [20, 80, 160, 255]);
    paint(left + 8, 18, 2, 18, [20, 80, 160, 255]);
    paint(left, 18, 10, 2, [20, 80, 160, 255]);
    paint(left, 26, 10, 2, [20, 80, 160, 255]);
  }
  paint(70, 50, 10, 10, [180, 20, 30, 255]);
  if (complex) paint(10, 26, 60, 1, [20, 80, 160, 255]);
  const canvases: { width: number; height: number }[] = [];
  let finishEncoding: (() => void) | undefined;
  vi.stubGlobal("document", {
    createElement: () => {
      let pixels = new Uint8ClampedArray(original);
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          getImageData: () => ({
            data: new Uint8ClampedArray(original),
            width,
            height,
          }),
          putImageData: (image: ImageData) => {
            pixels = new Uint8ClampedArray(image.data);
          },
        }),
        toBlob: (callback: (blob: Blob) => void, type: string) => {
          const finish = () =>
            callback(new Blob([new Uint8Array(pixels)], { type }));
          if (holdBackgroundEncoding && canvases.length === 2)
            finishEncoding = finish;
          else finish();
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  });
  const source = fixture([""]);
  source.pages[0].getViewport = ({ scale }) => ({
    width: width * scale,
    height: height * scale,
    scale,
    transform: [scale, 0, 0, -scale, 0, height * scale],
  });
  source.pages[0].getOperatorList = async () => ({
    fnArray: [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore],
    argsArray: [[], [width, 0, 0, height, 0, 0], ["scan", width, height], []],
  });
  const { session } = ocrFixture();
  session.recognize.mockResolvedValue({
    text: "中文",
    confidence: 95,
    lines: [
      {
        text: "中文",
        confidence: 95,
        bbox: { x0: 20, y0: 18, x1: 44, y1: 36 },
      },
    ],
  });
  return {
    source,
    session,
    original,
    paint,
    canvases,
    width,
    height,
    pendingEncoding: () => finishEncoding,
  };
}

describe("PDF OCR with retained graphics", () => {
  it("replaces safe scan letters with editable text of the original color and retains graphics", async () => {
    const { original, width, height, canvases, source, session } =
      scanLayoutFixture();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "ocr-layout",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml).toContain("中文");
    expect(xml).toContain('w:color w:val="1450A0"');
    const media = Object.keys(archive).filter((name) =>
      name.startsWith("word/media/"),
    );
    expect(media).toHaveLength(1);
    const expected = new Uint8Array(original);
    for (let y = 17; y < 37; y++)
      for (let x = 19; x < 45; x++)
        expected.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
    expect(archive[media[0]]).toEqual(expected);
    expect(archive[media[0]].length).toBe(width * height * 4);
    expect(result.warnings).toEqual([{ code: "ocr-layout", pages: [1] }]);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
    expect(source.destroy).toHaveBeenCalledTimes(1);
    expect(session.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps unsafe scan text as an image without an editable duplicate", async () => {
    const { original } = scanLayoutFixture(true);
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "ocr-layout",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).not.toContain("中文");
    const media = Object.keys(archive).find((name) =>
      name.startsWith("word/media/"),
    )!;
    expect(archive[media]).toEqual(new Uint8Array(original));
    expect(result.warnings).toEqual([
      { code: "ocr-layout", pages: [1] },
      { code: "ocr-preserved-text", pages: [1] },
    ]);
  });

  it("retains a page image and an empty recognition warning when no text is detected", async () => {
    const { session, original } = scanLayoutFixture();
    session.recognize.mockResolvedValue({ text: "", confidence: 0, lines: [] });
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "ocr-layout",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const media = Object.keys(archive).find((name) =>
      name.startsWith("word/media/"),
    )!;
    expect(archive[media]).toEqual(new Uint8Array(original));
    expect(result.warnings).toEqual([
      { code: "ocr-layout", pages: [1] },
      { code: "ocr-empty", pages: [1] },
    ]);
  });

  it("applies the ten-page OCR limit to retained-graphics Word mode", async () => {
    const source = fixture(Array.from({ length: 11 }, () => ""));
    await expect(
      convertPdf(file(), {
        kind: "word",
        wordMode: "ocr-layout",
        task: start().start(),
      }),
    ).rejects.toMatchObject({ code: "ocr-page-limit" });
    expect(source.getPage).not.toHaveBeenCalled();
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
  });

  it("cancels a pending background encoding and ignores its late completion", async () => {
    const { source, session, canvases, pendingEncoding } = scanLayoutFixture(
      false,
      true,
    );
    const manager = start();
    const publish = vi.fn();
    const result = convertPdf(file(), {
      kind: "word",
      wordMode: "ocr-layout",
      task: manager.start(),
    });
    void result.then(publish, () => undefined);
    const rejection = expect(result).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(pendingEncoding()).toBeTypeOf("function"));
    manager.cancel();
    await rejection;
    pendingEncoding()!();
    await Promise.resolve();
    expect(publish).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(2);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(source.destroy).toHaveBeenCalledTimes(1);
    expect(source.cleanups[0]).toHaveBeenCalledTimes(1);
  });
});

function tableScanFixture() {
  const scan = scanLayoutFixture();
  const { original, paint, session } = scan;
  original.fill(255);
  const black = [0, 0, 0, 255];
  for (const x of [4, 50, 95]) paint(x, 5, 1, 61, black);
  for (const y of [5, 35, 65]) paint(4, y, 92, 1, black);
  for (const [x, y] of [
    [12, 13],
    [62, 13],
    [12, 43],
  ])
    paint(x, y, 14, 8, black);
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    },
  );
  const line = (text: string, x: number, y: number, confidence = 90) => ({
    text,
    confidence,
    bbox: { x0: x, y0: y, x1: x + 14, y1: y + 8 },
  });
  const pass = {
    text: "Alpha",
    confidence: 93,
    lines: [line("Alpha", 12, 13)],
  };
  const crop = {
    text: "Alpha Beta\n3",
    confidence: 86,
    lines: [line("Alpha", 8, 8), line("Beta", 58, 8, 64), line("3", 8, 38)],
  };
  session.recognize.mockResolvedValueOnce(pass);
  return { ...scan, crop, pass };
}

function figureScanFixture(holdEncoding = false) {
  const scan = scanLayoutFixture(false, holdEncoding);
  const { original, paint, session } = scan;
  original.fill(255);
  paint(10, 30, 60, 30, [239, 246, 255, 255]);
  paint(14, 40, 12, 16, [25, 50, 200, 255]);
  paint(39, 35, 12, 21, [230, 145, 10, 255]);
  session.recognize.mockResolvedValue({
    text: "Header",
    confidence: 95,
    lines: [
      {
        text: "Header",
        confidence: 95,
        bbox: { x0: 10, y0: 4, x1: 45, y1: 14 },
      },
    ],
  });
  return scan;
}

describe("smart scanned figure integration", () => {
  it("uses one render and one reading for an isolated chart beside other page content", async () => {
    const { session, source, canvases } = figureScanFixture();
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml.match(/<wp:inline/g)).toHaveLength(1);
    expect(xml.indexOf("<wp:inline")).toBeGreaterThan(xml.indexOf("Header"));
    expect(xml).toContain('cx="762000" cy="381000"');
    expect(source.pages[0].render).toHaveBeenCalledTimes(1);
    expect(session.recognize).toHaveBeenCalledTimes(1);
    expect(canvases.every((c) => !c.width && !c.height)).toBe(true);
  });
  it("skips a chart sharing a reading band with OCR text", async () => {
    const { session, canvases } = figureScanFixture();
    session.recognize.mockResolvedValue({
      text: "Caption",
      confidence: 93,
      lines: [
        {
          text: "Caption",
          confidence: 93,
          bbox: { x0: 20, y0: 28, x1: 60, y1: 42 },
        },
      ],
    });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).not.toContain("<wp:inline");
    expect(canvases).toHaveLength(1);
  });
  it.each(["pixels", "bytes"])(
    "keeps the editable body when a picture would exceed the %s budget",
    async (limit) => {
      const { canvases, original } = figureScanFixture();
      const key =
        limit === "pixels" ? "maxTotalExportPixels" : "maxExportBytes";
      const previous = PDF_RENDER_LIMITS[key];
      try {
        Object.assign(PDF_RENDER_LIMITS, {
          [key]: limit === "pixels" ? original.length / 4 : original.length + 1,
        });
        const result = await convertPdf(file(), {
          kind: "word",
          task: start().start(),
        });
        const archive = unzipSync(
          new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
        );
        const xml = strFromU8(archive["word/document.xml"]);
        expect(xml).toContain("Header");
        expect(xml).not.toContain("<wp:inline");
        expect(canvases).toHaveLength(limit === "pixels" ? 1 : 2);
        expect(canvases.every((c) => !c.width && !c.height)).toBe(true);
      } finally {
        Object.assign(PDF_RENDER_LIMITS, { [key]: previous });
      }
    },
  );
  it("releases the picture canvas if cancelled during PNG encoding", async () => {
    const { session, pendingEncoding, canvases } = figureScanFixture(true);
    const manager = start();
    const result = convertPdf(file(), { kind: "word", task: manager.start() });
    const assertion = expect(result).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(pendingEncoding()).toBeTypeOf("function"));
    manager.cancel();
    await assertion;
    pendingEncoding()!();
    expect(canvases.every((c) => !c.width && !c.height)).toBe(true);
    expect(session.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("smart scanned table integration", () => {
  it("counts a crop as part of its original page, keeps its warnings and frees the two canvases", async () => {
    const { session, canvases, crop } = tableScanFixture();
    const totals: number[] = [];
    session.recognize.mockImplementationOnce(async () => {
      const report = boundary.createOcrSession.mock.calls[0][2];
      report(0, "recognizing text");
      report(0.7, "recognizing text");
      return crop;
    });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
      onOcrProgress: (_p, _n, _t, total) => totals.push(total),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml.match(/<w:tc>/g)).toHaveLength(4);
    expect(xml.match(/Alpha/g)).toHaveLength(1);
    expect(xml).toContain("Beta");
    expect(result.ocrPages).toEqual([{ number: 1, confidence: 86 }]);
    expect(result.warnings).toContainEqual({
      code: "ocr-low-confidence",
      pages: [1],
    });
    expect(session.recognize).toHaveBeenCalledTimes(2);
    expect(session.recognize).toHaveBeenNthCalledWith(
      2,
      expect.any(Blob),
      "table",
    );
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    expect(totals.at(-1)).toBe(90);
    expect(canvases).toHaveLength(2);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  });
  it("skips the optional crop when original word boxes are invalid", async () => {
    const { session, pass, canvases } = tableScanFixture();
    Object.assign(pass, { invalidWordLayout: true });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(xml).not.toContain("<w:tbl>");
    expect(xml).toContain("Alpha");
    expect(result.warnings).toContainEqual({
      code: "ocr-table-fallback",
      pages: [1],
    });
    expect(session.recognize).toHaveBeenCalledOnce();
    expect(canvases).toHaveLength(1);
  });
  it("keeps the page and flags a name shifted to a neighboring cell", async () => {
    const { session, pass, crop } = tableScanFixture();
    const first = pass.lines[0];
    const words = [
      { ...first, text: "Alice Chen" },
      { ...first, text: "Li", bbox: { ...first.bbox, x0: 62, x1: 76 } },
    ];
    pass.text = "Alice Chen Li";
    Object.assign(first, {
      text: pass.text,
      words,
      bbox: { ...first.bbox, x1: 76 },
    });
    crop.lines[0].text = "Alice";
    crop.lines[1].text = "Chen Li";
    crop.text = "Alice Chen Li\n3";
    session.recognize.mockResolvedValueOnce(crop);
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(xml).not.toContain("<w:tbl>");
    expect(xml).toContain("Alice Chen Li");
    expect(result.warnings).toContainEqual({
      code: "ocr-table-fallback",
      pages: [1],
    });
    expect(session.recognize).toHaveBeenCalledTimes(2);
    expect(session.recognize).toHaveBeenNthCalledWith(
      1,
      expect.any(Blob),
      "grid-page",
    );
  });
  it("keeps deliberate space between widely separated Chinese words in the same cell", async () => {
    const { session, crop } = tableScanFixture();
    const line = crop.lines[1];
    Object.assign(line, {
      text: "东 西",
      words: [
        { ...line, text: "东", bbox: { x0: 58, x1: 65, y0: 8, y1: 16 } },
        { ...line, text: "西", bbox: { x0: 76, x1: 83, y0: 8, y1: 16 } },
      ],
    });
    session.recognize.mockResolvedValueOnce(crop);
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(xml).toContain("东 西");
  });
  it.each(["missing cell", "worker failure", "crop encoding"])(
    "returns the page OCR with a warning after %s",
    async (kind) => {
      const { session, crop, canvases } = tableScanFixture();
      if (kind === "missing cell")
        session.recognize.mockResolvedValueOnce({
          ...crop,
          lines: crop.lines.slice(0, 2),
        });
      if (kind === "worker failure")
        session.recognize.mockRejectedValueOnce(
          new OcrError("ocr-failed", "failed"),
        );
      if (kind === "crop encoding")
        vi.stubGlobal(
          "ImageData",
          class {
            constructor() {
              throw new DOMException("Unavailable", "InvalidStateError");
            }
          },
        );
      const result = await convertPdf(file(), {
        kind: "word",
        task: start().start(),
      });
      const xml = strFromU8(
        unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
          "word/document.xml"
        ],
      );
      expect(result.ocrPages).toEqual([{ number: 1, confidence: 93 }]);
      expect(xml).toContain("Alpha");
      expect(xml).not.toContain("Beta");
      expect(xml).not.toContain("<w:tbl>");
      expect(result.warnings).toContainEqual({
        code: "ocr-table-fallback",
        pages: [1],
      });
      expect(session.dispose).toHaveBeenCalledOnce();
      expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    },
  );
  it("keeps a conflicting name and warns after recognizing a grid with a tiny break", async () => {
    const { paint, pass, session, crop } = tableScanFixture();
    paint(27, 35, 1, 1, [255, 255, 255, 255]);
    pass.text = "Smith";
    pass.lines[0] = {
      text: pass.text,
      confidence: 33,
      bbox: { x0: 5, x1: 95, y0: 5, y1: 36 },
    };
    session.recognize.mockResolvedValueOnce(crop);
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(session.recognize).toHaveBeenCalledTimes(2);
    expect(xml.match(/Smith/g)).toHaveLength(1);
    expect(xml).not.toContain("Alpha");
    expect(xml).not.toContain("<w:tbl>");
    expect(result.warnings).toContainEqual({
      code: "ocr-table-fallback",
      pages: [1],
    });
  });
  it("keeps the page reading and warns when a separate picture blocks the grid's reading band", async () => {
    const { session, crop } = tableScanFixture();
    session.recognize.mockResolvedValueOnce(crop);
    const extract = vi.spyOn(pictures, "extractPdfPictures").mockResolvedValue([
      {
        bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        type: "png",
        x: 96,
        y: 12,
        width: 3,
        height: 22,
      },
    ]);
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(extract).toHaveBeenCalledOnce();
    expect(xml).toContain("<wp:inline");
    expect(xml).not.toContain("<w:tbl>");
    expect(xml).toContain("Alpha");
    expect(xml).not.toContain("Beta");
    expect(result.ocrPages).toEqual([{ number: 1, confidence: 93 }]);
    expect(result.warnings).toContainEqual({
      code: "ocr-table-fallback",
      pages: [1],
    });
  });
  it("cancels during table recognition without publishing either reading", async () => {
    const { session, source } = tableScanFixture();
    session.recognize.mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    const manager = start();
    const pending = convertPdf(file(), { kind: "word", task: manager.start() });
    const rejection = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(session.recognize).toHaveBeenCalledTimes(2));
    manager.cancel();
    await rejection;
    expect(source.destroy).toHaveBeenCalledOnce();
    expect(session.dispose).toHaveBeenCalledOnce();
  });
  it.each(["ocr", "ocr-layout", "text"] as const)(
    "does not change the %s workflow for a scan with rules",
    async (mode) => {
      const { session } = tableScanFixture();
      await convertPdf(
        file(),
        mode === "text"
          ? { kind: "text", ocr: { language: "eng" }, task: start().start() }
          : { kind: "word", wordMode: mode, task: start().start() },
      );
      expect(session.recognize).toHaveBeenCalledTimes(1);
    },
  );
});

describe("smart editable Word conversion", () => {
  it.each(["setFont", "setGState"] as const)(
    "retains native cell text when %s selects an unpainted space font absent from text styles",
    async (fontOperation) => {
      browserCanvas();
      ocrFixture();
      const source = fixture(["Exact cell 48291"]);
      const page = source.pages[0];
      page.getTextContent = async () => ({
        ...content(""),
        items: [
          ...content("Exact cell 48291", [12, 0, 0, 12, 40, 700]).items,
          ...content("Other column 17093", [12, 0, 0, 12, 300, 700]).items,
        ],
      });
      page.commonObjs.get = (name: string) =>
        name === "space-only"
          ? {
              name: "EmbeddedSpaceFont",
              isType3Font: false,
              missingFile: false,
              isInvalidPDFjsFont: false,
            }
          : { name: "ABCDEF+SourceHanSerif-Bold" };
      page.getOperatorList = async () => ({
        fnArray: [
          OPS.save,
          OPS.clip,
          OPS.constructPath,
          OPS.showText,
          OPS[fontOperation],
          OPS.showText,
          OPS.restore,
          OPS.showText,
        ],
        argsArray: [
          [],
          [],
          [
            OPS.endPath,
            [[0, 20, 680, 1, 160, 680, 1, 160, 730, 1, 20, 730, 4]],
            [20, 680, 160, 730],
          ],
          [[{ unicode: "Exact cell 48291" }]],
          fontOperation === "setFont"
            ? ["space-only", 12]
            : [[["Font", ["space-only", 12]]]],
          [[{ unicode: " ", fontChar: " ", isInFont: false, isSpace: true }]],
          [],
          [[{ unicode: "Other column 17093" }]],
        ],
      });
      const result = await convertPdf(file(), {
        kind: "word",
        task: start().start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      const document = strFromU8(archive["word/document.xml"]);
      expect(document).toContain("Exact cell 48291");
      expect(document).toContain("Other column 17093");
      expect(result.ocrPages).toBeUndefined();
      expect(
        result.warnings.some((warning) => warning.code === "smart-ocr"),
      ).toBe(false);
    },
  );

  it("defaults to native body paragraphs without loading OCR or rasterizing text", async () => {
    browserCanvas();
    const source = fixture(["Original 中文 body"]);
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml).toContain("Original 中文 body");
    expect(xml).not.toContain("<w:txbxContent>");
    expect(
      Object.keys(archive).some((name) => name.startsWith("word/media/")),
    ).toBe(false);
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
    expect(source.pages[0].render).not.toHaveBeenCalled();
    expect(result.warnings).toContainEqual({
      code: "reflow-layout",
      pages: [1],
    });
  });

  it("exports fifty native pages without counting them against the OCR limit", async () => {
    const source = fixture(
      Array.from({ length: 50 }, (_, index) => `Native page ${index + 1}`),
    );
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(xml.match(/Native page /g)).toHaveLength(50);
    expect(xml).toContain("Native page 50");
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
    expect(source.pages.every((page) => !page.render.mock.calls.length)).toBe(
      true,
    );
    expect(
      source.cleanups.every((cleanup) => cleanup.mock.calls.length === 1),
    ).toBe(true);
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });

  it("exports aligned numeric cells as a native Word table by default", async () => {
    const source = fixture(["table"]);
    const cells = [
      { text: "Product", x: 40, y: 750, width: 90 },
      { text: "Price", x: 330, y: 750, width: 35 },
      { text: "Apples", x: 40, y: 730, width: 45 },
      { text: "1.25", x: 341, y: 730, width: 24 },
      { text: "Oranges", x: 40, y: 710, width: 55 },
      { text: "100.00", x: 329, y: 710, width: 36 },
    ];
    source.pages[0].getTextContent = async () => ({
      ...content(""),
      items: cells.flatMap(({ text, x, y, width }) =>
        content(text, [12, 0, 0, 12, x, y]).items.map((item) => ({
          ...item,
          width,
        })),
      ),
    });
    source.pages[0].getOperatorList = async () => ({
      fnArray: [OPS.setFillRGBColor, ...cells.map(() => OPS.showText)],
      argsArray: [
        ["#123abc"],
        ...cells.map(({ text }) => [[{ unicode: text }]]),
      ],
    });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(xml).toContain("<w:tbl>");
    expect(xml.match(/<w:tr>/g)).toHaveLength(3);
    expect(xml.match(/<w:tc>/g)).toHaveLength(6);
    for (const { text } of cells) expect(xml).toContain(text);
    expect(xml).not.toContain("<w:txbxContent>");
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
    expect(source.pages[0].render).not.toHaveBeenCalled();
  });

  it("keeps a page illustration inline alongside native editable body text", async () => {
    const canvases: { width: number; height: number }[] = [];
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage: vi.fn(),
            getImageData: () => ({
              data: new Uint8ClampedArray([50, 100, 150, 255]),
            }),
          }),
          toBlob: (callback: (blob: Blob) => void, type: string) =>
            callback(new Blob([png], { type })),
        };
        canvases.push(canvas);
        return canvas;
      },
    });
    const source = fixture(["Editable body around picture"]);
    source.pages[0].getOperatorList = async () => ({
      fnArray: [
        OPS.setFillRGBColor,
        OPS.showText,
        OPS.save,
        OPS.transform,
        OPS.paintImageXObject,
        OPS.restore,
      ],
      argsArray: [
        ["#123abc"],
        [[{ unicode: "Editable body around picture" }]],
        [],
        [100, 0, 0, 80, 100, 500],
        ["photo", 100, 80],
        [],
      ],
    });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml).toContain("Editable body around picture");
    expect(xml).toContain("<wp:inline");
    expect(xml).not.toContain("<wp:anchor");
    expect(xml).not.toContain("<w:txbxContent>");
    expect(
      Object.keys(archive).filter((name) => name.startsWith("word/media/")),
    ).toHaveLength(1);
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
    expect(source.pages[0].render).toHaveBeenCalledTimes(1);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
  });

  it.each([
    { name: "vertical font metadata", vertical: true },
    {
      name: "diagonal text",
      transform: [8.485281, 8.485281, -8.485281, 8.485281, 40, 700],
    },
    { name: "nonuniform text scaling", transform: [8, 0, 0, 12, 40, 700] },
    { name: "unmatched color information", unmatched: true },
    { name: "visible fill-and-stroke text", renderMode: 2 },
  ])(
    "keeps original characters for $name without unnecessary OCR",
    async ({ vertical, transform, unmatched, renderMode }) => {
      browserCanvas();
      ocrFixture();
      const source = fixture(["Exact source characters 中文123"]);
      source.pages[0].getTextContent = async () => {
        const value = content("Exact source characters 中文123", transform);
        value.styles.body.vertical = vertical ?? false;
        return value;
      };
      if (unmatched)
        source.pages[0].getOperatorList = async () => ({
          fnArray: [OPS.showText],
          argsArray: [[[{ unicode: "different glyph text" }]]],
        });
      if (renderMode)
        source.pages[0].getOperatorList = async () => ({
          fnArray: [OPS.setTextRenderingMode, OPS.showText],
          argsArray: [
            [renderMode],
            [[{ unicode: "Exact source characters 中文123" }]],
          ],
        });
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "smart",
        task: start().start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      expect(strFromU8(archive["word/document.xml"])).toContain(
        "Exact source characters 中文123",
      );
      expect(strFromU8(archive["word/document.xml"])).not.toContain(
        "<w:txbxContent>",
      );
      expect(
        Object.keys(archive).some((name) => name.startsWith("word/media/")),
      ).toBe(false);
      expect(boundary.createOcrSession).not.toHaveBeenCalled();
      expect(source.pages[0].render).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      name: "path clipping",
      before: [OPS.clip],
      args: [[]],
      after: [],
      afterArgs: [],
    },
    {
      name: "optional layer visibility",
      before: [OPS.beginMarkedContentProps],
      args: [["OC", { type: "OCG", id: "hidden" }]],
      after: [],
      afterArgs: [],
    },
    {
      name: "white stroke-only text with an unrelated black fill",
      before: [
        OPS.setFillRGBColor,
        OPS.setStrokeRGBColor,
        OPS.setTextRenderingMode,
      ],
      args: [["#000000"], ["#ffffff"], [1]],
      after: [],
      afterArgs: [],
    },
    {
      name: "hidden text rendering",
      before: [OPS.setTextRenderingMode],
      args: [[3]],
      after: [],
      afterArgs: [],
    },
    {
      name: "text clipping rendering",
      before: [OPS.setTextRenderingMode],
      args: [[4]],
      after: [],
      afterArgs: [],
    },
    {
      name: "transparency",
      before: [OPS.setGState],
      args: [[[["ca", 0]]]],
      after: [],
      afterArgs: [],
    },
    {
      name: "later covering paint",
      before: [],
      args: [],
      after: [OPS.constructPath],
      afterArgs: [[22, [], new Float32Array([30, 680, 120, 720])]],
    },
  ])(
    "recognizes only the visible render for $name and emits body text",
    async ({ before, args, after, afterArgs }) => {
      browserCanvas();
      const source = fixture(["HIDDEN-SOURCE-SECRET"]);
      const { session } = ocrFixture();
      source.pages[0].getOperatorList = async () => ({
        fnArray: [...before, OPS.showText, ...after],
        argsArray: [
          ...args,
          [[{ unicode: "HIDDEN-SOURCE-SECRET" }]],
          ...afterArgs,
        ],
      });
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "smart",
        task: start().start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      const xml = strFromU8(archive["word/document.xml"]);
      expect(xml).toContain("Recognized 中文");
      expect(xml).not.toContain("HIDDEN-SOURCE-SECRET");
      expect(xml).not.toContain("<w:txbxContent>");
      expect(
        Object.keys(archive).some((name) => name.startsWith("word/media/")),
      ).toBe(false);
      expect(
        source.pages[0].render.mock.calls[0][0].operationsFilter,
      ).toBeUndefined();
      expect(result.warnings).toContainEqual({ code: "smart-ocr", pages: [1] });
      expect(result.warnings).not.toContainEqual({
        code: "layout-fallback",
        pages: [1],
      });
      expect(result.ocrPages).toEqual([{ number: 1, confidence: 92 }]);
      expect(session.dispose).toHaveBeenCalledTimes(1);
    },
  );

  it("applies the ten-page OCR limit to actual recognized pages rather than native pages", async () => {
    browserCanvas();
    const source = fixture([
      "Native first",
      ...Array<string>(10).fill(""),
      "Native last",
    ]);
    const { session } = ocrFixture();
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const xml = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(xml).toContain("Native first");
    expect(xml).toContain("Native last");
    expect(xml.match(/Recognized 中文/g)).toHaveLength(10);
    expect(result.ocrPages?.map((page) => page.number)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    expect(session.recognize).toHaveBeenCalledTimes(10);
    expect(boundary.createOcrSession).toHaveBeenCalledTimes(1);
    expect(source.pages[0].render).not.toHaveBeenCalled();
    expect(source.pages[11].render).not.toHaveBeenCalled();
  });

  it("rejects an eleventh OCR page before allocating its raster", async () => {
    browserCanvas();
    const source = fixture(Array<string>(11).fill(""));
    const { session } = ocrFixture();
    await expect(
      convertPdf(file(), { kind: "word", task: start().start() }),
    ).rejects.toMatchObject({ code: "ocr-page-limit" });
    expect(source.pages[10].render).not.toHaveBeenCalled();
    expect(session.recognize).toHaveBeenCalledTimes(10);
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });

  it("reports an empty scan explicitly without replacing its page with an image", async () => {
    browserCanvas();
    fixture(["Native paragraph", ""]);
    const { session } = ocrFixture();
    session.recognize.mockResolvedValue({ text: "", confidence: 0, lines: [] });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).toContain(
      "Native paragraph",
    );
    expect(
      Object.keys(archive).some((name) => name.startsWith("word/media/")),
    ).toBe(false);
    expect(result.warnings).toContainEqual({ code: "ocr-empty", pages: [2] });
  });

  it("does not reinsert recognized scan text as an image when the scan has page margins", async () => {
    browserCanvas();
    const source = fixture([""]);
    const { session } = ocrFixture();
    session.recognize.mockResolvedValue({
      text: "Recognized 中文\n",
      confidence: 92,
      lines: [
        {
          text: "Recognized 中文",
          confidence: 92,
          bbox: { x0: 300, y0: 300, x1: 900, y1: 360 },
        },
      ],
    });
    source.pages[0].getOperatorList = async () => ({
      fnArray: [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore],
      argsArray: [[], [480, 0, 0, 640, 60, 80], ["scan", 1440, 1920], []],
    });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml).toContain("Recognized 中文");
    expect(xml).not.toContain("<w:drawing>");
    expect(
      Object.keys(archive).some((name) => name.startsWith("word/media/")),
    ).toBe(false);
    expect(source.pages[0].render).toHaveBeenCalledTimes(1);
    expect(result.warnings).toContainEqual({ code: "smart-ocr", pages: [1] });
  });

  it("fails clearly when recognition finds no visible text in the entire document", async () => {
    browserCanvas();
    fixture([""]);
    const { session } = ocrFixture();
    session.recognize.mockResolvedValue({ text: "", confidence: 0, lines: [] });
    await expect(
      convertPdf(file(), { kind: "word", task: start().start() }),
    ).rejects.toMatchObject({ code: "no-text" });
    expect(session.dispose).toHaveBeenCalledTimes(1);
  });

  it("preserves a pure original photo as an inline picture when OCR finds no text", async () => {
    browserCanvas();
    const source = fixture([""]);
    const { session } = ocrFixture();
    session.recognize.mockResolvedValue({ text: "", confidence: 0, lines: [] });
    source.pages[0].getOperatorList = async () => ({
      fnArray: [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore],
      argsArray: [[], [600, 0, 0, 800, 0, 0], ["photo", 1200, 1600], []],
    });
    const result = await convertPdf(file(), {
      kind: "word",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml).toContain("<wp:inline");
    expect(xml).not.toContain("<wp:anchor");
    expect(
      Object.keys(archive).filter((name) => name.startsWith("word/media/")),
    ).toEqual(["word/media/picture-1-1.png"]);
    expect(result.warnings).toContainEqual({ code: "ocr-empty", pages: [1] });
    expect(result.warnings).toContainEqual({ code: "smart-ocr", pages: [1] });
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });

  it("cancels OCR without publishing stale editable text", async () => {
    browserCanvas();
    const source = fixture([""]);
    const { session } = ocrFixture();
    session.recognize.mockImplementation(() => new Promise(() => undefined));
    const manager = start();
    const result = convertPdf(file(), { kind: "word", task: manager.start() });
    const settled = result.then(
      () => ({ ok: true, error: undefined }),
      (error: unknown) => ({ ok: false, error }),
    );
    await vi.waitFor(() => expect(session.recognize).toHaveBeenCalled());
    manager.cancel();
    expect(await settled).toMatchObject({
      ok: false,
      error: { name: "AbortError" },
    });
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(source.destroy).toHaveBeenCalledTimes(1);
    expect(source.cleanups[0]).toHaveBeenCalledTimes(1);
  });
});

describe("PDF OCR integration", () => {
  it("exports positioned editable scan text with confidence and without a duplicate image layer", async () => {
    browserCanvas();
    const source = fixture(["ignored native text"]);
    const { session } = ocrFixture();
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "ocr",
      ocr: { language: "chi_sim+eng" },
      task: manager.start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const xml = strFromU8(archive["word/document.xml"]);
    expect(xml).toContain("Recognized 中文");
    expect(xml).not.toContain("ignored native text");
    expect(xml).toContain("margin-left:40pt;margin-top:80pt;width:260pt");
    expect(
      Object.keys(archive).some((name) => name.startsWith("word/media/")),
    ).toBe(false);
    expect(result.ocrPages).toEqual([{ number: 1, confidence: 92 }]);
    expect(result.warnings).toEqual([{ code: "ocr-text-only", pages: [1] }]);
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });

  it("reuses one engine for missing-text pages while keeping the original TXT text layer", async () => {
    browserCanvas();
    fixture(["native exact", "", ""]);
    const { session } = ocrFixture();
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "text",
      ocr: { language: "eng" },
      task: manager.start(),
    });
    const text = await result.outputs[0].blob.text();
    expect(text).toContain("native exact");
    expect(text.match(/Recognized 中文/g)).toHaveLength(2);
    expect(boundary.createOcrSession).toHaveBeenCalledTimes(1);
    expect(session.recognize).toHaveBeenCalledTimes(2);
    expect(result.ocrPages?.map((page) => page.number)).toEqual([2, 3]);
  });

  it("avoids loading OCR resources if all selected TXT pages already have text", async () => {
    fixture(["native text"]);
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "text",
      ocr: { language: "eng" },
      task: manager.start(),
    });
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
    expect(result.ocrPages).toBeUndefined();
  });

  it("reports uncertain recognition and empty pages while preserving page separation", async () => {
    browserCanvas();
    fixture(["", ""]);
    const { session, page } = ocrFixture();
    session.recognize
      .mockResolvedValueOnce({ ...page, confidence: 65 })
      .mockResolvedValueOnce({ text: "", confidence: 0, lines: [] });
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "text",
      ocr: { language: "eng" },
      task: manager.start(),
    });
    expect(result.warnings).toEqual([
      { code: "ocr-low-confidence", pages: [1] },
      { code: "ocr-empty", pages: [2] },
    ]);
    expect(await result.outputs[0].blob.text()).toContain("\f");
  });

  it("does not offer an empty result when OCR finds no readable text", async () => {
    browserCanvas();
    fixture([""]);
    const { session } = ocrFixture();
    session.recognize.mockResolvedValue({ text: "", confidence: 0, lines: [] });
    const manager = start();
    await expect(
      convertPdf(file(), {
        kind: "word",
        wordMode: "ocr",
        task: manager.start(),
      }),
    ).rejects.toMatchObject({ code: "no-text" });
    expect(session.dispose).toHaveBeenCalledTimes(1);
  });

  it("applies the OCR page cap before starting rendering or an engine", async () => {
    const canvases = browserCanvas();
    const source = fixture(Array.from({ length: 11 }, () => ""));
    const manager = start();
    await expect(
      convertPdf(file(), {
        kind: "text",
        ocr: { language: "eng" },
        task: manager.start(),
      }),
    ).rejects.toMatchObject({ code: "ocr-page-limit" });
    expect(source.getPage).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
    expect(boundary.createOcrSession).not.toHaveBeenCalled();
  });

  it("releases the session and PDF when recognition is cancelled", async () => {
    browserCanvas();
    const source = fixture([""]);
    const { session } = ocrFixture();
    session.recognize.mockImplementation(() => new Promise(() => undefined));
    const manager = start();
    const result = convertPdf(file(), {
      kind: "text",
      ocr: { language: "eng" },
      task: manager.start(),
    });
    const assertion = expect(result).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(session.recognize).toHaveBeenCalled());
    manager.cancel();
    await assertion;
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });

  it("uses actual independently rounded raster dimensions and rejects out-of-page boxes", () => {
    const { page } = ocrFixture();
    const [item] = positionOcrText(
      page,
      { width: 1801, height: 2401 },
      { width: 600, height: 800 },
    );
    expect(item.x).toBeCloseTo((120 * 600) / 1801);
    expect(item.y).toBeCloseTo((240 * 800) / 2401);
    expect(() =>
      positionOcrText(
        page,
        { width: 100, height: 100 },
        { width: 600, height: 800 },
      ),
    ).toThrow(/outside/);
  });
});

describe("PDF scan raster resolution", () => {
  const viewport = {
    width: 600,
    height: 450,
    transform: [1, 0, 0, -1, 0, 450],
  };
  function scan(
    width: number,
    height: number,
    matrix = [600, 0, 0, 450, 0, 0],
  ): PDFOperatorList {
    return {
      fnArray: [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore],
      argsArray: [[], matrix, ["scan", width, height], []],
    };
  }
  it("keeps a full-page scan at native resolution and caps high-resolution scans", () => {
    expect(getOcrRenderPlan(scan(1200, 900), viewport, OPS)).toEqual({
      scale: 2,
      fullPageScan: true,
    });
    expect(getOcrRenderPlan(scan(3600, 2700), viewport, OPS)).toEqual({
      scale: 3,
      fullPageScan: true,
    });
  });
  it("resolves rotated pages and nested transform stacks without interpolating scans", () => {
    expect(
      getOcrRenderPlan(
        scan(1200, 900),
        { width: 450, height: 600, transform: [0, 1, 1, 0, 0, 0] },
        OPS,
      ),
    ).toEqual({ scale: 2, fullPageScan: true });
    const operators = scan(1200, 900, [1, 0, 0, 1, 0, 0]);
    operators.fnArray.splice(2, 0, OPS.save, OPS.transform);
    operators.argsArray.splice(2, 0, [], [600, 0, 0, 450, 0, 0]);
    expect(getOcrRenderPlan(operators, viewport, OPS)).toEqual({
      scale: 2,
      fullPageScan: true,
    });
  });
  it("keeps the default for partial, skewed, multiple-image and text pages", () => {
    expect(
      getOcrRenderPlan(scan(1200, 900, [300, 0, 0, 225, 0, 0]), viewport, OPS),
    ).toEqual({ scale: 3, fullPageScan: false });
    expect(
      getOcrRenderPlan(scan(1200, 900, [600, 0, 10, 450, 0, 0]), viewport, OPS),
    ).toEqual({ scale: 3, fullPageScan: false });
    const multiple = scan(1200, 900);
    multiple.fnArray.push(OPS.paintImageXObject);
    multiple.argsArray.push(["second", 100, 100]);
    expect(getOcrRenderPlan(multiple, viewport, OPS)).toEqual({
      scale: 3,
      fullPageScan: false,
    });
    const text = scan(1200, 900);
    text.fnArray.push(OPS.showText);
    text.argsArray.push([]);
    expect(getOcrRenderPlan(text, viewport, OPS)).toEqual({
      scale: 3,
      fullPageScan: false,
    });
  });
});

describe("PDF OCR progress", () => {
  it("keeps total progress monotonic across engine stages and multiple pages", async () => {
    browserCanvas();
    fixture(["", ""]);
    const { session, page } = ocrFixture();
    session.recognize.mockImplementation(async () => {
      const report = boundary.createOcrSession.mock.calls[0][2];
      report(1, "loading tesseract core");
      report(0.2, "loading language traineddata");
      report(0, "recognizing text");
      report(0.8, "recognizing text");
      return structuredClone(page);
    });
    const totals: number[] = [];
    const pageProgress: number[] = [];
    const manager = start();
    await convertPdf(file(), {
      kind: "text",
      ocr: { language: "eng" },
      task: manager.start(),
      onProgress: (percent) => totals.push(percent),
      onOcrProgress: (percent, _page, _total, overall) => {
        pageProgress.push(percent);
        totals.push(overall);
      },
    });
    expect(
      totals.every((value, index) => index === 0 || value >= totals[index - 1]),
    ).toBe(true);
    expect(totals.at(-1)).toBe(100);
    expect(pageProgress.filter((value) => value === 0)).toHaveLength(2);
    expect(pageProgress.filter((value) => value === 100)).toHaveLength(2);
  });
});

describe("PDF conversion page selection", () => {
  it("deduplicates page ranges while preserving the requested page order", () => {
    expect(selectConversionPages("3, 1-2, 3", 4, 100)).toEqual([3, 1, 2]);
    expect(selectConversionPages("", 3, 100)).toEqual([1, 2, 3]);
    expect(() => selectConversionPages("2-8", 8, 5)).toThrow(/5/);
    expect(() => selectConversionPages("0, 2", 4, 100)).toThrow();
  });
});

describe("PDF text positioning", () => {
  it("retains the displayed baseline for horizontal fragments with mixed font sizes", () => {
    const small = extractPdfText(
      content("small", [12, 0, 0, 12, 40, 700]),
      [1, 0, 0, -1, 0, 800],
    );
    const large = extractPdfText(
      content("large", [24, 0, 0, 24, 90, 700]),
      [1, 0, 0, -1, 0, 800],
    );
    expect(small[0]).toMatchObject({ baseline: 100 });
    expect(large[0]).toMatchObject({ baseline: 100 });
    expect(small[0].y).toBeCloseTo(90.4);
    expect(large[0].y).toBeCloseTo(80.8);
    const turned = extractPdfText(
      content("turned", [0, 12, -12, 0, 40, 700]),
      [1, 0, 0, -1, 0, 800],
    );
    expect(turned[0]).not.toHaveProperty("baseline");
  });

  it("maps bottom-origin PDF text into displayed top-origin coordinates and keeps Chinese styling", () => {
    const items = extractPdfText(content("中文测试"), [1, 0, 0, -1, 0, 800]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      text: "中文测试",
      x: 40,
      width: 72,
      fontSize: 12,
      bold: true,
      italic: true,
      direction: "ltr",
    });
    expect(items[0].y).toBeCloseTo(90.4);
    expect(items[0].height).toBeCloseTo(12);
  });
  it("uses the rotated viewport when locating page text and ignores invalid coordinates", () => {
    const rotated = extractPdfText(content("turned"), [0, 1, 1, 0, 0, 0]);
    expect(rotated[0].x).toBeCloseTo(697.6);
    expect(rotated[0].y).toBeCloseTo(40);
    expect(rotated[0].width).toBeCloseTo(12);
    expect(rotated[0].height).toBeCloseTo(72);
    expect(
      extractPdfText(
        content("bad", [12, 0, 0, 12, NaN, 700]),
        [1, 0, 0, -1, 0, 800],
      ),
    ).toEqual([]);
  });
  it("preserves font height when horizontal text scaling compresses the glyphs", () => {
    const items = extractPdfText(
      content("compressed", [8, 0, 0, 12, 40, 700]),
      [1, 0, 0, -1, 0, 800],
    );
    expect(items[0]).toMatchObject({ fontSize: 12, width: 72, height: 12 });
  });
});

describe("PDF to flowing Word", () => {
  it("keeps a wholly scanned document as image pages instead of producing an empty result", async () => {
    browserCanvas();
    fixture([""]);
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "reflow",
      task: start().start(),
    });
    const document = strFromU8(
      unzipSync(new Uint8Array(await result.outputs[0].blob.arrayBuffer()))[
        "word/document.xml"
      ],
    );
    expect(document).toContain('r:embed="image1"');
    expect(document).not.toContain("<w:txbxContent>");
    expect(result.warnings).toEqual([{ code: "partial-text", pages: [1] }]);
  });

  it("exports normal text as paragraphs without rasterizing or retaining a page background", async () => {
    const source = fixture(["editable body"]);
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "reflow",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const document = strFromU8(archive["word/document.xml"]);
    expect(document).toContain("editable body");
    expect(document).not.toContain("<w:txbxContent>");
    expect(
      Object.keys(archive).some((name) => name.startsWith("word/media/")),
    ).toBe(false);
    expect(source.pages[0].render).not.toHaveBeenCalled();
    expect(result.warnings).toEqual([{ code: "reflow-layout", pages: [1] }]);
    expect(source.destroy).toHaveBeenCalledOnce();
  });

  it("retains scans as images among flowing pages and reports their page numbers", async () => {
    browserCanvas();
    const source = fixture(["flowing body", ""]);
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "reflow",
      task: start().start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const document = strFromU8(archive["word/document.xml"]);
    expect(document).toContain("flowing body");
    expect(document).toContain('r:embed="image2"');
    expect(document).not.toContain("<w:txbxContent>");
    expect(source.pages[0].render).not.toHaveBeenCalled();
    expect(source.pages[1].render).toHaveBeenCalledOnce();
    expect(result.warnings).toEqual([
      { code: "partial-text", pages: [2] },
      { code: "reflow-layout", pages: [1] },
    ]);
  });
});

describe.each(["editable", "reflow"] as const)(
  "PDF text visibility in %s Word",
  (wordMode) => {
    const cases = [
      { name: "path clipping", before: [OPS.clip], args: [[]] },
      { name: "even-odd clipping", before: [OPS.eoClip], args: [[]] },
      {
        name: "outer clip after an inner graphics restore",
        before: [OPS.clip, OPS.constructPath, OPS.save, OPS.restore],
        args: [[], [OPS.endPath, []], [], []],
      },
      {
        name: "Form bounding box clipping",
        before: [OPS.paintFormXObjectBegin],
        args: [[null, new Float32Array([0, 0, 10, 10])]],
      },
      {
        name: "transparency group clipping",
        before: [OPS.beginGroup],
        args: [[{ bbox: [0, 0, 10, 10] }]],
      },
      {
        name: "optional content nested in a tagged span",
        before: [OPS.beginMarkedContentProps, OPS.beginMarkedContent],
        args: [["OC", { type: "OCG", id: "hidden" }], ["Span"]],
      },
      {
        name: "optional content after graphics restore",
        before: [OPS.beginMarkedContentProps, OPS.save, OPS.restore],
        args: [["OC", { type: "OCG", id: "hidden" }], [], []],
      },
      {
        name: "optional content after an inner tag closes",
        before: [
          OPS.beginMarkedContentProps,
          OPS.beginMarkedContent,
          OPS.endMarkedContent,
        ],
        args: [["OC", { type: "OCG", id: "hidden" }], ["Span"], []],
      },
      {
        name: "outer group after a nested unbounded Form ends",
        before: [
          OPS.beginGroup,
          OPS.paintFormXObjectBegin,
          OPS.paintFormXObjectEnd,
        ],
        args: [[{ bbox: [0, 0, 10, 10] }], [null, null], []],
      },
      {
        name: "annotation appearance drawn after text",
        before: [],
        args: [],
        after: [OPS.beginAnnotation],
        afterArgs: [["id", [25, 90, 265, 130]]],
      },
    ];
    it.each(cases)(
      "preserves $name as an image without republishing the text",
      async ({ before, args, after = [], afterArgs = [] }) => {
        browserCanvas();
        const source = fixture(["VISIBILITY-SECRET"]);
        source.pages[0].getOperatorList = async () => ({
          fnArray: [...before, OPS.showText, ...after],
          argsArray: [
            ...args,
            [[{ unicode: "VISIBILITY-SECRET" }]],
            ...afterArgs,
          ],
        });
        const result = await convertPdf(file(), {
          kind: "word",
          wordMode,
          task: start().start(),
        });
        const archive = unzipSync(
          new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
        );
        const document = strFromU8(archive["word/document.xml"]);
        expect(document).not.toContain("VISIBILITY-SECRET");
        expect(archive["word/media/page-1.png"]).toBeDefined();
        expect(result.warnings).toEqual([
          { code: "layout-fallback", pages: [1] },
        ]);
        expect(
          source.pages[0].render.mock.calls[0][0].operationsFilter,
        ).toBeUndefined();
      },
    );

    it.each([
      { before: [OPS.save, OPS.clip, OPS.restore], args: [[], [], []] },
      { before: [OPS.save, OPS.eoClip, OPS.restore], args: [[], [], []] },
      {
        before: [OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd],
        args: [[null, new Float32Array([0, 0, 10, 10])], []],
      },
      {
        before: [OPS.beginGroup, OPS.endGroup],
        args: [[{ bbox: [0, 0, 10, 10] }], []],
      },
      {
        before: [OPS.beginMarkedContentProps, OPS.endMarkedContent],
        args: [["OC", { type: "OCG", id: "hidden" }], []],
      },
      {
        before: [
          OPS.save,
          OPS.beginMarkedContentProps,
          OPS.endMarkedContent,
          OPS.restore,
        ],
        args: [[], ["OC", { type: "OCG", id: "hidden" }], [], []],
      },
      { before: [OPS.beginMarkedContentProps], args: [["Span", { MCID: 1 }]] },
    ])(
      "keeps ordinary tagged text and text after restored graphics editable (%#)",
      async ({ before, args }) => {
        browserCanvas();
        const source = fixture(["Visible body"]);
        source.pages[0].getOperatorList = async () => ({
          fnArray: [...before, OPS.showText],
          argsArray: [...args, [[{ unicode: "Visible body" }]]],
        });
        const result = await convertPdf(file(), {
          kind: "word",
          wordMode,
          task: start().start(),
        });
        const archive = unzipSync(
          new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
        );
        expect(strFromU8(archive["word/document.xml"])).toContain(
          "Visible body",
        );
        expect(result.warnings).not.toContainEqual({
          code: "layout-fallback",
          pages: [1],
        });
      },
    );

    it.each([OPS.clip, OPS.eoClip])(
      "keeps a transformed full-page rectangular clip editable (%s)",
      async (clip) => {
        browserCanvas();
        const source = fixture(["Visible Chinese 中文"]);
        source.pages[0].getOperatorList = async () => ({
          fnArray: [OPS.transform, clip, OPS.constructPath, OPS.showText],
          argsArray: [
            [2, 0, 0, 2, 0, 0],
            [],
            [
              OPS.endPath,
              [
                new Float32Array([
                  0, 0, 0, 1, 300, 0, 1, 300, 400, 1, 0, 400, 4,
                ]),
              ],
              new Float32Array([0, 0, 300, 400]),
            ],
            [[{ unicode: "Visible Chinese 中文" }]],
          ],
        });
        const result = await convertPdf(file(), {
          kind: "word",
          wordMode,
          task: start().start(),
        });
        const archive = unzipSync(
          new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
        );
        expect(strFromU8(archive["word/document.xml"])).toContain(
          "Visible Chinese 中文",
        );
        expect(result.warnings).not.toContainEqual({
          code: "layout-fallback",
          pages: [1],
        });
      },
    );
  },
);

describe("PDF conversion output and resource lifetime", () => {
  it("exports only selected pages as a UTF-8 text file and reports partial scan pages", async () => {
    const source = fixture(["第一页", "", "第三页"]);
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "text",
      ranges: "3,2",
      task: manager.start(),
    });
    expect(result.outputs[0].name).toBe("报告.txt");
    expect(result.outputs[0].blob.type).toBe("text/plain;charset=utf-8");
    expect(await result.outputs[0].blob.text()).toContain("第三页");
    expect(await result.outputs[0].blob.text()).not.toContain("第一页");
    expect(result.warnings).toEqual([{ code: "partial-text", pages: [2] }]);
    expect(source.getPage.mock.calls.map(([number]) => number)).toEqual([3, 2]);
    expect(source.destroy).toHaveBeenCalledTimes(1);
    expect(source.cleanups[1]).toHaveBeenCalledTimes(1);
    expect(source.cleanups[2]).toHaveBeenCalledTimes(1);
  });
  it("creates a real editable DOCX and releases the PDF after packaging", async () => {
    browserCanvas();
    const source = fixture(["Editable & 中文"]);
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "editable",
      task: manager.start(),
    });
    expect(result.outputs[0].name).toBe("报告.docx");
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).toContain(
      "Editable &amp; 中文",
    );
    expect(strFromU8(archive["word/document.xml"])).toContain("123ABC");
    expect(strFromU8(archive["word/document.xml"])).toContain("SourceHanSerif");
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });
  it("rejects scans with a typed error instead of offering an empty editable document", async () => {
    browserCanvas();
    const source = fixture(["", "   "]);
    const manager = start();
    await expect(
      convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      }),
    ).rejects.toMatchObject({ code: "no-text" });
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });
  it("keeps graphics behind editable text and retains entire scanned pages in mixed documents", async () => {
    const canvases = browserCanvas();
    const source = fixture(["editable", ""]);
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "editable",
      task: manager.start(),
    });
    const filter = source.pages[0].render.mock.calls[0][0].operationsFilter;
    expect(filter).toBeTypeOf("function");
    const operatorList = {
      fnArray: [
        OPS.showText,
        OPS.showSpacedText,
        OPS.nextLineShowText,
        OPS.nextLineSetSpacingShowText,
        OPS.paintImageXObject,
      ],
      argsArray: [],
      lastChunk: true,
      separateAnnots: null,
    };
    expect(
      operatorList.fnArray.map((_, index) => filter!(index, operatorList)),
    ).toEqual([false, false, false, false, true]);
    expect(
      source.pages[1].render.mock.calls[0][0].operationsFilter,
    ).toBeUndefined();
    expect(result.warnings).toEqual([{ code: "partial-text", pages: [2] }]);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
  });
  it("cancels a pending text extraction without publishing results and destroys its document", async () => {
    const source = fixture(["never"]);
    let started!: () => void;
    const extracting = new Promise<void>((resolve) => {
      started = resolve;
    });
    source.pages[0].getTextContent = () => {
      started();
      return new Promise<TextContent>(() => undefined);
    };
    const manager = start();
    const result = convertPdf(file(), { kind: "text", task: manager.start() });
    const assertion = expect(result).rejects.toMatchObject({
      name: "AbortError",
    });
    await extracting;
    manager.cancel();
    await assertion;
    expect(source.destroy).toHaveBeenCalledTimes(1);
    expect(source.cleanups[0]).toHaveBeenCalledTimes(1);
  });
  it("exports JPEG pages with matching names and media types while releasing every canvas", async () => {
    const canvases = browserCanvas();
    const source = fixture(["one", "two", "three"]);
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "images",
      imageType: "jpeg",
      ranges: "3,1",
      scale: 2,
      task: manager.start(),
    });
    expect(
      result.outputs.map((output) => [output.name, output.blob.type]),
    ).toEqual([
      ["报告-page-003.jpg", "image/jpeg"],
      ["报告-page-001.jpg", "image/jpeg"],
    ]);
    expect(result.warnings).toEqual([]);
    expect(canvases).toHaveLength(2);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
    expect(source.pages[2].render.mock.calls[0][0].viewport).toMatchObject({
      width: 1200,
      height: 1600,
    });
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });
  it("packages entirely scanned PDFs as page images in appearance mode", async () => {
    browserCanvas();
    const source = fixture(["", ""]);
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "appearance",
      task: manager.start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const media = Object.keys(archive).filter((name) =>
      name.startsWith("word/media/"),
    );
    expect(media).toHaveLength(2);
    expect(media.every((name) => name.endsWith(".png"))).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(
      source.pages[0].render.mock.calls[0][0].operationsFilter,
    ).toBeUndefined();
  });
  it("rejects an oversized selected set before allocating any page canvases", async () => {
    const canvases = browserCanvas();
    const source = fixture(Array.from({ length: 51 }, () => "text"));
    const manager = start();
    await expect(
      convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      }),
    ).rejects.toMatchObject({ code: "page-limit" });
    expect(canvases).toHaveLength(0);
    expect(source.getPage).not.toHaveBeenCalled();
    expect(source.destroy).toHaveBeenCalledTimes(1);
  });
  it("does not return a stale result when a completion callback cancels its task", async () => {
    fixture(["text"]);
    const manager = start();
    const result = convertPdf(file(), {
      kind: "text",
      task: manager.start(),
      onProgress: (percent) => {
        if (percent === 100) manager.cancel();
      },
    });
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
  it.each([1, 2, 3, 4, 5, 6, 7])(
    "preserves text rendering mode %s as a full-page image without exposing hidden or clipped text",
    async (renderMode) => {
      browserCanvas();
      const source = fixture(["hidden OCR layer"]);
      source.pages[0].getOperatorList = async () => ({
        fnArray: [OPS.setTextRenderingMode, OPS.showText],
        argsArray: [[renderMode], [[{ unicode: "hidden OCR layer" }]]],
        lastChunk: true,
        separateAnnots: null,
      });
      const manager = start();
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      const document = strFromU8(archive["word/document.xml"]);
      expect(document).not.toContain("hidden OCR layer");
      expect(
        Object.keys(archive).filter((name) => name.startsWith("word/media/")),
      ).toHaveLength(1);
      expect(
        source.pages[0].render.mock.calls[0][0].operationsFilter,
      ).toBeUndefined();
      expect(result.warnings).toEqual([
        { code: "layout-fallback", pages: [1] },
      ]);
    },
  );
  it("keeps ordinary pages editable while preserving vertical text pages as full-page images", async () => {
    browserCanvas();
    const source = fixture(["ordinary page", "vertical page"]);
    source.pages[1].getTextContent = async () => {
      const result = content("vertical page");
      result.styles.body.vertical = true;
      return result;
    };
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "editable",
      task: manager.start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    const document = strFromU8(archive["word/document.xml"]);
    expect(document).toContain("ordinary page");
    expect(document).not.toContain("vertical page");
    expect(source.pages[0].render.mock.calls[0][0].operationsFilter).toBeTypeOf(
      "function",
    );
    expect(
      source.pages[1].render.mock.calls[0][0].operationsFilter,
    ).toBeUndefined();
    expect(result.warnings).toEqual([{ code: "layout-fallback", pages: [2] }]);
  });
  it.each([
    {
      name: "45 degree rotation",
      transform: [8.485281, 8.485281, -8.485281, 8.485281, 40, 700],
    },
    { name: "text shear", transform: [12, 0, 3, 12, 40, 700] },
    { name: "horizontal compression", transform: [8, 0, 0, 12, 40, 700] },
  ])(
    "preserves $name as an image while leaving ordinary pages editable",
    async ({ transform }) => {
      browserCanvas();
      const source = fixture(["ordinary page", "special geometry"]);
      source.pages[1].getTextContent = async () =>
        content("special geometry", transform);
      const manager = start();
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      const document = strFromU8(archive["word/document.xml"]);
      expect(document).toContain("ordinary page");
      expect(document).not.toContain("special geometry");
      expect(
        source.pages[0].render.mock.calls[0][0].operationsFilter,
      ).toBeTypeOf("function");
      expect(
        source.pages[1].render.mock.calls[0][0].operationsFilter,
      ).toBeUndefined();
      expect(result.warnings).toEqual([
        { code: "layout-fallback", pages: [2] },
      ]);
    },
  );
  it.each([
    { name: "quarter turns", transform: [0, 12, -12, 0, 40, 700] },
    {
      name: "small matrix rounding errors",
      transform: [12, 0.001, -0.001, 12.06, 40, 700],
    },
  ])(
    "keeps $name editable and ignores geometry attached only to whitespace",
    async ({ transform }) => {
      browserCanvas();
      const source = fixture(["editable geometry"]);
      source.pages[0].getTextContent = async () => {
        const result = content("editable geometry", transform);
        result.items.push(...content("   ", [8, 2, 3, 12, 40, 680]).items);
        return result;
      };
      const manager = start();
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      expect(strFromU8(archive["word/document.xml"])).toContain(
        "editable geometry",
      );
      expect(
        source.pages[0].render.mock.calls[0][0].operationsFilter,
      ).toBeTypeOf("function");
      expect(result.warnings).toEqual([]);
    },
  );
  it.each([
    { original: "ArialMT", family: "Arial", bold: false, italic: false },
    { original: "Arial-BoldMT", family: "Arial", bold: true, italic: false },
    { original: "Arial-ItalicMT", family: "Arial", bold: false, italic: true },
    {
      original: "TimesNewRomanPSMT",
      family: "Times New Roman",
      bold: false,
      italic: false,
    },
    {
      original: "ABCDEF+TimesNewRomanPS-BoldItalicMT",
      family: "Times New Roman",
      bold: true,
      italic: true,
    },
    {
      original: "CourierNewPSMT",
      family: "Courier New",
      bold: false,
      italic: false,
    },
    {
      original: "CourierNewPS-BoldMT",
      family: "Courier New",
      bold: true,
      italic: false,
    },
  ])(
    "maps $original to an installed family while retaining its font style",
    async ({ original, family, bold, italic }) => {
      browserCanvas();
      const source = fixture(["font alias"]);
      source.pages[0].commonObjs.get = () => ({ name: original });
      const manager = start();
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      const document = strFromU8(archive["word/document.xml"]);
      expect(document).toContain(`w:ascii="${family}"`);
      expect(document.includes("<w:b/>")).toBe(bold);
      expect(document.includes("<w:i/>")).toBe(italic);
      expect(result.warnings).toEqual([]);
    },
  );
  it("preserves mixed colors within one extracted text item as an image", async () => {
    browserCanvas();
    const source = fixture(["mixed colors"]);
    source.pages[0].getOperatorList = async () => ({
      fnArray: [
        OPS.setFillRGBColor,
        OPS.showText,
        OPS.setFillRGBColor,
        OPS.showText,
      ],
      argsArray: [
        ["#ff0000"],
        [[{ unicode: "mixed " }]],
        ["#0000ff"],
        [[{ unicode: "colors" }]],
      ],
      lastChunk: true,
      separateAnnots: null,
    });
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "editable",
      task: manager.start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).not.toContain(
      "mixed colors",
    );
    expect(
      source.pages[0].render.mock.calls[0][0].operationsFilter,
    ).toBeUndefined();
    expect(result.warnings).toEqual([{ code: "layout-fallback", pages: [1] }]);
  });
  it("preserves pages with unmatched text colors without turning that text black", async () => {
    browserCanvas();
    const source = fixture(["extracted text"]);
    source.pages[0].getOperatorList = async () => ({
      fnArray: [OPS.showText],
      argsArray: [[[{ unicode: "different text" }]]],
      lastChunk: true,
      separateAnnots: null,
    });
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "editable",
      task: manager.start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).not.toContain(
      "extracted text",
    );
    expect(result.warnings).toEqual([{ code: "layout-fallback", pages: [1] }]);
  });
  it.each([
    { name: "translucent fill", states: [["ca", 0.5]] },
    { name: "Multiply blend mode", states: [["BM", "multiply"]] },
    { name: "active soft mask", states: [["SMask", true]] },
  ])(
    "preserves $name as an image using the PDF.js setGState parameter structure",
    async ({ states }) => {
      browserCanvas();
      const source = fixture(["composited text"]);
      source.pages[0].getOperatorList = async () => ({
        fnArray: [OPS.setGState, OPS.showText],
        argsArray: [[states], [[{ unicode: "composited text" }]]],
        lastChunk: true,
        separateAnnots: null,
      });
      const manager = start();
      const result = await convertPdf(file(), {
        kind: "word",
        wordMode: "editable",
        task: manager.start(),
      });
      const archive = unzipSync(
        new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
      );
      expect(strFromU8(archive["word/document.xml"])).not.toContain(
        "composited text",
      );
      expect(
        source.pages[0].render.mock.calls[0][0].operationsFilter,
      ).toBeUndefined();
      expect(result.warnings).toEqual([
        { code: "layout-fallback", pages: [1] },
      ]);
    },
  );
  it("keeps normal blend mode, opaque fill and disabled soft masks editable", async () => {
    browserCanvas();
    const source = fixture(["ordinary compositing"]);
    source.pages[0].getOperatorList = async () => ({
      fnArray: [OPS.setGState, OPS.showText],
      argsArray: [
        [
          [
            ["ca", 1],
            ["BM", "source-over"],
            ["SMask", false],
          ],
        ],
        [[{ unicode: "ordinary compositing" }]],
      ],
      lastChunk: true,
      separateAnnots: null,
    });
    const manager = start();
    const result = await convertPdf(file(), {
      kind: "word",
      wordMode: "editable",
      task: manager.start(),
    });
    const archive = unzipSync(
      new Uint8Array(await result.outputs[0].blob.arrayBuffer()),
    );
    expect(strFromU8(archive["word/document.xml"])).toContain(
      "ordinary compositing",
    );
    expect(source.pages[0].render.mock.calls[0][0].operationsFilter).toBeTypeOf(
      "function",
    );
    expect(result.warnings).toEqual([]);
  });
});
