import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { createWordDocument, pagesToText } from "./word-document";
import type { ConversionPage, PositionedText } from "./word-document";

const item = (
  text: string,
  x: number,
  y: number,
  extra: Partial<PositionedText> = {},
): PositionedText => ({
  text,
  x,
  y,
  width: text.length * 6,
  height: 12,
  fontSize: 12,
  ...extra,
});
const page = (items: PositionedText[], number = 1): ConversionPage => ({
  number,
  width: 612,
  height: 792,
  items,
});
const xml = (bytes: Uint8Array, path = "word/document.xml") =>
  strFromU8(unzipSync(bytes)[path]);

describe("PDF text reconstruction", () => {
  it("joins text in reading order without inventing spaces inside Chinese words", () => {
    expect(
      pagesToText([
        page([
          item("world", 80, 30),
          item("Hello", 40, 30),
          item("你好", 40, 60, { width: 24 }),
          item("世界", 64, 60),
        ]),
      ]),
    ).toBe("Hello world\n你好世界");
  });

  it("reads each column before the next and retains full-width headings", () => {
    expect(
      pagesToText([
        page([
          item("Heading", 40, 20, { width: 500 }),
          item("Right one", 330, 50),
          item("Left one", 40, 50),
          item("Right two", 330, 70),
          item("Left two", 40, 70),
        ]),
      ]),
    ).toBe("Heading\nLeft one\nLeft two\nRight one\nRight two");
  });

  it("keeps blank source pages between extracted text pages", () => {
    expect(
      pagesToText([
        page([item("first", 20, 20)]),
        page([], 2),
        page([item("last", 20, 20)], 3),
      ]),
    ).toBe("first\n\f\n\n\f\nlast");
  });

  it("keeps spaces between separated right-to-left word fragments", () => {
    expect(
      pagesToText([
        page([
          item("עולם", 40, 30, { width: 36, direction: "rtl" }),
          item("שלום", 96, 30, { width: 40, direction: "rtl" }),
        ]),
      ]),
    ).toBe("שלום עולם");
  });

  it("joins different font sizes on the same extracted baseline", () => {
    expect(
      pagesToText([
        page([
          item("small", 40, 90.4, { width: 35, baseline: 100 }),
          item("LARGE", 84, 80.8, {
            width: 80,
            height: 24,
            fontSize: 24,
            baseline: 100,
          }),
          item("next line", 40, 122.4, { width: 80, baseline: 132 }),
        ]),
      ]),
    ).toBe("small LARGE\nnext line");
  });

  it.each([
    ["(", ")", "(word)"],
    ["[", "]", "[word]"],
    ["{", "}", "{word}"],
  ])(
    "does not invent spaces inside %s and %s",
    (opening, closing, expected) => {
      expect(
        pagesToText([
          page([
            item(opening, 40, 50, { width: 6 }),
            item("word", 50, 50, { width: 24 }),
            item(closing, 78, 50, { width: 6 }),
          ]),
        ]),
      ).toBe(expected);
    },
  );

  it("reads three columns with staggered baselines before the page footer", () => {
    expect(
      pagesToText([
        page([
          item("Report heading", 40, 20, { width: 530 }),
          item("Middle first", 230, 60, { width: 110 }),
          item("Right first", 420, 70, { width: 110 }),
          item("Left second", 40, 90, { width: 110 }),
          item("Left first", 40, 50, { width: 110 }),
          item("Right second", 420, 110, { width: 110 }),
          item("Middle second", 230, 100, { width: 110 }),
          item("Report footer", 40, 150, { width: 530 }),
        ]),
      ]),
    ).toBe(
      "Report heading\nLeft first\nLeft second\nMiddle first\nMiddle second\nRight first\nRight second\nReport footer",
    );
  });

  it("extracts text from oversized PDF pages even when Word cannot use that page size", () => {
    const oversized = { ...page([item("large page", 10, 10)]), width: 2000 };
    expect(pagesToText([oversized])).toBe("large page");
    expect(() => createWordDocument([oversized], "editable")).toThrow(
      /dimension/i,
    );
  });
});

describe("Word document export", () => {
  it("exports flowing paragraphs that can be edited continuously with styled runs", () => {
    const document = xml(
      createWordDocument(
        [
          page([
            item("Hello", 40, 30, { width: 30 }),
            item("world", 76, 30, { width: 30, bold: true, color: "2468ab" }),
            item("continues here", 40, 46, { width: 90 }),
          ]),
        ],
        "reflow",
      ),
    );
    expect(document).not.toContain("<w:txbxContent>");
    expect(document).not.toContain("<v:rect");
    expect(document.match(/<w:p>/g)).toHaveLength(1);
    const text = [...document.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
      .map((match) => match[1])
      .join("");
    expect(text).toBe("Hello world continues here");
    expect(document).toContain("<w:b/>");
    expect(document).toContain('<w:color w:val="2468ab"/>');
  });

  it("writes conservative numeric grids as native editable tables and keeps section breaks outside cells", () => {
    const rows = ["Name", "Apples", "Oranges"].flatMap((name, index) => [
      item(name, 40, 50 + index * 20, { width: 42 }),
      item(["Count", "3", "12"][index], 330, 50 + index * 20, {
        width: index ? 12 : 35,
      }),
    ]);
    const document = xml(
      createWordDocument(
        [page(rows), page([item("next page", 40, 30)], 2)],
        "reflow",
      ),
    );
    expect(document.match(/<w:tbl>/g)).toHaveLength(1);
    expect(document.match(/<w:tr>/g)).toHaveLength(3);
    expect(document.match(/<w:tc>/g)).toHaveLength(6);
    const table = document.match(/<w:tbl>[\s\S]*?<\/w:tbl>/)?.[0] ?? "";
    expect(table).toContain("Apples");
    expect(table).not.toContain("<w:sectPr>");
    expect(document.match(/<w:sectPr>/g)).toHaveLength(2);
    expect(document.indexOf("</w:tbl>")).toBeLessThan(
      document.indexOf("<w:sectPr>"),
    );
  });

  it("joins flowing Chinese lines without adding spaces and escapes their XML", () => {
    const document = xml(
      createWordDocument(
        [
          page([
            item("第一行内容", 40, 30, { width: 72 }),
            item("第二行 & 内容", 40, 46, { width: 72 }),
          ]),
        ],
        "reflow",
      ),
    );
    expect(
      [...document.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
        .map((match) => match[1])
        .join(""),
    ).toBe("第一行内容第二行 &amp; 内容");
    expect(document.match(/<w:p>/g)).toHaveLength(1);
  });

  it("retains image-only fallback pages alongside flowing text without packaging unused backgrounds", () => {
    const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1);
    const image = { bytes: png, width: 612, height: 792, type: "png" as const };
    const bytes = createWordDocument(
      [
        { ...page([item("editable body", 40, 30)]), image },
        { ...page([], 2), image },
      ],
      "reflow",
    );
    const archive = unzipSync(bytes);
    expect(archive["word/media/page-1.png"]).toBeUndefined();
    expect(archive["word/media/page-2.png"]).toEqual(png);
    const document = xml(bytes);
    expect(document).toContain("editable body");
    expect(document).toContain('r:embed="image2"');
    expect(document).not.toContain("<w:txbxContent>");
    expect(() =>
      createWordDocument([page([item("x".repeat(5_000_001), 0, 0)])], "reflow"),
    ).toThrow(/text.*limit|5,?000,?000/i);
  });

  it("writes staggered columns in reading order while retaining each text box location", () => {
    const bytes = createWordDocument(
      [
        page([
          item("Report heading", 40, 20, { width: 500 }),
          item("Left first", 40, 50, { width: 180 }),
          item("Right first", 330, 62, { width: 180 }),
          item("Left second", 40, 90, { width: 180 }),
          item("Right second", 330, 102, { width: 180 }),
        ]),
      ],
      "editable",
    );
    const document = xml(bytes);
    expect(
      [...document.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(
        (match) => match[1],
      ),
    ).toEqual([
      "Report heading",
      "Left first",
      "Left second",
      "Right first",
      "Right second",
    ]);
    expect(document).toContain("margin-left:40pt;margin-top:90pt;width:180pt");
    expect(document).toContain("margin-left:330pt;margin-top:62pt;width:180pt");
  });

  it("creates a real OpenXML package containing editable Unicode text and formatting", () => {
    const bytes = createWordDocument(
      [
        page([
          item('中文 & <tag> "quote" 😀\u0000\ud800', 30, 20, {
            bold: true,
            italic: true,
            fontSize: 18,
            fontFamily: 'A"&B',
          }),
        ]),
      ],
      "editable",
    );
    const archive = unzipSync(bytes);
    expect(Object.keys(archive)).toEqual(
      expect.arrayContaining([
        "[Content_Types].xml",
        "_rels/.rels",
        "word/document.xml",
        "word/styles.xml",
        "word/_rels/document.xml.rels",
      ]),
    );
    const document = xml(bytes);
    expect(document).toContain("中文 &amp; &lt;tag&gt;");
    expect(document).toContain("&quot;quote&quot; 😀");
    expect(document).not.toContain("\u0000");
    expect(document).not.toContain("\ud800");
    expect(document).toContain('<w:sz w:val="36"/>');
    expect(document).toContain("<w:b/>");
    expect(document).toContain("<w:i/>");
    expect(document).toContain("A&quot;&amp;B");
    expect(document).not.toContain("<w:drawing>");
    expect(xml(bytes, "_rels/.rels")).toContain('Target="word/document.xml"');
  });

  it("preserves page sizes and a section for every page, including blank pages", () => {
    const bytes = createWordDocument(
      [
        page([item("first", 20, 20)]),
        { ...page([], 2), width: 792, height: 612 },
        page([item("last", 20, 20)], 3),
      ],
      "editable",
    );
    const document = xml(bytes);
    expect(document.match(/<w:sectPr>/g)).toHaveLength(3);
    expect(document.match(/w:val="nextPage"/g)).toHaveLength(2);
    expect(document).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(document).toContain(
      '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>',
    );
    expect(document.indexOf("first")).toBeLessThan(document.indexOf("last"));
  });

  it("anchors the image to the whole PDF page without reserving inline line height", () => {
    const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1);
    const bytes = createWordDocument(
      [
        {
          ...page([]),
          image: { bytes: png, width: 1224, height: 1584, type: "png" },
        },
      ],
      "appearance",
    );
    const archive = unzipSync(bytes);
    expect(archive["word/media/page-1.png"]).toEqual(png);
    expect(xml(bytes, "word/_rels/document.xml.rels")).toContain(
      'Target="media/page-1.png"',
    );
    expect(xml(bytes, "[Content_Types].xml")).toContain(
      'ContentType="image/png"',
    );
    const document = xml(bytes);
    expect(document).toContain('r:embed="image1"');
    expect(document).toContain("<w:drawing>");
    expect(document).toContain("<wp:anchor ");
    expect(document).not.toContain("<wp:inline");
    expect(document).toContain(
      '<wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>',
    );
    expect(document).toContain(
      '<wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>',
    );
    expect(document).toContain("<wp:wrapNone/>");
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(document);
    expect([Number(extent?.[1]), Number(extent?.[2])]).toEqual([
      612 * 12700,
      792 * 12700,
    ]);
    expect(document).toContain(
      '<a:ext cx="' + 612 * 12700 + '" cy="' + 792 * 12700 + '"/>',
    );
  });

  it("keeps exact full-page artwork across portrait, landscape and fractional page sizes", () => {
    const images = [
      { number: 1, width: 612, height: 792, type: "png" as const },
      { number: 2, width: 792, height: 612, type: "jpeg" as const },
      { number: 3, width: 595.3, height: 841.9, type: "png" as const },
    ];
    const pages = images.map((source) => ({
      ...source,
      items: [],
      image: {
        bytes: Uint8Array.of(source.number, 2, 3),
        // Raster pixel rounding must not change the page's physical dimensions.
        width: Math.ceil(source.width * 1.5),
        height: Math.ceil(source.height * 1.5),
        type: source.type,
      },
    }));
    const bytes = createWordDocument(pages, "appearance");
    const document = xml(bytes);
    const anchors = [...document.matchAll(/<wp:anchor [\s\S]*?<\/wp:anchor>/g)];
    expect(anchors).toHaveLength(3);
    for (const [index, source] of images.entries()) {
      const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(anchors[index][0]);
      expect([Number(extent?.[1]), Number(extent?.[2])]).toEqual([
        Math.round(source.width * 12700),
        Math.round(source.height * 12700),
      ]);
      expect(anchors[index][0]).toContain(
        'r:embed="image' + source.number + '"',
      );
      expect(
        unzipSync(bytes)[
          "word/media/page-" + source.number + "." + source.type
        ],
      ).toEqual(pages[index].image.bytes);
    }
    expect(document.match(/<w:p>/g)).toHaveLength(3);
    expect(document.match(/<w:sectPr>/g)).toHaveLength(3);
    expect(document.match(/w:val="nextPage"/g)).toHaveLength(2);
    expect(document).not.toContain('<w:br w:type="page"');
    expect(document).toContain(
      '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>',
    );
  });

  it("positions editable text over graphics with source coordinates and rotation", () => {
    const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1);
    const bytes = createWordDocument(
      [
        {
          ...page([item("Editable", 72, 90, { width: 100, color: "ff0088" })]),
          image: { bytes: png, width: 612, height: 792, type: "png" },
        },
      ],
      "editable",
    );
    const document = xml(bytes);
    expect(document).toContain("margin-left:72pt;margin-top:90pt;width:100pt;");
    expect(document).toContain('<w:color w:val="ff0088"/>');
    expect(document).toContain("<w:txbxContent>");
    expect(document).toContain("Editable</w:t>");
    expect(document).toContain("<v:imagedata");
    expect(document).toContain('r:id="image1"');
    expect(document).toContain("width:612pt;height:792pt;");
    expect(unzipSync(bytes)["word/media/page-1.png"]).toEqual(png);
  });

  it("rotates text around the displayed bounding box without swapping its origin", () => {
    const bytes = createWordDocument(
      [page([item("Vertical", 72, 90, { width: 12, height: 72, angle: 90 })])],
      "editable",
    );
    const document = xml(bytes);
    expect(document).toContain(
      "margin-left:42pt;margin-top:120pt;width:72pt;height:12pt;",
    );
    expect(document).toContain("rotation:90");
  });

  it("refuses to claim image pages contain editable text", () => {
    expect(() => createWordDocument([page([])], "editable")).toThrow(
      /text|scanned|OCR/i,
    );
    expect(() =>
      createWordDocument([page([item("text", 30, 30)])], "appearance"),
    ).toThrow(/image/i);
  });

  it("rejects malformed dimensions, excessive page counts, and missing source pages", () => {
    expect(() => createWordDocument([], "editable")).toThrow(/page/i);
    expect(() =>
      createWordDocument(
        [{ ...page([item("text", 0, 0)]), width: NaN }],
        "editable",
      ),
    ).toThrow(/dimension/i);
    expect(() =>
      createWordDocument(
        Array.from({ length: 101 }, (_, index) =>
          page([item("x", 0, 0)], index + 1),
        ),
        "editable",
      ),
    ).toThrow(/100/);
  });

  it("rejects excessive character fragments before constructing text boxes", () => {
    const fragments = Array.from({ length: 50_001 }, () => item("a", 10, 10));
    expect(() => createWordDocument([page(fragments)], "editable")).toThrow(
      /50,?000.*fragments|fragment.*50,?000/i,
    );
  });

  it("rejects excessive text before escaping and packaging its contents", () => {
    expect(() =>
      createWordDocument(
        [page([item("x".repeat(5_000_001), 10, 10)])],
        "editable",
      ),
    ).toThrow(/text.*limit|5,?000,?000/i);
  });

  it("includes repeated font markup in the estimated package budget", () => {
    const repeated = item("a", 10, 10, { fontFamily: "f".repeat(200) });
    expect(() =>
      createWordDocument([page(Array(50_000).fill(repeated))], "editable"),
    ).toThrow(/200 MB|memory|size.*limit/i);
  });
});
