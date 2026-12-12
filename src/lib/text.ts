export type DiffLine = { type: "same" | "added" | "removed"; text: string };
export const MAX_TEXT_LENGTH = 1_000_000;

function validateTextSize(input: string): void {
  if (input.length > MAX_TEXT_LENGTH)
    throw new Error(
      "Text is limited to 1,000,000 characters per input. Split the document into smaller parts.",
    );
}

export function formatJson(input: string, minify = false): string {
  validateTextSize(input);
  const value: unknown = JSON.parse(input);
  return JSON.stringify(value, null, minify ? 0 : 2);
}

export function encodeBase64(input: string): string {
  validateTextSize(input);
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeBase64(input: string): string {
  validateTextSize(input);
  const compact = input.replace(/\s+/g, "");
  const binary = atob(compact);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function encodeUrl(
  input: string,
  mode: "component" | "uri" = "component",
): string {
  validateTextSize(input);
  return mode === "uri" ? encodeURI(input) : encodeURIComponent(input);
}

export function decodeUrl(
  input: string,
  mode: "component" | "uri" = "component",
): string {
  validateTextSize(input);
  return mode === "uri" ? decodeURI(input) : decodeURIComponent(input);
}

export function deduplicateLines(input: string, trim = false): string {
  validateTextSize(input);
  const seen = new Set<string>();
  return input
    .split(/\r\n|[\r\n]/)
    .filter((line) => {
      const key = trim ? line.trim() : line;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join("\n");
}

export function diffLines(leftText: string, rightText: string): DiffLine[] {
  validateTextSize(leftText);
  validateTextSize(rightText);
  const left = leftText.split(/\r\n|[\r\n]/);
  const right = rightText.split(/\r\n|[\r\n]/);
  if (left.length > 5_000 || right.length > 5_000)
    throw new Error(
      "Text comparison is limited to 5,000 lines per input. Split the document into smaller parts.",
    );
  const cells = (left.length + 1) * (right.length + 1);

  // Bound memory use for pasted, very large documents. Prefix/suffix output remains useful
  // without allocating a potentially huge LCS matrix.
  if (cells > 1_000_000) return boundedDiff(left, right);

  const width = right.length + 1;
  const lcs = new Uint32Array(cells);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      const index = i * width + j;
      lcs[index] =
        left[i] === right[j]
          ? 1 + lcs[(i + 1) * width + j + 1]
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      result.push({ type: "same", text: left[i++] });
      j += 1;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      result.push({ type: "removed", text: left[i++] });
    } else {
      result.push({ type: "added", text: right[j++] });
    }
  }
  while (i < left.length) result.push({ type: "removed", text: left[i++] });
  while (j < right.length) result.push({ type: "added", text: right[j++] });
  return result;
}

function boundedDiff(left: string[], right: string[]): DiffLine[] {
  let prefix = 0;
  while (
    prefix < left.length &&
    prefix < right.length &&
    left[prefix] === right[prefix]
  )
    prefix += 1;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (
    leftEnd > prefix &&
    rightEnd > prefix &&
    left[leftEnd - 1] === right[rightEnd - 1]
  ) {
    leftEnd -= 1;
    rightEnd -= 1;
  }
  return [
    ...left.slice(0, prefix).map((text): DiffLine => ({ type: "same", text })),
    ...left
      .slice(prefix, leftEnd)
      .map((text): DiffLine => ({ type: "removed", text })),
    ...right
      .slice(prefix, rightEnd)
      .map((text): DiffLine => ({ type: "added", text })),
    ...left.slice(leftEnd).map((text): DiffLine => ({ type: "same", text })),
  ];
}
