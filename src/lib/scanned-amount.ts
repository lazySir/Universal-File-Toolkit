import type { OcrBox } from "./ocr";

// Limits keep punctuation joins local and avoid treating lists, dates or
// separate numeric fields as amounts. Never parse the digits as a number.
const AMOUNT =
  /^[+—-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}|(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2})$/u;

type Crop = { pixels: Uint8ClampedArray; width: number };

// A short minus is sometimes read as an em dash. Require a distinct thin,
// centered stroke followed by the first digit, with no other ink above or
// below it. Restrict this to one small patch of a single OCR word.
function shortMinus(
  { pixels, width }: Crop,
  { x0, x1, y0, y1 }: OcrBox["bbox"],
) {
  const h = y1 - y0;
  if (h < 12 || h > 96 || ![x0, x1, y0, y1].every(Number.isInteger))
    return false;
  const end = Math.min(x1, x0 + Math.ceil(h));
  let top = y1,
    bottom = y0,
    stroke = 0;
  let gap = 0;
  for (let x = x0; x < end; x++) {
    let dark = false;
    for (let y = y0; y < y1; y++) {
      const i = (y * width + x) * 4;
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 160) continue;
      if (gap)
        return (
          gap <= h / 4 &&
          stroke >= h * 0.35 &&
          stroke <= h * 0.75 &&
          bottom - top <= h * 0.16 &&
          Math.abs((top + bottom - y0 - y1) / 2) <= h * 0.15
        );
      dark = true;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
    if (dark) stroke++;
    else if (stroke) gap++;
    else if (x - x0 >= 1) return false;
  }
  return false;
}

/** Only join a complete decimal amount on one line of a single cell. The
 * crop is only available on the second pass, with crop-relative boxes. */
export function scannedAmount(words: OcrBox[], crop?: Crop) {
  if (!words.length || words.length > 16) return;
  if (words.length === 1 && !words[0].text.startsWith("—")) return;
  const parts = words.map((w) => w.text.trim());
  const text = parts.join("");
  if (text.length > 40 || !AMOUNT.test(text)) return;
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1].bbox,
      b = words[i].bbox;
    const gap = b.x0 - a.x1;
    const height = Math.max(a.y1 - a.y0, b.y1 - b.y0);
    if (
      gap < 0 ||
      gap > height * 0.55 ||
      a.y1 <= b.y0 ||
      b.y1 <= a.y0 ||
      (!/[.,]$/u.test(parts[i - 1]) && !/^[.,]/u.test(parts[i]))
    )
      return;
  }
  if (
    crop &&
    text.startsWith("—") &&
    /^—\d/u.test(parts[0]) &&
    shortMinus(crop, words[0].bbox)
  )
    return "-" + text.slice(1);
  return text;
}
