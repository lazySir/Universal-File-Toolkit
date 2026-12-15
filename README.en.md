# filekit · Universal File Toolkit

[简体中文](./README.md) · **English**　|　[Run locally](#run-locally) · [Scans to Word](#scans-to-word) · [More examples](#more-examples) · [Testing and deployment](#testing-and-deployment)

filekit brings 30 file tools to your browser. Edit a table from a scanned report, watermark selected PDF pages, compress a screenshot, or move CSV identifiers into Excel with their leading zeros intact. No account is required. Your files stay on your device.

![The English filekit home page with search and categories for PDF, images, spreadsheets, and text tools](./docs/images/home-en.png)

| Category                   | Tools                                                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PDF · 13**               | Convert to Word, recognize text (OCR), export text or images, watermark, merge, split, extract pages, delete pages, rotate, reorder, preview, and combine images into a PDF |
| **Images · 6**             | Convert, compress, crop, resize, rotate, and watermark                                                                                                                      |
| **Spreadsheets · 5**       | Convert between Excel and CSV or JSON in either direction, and split worksheets into a ZIP archive                                                                          |
| **Text & development · 6** | Format or minify JSON, encode or decode Base64 and URLs, compare text line by line, and remove duplicate lines                                                              |

## Scans to Word

The [one-page scan](./docs/examples/scanned-report.pdf) contains a single image with no selectable text. In the converted Word document you can edit the **four-row, three-column table** one cell at a time, select the bar chart separately, and rewrite its caption.

![The source scan beside the document reopened in Word. The amount changed from 480.00 to 490.00 and the total from 640.00 to 650.00. The chart and caption remain in place.](./docs/images/scan-to-word-en.png)

### Try the sample

1. [Start filekit](#run-locally), search for “PDF to Word”, and drop in the [scanned PDF](./docs/examples/scanned-report.pdf).
2. Choose **Editable paragraphs and pictures (recommended)** and **Simplified Chinese + English**. Select **PDF to Word (DOCX)** and download the result.
3. In Word, change the first amount to `490.00` and the total to `650.00`. Save a copy and reopen it. Check both edits, the unchanged `160.00` in the middle row, and the picture below the table.

You can also open the [converted DOCX](./docs/examples/scanned-report.docx) directly. It contains the amounts before editing. The right-hand image shows a detail from the page Microsoft Word exported after reopening the edited copy. For a comparison with selectable text, try the [original two-page PDF](./tests/fixtures/word-generated-report.pdf). All three files use synthetic data.

<details>
<summary>See the conversion settings, page warnings, and download</summary>

![The recommended mode with Simplified Chinese and English recognition, a page warning, the model confidence score, and the DOCX download](./docs/images/word-en.png)

The 92% score describes the OCR model's confidence for this page. It does not measure the percentage of words recognized correctly. Check names, amounts, reading order, and captions against the original. See the [Word editing and reopening checks](./docs/pdf-docx-word-validation.md).

</details>

<details>
<summary>Do reference numbers keep leading zeros? What about negative amounts?</summary>

Convert this [scanned ledger](./docs/examples/scan-ledger-en.pdf) in the recommended mode with **English** recognition, or open the [unedited DOCX](./docs/examples/scan-ledger-en.docx). Check that Alice has reference `00482` and amount `1,250.00`, Bob has `-48.50` in the amount column, and Carol’s amount is blank.

![The original scan beside a reopened Word copy with Alice’s reference changed to 00483, Bob’s amount changed to -42.50 and Carol’s blank filled with 0.00](./docs/images/ledger-en.png)

The cells contain editable text. When readings conflict, filekit keeps the full-page reading and flags the page for review. Check important values against the original. [See the Word checks for both languages](./docs/pdf-docx-word-validation.md#scan-ledger).

</details>

<details>
<summary>Can I edit a table with small gaps in its borders? Try the English sample</summary>

This [image-only PDF](./docs/examples/scan-table-en-gaps.pdf) has a two-pixel gap in one horizontal line and another in a vertical line. Convert it in the recommended mode with **English** recognition, or open the [original DOCX download](./docs/examples/scan-table-en-gaps.docx). In the Design row, change `Alice` to `Morgan`. In the Testing row, enter `Done` in the empty status cell. The right panel shows a detail from the page Word exported after reopening the edited copy.

![Two magnified gaps in the source grid beside the reopened four-row, three-column Word table with Morgan and Done in the edited cells](./docs/images/table-gaps-en.png)

</details>

<details>
<summary>What if the page went through the scanner at an angle? Try a 1.5° tilt</summary>

Convert this [image-only PDF](./docs/examples/scan-table-en-skew.pdf) in the recommended mode with **English** recognition. Leave the page at its original angle. Open the [unedited DOCX](./docs/examples/scan-table-en-skew.docx), change `Alice` to `Morgan` in the Design row and enter `Done` in the blank status cell for Testing. [See the Word checks for both languages](./docs/pdf-docx-word-validation.md#scan-skew).

![A scan tilted 1.5° clockwise beside the reopened Word table with Morgan in the second column and Done in the third](./docs/images/table-skew-en.png)

</details>

### Choose a Word mode

| What you want to do                      | Mode                                               | What to expect                                                                                                                |
| ---------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Keep writing and edit tables             | **Editable paragraphs and pictures (recommended)** | Reuses visible text and runs local OCR where needed. Paragraphs, tables, and inline pictures can reflow onto different pages. |
| Keep text close to its original position | Keep layout · positioned text boxes                | Text boxes sit over a graphic background. Table borders remain part of the background.                                        |
| Edit multi-column text continuously      | Easy editing · paragraphs and basic tables         | Reflows text in reading order, omits graphics on text pages, and keeps scans as page images.                                  |
| Preserve the whole page                  | Keep appearance · page images                      | Embeds each page as a PNG. Its text cannot be edited or searched.                                                             |
| Edit text over scanned graphics          | OCR · keep graphics (scans)                        | Replaces letters that can be separated from the background. Text over complex graphics may remain in the image.               |
| Extract only the words from a scan       | OCR · text only                                    | Approximates text positions and font sizes. Omits backgrounds, photos, and table lines.                                       |

**What to check in the output**

- Ruled tables with selectable text can retain blank cells and horizontal or vertical merges. Scans work best with a single clear table on light paper. The recommended mode can recover some upright grids with tiny gaps or intact grids at a slight angle (estimated tilt of 0.4° to 2° in either direction). Missing intersections, longer breaks, perspective distortion, merged cells and side notes can affect the result.
- The recommended mode can keep some isolated, multicolored rectangular panels from scans as PNG pictures. Their underlying chart data cannot be edited. Monochrome charts, white backgrounds, or nearby text and tables can cause a figure to be missed.
- If clipping, layers, or overlapping content make text visibility uncertain, the recommended mode recognizes the rendered page. Keep layout and Easy editing may preserve the page as an image. Check the page numbers in the conversion warnings.

## More examples

### Watermark the first page only

Open the [two-page report](./tests/fixtures/word-generated-report.pdf) in **Watermark PDF**, set the page range to `1`, and enter `FOR REVIEW`. This example repeats 32 pt text at 36% opacity and a 32° angle. Switch the preview to page 2 to check that it remains unchanged.

![Watermark settings and a live preview of the repeated FOR REVIEW watermark on page 1, with the download ready](./docs/images/watermark-en.png)

The watermark sits over the original page. The text underneath remains accessible, so do not use a watermark to redact sensitive information. See [watermark settings and limits](./docs/pdf-watermark.md).

### Compress a screenshot

Drop a screenshot into **Compress images**, choose WebP, and set quality to 82%. This example reduced the screenshot from **89 KB to 23 KB**. Compare small text and icons in the two previews before downloading. File sizes vary by image.

![Side-by-side previews of the original 89 KB PNG screenshot and a 23 KB WebP at 82% quality](./docs/images/image-en.png)

<details>
<summary><strong>CSV to Excel</strong> · Keep identifiers like 001 and amounts like 480.00</summary>

CSV fields are imported as text, preserving leading zeros, date-like values, and trailing decimal zeros. If a legacy Chinese CSV looks garbled, switch the input encoding from UTF-8 to GB18030 / GBK.

```csv
ID,Item,Count,Cost
001,Documents,12,480.00
002,Images,8,160.00
```

![The UTF-8 project list CSV was converted to Excel and one file was downloaded](./docs/images/sheet-en.png)

Excel exports to CSV or JSON use the displayed values of the first worksheet. CSV output includes a UTF-8 BOM for Excel and protects formula-like text. JSON input accepts flat records. Flatten any nested objects or arrays before converting.

</details>

<details>
<summary><strong>Compare text</strong> · Spot two replacements and one new line</summary>

Paste a version of the report into each field. A replacement counts as a removal and an addition, so this example shows `+3 / -2`. Copy the diff or download it as a TXT file.

![The comparison shows two removed lines in red and three added lines in green, plus controls to copy or download the result](./docs/images/diff-en.png)

</details>

## Run locally

Use Node.js 22.13 or later and npm. Run these commands and open the local address printed in the terminal.

```bash
git clone https://github.com/lazySir/Universal-File-Toolkit.git
cd Universal-File-Toolkit
npm ci
npm run dev
```

Installing dependencies requires access to the npm registry and `cdn.sheetjs.com`. At runtime the app serves PDF.js, the OCR engine, and language models from its own origin. These assets need to be reachable on first use. No Office installation or browser extension is required.

**Where do my files go?** This static Vue 3 and TypeScript app reads files in the browser, uses workers for tasks such as PDF operations, spreadsheet parsing, and OCR, and creates downloads in the browser. It has no upload endpoint, database, or cloud conversion service. The responsive interface supports Simplified Chinese and English, with light and dark themes.

### File and page limits

The usual limit is 50 MB per file. Enter a range such as `1-3, 5` or leave it blank for all pages. Convert large documents in smaller batches. Complex files can still exceed browser memory.

| Operation      | Limits and behavior                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF conversion | Up to 1,000 source pages. Select up to 50 pages for Word or images, or 100 for plain TXT. Word pages must fit within 22 inches in either dimension.     |
| OCR            | Recommended Word mode counts only pages that need recognition, up to 10. Both explicit OCR modes and TXT with OCR cap the entire selection at 10 pages. |
| PDF to text    | Reads the original text layer by default, which can include hidden text. Optional OCR runs only on pages without a text layer.                          |
| Images         | PNG, JPEG, WebP, GIF, and BMP input up to 40 megapixels. GIF exports only the first frame. Images to PDF accepts PNG and JPEG.                          |
| Spreadsheets   | Up to 100 sheets, 100,000 rows per sheet, 1,000,000 cells overall, and 128 MB of expanded workbook data.                                                |

## Testing and deployment

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm run preview
```

Browser tests convert real PDFs, run Chinese and English OCR, download and inspect DOCX and Excel files, and check mobile layouts. Separate [desktop Word checks](./docs/pdf-docx-word-validation.md) cover opening, editing, saving, and reopening the output.

Publish the complete `dist/` directory at the root of a static site, including `ocr/`, `pdfjs/`, and license files. Route `/tools/*` and `/category/*` back to `index.html` so direct links and browser refreshes work. Use `npm run preview` to inspect the production build locally.

[Conversion details and checks](./docs/pdf-conversion.md) · [Roadmap](./docs/pdf-docx-roadmap.md) · [Research notes](./docs/pdf-docx-research.md) · [Sample provenance](./tests/fixtures/README.md) · [Third-party notices](./THIRD_PARTY_NOTICES.md)
