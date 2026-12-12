import { afterEach, describe, expect, it, vi } from "vitest";
import { renderPdfWatermarkStamp } from "./pdf-watermark-render";
import type { PdfWatermarkSettings } from "./pdf-types";

const settings: PdfWatermarkSettings = {
  text: "  内部资料 Draft  ",
  fontSize: 24,
  color: "#356abc",
  opacity: 0.25,
  angle: 45,
  placement: "center",
};

function canvasFixture(
  metrics: Partial<TextMetrics> = {},
  result: Blob | null = new Blob([new Uint8Array([137, 80, 78, 71])], {
    type: "image/png",
  }),
  ready = Promise.resolve(),
) {
  const context = {
    font: "",
    textAlign: "",
    textBaseline: "",
    fillStyle: "",
    measureText: vi.fn(() => ({
      width: 140,
      actualBoundingBoxLeft: 9,
      actualBoundingBoxRight: 151,
      actualBoundingBoxAscent: 42,
      actualBoundingBoxDescent: 12,
      ...metrics,
    })),
    fillText: vi.fn(),
    scale: vi.fn(),
  };
  const allocations: [number, number][] = [];
  let width = 1;
  let height = 1;
  const canvas = {
    get width() {
      return width;
    },
    set width(value: number) {
      width = value;
      allocations.push([width, height]);
    },
    get height() {
      return height;
    },
    set height(value: number) {
      height = value;
      allocations.push([width, height]);
    },
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: BlobCallback) => callback(result)),
  };
  vi.stubGlobal("document", {
    fonts: { ready },
    createElement: vi.fn(() => canvas),
  });
  return { context, canvas, allocations };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("local PDF watermark text rendering", () => {
  it("keeps overhanging mixed-language glyphs inside a transparent PNG at twice the PDF size", async () => {
    const { context, canvas } = canvasFixture();
    const result = await renderPdfWatermarkStamp(settings);
    expect(result.width).toBe(86);
    expect(result.height).toBe(33);
    expect(new Uint8Array(result.bytes)).toEqual(
      new Uint8Array([137, 80, 78, 71]),
    );
    expect(context.fillText).toHaveBeenCalledWith("内部资料 Draft", 15, 48);
    expect(context.font).toContain("600 48px");
    expect(context.fillStyle).toBe("#356abc");
    expect(canvas.toBlob).toHaveBeenCalledWith(
      expect.any(Function),
      "image/png",
    );
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it("waits for local fonts before measuring a watermark", async () => {
    let resolveFonts!: () => void;
    const fontsReady = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    const { context } = canvasFixture({}, undefined, fontsReady);
    const pending = renderPdfWatermarkStamp(settings);
    await Promise.resolve();
    expect(context.measureText).not.toHaveBeenCalled();
    resolveFonts();
    await pending;
    expect(context.measureText).toHaveBeenCalledWith("内部资料 Draft");
  });

  it("rejects excessive text bounds before allocating a large canvas", async () => {
    const { allocations, canvas } = canvasFixture({
      width: 1_000_000,
      actualBoundingBoxRight: 1_000_000,
    });
    await expect(renderPdfWatermarkStamp(settings)).rejects.toMatchObject({
      code: "watermark-render",
    });
    expect(
      allocations.every(([width, height]) => width * height <= 4_000_000),
    ).toBe(true);
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it("keeps all 120 Chinese characters at the largest font while limiting raster allocation", async () => {
    const { context, allocations } = canvasFixture({
      width: 23_040,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: 23_040,
      actualBoundingBoxAscent: 180,
      actualBoundingBoxDescent: 48,
    });
    const text = "印".repeat(120);
    const result = await renderPdfWatermarkStamp({
      ...settings,
      text,
      fontSize: 96,
    });
    expect(result.width).toBe(11_544);
    expect(result.height).toBe(138);
    expect(context.fillText).toHaveBeenCalledWith(text, 24, 204);
    expect(context.scale).toHaveBeenCalledWith(4096 / 23_088, 48 / 276);
    expect(
      allocations.every(
        ([width, height]) =>
          width <= 4096 && height <= 4096 && width * height <= 4_000_000,
      ),
    ).toBe(true);
  });

  it("reports PNG encoding failure and releases its canvas", async () => {
    const { canvas } = canvasFixture({}, null);
    await expect(renderPdfWatermarkStamp(settings)).rejects.toMatchObject({
      code: "watermark-render",
    });
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });
});
