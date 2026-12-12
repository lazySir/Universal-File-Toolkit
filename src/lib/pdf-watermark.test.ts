import { describe, expect, it } from "vitest";
import {
  getPdfWatermarkPlacements,
  validatePdfWatermarkOptions,
  validatePdfWatermarkSettings,
} from "./pdf-watermark";
import type { PdfWatermarkSettings } from "./pdf-types";

const settings: PdfWatermarkSettings = {
  text: "内部资料 Confidential",
  fontSize: 36,
  color: "#64748B",
  opacity: 0.2,
  angle: 30,
  placement: "center",
};

describe("PDF watermark settings", () => {
  it("accepts Unicode text without mutating its spacing", () => {
    const source = { ...settings, text: "  " + "😀".repeat(120) + "  " };
    expect(() => validatePdfWatermarkSettings(source)).not.toThrow();
    expect(source.text).toBe("  " + "😀".repeat(120) + "  ");
  });

  it.each([
    { text: "   " },
    { text: "字".repeat(121) },
    { text: "first\nsecond" },
    { text: "first\rsecond" },
    { text: "first\u2028second" },
    { text: "first\u0000second" },
    { fontSize: 11 },
    { fontSize: 97 },
    { fontSize: NaN },
    { color: "red" },
    { color: "#123" },
    { opacity: 0.049 },
    { opacity: 1.01 },
    { opacity: Infinity },
    { angle: -91 },
    { angle: 91 },
    { angle: NaN },
    { placement: "corner" },
  ])("rejects invalid settings %j", (invalid) => {
    expect(() =>
      validatePdfWatermarkSettings({
        ...settings,
        ...invalid,
      } as PdfWatermarkSettings),
    ).toThrow();
  });
});

describe("PDF watermark displayed geometry", () => {
  const bounds = (
    placement: ReturnType<typeof getPdfWatermarkPlacements>[number],
  ) => {
    const angle = (placement.angle * Math.PI) / 180;
    const width =
      Math.abs(Math.cos(angle)) * placement.width +
      Math.abs(Math.sin(angle)) * placement.height;
    const height =
      Math.abs(Math.sin(angle)) * placement.width +
      Math.abs(Math.cos(angle)) * placement.height;
    return {
      left: placement.centerX - width / 2,
      right: placement.centerX + width / 2,
      top: placement.centerY - height / 2,
      bottom: placement.centerY + height / 2,
    };
  };

  it.each([-90, -45, 0, 30, 90])(
    "fits rotated center stamps at angle %s without changing their ratio",
    (angle) => {
      const placements = getPdfWatermarkPlacements(
        200,
        300,
        600,
        90,
        "center",
        angle,
      );
      expect(placements).toHaveLength(1);
      const stamp = placements[0];
      expect(stamp).toMatchObject({ centerX: 100, centerY: 150, angle });
      expect(stamp.width / stamp.height).toBeCloseTo(600 / 90);
      const box = bounds(stamp);
      expect(box.left).toBeGreaterThanOrEqual(-1e-8);
      expect(box.top).toBeGreaterThanOrEqual(-1e-8);
      expect(box.right).toBeLessThanOrEqual(200 + 1e-8);
      expect(box.bottom).toBeLessThanOrEqual(300 + 1e-8);
    },
  );

  it("does not shrink long text below a readable page size", () => {
    expect(() =>
      getPdfWatermarkPlacements(612, 792, 11_544, 120, "center", 0),
    ).toThrow(/too long|reduce/i);
    expect(
      getPdfWatermarkPlacements(612, 792, 1_200, 48, "center", 0)[0].width,
    ).toBeGreaterThan(0);
    expect(() =>
      getPdfWatermarkPlacements(20, 20, 100, 20, "center", 0),
    ).toThrow(/too long|reduce/i);
  });

  it.each([-90, -30, 0, 45, 90])(
    "tiles angle %s with gaps and a bounded count",
    (angle) => {
      const placements = getPdfWatermarkPlacements(
        612,
        792,
        140,
        24,
        "tile",
        angle,
      );
      expect(placements.length).toBeGreaterThan(1);
      expect(placements.length).toBeLessThanOrEqual(200);
      const boxes = placements.map(bounds);
      boxes.forEach((box, index) => {
        expect(box.left).toBeGreaterThanOrEqual(-1e-8);
        expect(box.top).toBeGreaterThanOrEqual(-1e-8);
        expect(box.right).toBeLessThanOrEqual(612 + 1e-8);
        expect(box.bottom).toBeLessThanOrEqual(792 + 1e-8);
        for (const other of boxes.slice(index + 1))
          expect(
            box.right < other.left ||
              other.right < box.left ||
              box.bottom < other.top ||
              other.bottom < box.top,
          ).toBe(true);
      });
    },
  );

  it("bounds tiny stamps on very large paper before allocating placements", () => {
    expect(
      getPdfWatermarkPlacements(14400, 14400, 1, 1, "tile", 0).length,
    ).toBeLessThanOrEqual(200);
  });

  it.each([
    [0, 300, 100, 20, "center", 0],
    [200, NaN, 100, 20, "center", 0],
    [200, 300, Infinity, 20, "center", 0],
    [200, 300, 100, -1, "center", 0],
    [200, 300, 100, 20, "corner", 0],
    [200, 300, 100, 20, "tile", 91],
  ])("rejects malformed geometry %j", (...args) => {
    expect(() =>
      getPdfWatermarkPlacements(
        ...(args as Parameters<typeof getPdfWatermarkPlacements>),
      ),
    ).toThrow();
  });
});

describe("PDF watermark worker validation", () => {
  const png = Uint8Array.from(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADUlEQVR4nGP4zwBG/wEP+QP9ki6ZFwAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const options = {
    stamp: { bytes: png.buffer, width: 11544, height: 120 },
    opacity: 0.2,
    angle: 30,
    placement: "center" as const,
  };

  it("accepts a valid PNG and logical stamp dimensions for 120 large Unicode characters", () => {
    expect(() => validatePdfWatermarkOptions(options)).not.toThrow();
  });

  it("rejects checksum corruption, oversized header dimensions, and trailing bytes", () => {
    const corrupt = Uint8Array.from(png);
    corrupt[20] ^= 1;
    const large = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAEAEAAAABCAYAAACx4wBCAAAADUlEQVR4nGP4zwBG/wEP+QP9ki6ZFwAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const trailing = new Uint8Array(png.length + 1);
    trailing.set(png);
    expect(() =>
      validatePdfWatermarkOptions({
        ...options,
        stamp: { ...options.stamp, bytes: corrupt.buffer },
      }),
    ).toThrow(/checksum/i);
    expect(() =>
      validatePdfWatermarkOptions({
        ...options,
        stamp: { ...options.stamp, bytes: large.buffer },
      }),
    ).toThrow(/4096|pixel/i);
    expect(() =>
      validatePdfWatermarkOptions({
        ...options,
        stamp: { ...options.stamp, bytes: trailing.buffer },
      }),
    ).toThrow(/image data/i);
  });

  it("requires PNG image-data chunks to remain contiguous", () => {
    const bytes = new DataView(png.buffer);
    const chunks: { type: string; data: Uint8Array }[] = [];
    for (let offset = 8; offset < png.length;) {
      const length = bytes.getUint32(offset);
      chunks.push({
        type: String.fromCharCode(...png.subarray(offset + 4, offset + 8)),
        data: png.slice(offset + 8, offset + 8 + length),
      });
      offset += length + 12;
    }
    const idat = chunks.find((chunk) => chunk.type === "IDAT")!.data;
    const encodePng = (records: typeof chunks) => {
      const output = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
      for (const chunk of records) {
        const type = new TextEncoder().encode(chunk.type);
        const record = new Uint8Array(12 + chunk.data.length);
        const view = new DataView(record.buffer);
        view.setUint32(0, chunk.data.length);
        record.set(type, 4);
        record.set(chunk.data, 8);
        const crcBytes = record.subarray(4, 8 + chunk.data.length);
        let crc = 0xffffffff;
        for (const byte of crcBytes) {
          crc ^= byte;
          for (let bit = 0; bit < 8; bit++)
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
        view.setUint32(8 + chunk.data.length, (crc ^ 0xffffffff) >>> 0);
        output.push(record);
      }
      const length = output.reduce((sum, part) => sum + part.length, 0);
      const encoded = new Uint8Array(length);
      let cursor = 0;
      for (const part of output) {
        encoded.set(part, cursor);
        cursor += part.length;
      }
      return encoded.buffer;
    };
    const malformed = [
      [
        chunks[0],
        { type: "IDAT", data: idat.slice(0, 3) },
        { type: "tEXt", data: new TextEncoder().encode("k\0v") },
        { type: "IDAT", data: idat.slice(3) },
        chunks[chunks.length - 1],
      ],
      [
        chunks[0],
        { type: "IDAT", data: new Uint8Array() },
        { type: "tEXt", data: new TextEncoder().encode("k\0v") },
        { type: "IDAT", data: idat },
        chunks[chunks.length - 1],
      ],
    ];
    for (const records of malformed)
      expect(() =>
        validatePdfWatermarkOptions({
          ...options,
          stamp: { ...options.stamp, bytes: encodePng(records) },
        }),
      ).toThrow(/IDAT|contiguous/i);
  });

  it.each([
    { width: 14401 },
    { height: 1025 },
    { width: Infinity },
    { height: 0 },
  ])("rejects invalid logical stamp dimensions %j", (dimensions) => {
    expect(() =>
      validatePdfWatermarkOptions({
        ...options,
        stamp: { ...options.stamp, ...dimensions },
      }),
    ).toThrow(/dimensions/i);
  });

  it("rejects non-PNG data and oversized buffers before decoding", () => {
    const stamp = { bytes: new ArrayBuffer(32), width: 100, height: 20 };
    const options = {
      stamp,
      opacity: 0.2,
      angle: 30,
      placement: "center" as const,
    };
    expect(() => validatePdfWatermarkOptions(options)).toThrow(/PNG/i);
    expect(() =>
      validatePdfWatermarkOptions({
        ...options,
        stamp: { ...stamp, bytes: new ArrayBuffer(4 * 1024 * 1024 + 1) },
      }),
    ).toThrow(/PNG|4 MB/i);
    expect(() => validatePdfWatermarkOptions(undefined)).toThrow(/watermark/i);
  });
});
