export function csvCell(value: unknown): string {
  const text = String(value ?? "");
  const candidate = text.replace(/^[\s\u0000-\u001f]+/, "");
  const negativeNumber = /^-(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(
    candidate,
  );
  const leadingWhitespace = text.match(/^\s*/)?.[0] ?? "";
  const safe =
    !negativeNumber && /^[=+\-@\t\r]/.test(candidate)
      ? leadingWhitespace + "'" + text.slice(leadingWhitespace.length)
      : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function serializeCsv(rows: readonly (readonly unknown[])[]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function normalizeJsonRecords(
  value: unknown,
): Record<string, unknown>[] {
  const records = Array.isArray(value) ? value : [value];
  if (
    !records.every(
      (row) => row !== null && typeof row === "object" && !Array.isArray(row),
    )
  ) {
    throw new Error("JSON must be an object or an array of objects.");
  }
  return records as Record<string, unknown>[];
}

export function safeArchivePart(value: string): string {
  return (
    value
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/[. ]+$/g, "")
      .slice(0, 80) || "sheet"
  );
}

export function uniqueColumnNames(values: readonly unknown[]): string[] {
  const used = new Set<string>();
  return values.map((value, index) => {
    const base =
      value === null || value === undefined || String(value) === ""
        ? `Column ${index + 1}`
        : String(value);
    let name = base;
    let suffix = 2;
    while (used.has(name)) name = `${base}_${suffix++}`;
    used.add(name);
    return name;
  });
}
