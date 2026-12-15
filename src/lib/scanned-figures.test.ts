import { describe, expect, it } from "vitest";
import { findScannedFigures } from "./scanned-figures";

function paper() {
  const width = 400,
    height = 600;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const paint = (
    left: number,
    top: number,
    w: number,
    h: number,
    rgb: number[],
  ) => {
    for (let y = top; y < top + h; y++)
      for (let x = left; x < left + w; x++) data.set(rgb, (y * width + x) * 4);
  };
  const panel = (top: number) => {
    paint(60, top, 200, 100, [239, 246, 255]);
    paint(90, top + 40, 30, 50, [18, 66, 192]);
    paint(150, top + 10, 30, 80, [214, 130, 16]);
  };
  return { image: { width, height, data }, paint, panel };
}

describe("isolated color panels in visible scans", () => {
  it("keeps the panel background and groups its bars in page order without changing any pixels", () => {
    const { image, panel, paint } = paper();
    panel(400);
    panel(75);
    paint(45, 200, 250, 3, [0, 0, 0]);
    const original = image.data.slice();
    expect(findScannedFigures(image)).toEqual([
      { left: 60, top: 75, width: 200, height: 100 },
      { left: 60, top: 400, width: 200, height: 100 },
    ]);
    expect(image.data.every((v, i) => v === original[i])).toBe(true);
  });
  it("ignores colored headings, rules, tiny marks, gray panels and one-color backgrounds", () => {
    const { image, paint } = paper();
    for (let i = 0; i < 12; i++)
      paint(50 + i * 20, 50, 10, 40, i % 2 ? [18, 66, 192] : [214, 130, 16]);
    paint(25, 130, 350, 2, [18, 66, 192]);
    paint(60, 155, 18, 18, [18, 66, 192]);
    paint(78, 155, 18, 18, [214, 130, 16]);
    paint(60, 250, 200, 100, [180, 180, 180]);
    paint(60, 400, 200, 100, [180, 30, 30]);
    paint(100, 425, 45, 40, [230, 140, 140]);
    expect(findScannedFigures(image)).toEqual([]);
  });
  it("rejects full-bleed paper and connected side content", () => {
    const { image, panel, paint } = paper();
    panel(60);
    paint(0, 60, 65, 100, [239, 246, 255]);
    panel(230);
    paint(330, 260, 21, 18, [20, 20, 20]);
    expect(findScannedFigures(image)).toEqual([]);
    paint(0, 0, image.width, image.height, [239, 246, 255, 255]);
    panel(230);
    expect(findScannedFigures(image)).toEqual([]);
  });
  it("rejects thin side marks and nearby separate panels instead of including them in a crop", () => {
    const { image, panel, paint } = paper();
    panel(60);
    paint(267, 85, 6, 20, [18, 18, 18]);
    panel(230);
    paint(150, 230, 6, 100, [255, 255, 255]);
    expect(findScannedFigures(image)).toEqual([]);
  });
  it("rejects a partially transparent raster", () => {
    const { image, panel, paint } = paper();
    panel(90);
    paint(100, 110, 50, 20, [255, 0, 0, 0]);
    expect(findScannedFigures(image)).toEqual([]);
  });
  it("skips an ambiguous page with more than eight panels", () => {
    const { image, paint } = paper();
    for (let y = 10; y < 550; y += 60) {
      paint(100, y, 70, 40, [18, 66, 192]);
      paint(170, y, 70, 40, [214, 130, 16]);
    }
    expect(findScannedFigures(image)).toEqual([]);
  });
  it("checks dimensions, buffer length and cancellation before exporting a partial scan", () => {
    const { image, panel } = paper();
    panel(60);
    expect(findScannedFigures({ ...image, width: 400.5 })).toEqual([]);
    expect(
      findScannedFigures({ ...image, data: image.data.subarray(4) }),
    ).toEqual([]);
    expect(findScannedFigures({ ...image, height: 5000 })).toEqual([]);
    let checks = 0;
    expect(() =>
      findScannedFigures(image, () => {
        if (++checks === 10) throw new Error("cancelled");
      }),
    ).toThrow("cancelled");
  });
});
