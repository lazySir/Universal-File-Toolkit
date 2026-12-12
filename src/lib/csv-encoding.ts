export type CsvInputEncoding = "utf-8" | "gb18030";

export function decodeCsvInput(
  data: ArrayBuffer,
  encoding: CsvInputEncoding = "utf-8",
  locale = "en",
): string {
  const isZh = locale.toLowerCase().startsWith("zh");
  const label = encoding === "gb18030" ? "GB18030" : "UTF-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: true });
  } catch {
    throw new Error(
      isZh
        ? `此浏览器不支持 ${label} 编码。请先将 CSV 另存为 UTF-8，或使用其他浏览器。`
        : `This browser cannot decode ${label}. Save the CSV as UTF-8 or use another browser.`,
    );
  }
  try {
    return decoder.decode(data);
  } catch {
    throw new Error(
      isZh
        ? `无法按 ${label} 读取 CSV。请确认文件编码，或切换 UTF-8 / GB18030 后重试。`
        : `The CSV is not valid ${label}. Check the file encoding or switch between UTF-8 and GB18030.`,
    );
  }
}
