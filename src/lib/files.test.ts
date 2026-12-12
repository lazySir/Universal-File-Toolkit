import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadBlob,
  identifyImageType,
  replaceFileExtension,
  sanitizeFileName,
  validateImageFile,
} from "./files";

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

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
