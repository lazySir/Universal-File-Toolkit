import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadBlob,
  identifyImageType,
  preflightImageDimensions,
  replaceFileExtension,
  sanitizeFileName,
  validateImageFile,
} from "./files";

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function webpChunk(type: string, payload: number[]): Uint8Array {
  const paddedLength = payload.length + (payload.length & 1);
  const bytes = new Uint8Array(20 + paddedLength);
  bytes.set([82, 73, 70, 70]);
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  bytes.set([87, 69, 66, 80], 8);
  bytes.set(
    [...type].map((char) => char.charCodeAt(0)),
    12,
  );
  new DataView(bytes.buffer).setUint32(16, payload.length, true);
  bytes.set(payload, 20);
  return bytes;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("safe file handling", () => {
  it("keeps the whole output extension with or without a leading dot", () => {
    expect(replaceFileExtension("photo.png", "jpg")).toBe("photo.jpg");
    expect(replaceFileExtension("photo.png", ".webp")).toBe("photo.webp");
    expect(replaceFileExtension("photo", "png")).toBe("photo.png");
  });

  it("removes unsafe path/control characters and Windows device names", () => {
    expect(
      sanitizeFileName("folder\\photo/" + String.fromCharCode(0) + ".png"),
    ).toBe("folder_photo__.png");
    expect(sanitizeFileName(" .. ")).toBe("download");
    expect(sanitizeFileName("CON.txt")).toBe("_CON.txt");
    expect(sanitizeFileName("NUL")).toBe("_NUL");
  });

  it("detects signatures and validates content, MIME, extension, and limits", async () => {
    expect(await identifyImageType(new Blob([png]))).toBe("image/png");
    expect(
      await validateImageFile(
        new File([png], "image.png", { type: "image/png" }),
      ),
    ).toEqual({ valid: true });
    expect(
      (
        await validateImageFile(
          new File([png], "image.jpg", { type: "image/jpeg" }),
        )
      ).reason,
    ).toBe("signature-mismatch");
    expect((await validateImageFile(new File([png], "image.jpg"))).reason).toBe(
      "signature-mismatch",
    );
    expect(
      (await validateImageFile(new File([png], "image.png"), { maxBytes: 2 }))
        .reason,
    ).toBe("too-large");
    expect((await validateImageFile(new File([], "empty.png"))).reason).toBe(
      "empty",
    );
    expect(
      (await validateImageFile(new File(["GIF8xx"], "bad.gif"))).valid,
    ).toBe(false);
  });

  it("reads supported image headers without decoding their pixels", async () => {
    expect(
      await preflightImageDimensions(new Blob([pngHeader(640, 480)])),
    ).toEqual({
      width: 640,
      height: 480,
    });

    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11,
      0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00,
      0x03, 0x11, 0x00,
    ]);
    expect(await preflightImageDimensions(new Blob([jpeg]))).toEqual({
      width: 640,
      height: 480,
    });

    const gif = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x80, 0x02, 0xe0, 0x01,
    ]);
    expect(await preflightImageDimensions(new Blob([gif]))).toEqual({
      width: 640,
      height: 480,
    });

    const bmpCore = new Uint8Array(26);
    bmpCore.set([0x42, 0x4d]);
    new DataView(bmpCore.buffer).setUint32(14, 12, true);
    new DataView(bmpCore.buffer).setUint16(18, 640, true);
    new DataView(bmpCore.buffer).setUint16(20, 480, true);
    expect(await preflightImageDimensions(new Blob([bmpCore]))).toEqual({
      width: 640,
      height: 480,
    });

    const bmpInfo = new Uint8Array(54);
    bmpInfo.set([0x42, 0x4d]);
    new DataView(bmpInfo.buffer).setUint32(14, 40, true);
    new DataView(bmpInfo.buffer).setInt32(18, 640, true);
    new DataView(bmpInfo.buffer).setInt32(22, -480, true);
    expect(await preflightImageDimensions(new Blob([bmpInfo]))).toEqual({
      width: 640,
      height: 480,
    });

    const vp8x = webpChunk("VP8X", [0, 0, 0, 0, 0x7f, 1, 0, 0xdf, 1, 0]);
    expect(await preflightImageDimensions(new Blob([vp8x]))).toEqual({
      width: 384,
      height: 480,
    });

    const vp8 = webpChunk(
      "VP8 ",
      [0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01],
    );
    expect(await preflightImageDimensions(new Blob([vp8]))).toEqual({
      width: 640,
      height: 480,
    });

    const vp8l = webpChunk("VP8L", [0x2f, 0x8f, 0x41, 0x02, 0x00]);
    expect(await preflightImageDimensions(new Blob([vp8l]))).toEqual({
      width: 400,
      height: 10,
    });

    const largeVp8x = new Uint8Array(30);
    largeVp8x.set([82, 73, 70, 70]);
    const largeVp8xView = new DataView(largeVp8x.buffer);
    largeVp8xView.setUint32(4, 1_000_012, true);
    largeVp8x.set([87, 69, 66, 80], 8);
    largeVp8x.set([86, 80, 56, 88], 12);
    largeVp8xView.setUint32(16, 1_000_000, true);
    largeVp8x.set([0, 0, 0, 0, 0x10, 0x27, 0, 0x9f, 0x0f, 0], 20);
    await expect(
      preflightImageDimensions(new Blob([largeVp8x])),
    ).rejects.toThrow("40 megapixel");
  });

  it("rejects oversized and obviously malformed dimensions before decoding", async () => {
    await expect(
      preflightImageDimensions(new Blob([pngHeader(10_001, 4_000)])),
    ).rejects.toThrow("40 megapixel");
    await expect(
      preflightImageDimensions(new Blob([pngHeader(0, 480)])),
    ).rejects.toThrow("invalid dimensions");
    await expect(
      preflightImageDimensions(
        new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]),
      ),
    ).rejects.toThrow("truncated header");
    await expect(
      preflightImageDimensions(
        new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 1])]),
      ),
    ).rejects.toThrow("invalid header");
  });

  it("leaves formats without a reliably available header dimension for the decoder", async () => {
    const jpegWithoutFrame = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]);
    expect(
      await preflightImageDimensions(new Blob([jpegWithoutFrame])),
    ).toBeUndefined();
  });

  it("always removes download anchors and revokes object URLs when click fails", () => {
    vi.useFakeTimers();
    const remove = vi.fn();
    const append = vi.fn();
    const revoke = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:download");
    vi.stubGlobal("document", {
      createElement: () => ({
        style: {},
        click: () => {
          throw new Error("click failed");
        },
        remove,
      }),
      body: { append },
    });
    vi.stubGlobal("window", { setTimeout });
    expect(() => downloadBlob(new Blob(["result"]), "result.txt")).toThrow(
      "click failed",
    );
    expect(remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:download");
  });
});
