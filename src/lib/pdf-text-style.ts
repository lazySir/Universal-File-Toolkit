export interface StyledPdfText {
  text: string;
  color?: string;
}

function hexColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#?[0-9a-f]{6}$/i.test(value)
    ? value.replace(/^#/, "").toUpperCase()
    : undefined;
}

function channels(
  args: unknown[],
): { values: number[]; bytes: boolean } | undefined {
  const value = args[0];
  const bytes = ArrayBuffer.isView(value) && !(value instanceof DataView);
  const values =
    args.length === 1 && (bytes || Array.isArray(value))
      ? Array.from(value as ArrayLike<number>)
      : args;
  return values.every(
    (part): part is number => typeof part === "number" && Number.isFinite(part),
  )
    ? { values, bytes }
    : undefined;
}

function rgbHex(values: number[]): string {
  return values
    .map((value) =>
      Math.round(Math.max(0, Math.min(255, value)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

function rgbColor(args: unknown[]): string | undefined {
  const hex = hexColor(args[0]);
  if (hex) return hex;
  const parsed = channels(args);
  if (!parsed || parsed.values.length !== 3) return undefined;
  const scale =
    !parsed.bytes && parsed.values.every((value) => value >= 0 && value <= 1)
      ? 255
      : 1;
  if (parsed.values.some((value) => value < 0 || value > 255 / scale))
    return undefined;
  return rgbHex(parsed.values.map((value) => value * scale));
}

function componentColor(args: unknown[], cmyk: boolean): string | undefined {
  const parsed = channels(args);
  if (
    !parsed ||
    parsed.values.length !== (cmyk ? 4 : 1) ||
    parsed.values.some((value) => value < 0 || value > 1)
  )
    return undefined;
  if (!cmyk)
    return rgbHex([
      parsed.values[0] * 255,
      parsed.values[0] * 255,
      parsed.values[0] * 255,
    ]);
  const [cyan, magenta, yellow, black] = parsed.values;
  return rgbHex(
    [cyan, magenta, yellow].map((value) => 255 * (1 - value) * (1 - black)),
  );
}

function glyphText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((glyph: unknown) =>
      glyph &&
      typeof glyph === "object" &&
      "unicode" in glyph &&
      typeof glyph.unicode === "string"
        ? glyph.unicode
        : "",
    )
    .join("");
}

export function collectPdfTextStyles(
  operators: { fnArray: number[]; argsArray: unknown[][] },
  ops: Record<string, number>,
): StyledPdfText[] {
  const result: StyledPdfText[] = [];
  const stack: (string | undefined)[] = [];
  let color: string | undefined = "000000";
  for (let index = 0; index < operators.fnArray.length; index += 1) {
    const op = operators.fnArray[index];
    const args = operators.argsArray[index] ?? [];
    if (
      op === ops.save ||
      op === ops.paintFormXObjectBegin ||
      op === ops.beginGroup
    )
      stack.push(color);
    else if (
      op === ops.restore ||
      op === ops.paintFormXObjectEnd ||
      op === ops.endGroup
    ) {
      if (stack.length) color = stack.pop();
    } else if (op === ops.setFillRGBColor) color = rgbColor(args);
    else if (op === ops.setFillGray) color = componentColor(args, false);
    else if (op === ops.setFillCMYKColor) color = componentColor(args, true);
    else if (
      op === ops.setFillColorN ||
      op === ops.setFillColor ||
      op === ops.setFillTransparent
    )
      color = undefined;
    else if (
      op === ops.showText ||
      op === ops.showSpacedText ||
      op === ops.nextLineShowText ||
      op === ops.nextLineSetSpacingShowText
    ) {
      const text = glyphText(
        args[op === ops.nextLineSetSpacingShowText ? 2 : 0],
      );
      if (text) result.push({ text, color });
    }
  }
  return result;
}

function matchingText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, "");
}

export function matchPdfTextColors(
  items: readonly { str: string }[],
  styledRuns: readonly StyledPdfText[],
): (string | undefined)[] {
  const parts: string[] = [];
  const spans: { start: number; end: number; color?: string }[] = [];
  let length = 0;
  for (const run of styledRuns) {
    const text = matchingText(run.text);
    if (!text) continue;
    spans.push({
      start: length,
      end: length + text.length,
      color: hexColor(run.color),
    });
    parts.push(text);
    length += text.length;
  }
  const source = parts.join("");
  let cursor = 0;
  let spanIndex = 0;
  return items.map((item) => {
    const text = matchingText(item.str);
    if (!text) return undefined;
    const start = source.indexOf(text, cursor);
    if (start < 0) return undefined;
    // Resynchronize only on a unique later match; repeated text cannot establish alignment.
    if (start > cursor && source.indexOf(text, start + 1) !== -1)
      return undefined;
    const end = start + text.length;
    while (spanIndex < spans.length && spans[spanIndex].end <= start)
      spanIndex += 1;
    let color = spans[spanIndex]?.color;
    for (
      let index = spanIndex;
      index < spans.length && spans[index].start < end;
      index += 1
    ) {
      if (spans[index].color !== color) color = undefined;
    }
    cursor = end;
    return color;
  });
}
