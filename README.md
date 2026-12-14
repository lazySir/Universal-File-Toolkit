# Universal File Toolkit

Universal File Toolkit is a static Vue 3 + TypeScript application for processing files locally in a modern browser. The application does not include a backend, database, upload endpoint, or cloud conversion service. Selected files remain in the current tab while a tool runs, and downloads are created with browser `Blob` APIs.

## Included tools

- **PDF:** PDF to Word (DOCX), local Simplified Chinese/English OCR, UTF-8 text extraction, selected-page PNG/JPEG export, text watermarks, merge, split, extract, delete pages, rotate, reorder, preview, and PNG/JPEG to PDF. DOCX defaults to editable paragraphs, native tables and separate pictures, using local recognition when needed. Additional modes offer positioned text boxes, text-only reflow, whole-page images, OCR with scanned graphics retained, or OCR text only. PDF mutations run in a dedicated Worker with `pdf-lib`. Extraction and rendering use PDF.js.
- **Images:** format conversion, compression, crop, resize, rotate, and text watermark. Common image headers are checked against the 40 MP limit before decoding. Image work is performed with Canvas/OffscreenCanvas and a Worker when available.
- **Spreadsheets:** Excel to CSV/JSON, CSV to Excel, JSON to Excel, and worksheet splitting. CSV input supports UTF-8 and GB18030/GBK; CSV output includes a UTF-8 BOM for Excel and protects formula-like values. SheetJS CE runs in a Worker.
- **Text:** JSON format/minify, Base64, URL encode/decode, text comparison with copy/TXT export, and duplicate-line removal.

The interface includes Simplified Chinese and English copy, a responsive layout, light/dark theme preferences, drag-and-drop inputs, file-size/signature checks, cancellation paths for Worker tasks, and local-only privacy messaging.

## Development

```bash
npm install
npm run dev
```

Validation commands:

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
```

`npm run lint` currently reports template-formatting warnings inherited from the compact Vue templates; it exits without errors. Production build output is static and can be deployed to any static host.

Browser tests use Playwright Chromium and exercise real PDF parsing, raster rendering, DOCX downloads, Chinese embedded fonts, page ranges, scans, and mobile layout. Install the Playwright Chromium browser with `npx playwright install chromium` if it is not already present.

## PDF watermarks

The **Watermark PDF** tool adds a Chinese or English text watermark to every page or a chosen page range. It supports centered and repeated placement, 12–96 pt text, color, 5–100% opacity and angles from −90° to 90°. The page preview updates as settings change; pages outside the selection show the original content. Changing settings clears the previous download result.

Text is rendered once as a transparent PNG using fonts on the device, then placed over the selected pages in a Worker. Original page content is preserved without flattening the PDF, and the watermark image is reused across pages. Rotation and visible CropBox/MediaBox coordinates are accounted for. Long text is fitted to the page; raster dimensions, image allocation and repeated placements are bounded. The tool accepts a single PDF up to 50 MB and 1,000 pages. Nonstandard page units are currently rejected. See [watermark implementation and checks](./docs/pdf-watermark.md).

## PDF to Word

The default **Editable paragraphs and pictures** mode produces Word body paragraphs, native tables and separately inserted pictures. It uses the PDF's original characters when their visibility can be established. Scans and pages with uncertain visibility are rendered and recognized locally, rebuilding the visible text as paragraphs and, where possible, editable tables. The result contains no positioned text boxes or full-page text backgrounds. OCR can misread characters and numbers. Recognized pages are identified for proofreading.

Both the default mode and **Easy editing** can turn a clear rectangular grid around selectable text into an editable Word table. These tables can retain blank cells, horizontal and vertical merges, and relative column widths. Word uses simple borders. Without a reliable grid, table detection requires at least three aligned rows, two to six columns and repeated numbers in a column. Nested tables, exact border styles and joins across pages remain unsupported.

**Scanned tables** are supported in the default mode for a single upright grid with clear, continuous lines on a light background. The converter checks a second local reading against the full-page OCR before placing words in editable cells. Blank cells can stay empty. If a detected grid fails verification, the result keeps the full-page reading and flags the page for review. Check for missing words and misplaced amounts, particularly when the table has side notes. Skewed, broken or merged scan grids may go undetected.

Pictures are cropped from the final visible page rendering, preserving covering paints and hidden-layer behavior. Image regions containing body text are omitted to avoid duplicating those letters. A full-page photo is retained when recognition finds no body text. Independent vector drawings, complex transparency groups and figures contained within a scan are not reconstructed as separate illustrations. Source page size is retained, but paragraph layout, line breaks and page count can change.

**Keep layout · positioned text boxes** preserves each page's size and orientation, places editable text boxes at the extracted coordinates, and retains graphics, images and table borders in a background image. Font names, size, bold/italic, text color and rotation are carried into the document when available. Fonts are not embedded; missing fonts can change glyph appearance. Tables remain positioned text over a graphic background rather than native editable Word tables.

**Easy editing** rebuilds recovered text as continuous Word paragraphs and tables. It preserves run fonts, sizes, emphasis and colors, and flattens recovered columns into reading order. Flowing text pages omit photos, graphics and original text positions. Their page count may change. Scans and pages that cannot be safely reconstructed remain full-page images with page-number warnings.

Text can remain editable when a horizontal or vertical border drawn over the page clears the letters. If a later stroke, fill or image may cover text, the default mode recognizes the visible page locally. The positioned text-box and easy-editing modes keep the page as an image. Complex paths can still trigger these precautions.

In those legacy modes, text drawn within unproven path clipping, bounded Form objects, transparency groups or optional-content layers also keeps its page as an image, as do pages with annotation appearances. This preserves partially clipped words and default-hidden layers without exposing their extracted text in Word. A single rectangular clip proven to cover the entire displayed page stays eligible for editing, preserving ordinary browser-generated Chinese PDFs. The check is conservative: even a visible optional-content layer or a harmless annotation can cause the whole page to remain uneditable. A clip or object that finishes before ordinary text does not by itself prevent editing that text. Both legacy modes show the affected page numbers. The default mode uses visible-page recognition for uncertain pages and can reuse native text within a proven rectangular clip that strictly contains its padded bounds.

Appearance mode embeds losslessly encoded PNG page images in DOCX, avoiding JPEG compression artifacts. Each image is anchored at the page origin at its full displayed page size. It preserves the rendered layout, including scanned pages, but its text is not editable or searchable; pixel and memory limits still bound rendering resolution. In legacy positioned text-box mode, hidden OCR text, special text rendering/clipping, vertical writing, arbitrary text angles, shear, unequal horizontal/vertical scaling and colors that cannot be recovered reliably cause the affected page to remain an image with a visible page-number warning. Non-opaque fills (`ca`), non-normal blend modes (`BM`) and active soft masks (`SMask`) also trigger this fallback. Complex fonts and equations can still need manual correction.

**OCR with graphics retained** recognizes scans and keeps the page graphics. It replaces original letters with editable text only where those letters can be safely removed from a uniform background. Text on complex backgrounds remains in the original image, with a page-number warning that it cannot be edited; a page or the entire document may remain images. Original text is not covered with a duplicate text layer. Text position and fonts are approximate.

**OCR text only** exports recognized text with approximate positions and font sizes, omitting scan backgrounds, photos and table borders. Appearance mode retains the original rendered page when visual consistency is the priority. Both OCR modes support Simplified Chinese + English or English recognition. OCR can misread characters, names, numbers and reading order, so compare each page with the original before using it. Results show each recognized page's model confidence; these scores are not accuracy percentages. Low-confidence and empty recognition results identify the affected page numbers.

PDF to text extracts an existing text layer by default. Its optional OCR setting recognizes pages without a text layer, while retaining extracted text on other pages. The dedicated **PDF text recognition (OCR)** tool opens this setting enabled. TXT output retains page boundaries with form-feed separators. TXT and editable Word share geometric reading-order recovery for two or three columns, including staggered lines and spanning headings. Short aligned table rows are kept together conservatively. Complex layouts can still need manual correction; Word text boxes retain their source coordinates.

Select page ranges before converting. Word/image export supports up to 50 selected pages, text export up to 100, with a 1,000-page source-document cap. The default Word mode counts only pages that actually require OCR toward its ten-page recognition limit; ordinary text pages can fill the remaining selection. Explicit OCR modes and TXT with OCR limit the entire selected set to 10 pages. Rendering is bounded by pixel and output-size budgets; DOCX additionally checks text-fragment and estimated markup limits before packaging. Oversized paper beyond Word's 22-inch limit is rejected. Large jobs can be split and converted in batches.

PDF.js worker, CMaps, standard fonts, ICC profiles and WASM decoders are served from the app's own static bundle, including in development. OCR also loads its worker, recognition engine and selected language data from this app on first use. Document contents remain on the device. See [conversion implementation notes](./docs/pdf-conversion.md).

Planned improvements include more complex scans and cross-page tables, stronger column and reading-order recovery, searchable PDF export, batch conversion, and quality comparisons against realistic Chinese and English documents. OCR accuracy and Word rendering still need validation across representative scans.

The PDF → DOCX work has separate layout, output and quality roles. See the [iteration goals](./docs/pdf-docx-roadmap.md), [fixed-version GitHub research](./docs/pdf-docx-research.md), [conversion checks](./docs/pdf-conversion.md#verification), and [actual Microsoft Word validation](./docs/pdf-docx-word-validation.md) for evidence and next priorities. The current acceptance fixtures include a report exported by Microsoft Word, Chinese/English scans, mixed native/scanned pages and hidden content. Fixed samples do not establish quality for every input document.

## Privacy and limitations

No file bytes or extracted document text are sent to a remote service by the application. Large files and complex/encrypted documents can exceed browser memory or library support. PDF password cracking, macro execution, and server-side conversion are intentionally unsupported. PDF.js, SheetJS and OCR resources are served by the application; no runtime CDN is required.

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for dependency and license records.
