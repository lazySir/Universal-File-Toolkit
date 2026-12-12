import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeImage, imageGeometry, type ImageOptions } from "./image";

const defaults: ImageOptions = {
  format: "image/png",
  quality: 0.82,
  width: 0,
  height: 0,
  keepRatio: true,
  rotation: 0,
  cropPercent: 0,
  watermark: "",
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("image output geometry", () => {
  it("preserves dimensions when rotating and cropping without resizing", () => {
    expect(
      imageGeometry(1200, 800, { ...defaults, rotation: 90 }),
    ).toMatchObject({ width: 800, height: 1200 });
    expect(
      imageGeometry(1200, 800, { ...defaults, cropPercent: 10 }),
    ).toMatchObject({ width: 960, height: 640, cropX: 120, cropY: 80 });
  });

  it("applies aspect ratio while resizing", () => {
    expect(imageGeometry(1200, 800, { ...defaults, width: 600 })).toMatchObject(
      { width: 600, height: 400 },
    );
    expect(
      imageGeometry(1200, 800, {
        ...defaults,
        width: 600,
        height: 300,
        keepRatio: false,
      }),
    ).toMatchObject({ width: 600, height: 300 });
  });

  it("rejects invalid numeric values and oversized derived dimensions", () => {
    expect(() =>
      imageGeometry(100, 100, { ...defaults, width: Number.NaN }),
    ).toThrow("finite");
    expect(() => imageGeometry(1, 8192, { ...defaults, width: 8192 })).toThrow(
      "8192",
    );
    expect(() => imageGeometry(9000, 1, defaults)).toThrow("8192");
    expect(() => imageGeometry(100, 100, { ...defaults, width: -1 })).toThrow(
      "range",
    );
  });
});

describe("image decoding cleanup", () => {
  it("closes a bitmap that finishes decoding after cancellation", async () => {
    vi.useFakeTimers();
    let complete!: (bitmap: ImageBitmap) => void;
    vi.stubGlobal(
      "createImageBitmap",
      () =>
        new Promise<ImageBitmap>((resolve) => {
          complete = resolve;
        }),
    );
    const controller = new AbortController();
    const result = decodeImage(new Blob(["image"]), controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    const close = vi.fn();
    complete({ close } as unknown as ImageBitmap);
    await Promise.resolve();
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses an HTML image fallback and releases its temporary object URL", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("createImageBitmap", undefined);
    const images: {
      src: string;
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }[] = [];
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        naturalWidth = 100;
        naturalHeight = 80;
        onload = null;
        onerror = null;
        constructor() {
          images.push(this);
        }
      },
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fallback");
    const revoke = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const result = decodeImage(
      new Blob(["image"]),
      new AbortController().signal,
    );
    images[0].onload?.();
    const decoded = await result;
    expect(decoded).toMatchObject({ width: 100, height: 80 });
    expect(revoke).toHaveBeenCalledWith("blob:fallback");
    expect(vi.getTimerCount()).toBe(0);
    decoded.close();
    expect(images[0].src).toBe("");
  });
});
