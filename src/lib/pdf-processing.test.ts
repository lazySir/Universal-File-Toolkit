import { describe, expect, it } from "vitest";
import {
  concatTransformationMatrix,
  decodePDFRawStream,
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFPage,
} from "pdf-lib";
import { parsePageGroups, processPdf } from "./pdf-processing";
import type { PdfWatermarkOptions } from "./pdf-types";

const watermarkPng = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADUlEQVR4nGP4zwBG/wEP+QP9ki6ZFwAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const watermark: PdfWatermarkOptions = {
  stamp: { bytes: watermarkPng.buffer, width: 80, height: 20 },
  opacity: 0.2,
  angle: 30,
  placement: "center",
};

function pdfFile(bytes: Uint8Array, name = "sample.pdf") {
  return Object.assign(new Blob([Uint8Array.from(bytes).buffer]), {
    name,
  }) as File;
}

function pageStreams(page: PDFPage): string[] {
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray()
      : contents
        ? [contents]
        : [];
  return streams.map((ref) => {
    const stream = page.doc.context.lookup(ref);
    if (!(stream instanceof PDFRawStream))
      throw new Error("Expected a saved PDF content stream.");
    return new TextDecoder().decode(decodePDFRawStream(stream).decode());
  });
}

type Matrix = [number, number, number, number, number, number];
function imageMatrices(page: PDFPage): Matrix[] {
  const matrices: Matrix[] = [];
  const stack: Matrix[] = [];
  let current: Matrix = [1, 0, 0, 1, 0, 0];
  const tokens = pageStreams(page).join("\n").trim().split(/\s+/);
  tokens.forEach((token, index) => {
    if (token === "q") stack.push([...current]);
    if (token === "Q") current = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    if (token === "cm") {
      const next = tokens.slice(index - 6, index).map(Number);
      const [a, b, c, d, e, f] = current;
      current = [
        a * next[0] + c * next[1],
        b * next[0] + d * next[1],
        a * next[2] + c * next[3],
        b * next[2] + d * next[3],
        a * next[4] + c * next[5] + e,
        b * next[4] + d * next[5] + f,
      ];
    }
    if (token === "Do" && tokens[index - 1]?.startsWith("/Image"))
      matrices.push([...current]);
  });
  return matrices;
}

describe("PDF page range parsing", () => {
  it("expands individual pages and ranges to zero-based indexes", () => {
    expect(parsePageGroups("1-3, 5", 5)).toEqual([[0, 1, 2], [4]]);
  });

  it("rejects empty, malformed, reversed, and out-of-range input", () => {
    expect(() => parsePageGroups("", 5)).toThrow(/Enter one or more/);
    expect(() => parsePageGroups("1-x", 5)).toThrow(/Invalid page range/);
    expect(() => parsePageGroups("4-2", 5)).toThrow(/between 1 and 5/);
    expect(() => parsePageGroups("1, 6", 5)).toThrow(/between 1 and 5/);
    expect(() => parsePageGroups("1-1000, 1-1000", 1000)).toThrow(
      /no more than 1000 pages/,
    );
  });
});

describe("PDF watermark processing", () => {
  it("watermarks selected pages once while preserving page count and original streams", async () => {
    const source = await PDFDocument.create();
    for (let index = 0; index < 3; index++) {
      const page = source.addPage([200 + index, 300]);
      page.drawText("Original page " + (index + 1), {
        x: 20,
        y: 250,
        size: 12,
      });
    }
    const sourceBytes = await source.save();
    const original = await PDFDocument.load(sourceBytes);
    const progress: number[] = [];
    const outputs = await processPdf(
      "watermark",
      [pdfFile(sourceBytes)],
      { ranges: "1, 1, 3", watermark },
      (value) => progress.push(value),
    );
    expect(outputs).toHaveLength(1);
    expect(outputs[0].name).toBe("sample-watermarked.pdf");
    const result = await PDFDocument.load(outputs[0].buffer);
    expect(result.getPageCount()).toBe(3);
    expect(result.getPages().map((page) => imageMatrices(page).length)).toEqual(
      [1, 0, 1],
    );
    result.getPages().forEach((page, index) => {
      expect(page.getMediaBox()).toEqual(original.getPage(index).getMediaBox());
      for (const stream of pageStreams(original.getPage(index)))
        expect(pageStreams(page)).toContain(stream);
    });
    expect(progress.at(-1)).toBe(100);
    expect(progress.some((value) => value > 0 && value < 100)).toBe(true);
    const images = result.context
      .enumerateIndirectObjects()
      .filter(
        ([, object]) =>
          object instanceof PDFRawStream &&
          object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"),
      );
    expect(images).toHaveLength(1);
    const states = result
      .getPage(0)
      .node.Resources()!
      .lookup(PDFName.of("ExtGState"), PDFDict);
    expect(
      states
        .values()
        .some(
          (value) =>
            result.context
              .lookup(value, PDFDict)
              .lookup(PDFName.of("ca"), PDFNumber)
              .asNumber() === 0.2,
        ),
    ).toBe(true);
  });

  it.each(
    [0, 90, 180, 270].flatMap((rotation) =>
      [-30, 0, 45].map((angle) => ({ rotation, angle })),
    ),
  )(
    "keeps displayed geometry on cropped, rotated pages $rotation at angle $angle",
    async ({ rotation, angle }) => {
      const source = await PDFDocument.create();
      const page = source.addPage([200, 300]);
      page.setMediaBox(-10, 20, 200, 300);
      page.setCropBox(30, -10, 240, 250);
      page.setRotation(degrees(rotation));
      page.pushOperators(concatTransformationMatrix(2, 0, 0, 2, 75, 90));
      page.drawText("Existing transformed content", { size: 12 });
      const output = await processPdf(
        "watermark",
        [pdfFile(await source.save())],
        { watermark: { ...watermark, angle } },
        () => undefined,
      );
      const result = (await PDFDocument.load(output[0].buffer)).getPage(0);
      expect(result.getMediaBox()).toEqual(page.getMediaBox());
      expect(result.getCropBox()).toEqual(page.getCropBox());
      expect(result.getRotation()).toEqual(page.getRotation());
      const matrices = imageMatrices(result);
      expect(matrices).toHaveLength(1);
      const [a, b, c, d, e, f] = matrices[0];
      const display = (x: number, y: number) => {
        if (rotation === 90) return { x: y - 20, y: x - 30 };
        if (rotation === 180) return { x: 190 - x, y: y - 20 };
        if (rotation === 270) return { x: 240 - y, y: 190 - x };
        return { x: x - 30, y: 240 - y };
      };
      const width = rotation % 180 ? 220 : 160;
      const height = rotation % 180 ? 160 : 220;
      const center = display(e + (a + c) / 2, f + (b + d) / 2);
      expect(center.x).toBeCloseTo(width / 2);
      expect(center.y).toBeCloseTo(height / 2);
      const origin = display(e, f),
        right = display(e + a, f + b);
      expect(right.x - origin.x).toBeCloseTo(
        80 * Math.cos((angle * Math.PI) / 180),
      );
      expect(right.y - origin.y).toBeCloseTo(
        -80 * Math.sin((angle * Math.PI) / 180),
      );
      for (const [x, y] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const corner = display(e + a * x + c * y, f + b * x + d * y);
        expect(corner.x).toBeGreaterThanOrEqual(-1e-8);
        expect(corner.x).toBeLessThanOrEqual(width + 1e-8);
        expect(corner.y).toBeGreaterThanOrEqual(-1e-8);
        expect(corner.y).toBeLessThanOrEqual(height + 1e-8);
      }
    },
  );

  it("tiles every page when ranges are empty and reuses a single image", async () => {
    const source = await PDFDocument.create();
    source.addPage([400, 600]);
    source.addPage([600, 400]);
    const outputs = await processPdf(
      "watermark",
      [pdfFile(await source.save())],
      { ranges: "  ", watermark: { ...watermark, placement: "tile" } },
      () => undefined,
    );
    const result = await PDFDocument.load(outputs[0].buffer);
    for (const page of result.getPages())
      expect(imageMatrices(page).length).toBeGreaterThan(1);
    expect(
      result.context
        .enumerateIndirectObjects()
        .filter(
          ([, object]) =>
            object instanceof PDFRawStream &&
            object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"),
        ),
    ).toHaveLength(1);
  });

  it("limits total repeated watermark placements across a large document", async () => {
    const source = await PDFDocument.create();
    for (let index = 0; index < 60; index++) source.addPage([14_400, 14_400]);
    await expect(
      processPdf(
        "watermark",
        [pdfFile(await source.save())],
        { watermark: { ...watermark, placement: "tile" } },
        () => undefined,
      ),
    ).rejects.toThrow(/10000 placements/i);
  });

  it("rejects missing options before reading any file bytes", async () => {
    let read = false;
    const file = {
      name: "broken.pdf",
      arrayBuffer: () => {
        read = true;
        throw new Error("Do not load");
      },
    } as unknown as File;
    await expect(
      processPdf("watermark", [file], {}, () => undefined),
    ).rejects.toThrow(/watermark/i);
    expect(read).toBe(false);
    await expect(
      processPdf("watermark", [], { watermark }, () => undefined),
    ).rejects.toThrow(/one PDF/i);
  });

  it("reports undecodable watermark image data without returning a partial PDF", async () => {
    const source = await PDFDocument.create();
    source.addPage([200, 300]);
    // A checksum-valid indexed PNG with no palette cannot be decoded.
    const bytes = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAMAAADD/I+4AAAADUlEQVR4nGP4zwBG/wEP+QP9ki6ZFwAAAABJRU5ErkJggg==",
        "base64",
      ),
    ).buffer;
    await expect(
      processPdf(
        "watermark",
        [pdfFile(await source.save())],
        { watermark: { ...watermark, stamp: { ...watermark.stamp, bytes } } },
        () => undefined,
      ),
    ).rejects.toThrow(/valid PNG|Indexed watermark PNG requires a palette/i);
  });

  it.each(["rotation", "crop", "UserUnit", "inherited UserUnit"])(
    "rejects unsupported page geometry: %s",
    async (invalid) => {
      const source = await PDFDocument.create();
      const page = source.addPage([200, 300]);
      if (invalid === "rotation")
        page.node.set(PDFName.of("Rotate"), PDFNumber.of(45));
      if (invalid === "crop") page.setCropBox(500, 500, 100, 100);
      if (invalid === "UserUnit")
        page.node.set(PDFName.of("UserUnit"), PDFNumber.of(2));
      if (invalid === "inherited UserUnit")
        page.node.Parent()!.set(PDFName.of("UserUnit"), PDFNumber.of(2));
      await expect(
        processPdf(
          "watermark",
          [pdfFile(await source.save())],
          { watermark },
          () => undefined,
        ),
      ).rejects.toThrow(/rotation|dimensions|UserUnit/i);
    },
  );
});

describe("PDF processing", () => {
  async function makePdf(pageCount: number, name: string) {
    const { PDFDocument } = await import("pdf-lib");
    const document = await PDFDocument.create();
    for (let page = 0; page < pageCount; page += 1)
      document.addPage([200 + page, 300]);
    const blob = new Blob([await document.save()], { type: "application/pdf" });
    return Object.assign(blob, { name }) as File;
  }

  it("splits, extracts selected pages, and deletes pages", async () => {
    const file = await makePdf(3, "sample.pdf");
    const progress = () => undefined;
    const split = await processPdf("split", [file], {}, progress);
    const extracted = await processPdf(
      "extract",
      [file],
      { ranges: "1, 3" },
      progress,
    );
    const deleted = await processPdf(
      "delete",
      [file],
      { ranges: "2" },
      progress,
    );
    const { PDFDocument } = await import("pdf-lib");
    expect(split).toHaveLength(3);
    expect((await PDFDocument.load(extracted[0].buffer)).getPageCount()).toBe(
      1,
    );
    expect((await PDFDocument.load(extracted[1].buffer)).getPageCount()).toBe(
      1,
    );
    expect((await PDFDocument.load(deleted[0].buffer)).getPageCount()).toBe(2);
  });

  it("merges and reorders pages while preventing an empty PDF", async () => {
    const first = await makePdf(1, "first.pdf");
    const second = await makePdf(2, "second.pdf");
    const progress = () => undefined;
    const merged = await processPdf("merge", [first, second], {}, progress);
    const reordered = await processPdf(
      "reorder",
      [second],
      { order: "2, 1" },
      progress,
    );
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(merged[0].buffer)).getPageCount()).toBe(3);
    expect((await PDFDocument.load(reordered[0].buffer)).getPageCount()).toBe(
      2,
    );
    await expect(
      processPdf("delete", [first], { ranges: "1" }, progress),
    ).rejects.toThrow(/keep at least one page/);
  });
});
