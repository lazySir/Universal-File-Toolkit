import { strToU8, zipSync } from "fflate";
import { getTextLines, type TextLine } from "./text-layout";
import {
  getEditableBlocks,
  type FlowBlock,
  type FlowTable,
} from "./document-layout";
import type { PdfRule } from "./pdf-rules";

export interface PositionedText {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  /** Displayed horizontal baseline when provided by the PDF text layer. */
  baseline?: number;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  direction?: "ltr" | "rtl";
  angle?: number;
  color?: string;
}

export interface ConversionPicture {
  bytes: Uint8Array;
  /** Displayed dimensions and position in PDF points, not raster pixels. */
  width: number;
  height: number;
  type: "png" | "jpeg";
  x: number;
  y: number;
}

export interface ConversionPage {
  number: number;
  width: number;
  height: number;
  items: PositionedText[];
  rules?: PdfRule[];
  pictures?: ConversionPicture[];
  image?: {
    bytes: Uint8Array;
    width: number;
    height: number;
    type: "png" | "jpeg";
  };
}

export type WordMode = "editable" | "appearance" | "reflow";

const MAX_BYTES = 200 * 1024 * 1024;
const MAX_WORD_FRAGMENTS = 50_000;
const MAX_WORD_CHARACTERS = 5_000_000;
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function cleanText(text: string): string {
  return text.replace(
    /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,
    "",
  );
}

function escapeXml(value: string): string {
  return cleanText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function validatePages(pages: ConversionPage[], maximum: number, word = true) {
  if (pages.length < 1 || pages.length > maximum)
    throw new Error("Choose between 1 and " + maximum + " PDF pages.");
  for (const page of pages) {
    if (
      ![page.width, page.height].every(
        (value) =>
          Number.isFinite(value) && value > 0 && (!word || value <= 1584),
      )
    ) {
      throw new Error(
        word
          ? "A PDF page has unsupported dimensions. Word supports pages up to 22 inches on each side."
          : "A PDF page has invalid dimensions.",
      );
    }
    if (!Number.isInteger(page.number) || page.number < 1)
      throw new Error("A PDF page has an invalid page number.");
    if (!Array.isArray(page.items) || page.items.length > 100_000)
      throw new Error("A PDF page contains too many text fragments.");
  }
}

/** Bound both the XML text and packaging buffers before allocating text boxes. */
function preflightWordSize(pages: ConversionPage[], mode: WordMode): void {
  const fragments =
    mode !== "appearance"
      ? pages.reduce((count, page) => count + page.items.length, 0)
      : 0;
  if (fragments > MAX_WORD_FRAGMENTS) {
    throw new Error(
      "This Word conversion supports no more than 50,000 text fragments. Convert fewer pages at a time.",
    );
  }
  // Reserve room for package XML, page sections, image relationships, and ZIP headers.
  let estimatedBytes = 1024 * 1024 + pages.length * 4096;
  let characters = 0;
  const checkBudget = () => {
    if (estimatedBytes > MAX_BYTES) {
      throw new Error(
        "The Word conversion would exceed the 200 MB memory limit. Convert fewer pages at a time.",
      );
    }
  };
  for (const page of pages) {
    estimatedBytes += page.image?.bytes.byteLength ?? 0;
    if (mode === "reflow") {
      if (
        page.pictures &&
        (!Array.isArray(page.pictures) || page.pictures.length > 64)
      )
        throw new Error(
          "Each PDF page supports no more than 64 inline pictures.",
        );
      for (const picture of page.pictures ?? []) {
        validatePicture(picture);
        estimatedBytes += picture.bytes.byteLength + 4096;
      }
    }
    checkBudget();
    if (mode === "appearance") continue;
    for (const item of page.items) {
      characters += item.text.length;
      if (characters > MAX_WORD_CHARACTERS) {
        throw new Error(
          "The extracted text exceeds the Word conversion limit of 5,000,000 characters. Convert fewer pages at a time.",
        );
      }
      // Every text character may expand to a six-byte XML entity; font names occur
      // three times. The fixed allowance covers the text box and run properties.
      estimatedBytes +=
        1536 + item.text.length * 6 + (item.fontFamily?.length ?? 0) * 18;
      checkBudget();
    }
  }
}

function separator(before: PositionedText, after: PositionedText): string {
  if (/\s$/.test(before.text) || /^\s/.test(after.text)) return "";
  const gap =
    before.direction === "rtl" && after.direction === "rtl"
      ? before.x - (after.x + after.width)
      : after.x - (before.x + before.width);
  if (gap <= Math.max(1, Math.min(before.fontSize, after.fontSize) * 0.15))
    return "";
  if (
    /^[,.;:!?，。；：！？、）】》)\]}]/u.test(after.text) ||
    /[(（【《\[{]$/u.test(before.text)
  )
    return "";
  if (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(
      before.text,
    ) &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(
      after.text,
    ) &&
    gap < Math.min(before.fontSize, after.fontSize) * 0.75
  )
    return "";
  return " ";
}

function lineItems(line: TextLine): PositionedText[] {
  return line.items.filter((item) => item.direction === "rtl").length >
    line.items.length / 2
    ? [...line.items].reverse()
    : line.items;
}

function lineText(line: TextLine): string {
  const items = lineItems(line);
  return items
    .map(
      (item, index) =>
        (index ? separator(items[index - 1], item) : "") + item.text,
    )
    .join("")
    .trim();
}

export function pagesToText(pages: ConversionPage[]): string {
  validatePages(pages, 100, false);
  return pages
    .map((page) => getTextLines(page).map(lineText).join("\n"))
    .join("\n\f\n");
}

function runFont(item: PositionedText) {
  const size = Math.round(Math.min(400, Math.max(1, item.fontSize)) * 2);
  const font = item.fontFamily
    ? '<w:rFonts w:ascii="' +
      escapeXml(item.fontFamily) +
      '" w:hAnsi="' +
      escapeXml(item.fontFamily) +
      '" w:eastAsia="' +
      escapeXml(item.fontFamily) +
      '"/>'
    : "";
  return { font, size: `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` };
}

function textRun(item: PositionedText, prefix = ""): string {
  const { font, size } = runFont(item);
  const color =
    item.color && /^[\da-f]{6}$/i.test(item.color)
      ? '<w:color w:val="' + item.color + '"/>'
      : "";
  return (
    "<w:r><w:rPr>" +
    font +
    (item.bold ? "<w:b/>" : "") +
    (item.italic ? "<w:i/>" : "") +
    color +
    (item.direction === "rtl" ? "<w:rtl/>" : "") +
    size +
    '</w:rPr><w:t xml:space="preserve">' +
    escapeXml(prefix + item.text) +
    "</w:t></w:r>"
  );
}

function point(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function anchoredStyle(
  x: number,
  y: number,
  width: number,
  height: number,
): string {
  return (
    "position:absolute;margin-left:" +
    point(x) +
    "pt;margin-top:" +
    point(y) +
    "pt;width:" +
    point(width) +
    "pt;height:" +
    point(height) +
    "pt;mso-position-horizontal-relative:page;mso-position-vertical-relative:page;mso-wrap-style:none;"
  );
}

function editableParagraphs(page: ConversionPage, pageIndex: number): string[] {
  const shapes: string[] = [];
  if (page.image) {
    validateImage(page.image);
    shapes.push(
      '<w:r><w:pict><v:rect id="background-' +
        (pageIndex + 1) +
        '" style="' +
        anchoredStyle(0, 0, page.width, page.height) +
        'z-index:-251658240;" stroked="f"><v:imagedata r:id="image' +
        (pageIndex + 1) +
        '" o:title="PDF page graphics"/><w10:wrap type="none"/></v:rect></w:pict></w:r>',
    );
  }
  let fragment = 0;
  for (const line of getTextLines(page)) {
    for (const item of lineItems(line)) {
      fragment += 1;
      const angleValue = Number.isFinite(item.angle) ? (item.angle ?? 0) : 0;
      const angle = angleValue ? ";rotation:" + point(angleValue) : "";
      const rtl = item.direction === "rtl" ? "<w:bidi/>" : "";
      const quarterTurn = Math.abs(Math.abs(angleValue % 180) - 90) < 0.01;
      const width = quarterTurn
        ? Math.max(item.height, 1)
        : Math.max(item.width, 1);
      const height = quarterTurn
        ? Math.max(item.width, 1)
        : Math.max(item.height, item.fontSize) * 1.25;
      const x = quarterTurn ? item.x + (item.width - width) / 2 : item.x;
      const y = quarterTurn ? item.y + (item.height - height) / 2 : item.y;
      const style =
        anchoredStyle(x, y, width, height) +
        "z-index:" +
        fragment +
        angle +
        ";";
      shapes.push(
        '<w:r><w:pict><v:rect id="text-' +
          (pageIndex + 1) +
          "-" +
          fragment +
          '" style="' +
          style +
          '" stroked="f" filled="f"><v:textbox inset="0,0,0,0" style="mso-fit-shape-to-text:t"><w:txbxContent><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="' +
          Math.round(item.fontSize * 20) +
          '" w:lineRule="exact"/>' +
          rtl +
          "</w:pPr>" +
          textRun(item) +
          '</w:p></w:txbxContent></v:textbox><w10:wrap type="none"/></v:rect></w:pict></w:r>',
      );
    }
  }
  return [
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr>' +
      shapes.join("") +
      "</w:p>",
  ];
}

/** Soft PDF wraps become text runs within a real Word paragraph. */
function wrapSeparator(before: PositionedText, after: PositionedText): string {
  if (/\s$/.test(before.text) || /^\s/.test(after.text)) return "";
  if (
    /[-‐‑]$/u.test(before.text) ||
    /^[,.;:!?，。；：！？、）】》)\]}]/u.test(after.text) ||
    /[(（【《\[{]$/u.test(before.text)
  )
    return "";
  if (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(
      before.text,
    ) &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(after.text)
  )
    return "";
  return " ";
}

function flowParagraph(lines: TextLine[], after = 100): string {
  let previous: PositionedText | undefined;
  let runs = "";
  let rtl = 0;
  let count = 0;
  let fontSize = 1;
  for (const line of lines) {
    const items = lineItems(line);
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const prefix = previous
        ? index
          ? separator(previous, item)
          : wrapSeparator(previous, item)
        : "";
      runs += textRun(item, prefix);
      fontSize = Math.max(fontSize, item.fontSize);
      count++;
      if (item.direction === "rtl") rtl++;
      previous = item;
    }
  }
  return (
    '<w:p><w:pPr><w:spacing w:before="0" w:after="' +
    after +
    '" w:line="' +
    Math.round(Math.min(400, fontSize) * 24) +
    '" w:lineRule="atLeast"/>' +
    (rtl > count / 2 ? "<w:bidi/>" : "") +
    "</w:pPr>" +
    runs +
    "</w:p>"
  );
}

function flowMargin(page: ConversionPage): number {
  return Math.min(36, page.width * 0.08, page.height * 0.08);
}

function flowPicturePositions(page: ConversionPage, blocks: FlowBlock[]) {
  const positions = new Map<
    number,
    { picture: ConversionPicture; index: number; column: number }[]
  >();
  if (!page.pictures?.length) return positions;
  const anchors = blocks.flatMap((block) => {
    if (block.type === "table" && block.grid) {
      const { xs, top, bottom } = block.grid;
      return [{ y: top, bottom, left: xs[0], right: xs[xs.length - 1] }];
    }
    return (
      block.type === "paragraph"
        ? block.lines.map((line) => [line])
        : [block.rows.flatMap((row) => row.flatMap((cell) => cell.lines))]
    ).map((lines) => ({
      y: Math.min(...lines.map((line) => line.y)),
      bottom: Math.max(...lines.map((line) => line.y + line.height)),
      left: Math.min(
        ...lines.flatMap((line) => line.items.map((item) => item.x)),
      ),
      right: Math.max(
        ...lines.flatMap((line) =>
          line.items.map((item) => item.x + item.width),
        ),
      ),
    }));
  });
  // Spanning headings, tables and footers bound the column bands. A return to
  // an earlier y inside a band marks the next column in the recovered reading order.
  const bands: { start: number; end: number; top: number; bottom: number }[] =
    [];
  let start = 0,
    top = -Infinity;
  anchors.forEach((anchor, index) => {
    if (anchor.right - anchor.left <= page.width * 0.55) return;
    if (start < index) bands.push({ start, end: index, top, bottom: anchor.y });
    start = index + 1;
    top = anchor.bottom;
  });
  if (start < anchors.length)
    bands.push({ start, end: anchors.length, top, bottom: Infinity });
  (page.pictures ?? []).forEach((picture, index) => {
    const band = bands.find(
      (band) => picture.y >= band.top && picture.y < band.bottom,
    );
    let first = 0,
      end = anchors.length;
    if (band) {
      const columns: {
        start: number;
        end: number;
        left: number;
        right: number;
      }[] = [];
      for (let cursor = band.start; cursor < band.end; cursor++) {
        const anchor = anchors[cursor];
        const previous = columns[columns.length - 1];
        if (
          !previous ||
          (anchor.y <= anchors[cursor - 1].y &&
            (anchor.left >= anchors[cursor - 1].right ||
              anchor.right <= anchors[cursor - 1].left))
        )
          columns.push({
            start: cursor,
            end: cursor + 1,
            left: anchor.left,
            right: anchor.right,
          });
        else {
          previous.end = cursor + 1;
          previous.left = Math.min(previous.left, anchor.left);
          previous.right = Math.max(previous.right, anchor.right);
        }
      }
      const gap = (column: (typeof columns)[number]) =>
        Math.max(
          0,
          column.left - picture.x - picture.width,
          picture.x - column.right,
        );
      const center = (column: (typeof columns)[number]) =>
        Math.abs(column.left + column.right - picture.x * 2 - picture.width);
      const column = columns.sort(
        (a, b) => gap(a) - gap(b) || center(a) - center(b),
      )[0]!;
      first = column.start;
      end = column.end;
    }
    let position = first;
    while (position < end && anchors[position].y < picture.y) position++;
    const atPosition = positions.get(position) ?? [];
    atPosition.push({ picture, index, column: first });
    positions.set(position, atPosition);
  });
  for (const pictures of positions.values())
    pictures.sort(
      (a, b) =>
        a.column - b.column ||
        a.picture.y - b.picture.y ||
        a.picture.x - b.picture.x,
    );
  return positions;
}

function tableWidths(table: FlowTable, available: number): number[] {
  if (table.grid) {
    const { xs } = table.grid;
    const width = xs[xs.length - 1] - xs[0];
    const boundaries = xs.map((x) =>
      Math.round(((x - xs[0]) / width) * available),
    );
    return boundaries.slice(1).map((end, i) => end - boundaries[i]);
  }
  const columns = table.rows[0].length;
  const starts = Array<number>(columns).fill(Infinity);
  let right = -Infinity;
  for (const row of table.rows)
    row.forEach((cell, index) => {
      for (const item of cell.lines[0].items) {
        starts[index] = Math.min(starts[index], item.x);
        if (index === columns - 1) right = Math.max(right, item.x + item.width);
      }
    });
  const sourceWidth = Math.max(1, right - starts[0]);
  return starts.map((start, index) =>
    Math.max(
      1,
      Math.round(
        (((starts[index + 1] ?? right) - start) / sourceWidth) * available,
      ),
    ),
  );
}

const gridBorders =
  "<w:tblBorders>" +
  ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="auto"/>`)
    .join("") +
  "</w:tblBorders>";

function flowTable(table: FlowTable, page: ConversionPage) {
  const available = Math.round((page.width - flowMargin(page) * 2) * 20);
  const widths = tableWidths(table, available);
  const tableWidth = widths.reduce((sum, value) => sum + value, 0);
  const rows = table.rows.map((row) => {
    let column = 0;
    // Word takes the initial typing font of a blank cell from its paragraph mark.
    const sample = row.find((cell) => cell.lines.length)?.lines[0].items[0];
    const typing = sample && runFont(sample);
    const cells = row.map((cell) => {
      const width = widths
        .slice(column, column + cell.span)
        .reduce((sum, value) => sum + value, 0);
      column += cell.span;
      const span = cell.span > 1 ? `<w:gridSpan w:val="${cell.span}"/>` : "";
      const merge = cell.merge ? `<w:vMerge w:val="${cell.merge}"/>` : "";
      const content = cell.lines.length
        ? flowParagraph(cell.lines, 0)
        : typing && cell.merge !== "continue"
          ? `<w:p><w:pPr><w:rPr>${typing.font}${typing.size}</w:rPr></w:pPr></w:p>`
          : "<w:p/>";
      return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span}${merge}</w:tcPr>${content}</w:tc>`;
    });
    return "<w:tr>" + cells.join("") + "</w:tr>";
  });
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${tableWidth}" w:type="dxa"/>` +
    (table.grid ? gridBorders : "") +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' +
    widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("") +
    "</w:tblGrid>" +
    rows.join("") +
    "</w:tbl>"
  );
}

function flowParagraphs(page: ConversionPage, pageIndex: number): string[] {
  const blocks = getEditableBlocks(page);
  if (!blocks.length && page.image) return [imageParagraph(page, pageIndex)];
  const paragraphs: string[] = [];
  const pictures = flowPicturePositions(page, blocks);
  let position = 0;
  const appendPictures = () => {
    for (const { picture, index } of pictures.get(position) ?? [])
      paragraphs.push(inlinePictureParagraph(picture, page, pageIndex, index));
  };
  for (const block of blocks) {
    if (block.type === "paragraph") {
      let lines: TextLine[] = [];
      for (const line of block.lines) {
        if (pictures.has(position)) {
          if (lines.length) paragraphs.push(flowParagraph(lines));
          lines = [];
          appendPictures();
        }
        lines.push(line);
        position++;
      }
      if (lines.length) paragraphs.push(flowParagraph(lines));
      continue;
    }
    appendPictures();
    position++;
    // Word coalesces adjacent w:tbl elements into one table without a paragraph.
    if (paragraphs[paragraphs.length - 1]?.startsWith("<w:tbl>"))
      paragraphs.push(
        '<w:p><w:pPr><w:spacing w:line="120" w:lineRule="exact"/></w:pPr></w:p>',
      );
    paragraphs.push(flowTable(block, page));
  }
  appendPictures();
  // Section properties must stay in a body paragraph, never in a table cell.
  if (paragraphs[paragraphs.length - 1]?.startsWith("<w:tbl>"))
    paragraphs.push(
      '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>',
    );
  return paragraphs.length ? paragraphs : ["<w:p/>"];
}

function validatePicture(picture: ConversionPicture): void {
  if (
    !picture ||
    ![picture.x, picture.y].every(
      (value) => Number.isFinite(value) && value >= 0,
    )
  )
    throw new Error(
      "Each inline picture needs a finite position on the PDF page.",
    );
  validateImage(picture);
}

function inlinePictureParagraph(
  picture: ConversionPicture,
  page: ConversionPage,
  pageIndex: number,
  pictureIndex: number,
): string {
  validatePicture(picture);
  const availableWidth = page.width - flowMargin(page) * 2;
  const availableHeight = Math.max(1, page.height - flowMargin(page) * 2 - 16);
  const scale = Math.min(
    1,
    availableWidth / picture.width,
    availableHeight / picture.height,
  );
  const cx = Math.max(1, Math.round(picture.width * scale * 12700));
  const cy = Math.max(1, Math.round(picture.height * scale * 12700));
  const id = 1000 + pageIndex * 64 + pictureIndex;
  const relationship = "picture" + (pageIndex + 1) + "-" + (pictureIndex + 1);
  return (
    '<w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' +
    cx +
    '" cy="' +
    cy +
    '"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="' +
    id +
    '" name="PDF picture ' +
    (pictureIndex + 1) +
    '"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' +
    id +
    '" name="Picture ' +
    (pictureIndex + 1) +
    '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' +
    relationship +
    '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' +
    cx +
    '" cy="' +
    cy +
    '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
  );
}

function section(
  page: ConversionPage,
  nextPage: boolean,
  mode: WordMode,
): string {
  const width = Math.round(page.width * 20);
  const height = Math.round(page.height * 20);
  const margin =
    mode === "reflow" && page.items.length
      ? Math.round(flowMargin(page) * 20)
      : 0;
  return (
    "<w:sectPr>" +
    (nextPage ? '<w:type w:val="nextPage"/>' : "") +
    '<w:pgSz w:w="' +
    width +
    '" w:h="' +
    height +
    '"' +
    (width > height ? ' w:orient="landscape"' : "") +
    '/><w:pgMar w:top="' +
    margin +
    '" w:right="' +
    margin +
    '" w:bottom="' +
    margin +
    '" w:left="' +
    margin +
    '" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>'
  );
}

function validateImage(
  image: ConversionPage["image"],
): asserts image is NonNullable<ConversionPage["image"]> {
  if (
    !image ||
    !image.bytes.length ||
    ![image.width, image.height].every(
      (value) => Number.isFinite(value) && value > 0,
    ) ||
    !["png", "jpeg"].includes(image.type)
  )
    throw new Error(
      "Each PDF page needs a rendered PNG or JPEG image for appearance mode.",
    );
}

function imageParagraph(page: ConversionPage, index: number): string {
  const image = page.image;
  validateImage(image);
  // PDF rasters represent the displayed page, including its rotation. Anchor to
  // page coordinates so the paragraph/section marks never shrink the artwork.
  const cx = Math.round(page.width * 12700);
  const cy = Math.round(page.height * 12700);
  const id = index + 1;
  return (
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="1" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="' +
    cx +
    '" cy="' +
    cy +
    '"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="' +
    id +
    '" name="PDF page ' +
    page.number +
    '"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' +
    id +
    '" name="Page ' +
    page.number +
    '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="image' +
    id +
    '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' +
    cx +
    '" cy="' +
    cy +
    '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>'
  );
}

/** Produce a genuine DOCX package; appearance mode contains page images, not OCR. */
export function createWordDocument(
  pages: ConversionPage[],
  mode: WordMode,
): Uint8Array {
  if (mode !== "editable" && mode !== "appearance" && mode !== "reflow")
    throw new Error("Choose editable, reflow or appearance Word export.");
  validatePages(pages, mode === "appearance" ? 50 : 100);
  preflightWordSize(pages, mode);
  if (
    mode !== "appearance" &&
    !pages.some(
      (page) =>
        getTextLines(page).length ||
        (mode === "reflow" && page.pictures?.length),
    )
  )
    throw new Error(
      "No editable text was found. Scanned PDFs need OCR; use appearance mode to preserve their pages.",
    );
  const files: Record<string, Uint8Array> = {};
  const body: string[] = [];
  const relationships = [
    '<Relationship Id="styles" Type="' +
      OFFICE_REL +
      '/styles" Target="styles.xml"/>',
  ];
  const imageTypes = new Set<string>();
  let totalBytes = 0;
  pages.forEach((page, index) => {
    const paragraphs =
      mode === "editable"
        ? editableParagraphs(page, index)
        : mode === "reflow"
          ? flowParagraphs(page, index)
          : [imageParagraph(page, index)];
    if (page.image && (mode !== "reflow" || !getTextLines(page).length)) {
      const name = "media/page-" + (index + 1) + "." + page.image.type;
      files["word/" + name] = page.image.bytes;
      totalBytes += page.image.bytes.byteLength;
      if (totalBytes > MAX_BYTES)
        throw new Error("The Word result exceeds 200 MB. Convert fewer pages.");
      imageTypes.add(page.image.type);
      relationships.push(
        '<Relationship Id="image' +
          (index + 1) +
          '" Type="' +
          OFFICE_REL +
          '/image" Target="' +
          name +
          '"/>',
      );
    }
    if (mode === "reflow" && (!page.image || getTextLines(page).length)) {
      (page.pictures ?? []).forEach((picture, pictureIndex) => {
        const name =
          "media/picture-" +
          (index + 1) +
          "-" +
          (pictureIndex + 1) +
          "." +
          picture.type;
        files["word/" + name] = picture.bytes;
        totalBytes += picture.bytes.byteLength;
        if (totalBytes > MAX_BYTES)
          throw new Error(
            "The Word result exceeds 200 MB. Convert fewer pages.",
          );
        imageTypes.add(picture.type);
        relationships.push(
          '<Relationship Id="picture' +
            (index + 1) +
            "-" +
            (pictureIndex + 1) +
            '" Type="' +
            OFFICE_REL +
            '/image" Target="' +
            name +
            '"/>',
        );
      });
    }
    if (index < pages.length - 1) {
      // Section properties belong to the last paragraph, so no extra blank paragraph is needed.
      const last = paragraphs.length - 1;
      const value = paragraphs[last];
      const properties = section(page, true, mode);
      paragraphs[last] =
        value === "<w:p/>"
          ? "<w:p><w:pPr>" + properties + "</w:pPr></w:p>"
          : value.includes("</w:pPr>")
            ? value.replace("</w:pPr>", properties + "</w:pPr>")
            : value.replace("<w:p>", "<w:p><w:pPr>" + properties + "</w:pPr>");
    }
    body.push(...paragraphs);
  });
  body.push(section(pages[pages.length - 1], false, mode));
  const document =
    XML_HEADER +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="' +
    OFFICE_REL +
    '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word"><w:body>' +
    body.join("") +
    "</w:body></w:document>";
  files["word/document.xml"] = strToU8(document);
  files["word/styles.xml"] = strToU8(
    XML_HEADER +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="SimSun"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>',
  );
  files["_rels/.rels"] = strToU8(
    XML_HEADER +
      '<Relationships xmlns="' +
      REL_NS +
      '"><Relationship Id="document" Type="' +
      OFFICE_REL +
      '/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  files["word/_rels/document.xml.rels"] = strToU8(
    XML_HEADER +
      '<Relationships xmlns="' +
      REL_NS +
      '">' +
      relationships.join("") +
      "</Relationships>",
  );
  files["[Content_Types].xml"] = strToU8(
    XML_HEADER +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      [...imageTypes]
        .map(
          (type) =>
            '<Default Extension="' +
            type +
            '" ContentType="image/' +
            type +
            '"/>',
        )
        .join("") +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  );
  totalBytes = Object.values(files).reduce(
    (sum, bytes) => sum + bytes.byteLength,
    0,
  );
  if (totalBytes > MAX_BYTES)
    throw new Error("The Word result exceeds 200 MB. Convert fewer pages.");
  return zipSync(files, { level: mode === "appearance" ? 0 : 6 });
}
