import { describe, expect, it } from "vitest";
import {
  findAsideGap,
  recoverAsideLine,
  findScannedGrid,
  recoverScanTable,
} from "./scanned-table";
import type { OcrBox, OcrPage } from "./ocr";
import { positionOcrText } from "./pdf-conversion";
import { ruledTables } from "./ruled-tables";

const paper = { width: 200, height: 160 };
function sample(thickness = 3) {
  const width = 401,
    height = 320;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  function rect(x: number, y: number, w: number, h: number, level = 22) {
    for (let i = y; i < y + h; i++)
      for (let j = x; j < x + w; j++)
        data.set([level, level, level, 255], (i * width + j) * 4);
  }
  function grid() {
    for (const x of [20, 220, 370]) rect(x, 60, thickness, 200 + thickness);
    for (const y of [60, 160, 260]) rect(20, y, 350 + thickness, thickness);
  }
  const ink = () => {
    rect(44, 85, 15, 23);
    rect(260, 85, 15, 23);
    rect(45, 191, 12, 23);
  };
  return { image: { data, width, height }, rect, grid, ink };
}

function box(
  text: string,
  x: number,
  y: number,
  w = 15,
  confidence = 92,
): OcrBox {
  return { text, confidence, bbox: { x0: x, y0: y, x1: x + w, y1: y + 23 } };
}
function pageWith(lines: OcrPage["lines"], confidence = 92): OcrPage {
  return { lines, text: lines.map((l) => l.text).join("\n"), confidence };
}
function cropText() {
  return pageWith(
    [
      {
        ...box("项 目 Count\n", 24, 25, 231),
        words: [box("项", 24, 25), box("目", 45, 25), box("Count", 240, 25)],
      },
      { ...box("3", 25, 131), words: [box("3", 25, 131)] },
    ],
    89,
  );
}

function fixture() {
  const { image, grid, ink } = sample();
  grid();
  ink();
  const scan = findScannedGrid(image, paper)!;
  const original = pageWith([
    box("Heading", 32, 10),
    box("EEE", 24, 87, 344, 45),
    box("3", 45, 191),
    box("Footer", 32, 280),
  ]);
  return { original, scan, image };
}

// Simulate a rotated scan by sampling the source at pixel centers. A second
// angle gives an oblique form with non-perpendicular rules.
function tilt(
  image: ReturnType<typeof sample>["image"],
  angle: number,
  other = angle,
) {
  const { width, height } = image;
  const data = new Uint8ClampedArray(image.data.length).fill(255);
  const a = (angle * Math.PI) / 180,
    b = (other * Math.PI) / 180;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - width / 2,
        dy = y + 0.5 - height / 2;
      const u = Math.floor(width / 2 + dx * Math.cos(b) + dy * Math.sin(b));
      const v = Math.floor(height / 2 - dx * Math.sin(a) + dy * Math.cos(a));
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const i = (v * width + u) * 4;
      data.set(image.data.subarray(i, i + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

describe("skewed scan tables", () => {
  it.each([1.5, -1.2, 0.8, -1.85])(
    "aligns both axes at %s degrees without changing the source",
    (degrees) => {
      const { image, ink, grid } = sample();
      grid();
      ink();
      const rotated = tilt(image, degrees);
      const original = rotated.data.slice();
      expect(findScannedGrid(rotated, paper)).toBeUndefined();
      const scan = findScannedGrid(rotated, paper, undefined, true)!;
      expect(scan).toBeDefined();
      expect(scan.occupied).toEqual(new Set([0, 1, 2]));
      expect(scan.rules).toHaveLength(6);
      expect(scan.rules[0].at).toBeCloseTo(30.75, 0);
      expect(scan.rules[3].at).toBeCloseTo((21.5 * 200) / 401, 0);
      expect(scan.pixels[0]).toBe(255);
      expect(
        scan.pixels[((90 - scan.top) * scan.width + 50 - scan.left) * 4],
      ).toBe(22);
      const before = pageWith([
        box("Heading", 32, 10),
        box("3", 44, 191),
        box("Footer", 32, 280),
      ]);
      const result = recoverScanTable(scan, before, cropText())!;
      expect(result.lines.map((line) => line.text)).toEqual([
        "Heading",
        "项目",
        "Count",
        "3",
        "Footer",
      ]);
      expect(result.lines[0]).toEqual(before.lines[0]);
      expect(result.lines[result.lines.length - 1]).toEqual(before.lines[2]);
      expect(rotated.data.every((v, i) => v === original[i])).toBe(true);
    },
  );
  it.each([
    "paragraphs",
    "underlines",
    "missing crossing",
    "merged cells",
    "short partial divider",
    "oblique grid",
    "excess tilt",
    "near-horizontal",
    "thick bars",
    "filled cell",
    "touching text",
    "transparent cell",
    "incomplete rule",
    "empty form",
  ])("rejects %s even when deskew is enabled", (kind) => {
    const { image, grid, ink, rect } = sample(kind === "thick bars" ? 12 : 3);
    if (kind !== "empty form") ink();
    if (kind === "underlines")
      for (const y of [60, 160, 260]) rect(20, y, 353, 3);
    else if (kind !== "paragraphs") grid();
    if (kind === "missing crossing") rect(220, 160, 3, 3, 255);
    if (kind === "merged cells") rect(220, 63, 3, 97, 255);
    if (kind === "short partial divider") rect(146, 60, 3, 56);
    if (kind === "filled cell") rect(26, 66, 188, 88, 185);
    if (kind === "touching text") rect(207, 90, 13, 20);
    if (kind === "transparent cell")
      image.data[(144 * image.width + 20 + 100) * 4 + 3] = 0;
    if (kind === "incomplete rule") rect(131, 160, 8, 3, 255);
    const angle =
      kind === "excess tilt" ? 3 : kind === "near-horizontal" ? 0.2 : 1.5;
    const rotated = tilt(image, angle, kind === "oblique grid" ? -1 : angle);
    expect(findScannedGrid(rotated, paper, undefined, true)).toBeUndefined();
  });
  it("leaves a straight table on its original pixel path", () => {
    const { image, scan } = fixture();
    const found = findScannedGrid(image, paper, undefined, true)!;
    expect(found.skew).toBeUndefined();
    expect(found.rules).toEqual(scan.rules);
    expect(found.pixels.every((v, i) => v === scan.pixels[i])).toBe(true);
  });
  it("checks cancellation while tracing and copying without rotating the page", () => {
    const { image } = fixture();
    const rotated = tilt(image, -1.2);
    const before = rotated.data.slice();
    let visits = 0;
    findScannedGrid(rotated, paper, () => {
      visits++;
    });
    for (const offset of [20, 230]) {
      let steps = 0;
      expect(() =>
        findScannedGrid(
          rotated,
          paper,
          () => {
            if (++steps === visits + offset) throw new Error("cancelled");
          },
          true,
        ),
      ).toThrow("cancelled");
    }
    expect(rotated.data.every((v, i) => v === before[i])).toBe(true);
  });
  it("skips dense noise and excessive page sizes before reserving a crop", () => {
    const width = 1000,
      height = 900;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 2; y < height; y += 4)
      for (let x = 1; x < width; x += 4) {
        const offset = (y * width + x) * 4;
        data.fill(0, offset, offset + 3);
        data.fill(0, offset + width * 4, offset + width * 4 + 3);
      }
    expect(
      findScannedGrid({ width, height, data }, paper, undefined, true),
    ).toBeUndefined();
    expect(
      findScannedGrid(
        { width: 4096, height: 2048, data },
        paper,
        undefined,
        true,
      ),
    ).toBeUndefined();
  });
  it("rejects a second grid and partial borders outside an apparent table", () => {
    const { image, grid, rect, ink } = sample();
    grid();
    ink();
    for (const x of [40, 150, 280]) rect(x, 3, 3, 52);
    for (const y of [3, 27, 52]) rect(40, y, 243, 3);
    expect(
      findScannedGrid(tilt(image, 1.5), paper, undefined, true),
    ).toBeUndefined();
  });
  it("avoids axis-aligned side crops on a rotated grid", () => {
    const { image } = fixture();
    const scan = findScannedGrid(tilt(image, -1.2), paper, undefined, true)!;
    const beside = pageWith([
      box("Start", 415, 78, 80),
      box("End", 418, 195, 52),
    ]);
    expect(findAsideGap(scan, beside, 620)).toBeUndefined();
    expect(recoverScanTable(scan, beside, cropText())).toBeUndefined();
  });
  it.each(["name", "amount", "beside", "straddling"])(
    "keeps first-pass text on a %s conflict",
    (kind) => {
      const { image, grid, ink } = sample();
      grid();
      ink();
      const scan = findScannedGrid(tilt(image, 1.5), paper, undefined, true)!;
      const original = pageWith([
        kind === "name"
          ? box("Mira", 42, 86)
          : kind === "amount"
            ? box("38", 45, 191)
            : kind === "beside"
              ? box("Note", 379, 82)
              : box("Above", 38, 45),
      ]);
      expect(recoverScanTable(scan, original, cropText())).toBeUndefined();
    },
  );
});

describe("scanned ruled tables", () => {
  it.each([1, 3, 4])(
    "clears only a separate grid crop, with %i-pixel rules",
    (thickness) => {
      const { image, grid, ink, rect } = sample(thickness);
      grid();
      ink();
      rect(40, 20, 240, 2);
      const copy = image.data.slice();
      const scan = findScannedGrid(image, paper)!;
      expect(scan).toMatchObject({
        left: 20,
        top: 60,
        width: 350 + thickness,
        height: 200 + thickness,
      });
      expect(scan.rules).toHaveLength(6);
      expect(scan.rules.find((r) => r.vertical)?.at).toBeCloseTo(
        ((20 + thickness / 2) * 200) / 401,
      );
      expect(scan.rules.find((r) => !r.vertical)?.at).toBeCloseTo(
        (60 + thickness / 2) / 2,
      );
      expect(scan.pixels[0]).toBe(255);
      expect(scan.pixels[(25 * scan.width + 24) * 4]).toBe(22);
      expect(scan.pixels[(25 * scan.width + 200) * 4]).toBe(255);
      expect(image.data.every((byte, i) => byte === copy[i])).toBe(true);
    },
  );
  it.each([
    { thickness: 1, gap: 1, density: 1 },
    { thickness: 3, gap: 2, density: 2 },
    { thickness: 4, gap: 3, density: 3 },
  ])(
    "recovers isolated paper gaps at $density pixels per point",
    ({ thickness, gap, density }) => {
      const { image, grid, ink, rect } = sample(thickness);
      const page = {
        width: image.width / density,
        height: image.height / density,
      };
      grid();
      ink();
      const intact = findScannedGrid(image, page)!;
      rect(220, 112, thickness, gap, 255);
      rect(130, 160, gap, thickness, 255);
      rect(20, 192, 1, gap, 255);
      const original = image.data.slice();
      const scan = findScannedGrid(image, page);
      expect(scan?.rules).toEqual(intact.rules);
      expect(scan?.occupied).toEqual(new Set([0, 1, 2]));
      expect(scan?.pixels.every((v, i) => v === intact.pixels[i])).toBe(true);
      expect(image.data.every((v, i) => v === original[i])).toBe(true);
    },
  );
  it.each([
    "more than one point",
    "more than three pixels",
    "multiple gaps",
    "staggered gaps across the stroke",
    "missing crossing",
    "partial crossing",
    "transparent gap",
    "colored mark",
    "short stub",
    "touching glyph",
    "missing cell divider",
  ])("does not bridge an ambiguous scan rule with %s", (kind) => {
    const { image, grid, ink, rect } = sample(2);
    grid();
    ink();
    const page = { ...paper };
    if (kind === "more than one point") page.height = image.height;
    if (kind === "more than three pixels") page.width = image.width / 5;
    if (kind === "missing crossing") rect(220, 160, 2, 2, 255);
    else if (kind === "partial crossing") rect(220, 160, 1, 1, 255);
    else if (kind === "staggered gaps across the stroke") {
      rect(220, 112, 1, 1, 255);
      rect(221, 120, 1, 1, 255);
    } else if (kind === "short stub") rect(220, 67, 2, 2, 255);
    else if (kind === "missing cell divider") rect(220, 62, 2, 98, 255);
    else if (kind === "more than three pixels") rect(130, 160, 4, 2, 255);
    else {
      rect(220, 112, 2, 2, 255);
      if (kind === "multiple gaps") rect(220, 201, 2, 2, 255);
      if (kind === "touching glyph") rect(212, 112, 8, 2);
      const i = (112 * image.width + 220) * 4;
      if (kind === "transparent gap") image.data[i + 3] = 0;
      if (kind === "colored mark") image.data[i] = 0;
    }
    expect(findScannedGrid(image, page)).toBeUndefined();
  });
  it("splits a single OCR row into cells and preserves the surrounding text exactly once", () => {
    const { original, scan, image } = fixture();
    const recovered = recoverScanTable(scan, original, cropText())!;
    expect(recovered.lines.map((l) => l.text)).toEqual([
      "Heading",
      "项目",
      "Count",
      "3",
      "Footer",
    ]);
    expect(recovered.confidence).toBe(89);
    expect(original.lines[1].text).toBe("EEE");
    const items = positionOcrText(recovered, image, paper);
    const [table] = ruledTables({
      number: 1,
      ...paper,
      items,
      rules: scan.rules,
    });
    expect(
      table.rows.map((row) =>
        row.map((c) =>
          c.lines.flatMap((l) => l.items.map((item) => item.text)).join(""),
        ),
      ),
    ).toEqual([
      ["项目", "Count"],
      ["3", ""],
    ]);
  });
  it.each([
    "paragraphs",
    "underlines",
    "axes",
    "empty form",
    "broken divider",
    "touching text",
    "filled background",
    "dangling line",
    "thick bars",
  ])("ignores %s", (kind) => {
    const { image, rect, grid, ink } = sample(kind === "thick bars" ? 14 : 3);
    if (kind !== "empty form") ink();
    if (kind === "underlines" || kind === "axes") {
      for (const y of [60, 160, 260]) rect(20, y, 353, 3);
      if (kind === "axes") rect(20, 60, 3, 203);
    } else if (kind !== "paragraphs") grid();
    if (kind === "broken divider") rect(220, 112, 3, 17, 255);
    if (kind === "touching text") rect(209, 90, 11, 25);
    if (kind === "filled background") rect(26, 66, 188, 88, 185);
    if (kind === "dangling line") rect(81, 60, 2, 74);
    expect(findScannedGrid(image, paper)).toBeUndefined();
  });
  it("does not choose between two independent grids", () => {
    const { image, rect, ink, grid } = sample();
    grid();
    ink();
    for (const x of [40, 150, 280]) rect(x, 1, 1, 53);
    for (const y of [1, 26, 53]) rect(40, y, 241, 1);
    expect(findScannedGrid(image, paper)).toBeUndefined();
  });
  it("skips invalid raster data, excess pixel or stroke counts and invalid page sizes", () => {
    const { image, rect } = sample();
    for (const width of [-1, 0, NaN, 3.5, 4097])
      expect(findScannedGrid({ ...image, width }, paper)).toBeUndefined();
    expect(
      findScannedGrid({ ...image, width: 4000, height: 4000 }, paper),
    ).toBeUndefined();
    expect(
      findScannedGrid({ ...image, data: image.data.slice(1) }, paper),
    ).toBeUndefined();
    expect(findScannedGrid(image, { width: 0, height: 100 })).toBeUndefined();
    for (let y = 0; y < 320; y += 2)
      for (let x = 0; x < 350; x += 65) rect(x, y, 55, 1);
    expect(findScannedGrid(image, paper)).toBeUndefined();
  });
  it("checks cancellation during pixel analysis without modifying the raster", () => {
    const { image, grid, ink } = sample();
    grid();
    ink();
    const copy = image.data.slice();
    let visits = 0;
    expect(() =>
      findScannedGrid(image, paper, () => {
        if (++visits === 4) throw new Error("cancelled");
      }),
    ).toThrow("cancelled");
    expect(image.data.every((byte, i) => byte === copy[i])).toBe(true);
  });
  it.each([
    "missing ink",
    "invented text",
    "crossing word",
    "missing word",
    "missing baseline number",
    "expanded baseline number",
    "lost low confidence name",
    "outside prose",
    "crossing paragraph",
    "poor confidence",
  ])("preserves the first pass for %s", (kind) => {
    const { original, scan } = fixture();
    const crop = cropText();
    if (kind === "missing ink") crop.lines.pop();
    if (kind === "invented text") crop.lines.push(box("fake", 260, 133));
    if (kind === "crossing word")
      crop.lines[0].words![2] = box("Count", 191, 25);
    if (kind === "missing word") crop.lines[0].words!.pop();
    if (kind === "missing baseline number")
      original.lines[2] = box("38", 45, 191);
    if (kind === "expanded baseline number") crop.lines[1] = box("38", 25, 131);
    if (kind === "lost low confidence name")
      original.lines[2] = box("Bob", 45, 191, 12, 60);
    if (kind === "outside prose") original.lines.push(box("Beside", 375, 81));
    if (kind === "crossing paragraph")
      original.lines.push(box("Above", 40, 50));
    if (kind === "poor confidence") crop.confidence = 37;
    expect(recoverScanTable(scan, original, crop)).toBeUndefined();
  });
  function frameReading() {
    const { scan, original } = fixture();
    const frame = {
      text: "HH\n",
      confidence: 33,
      bbox: { x0: 223, x1: 373, y0: 60, y1: 169 },
    };
    original.lines[1] = frame;
    return { scan, original, frame, crop: cropText() };
  }
  function markAt(
    scan: ReturnType<typeof fixture>["scan"],
    x: number,
    y: number,
    red = 0,
    green = 0,
    blue = 0,
  ) {
    const i = ((y - scan.top) * scan.width + x - scan.left) * 4;
    scan.pixels.set([red, green, blue, 255], i);
  }
  it("accepts a single clear word accounting for all ink inside a misread cell frame", () => {
    const { scan, original, frame, crop } = frameReading();
    // The subpixel antialiasing on the last letter extends past the OCR box.
    markAt(scan, 275, 94, 183, 255, 255);
    const pixels = scan.pixels.slice();
    expect(recoverScanTable(scan, original, crop)?.text).toBe(
      "Heading\n项目\nCount\n3\nFooter",
    );
    expect(frame.text).toBe("HH\n");
    expect(scan.pixels.every((v, i) => v === pixels[i])).toBe(true);
  });
  it.each([
    "number",
    "name",
    "name across the row",
    "reliable first reading",
    "ordinary word box",
    "missing side",
    "missing bottom",
    "next row",
    "uncertain word",
    "uncertain block",
    "oversized word",
    "two merged words",
    "dark stroke beside the word",
    "detached light stroke",
    "no word coordinates",
    "unaccounted ink",
    "ink below the frame",
  ])("retains the page reading when a possible frame contains %s", (kind) => {
    const { scan, original, frame, crop } = frameReading();
    const row = crop.lines[0];
    const word = row.words![2];
    if (kind === "number") frame.text = "88";
    if (kind === "name") frame.text = "Eve";
    if (kind === "name across the row") {
      frame.bbox.x0 = 23;
      frame.text = "Smith";
    }
    if (kind === "reliable first reading") frame.confidence = 86;
    if (kind === "ordinary word box") frame.bbox = box("HH", 260, 85).bbox;
    if (kind === "missing side") frame.bbox.x0 = 238;
    if (kind === "missing bottom") frame.bbox.y1 = 158;
    if (kind === "next row") frame.bbox.y1 = 235;
    if (kind === "uncertain word") word.confidence = 84;
    if (kind === "uncertain block") crop.confidence = 84;
    if (kind === "oversized word") word.bbox.y1 = 96;
    if (kind === "two merged words") {
      word.text = "Co";
      row.words!.push(box("unt", 272, 25));
    }
    if (kind === "no word coordinates") {
      crop.lines[0] = box(row.words![0].text, 24, 25);
      crop.lines.push(word);
    }
    if (kind === "dark stroke beside the word") markAt(scan, 275, 94);
    if (kind === "detached light stroke") markAt(scan, 276, 94, 183, 255, 255);
    if (kind === "unaccounted ink") markAt(scan, 298, 85);
    if (kind === "ink below the frame") markAt(scan, 298, 166);
    expect(recoverScanTable(scan, original, crop)).toBeUndefined();
  });
  it.each(["HH", "II", "88"])(
    "keeps a row-wide %s reading when it could be a value in a wide cell",
    (text) => {
      const { image, grid, ink, rect } = sample();
      grid();
      ink();
      rect(220, 60, 3, 203, 255);
      for (const y of [60, 160, 260]) rect(220, y, 3, 3);
      rect(346, 60, 3, 203);
      rect(353, 92, 8, 17);
      const scan = findScannedGrid(image, paper)!;
      expect(scan).toBeDefined();
      const crop = pageWith([
        box("First", 24, 25),
        box("Last", 240, 25),
        box("A", 333, 32, 8),
        box("3", 25, 131),
      ]);
      const original = pageWith([box(text, 23, 85, 323, 35)]);
      expect(recoverScanTable(scan, original, crop)).toBeUndefined();
    },
  );
  it("keeps a row-wide placeholder even if it overlaps two columns", () => {
    const { scan, original } = fixture();
    original.lines[1].text = "--";
    expect(recoverScanTable(scan, original, cropText())).toBeUndefined();
  });
  it("bounds repeated pixel checks even when the same candidate is returned many times", () => {
    const { scan, original, frame, crop } = frameReading();
    original.lines.push(...Array(250).fill(frame));
    expect(recoverScanTable(scan, original, crop)).toBeUndefined();
  });
  it("can restore a missed character in a cross-column line without discarding the first reading", () => {
    const { original, scan } = fixture();
    original.lines[1] = box("项 Count", 44, 85, 231);
    expect(
      recoverScanTable(scan, original, cropText())?.lines.map(
        (line) => line.text,
      ),
    ).toContain("项目");
  });
});

describe("amounts split into OCR words", () => {
  function amount(
    parts: string[],
    gap = 7,
    dash?: { width: number; top?: number; height?: number },
  ) {
    const { scan } = fixture();
    const words = parts.map((text, i) =>
      box(text, 24 + i * (24 + gap), 25, 24),
    );
    const line = {
      ...box(parts.join(" "), 24, 25, words.at(-1)!.bbox.x1 - 24),
      words,
    };
    const crop = pageWith([line, box("Owner", 240, 25), box("3", 25, 131)]);
    if (dash) {
      // Replace the synthetic word's solid block with a dash and the start of a digit.
      for (let y = 25; y < 48; y++)
        for (let x = 24; x < 48; x++) {
          const dy = y - (dash.top ?? 35);
          const ink =
            (x < 24 + dash.width && dy >= 0 && dy < (dash.height ?? 2)) ||
            x >= 43;
          const i = (y * scan.width + x) * 4;
          scan.pixels.fill(ink ? 20 : 255, i, i + 3);
        }
    }
    return { scan, crop };
  }
  it.each([
    [["1,", "250.", "00"], "1,250.00"],
    [["-48.", "50"], "-48.50"],
    [["+008.", "30"], "+008.30"],
    [["1.", "250,", "00"], "1.250,00"],
    [["12", ".", "30"], "12.30"],
    [["0.", "00"], "0.00"],
  ] as const)(
    "assembles a single amount from %j and preserves every digit",
    (parts, expected) => {
      const { scan, crop } = amount([...parts]);
      const before = pageWith([box(expected, 44, 85, 86)]);
      expect(recoverScanTable(scan, before, crop)?.lines[0].text).toBe(
        expected,
      );
      expect(crop.lines[0].text).toBe(parts.join(" "));
    },
  );
  it.each([
    [["004", "82"], 7],
    [["1", "250.00"], 7],
    [["12.", "30"], 30],
    [["1,", "2.", "00"], 6],
    [["A1.", "50"], 4],
    [["1.", "234"], 4],
    [["24.", "50", "kg"], 4],
    [["-", "99.00"], 30],
    [["09.", "30"], -12],
  ] as const)("leaves ambiguous spacing in %j alone", (parts, gap) => {
    const { scan, crop } = amount([...parts], gap);
    expect(recoverScanTable(scan, pageWith([]), crop)?.lines[0].text).toBe(
      parts.join(" "),
    );
  });
  it("accepts the same amount split only on the original page and checks its column", () => {
    const { scan, crop } = amount(["1,250.00"]);
    const words = [
      box("1,", 44, 85, 20),
      box("250.", 72, 85, 34),
      box("00", 112, 85, 20),
      box("Owner", 260, 85),
    ];
    const original = pageWith([
      { ...box("1, 250. 00 Owner", 44, 85, 231), words },
    ]);
    expect(recoverScanTable(scan, original, crop)?.lines[0].text).toBe(
      "1,250.00",
    );
    const shifted = pageWith([
      box("1,250.", 24, 25),
      box("00 Owner", 240, 25),
      box("3", 25, 131),
    ]);
    expect(recoverScanTable(scan, original, shifted)).toBeUndefined();
    words[2].bbox = box("00", 152, 85).bbox;
    expect(recoverScanTable(scan, original, crop)).toBeUndefined();
  });
  it("keeps a leading zero and the sign when the two passes split the amount differently", () => {
    const { scan, crop } = amount(["-008.", "30"]);
    const words = [box("-008", 44, 85, 38), box(".30", 87, 85, 26)];
    const original = pageWith([{ ...box("-008 .30", 44, 85, 69), words }]);
    expect(recoverScanTable(scan, original, crop)?.lines[0].text).toBe(
      "-008.30",
    );
    for (const changed of ["008.", "-8.", "+008.", "-009."]) {
      const { crop: conflict } = amount([changed, "30"]);
      expect(recoverScanTable(scan, original, conflict)).toBeUndefined();
    }
  });
  it("keeps punctuation apart if it straddles the original column divider", () => {
    const { scan, crop } = amount(["12.30"]);
    const words = [
      box("12.", 177, 85, 39),
      box("30", 225, 85, 22),
      box("Owner", 260, 85),
    ];
    const original = pageWith([{ ...box("12. 30 Owner", 44, 85, 231), words }]);
    expect(recoverScanTable(scan, original, crop)).toBeUndefined();
  });
  it("does not accept a dash as a positive number when the first pass has no sign", () => {
    const { scan, crop } = amount(["—48.50"], 7, { width: 19 });
    expect(
      recoverScanTable(scan, pageWith([box("48.50", 44, 85, 50)]), crop),
    ).toBeUndefined();
  });
  it("converts a compact leading dash only with a short mid-height stroke", () => {
    const { scan, crop } = amount(["—48.", "50"], 7, { width: 15 });
    crop.lines[0].words![0].confidence = 53;
    const result = recoverScanTable(scan, pageWith([]), crop);
    expect(result?.lines[0]).toMatchObject({ text: "-48.50", confidence: 53 });
    expect(crop.lines[0].words![0].text).toBe("—48.");
    expect(
      recoverScanTable(scan, pageWith([box("48.50", 44, 85, 80)]), crop),
    ).toBeUndefined();
  });
  it.each([
    { width: 19 },
    { width: 15, top: 26 },
    { width: 15, height: 6 },
    { width: 6 },
  ])("leaves an ambiguous leading dash unchanged (%j)", (dash) => {
    const { scan, crop } = amount(["—48.50"], 7, dash);
    expect(recoverScanTable(scan, pageWith([]), crop)?.lines[0].text).toBe(
      "—48.50",
    );
  });
  it("does not turn a dash into a minus in ordinary text or a date", () => {
    for (const token of ["—48", "—2026-08", "—48.50以上", "48—50.00"]) {
      const { scan, crop } = amount([token], 7, { width: 15 });
      expect(recoverScanTable(scan, pageWith([]), crop)?.lines[0].text).toBe(
        token,
      );
    }
  });
});

describe("word positions in the original scan", () => {
  function row(left: string, right: string) {
    return {
      ...box(`${left} ${right}`, 44, 85, 260),
      words: [box(left, 44, 85, 86), box(right, 260, 85, 44)],
    };
  }
  function reading(left: string, right: string) {
    return pageWith([
      box(left, 24, 25, 86),
      box(right, 240, 25, 44),
      box("3", 25, 131),
    ]);
  }
  it.each([
    ["Alice Chen", "Li", "Alice", "Chen Li"],
    ["王明", "李华", "王", "明李华"],
    ["ID 00482", "Bob", "ID", "00482 Bob"],
    ["Bob", "-48.50 USD", "Bob -48.50", "USD"],
    ["3", "3 4", "3 3", "4"],
    ["7 7", "7", "7", "7 7"],
  ])(
    "rejects shifted text even when the row still reads %s | %s",
    (a, b, c, d) => {
      const { scan } = fixture();
      const original = pageWith([row(a, b)]);
      expect(recoverScanTable(scan, original, reading(c, d))).toBeUndefined();
    },
  );
  it("rejects a shifted name on a tilted page", () => {
    const { image } = fixture();
    const scan = findScannedGrid(tilt(image, 1.5), paper, undefined, true)!;
    const original = pageWith([row("Alice Chen", "Li")]);
    expect(
      recoverScanTable(scan, original, reading("Alice", "Chen Li")),
    ).toBeUndefined();
    expect(
      recoverScanTable(scan, original, reading("Alice Chen", "Li")),
    ).toBeDefined();
  });
  it("uses every word from one cell in order, including repeated words", () => {
    const { scan } = fixture();
    const first = row("Ann Ann", "Bo");
    first.words = [box("Ann", 44, 85), box("Ann", 80, 85), box("Bo", 260, 85)];
    const original = pageWith([first]);
    expect(
      recoverScanTable(scan, original, reading("Ann", "Ann Bo")),
    ).toBeUndefined();
    expect(
      recoverScanTable(scan, original, reading("Ann Ann", "Bo")),
    ).toBeDefined();
  });
  it("allows a recovered character in the same cell and preserves missing word metadata", () => {
    const { scan } = fixture();
    const first = row("项", "Count");
    expect(
      recoverScanTable(scan, pageWith([first]), cropText())?.lines[0].text,
    ).toBe("项目");
    expect(
      recoverScanTable(scan, pageWith([{ ...first, words: [] }]), cropText()),
    ).toBeDefined();
  });
  it("keeps checking clear words when another box crosses a rule", () => {
    const { scan } = fixture();
    const first = row("Alice Chen", "Li");
    first.words[1] = box("Li", 210, 85, 56);
    expect(
      recoverScanTable(scan, pageWith([first]), reading("Alice", "Chen Li")),
    ).toBeUndefined();
    expect(
      recoverScanTable(scan, pageWith([first]), reading("Alice Chen", "Li")),
    ).toBeDefined();
  });
  it("does not ignore word data that disagrees with the full line", () => {
    const { scan } = fixture();
    const first = row("Alice", "00482");
    first.words[1].text = "00483";
    expect(
      recoverScanTable(scan, pageWith([first]), reading("Alice", "00482")),
    ).toBeUndefined();
  });
  it("does not hide original words behind a low-confidence frame marker", () => {
    const { scan, original } = fixture();
    original.lines[1].words = [box("Smith", 44, 85, 35)];
    expect(recoverScanTable(scan, original, cropText())).toBeUndefined();
  });
  it("does not use words from a different original row", () => {
    const { scan } = fixture();
    const first = row("Alice", "00482");
    first.words[0] = box("Alice", 44, 195);
    expect(
      recoverScanTable(scan, pageWith([first]), reading("Alice", "00482")),
    ).toBeUndefined();
  });
});

describe("prose beside a scanned grid", () => {
  const note = () =>
    pageWith([
      box("Heading", 20, 10),
      box("Start", 415, 78, 80),
      box("3", 45, 191),
      box("End", 418, 195, 52),
    ]);
  it("uses the open space between aligned lines outside the grid and keeps the page reading", () => {
    const { scan } = fixture();
    const original = note();
    const gap = findAsideGap(scan, original, 620)!;
    expect(gap).toEqual({ left: 373, top: 101, width: 247, height: 94 });
    const merged = recoverAsideLine(
      gap,
      original,
      pageWith([box("Middle", 414, 137, 90)], 89),
    )!;
    expect(merged.lines.map((l) => l.text).sort()).toEqual([
      "3",
      "End",
      "Heading",
      "Middle",
      "Start",
    ]);
    expect(merged.confidence).toBe(89);
    expect(original.lines).toHaveLength(4);
    expect(
      findAsideGap(
        { ...scan, left: 520 },
        pageWith([original.lines[1], original.lines[3]]),
        930,
      ),
    ).toEqual({ left: 0, top: 101, width: 520, height: 94 });
  });
  it("skips an unaligned note or a gap crossed by existing text", () => {
    const { scan } = fixture();
    const original = note();
    original.lines[3] = box("End", 545, 195);
    expect(findAsideGap(scan, original, 620)).toBeUndefined();
    const crossed = note();
    crossed.lines.push(box("Crossing", 350, 145, 120));
    expect(findAsideGap(scan, crossed, 620)).toBeUndefined();
  });
  it.each([
    [box("Overlaps", 415, 93)],
    [box("Wrong side", 342, 137)],
    [box("Unclear", 418, 137, 52, 55)],
    [box("Duplicate", 415, 122), box("Duplicate", 415, 152)],
  ])("ignores an ambiguous or unverified extra reading %j", (...lines) => {
    const gap = { left: 373, top: 101, width: 247, height: 94 };
    expect(recoverAsideLine(gap, note(), pageWith(lines))).toBeUndefined();
  });
});
