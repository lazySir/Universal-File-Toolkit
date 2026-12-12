import { afterEach, describe, expect, it, vi } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import type {
  PDFOperatorList,
  RenderParameters,
} from "pdfjs-dist/types/src/display/api";
import { createPdfTaskManager, PDF_RENDER_LIMITS } from "./pdf-runtime";
import { extractPdfPictures } from "./pdf-pictures";

const OPS = vi.hoisted(() => ({
  save: 10,
  restore: 11,
  transform: 12,
  showText: 44,
  showSpacedText: 45,
  nextLineShowText: 46,
  nextLineSetSpacingShowText: 47,
  setTextRenderingMode: 38,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
  paintInlineImageXObjectGroup: 87,
  paintImageXObjectRepeat: 88,
  paintImageMaskXObject: 83,
  paintImageMaskXObjectGroup: 84,
  paintImageMaskXObjectRepeat: 89,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  beginGroup: 76,
  endGroup: 77,
  clip: 29,
  eoClip: 30,
  constructPath: 91,
  endPath: 28,
}));
vi.mock("./pdfjs-loader", () => ({ pdfjsApi: async () => ({ OPS }) }));
const managers: ReturnType<typeof createPdfTaskManager>[] = [];
const start = () => {
  const manager = createPdfTaskManager();
  managers.push(manager);
  return { manager, task: manager.start() };
};
afterEach(() => {
  managers.forEach((m) => m.cancel());
  managers.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
const list = (fnArray: number[], argsArray: unknown[][]): PDFOperatorList => ({
  fnArray,
  argsArray,
});
const pictureOps = (matrix = [120, 0, 0, 80, 40, 600]) =>
  list(
    [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore],
    [[], matrix, ["photo"], []],
  );

function canvasEnvironment(pending = false, blank = false) {
  const canvases: {
    width: number;
    height: number;
    context: {
      drawImage: ReturnType<typeof vi.fn>;
      getImageData: ReturnType<typeof vi.fn>;
    };
    toBlob: ReturnType<typeof vi.fn>;
  }[] = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const context = {
        drawImage: vi.fn(),
        getImageData: vi.fn(() => ({
          data: blank
            ? Uint8ClampedArray.of(255, 255, 255, 255)
            : Uint8ClampedArray.of(12, 34, 56, 255),
        })),
      };
      const canvas = {
        width: 0,
        height: 0,
        context,
        getContext: () => context,
        toBlob: vi.fn((callback: (blob: Blob) => void) => {
          if (!pending)
            callback(
              new Blob([Uint8Array.of(137, 80, 78, 71)], { type: "image/png" }),
            );
        }),
      };
      canvases.push(canvas);
      return canvas;
    },
  });
  return canvases;
}
function fixture() {
  const cancel = vi.fn();
  const render = vi.fn((_parameters: RenderParameters) => ({
    promise: Promise.resolve(),
    cancel,
  }));
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
      transform: [scale, 0, 0, -scale, 0, 800 * scale],
    }),
    render,
  } as unknown as PDFPageProxy;
  return { page, render, cancel };
}

describe("visible PDF picture extraction", () => {
  it("does not allocate or render pages without actual image paints", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    expect(
      await extractPdfPictures(
        page,
        list([OPS.showText], [[[{ unicode: "body" }]]]),
        viewport,
        task,
        { pixels: 0, bytes: 0 },
      ),
    ).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
  });

  it("crops photos from the complete visible render without removing covering text paints", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    const budget = { pixels: 0, bytes: 0 };
    const operators = pictureOps();
    operators.fnArray.unshift(OPS.clip, OPS.constructPath, OPS.showText);
    operators.argsArray.unshift(
      [],
      [OPS.endPath, [], [0, 0, 600, 800]],
      [[{ unicode: "body" }]],
    );
    const result = await extractPdfPictures(
      page,
      operators,
      viewport,
      task,
      budget,
    );
    expect(result).toEqual([
      {
        bytes: Uint8Array.of(137, 80, 78, 71),
        type: "png",
        x: 40,
        y: 120,
        width: 120,
        height: 80,
      },
    ]);
    const parameters = render.mock.calls[0][0];
    expect(parameters.operationsFilter).toBeUndefined();
    expect(canvases[1].context.drawImage).toHaveBeenCalledWith(
      canvases[0],
      60,
      180,
      180,
      120,
      0,
      0,
      180,
      120,
    );
    expect(budget.bytes).toBe(4);
    expect(budget.pixels).toBe(600 * 1.5 * 800 * 1.5 + 180 * 120);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
  });

  it("excludes a scan inside page margins when its pixels contain editable recognized body text", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    const result = await extractPdfPictures(
      page,
      pictureOps([480, 0, 0, 640, 60, 80]),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
      [
        {
          text: "Recognized body",
          x: 100,
          y: 100,
          width: 200,
          height: 12,
          fontSize: 12,
        },
      ],
    );
    expect(result).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
  });

  it("retains independent inline atlas pictures with their page transforms", async () => {
    canvasEnvironment();
    const { page } = fixture();
    const { task } = start();
    const result = await extractPdfPictures(
      page,
      list(
        [OPS.transform, OPS.paintInlineImageXObjectGroup],
        [
          [2, 0, 0, 2, 10, 20],
          [
            { width: 500, height: 300 },
            [
              {
                transform: [40, 0, 0, 20, 30, 300],
                x: 100,
                y: 50,
                w: 80,
                h: 40,
              },
              {
                transform: new Float32Array([0, 30, -20, 0, 200, 300]),
                x: 200,
                y: 80,
                w: 40,
                h: 60,
              },
            ],
          ],
        ],
      ),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
    );
    expect(
      result.map(({ x, y, width, height }) => ({ x, y, width, height })),
    ).toEqual([
      { x: 370, y: 120, width: 40, height: 60 },
      { x: 70, y: 140, width: 80, height: 40 },
    ]);
  });

  it("retains a single stencil illustration using its visible page region", async () => {
    canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    const result = await extractPdfPictures(
      page,
      list(
        [OPS.transform, OPS.paintImageMaskXObject],
        [[120, 0, 0, 80, 40, 600], [{ data: "mask", width: 30, height: 20 }]],
      ),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ x: 40, y: 120, width: 120, height: 80 });
    expect(render.mock.calls[0][0].operationsFilter).toBeUndefined();
  });

  it("retains grouped stencil illustrations with rotated unit bounds", async () => {
    canvasEnvironment();
    const { page } = fixture();
    const { task } = start();
    const result = await extractPdfPictures(
      page,
      list(
        [OPS.paintImageMaskXObjectGroup],
        [
          [
            [
              {
                data: "mask",
                width: 30,
                height: 20,
                transform: [0, 80, -120, 0, 160, 600],
              },
            ],
          ],
        ],
      ),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ x: 40, y: 120, width: 120, height: 80 });
  });

  it("retains repeated stencil illustrations with skew and independent positions", async () => {
    canvasEnvironment();
    const { page } = fixture();
    const { task } = start();
    const result = await extractPdfPictures(
      page,
      list(
        [OPS.paintImageMaskXObjectRepeat],
        [
          [
            { data: "mask", width: 30, height: 20 },
            40,
            20,
            -20,
            60,
            new Float32Array([60, 600, 200, 600]),
          ],
        ],
      ),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
    );
    expect(
      result.map(({ x, y, width, height }) => ({ x, y, width, height })),
    ).toEqual([
      { x: 40, y: 120, width: 60, height: 80 },
      { x: 180, y: 120, width: 60, height: 80 },
    ]);
  });

  it.each([
    [
      "inline atlas",
      OPS.paintInlineImageXObjectGroup,
      [
        {},
        Array.from({ length: 65 }, () => ({
          transform: [120, 0, 0, 80, 40, 600],
        })),
      ],
    ],
    [
      "mask group",
      OPS.paintImageMaskXObjectGroup,
      [
        Array.from({ length: 65 }, () => ({
          transform: [120, 0, 0, 80, 40, 600],
        })),
      ],
    ],
    [
      "mask repeat",
      OPS.paintImageMaskXObjectRepeat,
      [{}, 120, 0, 0, 80, new Float32Array(130)],
    ],
  ])(
    "bounds %s input work before rendering",
    async (_label, operation, args) => {
      const canvases = canvasEnvironment();
      const { page, render } = fixture();
      const { task } = start();
      expect(
        await extractPdfPictures(
          page,
          list([operation as number], [args as unknown[]]),
          viewport,
          task,
          { pixels: 0, bytes: 0 },
        ),
      ).toEqual([]);
      expect(render).not.toHaveBeenCalled();
      expect(canvases).toHaveLength(0);
    },
  );

  it("excludes hidden grouped and stencil images using the full visible render", async () => {
    canvasEnvironment(false, true);
    const { page, render } = fixture();
    const { task } = start();
    expect(
      await extractPdfPictures(
        page,
        list(
          [OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup],
          [
            [
              {},
              [
                {
                  transform: [120, 0, 0, 80, 40, 600],
                  x: 0,
                  y: 0,
                  w: 30,
                  h: 20,
                },
              ],
            ],
            [
              [
                {
                  transform: [120, 0, 0, 80, 240, 600],
                  width: 30,
                  height: 20,
                  data: "mask",
                },
              ],
            ],
          ],
        ),
        viewport,
        task,
        { pixels: 0, bytes: 0 },
      ),
    ).toEqual([]);
    expect(render.mock.calls[0][0].operationsFilter).toBeUndefined();
  });

  it("does not replace invalid grouped image transforms with the parent bounds", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    expect(
      await extractPdfPictures(
        page,
        list(
          [
            OPS.transform,
            OPS.paintInlineImageXObjectGroup,
            OPS.paintImageMaskXObjectRepeat,
          ],
          [
            [120, 0, 0, 80, 40, 600],
            [{}, [{ transform: [1, 0, 0, NaN, 0, 0] }]],
            [{}, Infinity, 0, 0, 1, [0, 0]],
          ],
        ),
        viewport,
        task,
        { pixels: 0, bytes: 0 },
      ),
    ).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
  });

  it("excludes image regions covered by editable native text instead of uncovering their hidden pixels", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    const operators = pictureOps();
    operators.fnArray.push(OPS.showText);
    operators.argsArray.push([[{ unicode: "██████" }]]);
    const result = await extractPdfPictures(
      page,
      operators,
      viewport,
      task,
      { pixels: 0, bytes: 0 },
      [{ text: "██████", x: 60, y: 140, width: 80, height: 20, fontSize: 20 }],
    );
    expect(result).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
  });

  it("tracks rotations and limits Form image bounds to its visible box", async () => {
    canvasEnvironment();
    const { page } = fixture();
    const { task } = start();
    const operators = list(
      [
        OPS.paintFormXObjectBegin,
        OPS.transform,
        OPS.paintImageXObject,
        OPS.paintFormXObjectEnd,
      ],
      [[null, [50, 590, 100, 700]], [0, 80, -120, 0, 160, 600], ["photo"], []],
    );
    const result = await extractPdfPictures(page, operators, viewport, task, {
      pixels: 0,
      bytes: 0,
    });
    expect(
      result.map(({ x, y, width, height }) => ({ x, y, width, height })),
    ).toEqual([{ x: 50, y: 120, width: 50, height: 80 }]);
  });

  it("does not return hidden or completely covered image regions", async () => {
    canvasEnvironment(false, true);
    const { page } = fixture();
    const { task } = start();
    expect(
      await extractPdfPictures(page, pictureOps(), viewport, task, {
        pixels: 0,
        bytes: 0,
      }),
    ).toEqual([]);
  });

  it("excludes full-page scans and tiled page backgrounds before rendering", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    expect(
      await extractPdfPictures(
        page,
        pictureOps([600, 0, 0, 800, 0, 0]),
        viewport,
        task,
        { pixels: 0, bytes: 0 },
      ),
    ).toEqual([]);
    const operators = list(
      [
        OPS.save,
        OPS.transform,
        OPS.paintImageXObject,
        OPS.restore,
        OPS.save,
        OPS.transform,
        OPS.paintImageXObject,
        OPS.restore,
      ],
      [
        [],
        [600, 0, 0, 400, 0, 0],
        ["slice1"],
        [],
        [],
        [600, 0, 0, 400, 0, 400],
        ["slice2"],
        [],
      ],
    );
    expect(
      await extractPdfPictures(page, operators, viewport, task, {
        pixels: 0,
        bytes: 0,
      }),
    ).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
  });

  it("retains a full-page original photo when recognition explicitly finds no body text", async () => {
    canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    const pictures = await extractPdfPictures(
      page,
      pictureOps([600, 0, 0, 800, 0, 0]),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
      [],
    );
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toMatchObject({ x: 0, y: 0, width: 600, height: 800 });
    expect(render.mock.calls[0][0].operationsFilter).toBeUndefined();
  });

  it("refuses unsafe text clipping and complex group transforms without leaking raw pixels", async () => {
    canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    const operators = pictureOps();
    operators.fnArray.unshift(OPS.setTextRenderingMode);
    operators.argsArray.unshift([7]);
    expect(
      await extractPdfPictures(page, operators, viewport, task, {
        pixels: 0,
        bytes: 0,
      }),
    ).toEqual([]);
    expect(
      await extractPdfPictures(
        page,
        list(
          [OPS.beginGroup, ...pictureOps().fnArray, OPS.endGroup],
          [[{ matrix: [1, 0, 0, 1, 0, 0] }], ...pictureOps().argsArray, []],
        ),
        viewport,
        task,
        { pixels: 0, bytes: 0 },
      ),
    ).toEqual([]);
    expect(render).not.toHaveBeenCalled();
  });

  it("enforces cumulative pixel budgets before canvas allocation", async () => {
    const canvases = canvasEnvironment();
    const { page, render } = fixture();
    const { task } = start();
    await expect(
      extractPdfPictures(page, pictureOps(), viewport, task, {
        pixels: PDF_RENDER_LIMITS.maxTotalExportPixels,
        bytes: 0,
      }),
    ).rejects.toThrow(/memory|pixels/i);
    expect(render).not.toHaveBeenCalled();
    expect(canvases).toHaveLength(0);
  });

  it("counts encoded picture bytes before retaining their buffers", async () => {
    const canvases = canvasEnvironment();
    const { page } = fixture();
    const { task } = start();
    await expect(
      extractPdfPictures(page, pictureOps(), viewport, task, {
        pixels: 0,
        bytes: PDF_RENDER_LIMITS.maxExportBytes - 1,
      }),
    ).rejects.toThrow(/memory/i);
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
  });

  it("merges overlapping image paints rather than embedding duplicated illustration regions", async () => {
    canvasEnvironment();
    const { page } = fixture();
    const { task } = start();
    const first = pictureOps(),
      second = pictureOps([80, 0, 0, 80, 120, 600]);
    const result = await extractPdfPictures(
      page,
      list(
        [...first.fnArray, ...second.fnArray],
        [...first.argsArray, ...second.argsArray],
      ),
      viewport,
      task,
      { pixels: 0, bytes: 0 },
    );
    expect(
      result.map(({ x, y, width, height }) => ({ x, y, width, height })),
    ).toEqual([{ x: 40, y: 120, width: 160, height: 80 }]);
  });

  it("releases render and crop canvases when cancelled during image encoding", async () => {
    const canvases = canvasEnvironment(true);
    const { page } = fixture();
    const { task, manager } = start();
    const promise = extractPdfPictures(page, pictureOps(), viewport, task, {
      pixels: 0,
      bytes: 0,
    });
    for (
      let index = 0;
      index < 10 && !canvases.some((canvas) => canvas.toBlob.mock.calls.length);
      index++
    )
      await Promise.resolve();
    manager.cancel();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(
      canvases.every((canvas) => canvas.width === 0 && canvas.height === 0),
    ).toBe(true);
  });
});
