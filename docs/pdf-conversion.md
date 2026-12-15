# PDF conversion implementation

PDF to DOCX defaults to editable body paragraphs, native tables and separately inserted pictures, with local recognition when native text cannot be safely reused. Positioned text boxes and appearance preservation remain separate modes. It runs locally and generates a genuine OpenXML ZIP package.

## Approach and references

The page-based separation of text geometry, fonts, images, drawing and output generation was informed by the mature [Artifex pdf2docx project](https://github.com/ArtifexSoftware/pdf2docx), particularly its [converter pipeline](https://github.com/ArtifexSoftware/pdf2docx/blob/master/pdf2docx/converter.py) and [raw-page layout analysis](https://github.com/ArtifexSoftware/pdf2docx/blob/master/pdf2docx/page/RawPage.py). Its Python/PyMuPDF implementation is not bundled or copied into this app. The browser implementation uses the existing PDF.js parser, Canvas renderer and fflate dependency.

Positioned text boxes preserve distinct source columns and table-cell positions without rebuilding semantic paragraphs. Their table borders remain in the background image. Smart and reflow modes produce body paragraphs and can reconstruct ruled tables and aligned numeric tables. None of these modes produces editable vector illustrations.

The document blocks, edge grouping and explicit Word table widths draw on the fixed-version pdf2docx, pdfplumber and docx sources recorded in the [GitHub research notes](./pdf-docx-research.md). The TypeScript implementation was written independently. [Iteration goals](./pdf-docx-roadmap.md) record the separate research, layout, serialization and quality responsibilities.

## Data flow

1. PDF.js loads a local file with locally bundled CMaps, standard fonts and decoders. The current task owns loading, rendering, cancellation and cleanup.
2. The requested page ranges are validated and deduplicated in the requested order. Every page keeps its displayed dimensions, including rotation.
3. Text matrices are transformed into displayed page coordinates. Font information is read after the operator list loads. Fill colors are matched to Unicode glyph runs conservatively; ambiguous matches do not invent a color.
4. Smart mode uses native text when visibility is established; otherwise it recognizes the final rendered page and discards the extracted strings. It then crops independent visible image regions and serializes flowing body paragraphs, tables and inline pictures. Legacy editable mode instead overlays absolute text boxes on graphics rendered with text paints filtered out. Hidden/stroked/clipped text, unsupported geometry and unreliable colors cause that legacy mode to preserve a full-page raster.
5. DOCX output includes content types, package/document relationships, styles, page sections and media. Text is XML-escaped and unsupported XML characters are removed. The exporter checks source dimensions, total fragments, text length and an estimated markup/image budget before allocating the document.

Appearance mode embeds losslessly encoded PNG page images in DOCX, preserving the rendered page without JPEG compression artifacts. Images use a floating `wp:anchor` at page coordinates `(0, 0)` and the full displayed page size; they are not reduced to reserve an inline paragraph's height. Its text is not editable or searchable; rendering resolution is still bounded by the pixel and memory limits. TXT extraction uses form-feed separators to retain page boundaries. PNG/JPEG export shares the bounded raster path.

TXT and editable DOCX share geometric line and reading-order recovery. Horizontal PDF text keeps its displayed baseline, allowing mixed font sizes on the same baseline to stay on one line. OCR and other fragments without a baseline use top-coordinate proximity. Column inference uses repeated horizontal separation, including lines whose baselines do not align, and supports up to three columns. Spanning content separates reading bands; repeated short aligned cells are conservatively kept in row order. Majority right-to-left content controls column direction. Word output changes text-box order in the package while keeping the original coordinates, dimensions and styling.

The reading-order pass leaves paragraph grouping and table reconstruction to the document layout stage. Sparse text, sidebars, mixed writing directions, changing column widths and irregular tables remain ambiguous. Short aligned prose can resemble table cells, and a short footer that does not cross the inferred gutter can resemble the last line of a column. Review reading order for complex pages.

## Continuous editing and native tables

Smart and reflow modes use recovered reading order to build document blocks before OpenXML serialization. Nearby lines with compatible font size, emphasis and left alignment become a single body paragraph. Larger gaps, indentation and heading changes keep separate paragraphs. Styled fragments remain individual runs within that paragraph. Soft source wraps become spaces for English or join directly between Chinese/Japanese characters; source characters and hyphens are retained. This is conservative geometric inference, not semantic paragraph detection.

### Ruled tables

On native-text pages, `pdf-paint-order.ts` collects solid, nonwhite horizontal and vertical strokes, rectangular outlines and narrow filled rectangles, including the short segments used in Word exports. Candidates must be at least 6 displayed points long and at most 2 points thick. The collector skips optional content, uncertain clips and lines extending beyond active rectangular clips. Later fills, images and solid white strokes can invalidate earlier lines whose entire centerline they cover. Partial overpainting and complex compositing remain ambiguous. OCR pages never reuse these source paths.

`ruled-tables.ts` joins collinear segments and snaps coordinates within 0.75 displayed points. It groups intersecting edges, checks the outer frame and requires each divider to be complete or absent between consecutive grid coordinates. Missing dividers can form a rectangular merge. A broken divider, an L-shaped merge, text crossing a border, adjacent prose or a separate picture in the same vertical band prevents that grid from being used. Accepted tables divide the page into reading bands so body text above and below stays in order.

- Each grid needs 2–24 columns and 2–200 rows, at least 10 points per column and 6 points per row. At least three cells must contain text across two or more rows and columns. Populated cells must number at least one quarter of the unmerged grid slots.
- Each page allows up to 2,048 candidate lines, 16 grids and 1,024 grid slots. The collector also limits comparisons against later covering paints to one million per page. Exceeding those budgets disables ruled reconstruction while text visibility checks continue independently.
- DOCX uses proportional column widths, simple half-point borders, `w:gridSpan` for horizontal spans and `w:vMerge` for vertical merges. A continuation uses the same columns as its starting cell. Only the starting cell carries the text. Wrapped lines retain styled runs in a flowing paragraph. In rows with text, the empty paragraph in a blank cell takes its typing font and size from the first populated cell. Vertical continuations keep a bare empty paragraph. A six-point paragraph separates consecutive tables so Word keeps them independent.

### Ruled tables on scanned pages

Only smart Word conversion looks for a grid in the final visible raster. `scanned-table.ts` first looks for one upright rectangle whose horizontal rules share both endpoints and whose vertical rules span the full height. The grid must meet the row, column, spacing and occupancy checks above. Thick bars, dense fills, marks touching the borders and partial dividers can disqualify a grid. Multiple grids and merged cells in scans remain outside this path. Pages without a qualifying candidate use ordinary full-page recognition.

The detector can join two collinear runs across a single gap on opaque light paper. The gap must span at most three raster pixels **and** at most one PDF point along the rule. Each side needs at least 16 consecutive dark pixels. The same size limit applies to the combined gap across the thickness of the rule. All intersections need visible ink. The detector records geometry without painting over the pixels used for page recognition.

If the upright check finds no grid on a full-page scan, `scanned-table-skew.ts` follows narrow dark strokes at four-pixel intervals. Each direction has a limit of 32,000 samples. It fits a common slope to the horizontal and vertical traces and accepts an estimated tilt of 0.4° to 2° in either direction. The detector requires consistent slopes, continuous dark cores through the crossings and clear outer margins. A tilted grid with a broken rule can fail these checks.

Only the table crop is resampled, within the existing four-million-pixel limit. First-pass boxes are projected into the same coordinate system for comparison. The original page and its recognition results stay intact. The full rotated bounds in page coordinates protect nearby paragraphs and figures. Tilted tables cannot use the border exceptions or the side-text recovery below. There is at most one extra recognition pass per page. If a proposed table fails validation, the converter keeps the full-page reading.

The full-page reading remains available while the converter checks a second reading. For a table, it copies only cell interiors onto a white crop and reads it as one block. Word boxes must fit inside the detected cells, and their text must account for the corresponding OCR line. Every cell with at least six ink pixels needs recognized content. Empty cells cannot acquire text. These checks cannot prove every character was read. The converter checks overlapping first-pass tokens in order and rejects conflicting numbers. It also checks the final table geometry against independent pictures before accepting the replacement.

For pages with a candidate grid, the adapter also keeps first-pass word boxes. A word contained in one cell must match text in that cell. The converter checks repeated words in order and compares signed digit strings, including leading zeros. A word that crosses a rule still participates in the line check. If optional word metadata is invalid or exceeds its limit, the adapter reads the existing payload again without the words and skips table substitution. This adds no recognition job.

Some OCR results split `1,250.00` into `1,`, `250.` and `00`. The converter can rejoin a two-decimal amount within one cell line when every break touches punctuation. The boxes must overlap vertically and the gap cannot exceed 55% of the taller box. Both `1,250.00` and `1.250,00` are valid patterns. A leading em dash attached to digits becomes a hyphen-minus only when the crop shows a short, thin, centered stroke followed by a gap and more ink. The converter retains the lowest contributing confidence. Proofread signs and separators, particularly in unusual fonts.

A short run of identical border-like glyphs can conflict with the table reading. The converter considers only two to four repetitions of `E`, `F`, `H` or a vertical bar. It retains the full-page reading when a conflicting name or number fails the token check. Two cases qualify for a border exception.

- A reading below 70 confidence spans at least 90% of the grid width within one row and overlaps recovered content in both outer columns.
- A reading below 50 confidence covers both horizontal borders and at least one full side of a single cell. The crop, line and only word in that cell must each score at least 85. The word must fit within half the cell height and half the original box width. Outside that word, the line-free crop must show only paper, including any spill into adjacent rows. A faint one-pixel color fringe touching a dark stroke on either side of the word is allowed. These checks examine at most four million pixels per grid in total.

If recognized prose sits beside the grid, the table cannot occupy a separate reading band. When two aligned side lines have a single unusually large gap, the converter uses its one additional reading on that unoccupied rectangle instead. It adds at most one line, wholly within the gap, with both line and block recognition scores of at least 85. The original lines remain. When a candidate cannot be reconstructed, including after an optional encoding or recognition failure, `ocr-table-fallback` identifies the page. Missing text in the full-page reading can still be missing from the output. Cancellation and timeout stop the job.

Accepted tables use the same proportional widths and Word borders as native grids. The median estimated font size keeps OCR glyph heights from driving inconsistent cell sizes. Closely spaced Chinese words join within a cell, while wider gaps and English word boundaries retain a space. In surrounding smart OCR text, the converter trims line endings and removes single segmentation spaces between Chinese characters. Proofread spacing as well as content.

### Text-based fallback

Outside accepted grids, table inference requires at least three nearby rows with two to six cells, stable left or right edges and a column with repeated numeric content. Adjacent font fragments stay within the same cell. Plain aligned prose and two-row numeric samples without grid evidence remain paragraphs. Both table paths set table, column and cell widths with fixed layout and keep section breaks outside cells. Nested tables, exact source border styling and cross-page table semantics remain unsupported.

In the separate **Easy editing** (`reflow`) mode, text pages omit the page background, photos and decorative graphics. Their original positions and page counts are not preserved. Page boundaries remain section boundaries, and content may expand onto additional pages. Scanned pages and pages that need a layout fallback remain page images; a wholly scanned reflow conversion also returns images with a warning. The UI explains these differences before conversion and reports affected page numbers afterward. OCR modes keep their existing behavior.

### Default editable body and pictures

Smart mode shares paragraph/table inference with reflow, but also extracts independent image regions. It tracks graphics transforms and Form bounds, merges overlapping image regions, and crops the final visible page raster without filtering covering text or drawing operations. It never embeds raw image objects that could reveal hidden pixels. Crops overlapping native or recognized body text are omitted to avoid duplicate letters; full-page scans with recognized text are not reinserted. If recognition finds no text, an original photo can remain as an inline picture.

Smart mode can also recover a picture from an image-only scan. The render plan checks for one axis-aligned image covering the displayed page and no text-drawing operations. [The panel detector](../src/lib/scanned-figures.ts) reuses the final, opaque OCR raster. Blank rows separate bands on white paper. A candidate must have clear margins, at least 90% non-paper pixels, and broad runs of saturated ink in at least two color families. Requiring at least half coverage in every row and column rejects thin side marks and neighboring panels separated by a narrow white gutter.

The converter skips a band if it shares any vertical space with the detected grid or a text line in either the full-page or revised reading. It also skips this path when the page has no recognized body text or already has an independent picture. Accepted crops become inline PNGs at their displayed size. This adds no recognition job. Later paint stays visible in the crop. The chart data remains part of the image.

Ordinary picture extraction considers up to 64 regions per page. Scan panels have a separate eight-candidate limit and share the cumulative OCR pixel and encoded-byte budgets. Canvas allocations are released after completion, failure or cancellation. Monochrome plots, white interiors, adjacent captions, skew and complex backgrounds can all lead to omitted figures. The converter does not reconstruct vector geometry. Text reflow can change picture placement and pagination.

## Paint order and covered text

Removing text from a rendered background and overlaying it in Word can expose letters that were subsequently covered. The converter checks drawing order before separating text. When a later path or image may cover earlier text, smart mode recognizes the final visible pixels locally. Positioned and reflow modes keep the page raster and report the affected page number.

The check follows PDF.js graphics state, transforms and line widths. It uses per-fragment drawing order only when the complete normalized glyph and extraction streams match. Otherwise it checks every text box against paints after the first text event. Filled paths use conservative bounding rectangles. For independent axis-aligned segments and closed rectangles, `pdf-rules.ts` expands each edge for transformed width, hairlines, square caps and right-angle joins. The stroke check pads text bounds by the larger of one point and a quarter of the font size. A border outside that area can leave text editable even when painted last. Combined paints undergo both fill and stroke checks. Unproven later strokes and more than one million text comparisons trigger the conservative fallback.

### Clipping, optional content and annotation appearances

`getTextContent()` can return full strings that are partly or wholly clipped from the rendered page, or belong to a default-hidden optional-content layer. Word paragraphs cannot reproduce these constraints. `pdf-text-visibility.ts` flags unproven path clips (`W` / `W*`), Form bounds, transparency groups, optional content and annotation appearances. Smart mode recognizes the rendered page instead of reusing these extracted strings. Legacy editable/reflow modes retain the complete rendered page with a `layout-fallback` warning.

Graphics save/restore, Form and group boundaries scope clipping, while marked-content nesting is tracked independently. A clip restored before ordinary body text, or an ordinary tagged span, does not by itself cause fallback. The pending path is applied at PDF.js `constructPath`, using the transform at that point. A single closed rectangular path transformed to an axis-aligned rectangle strictly covering the entire displayed page is safe. This exception preserves normal Chromium-generated Chinese pages that have a page-sized clip. It checks the packed drawing path, not just its bounding box: curves, multiple subpaths, even-odd holes, shear, arbitrary rotation and smaller rectangles remain conservative fallbacks. A safe rectangle never removes an outer unsafe clip. Transformed coordinates must remain finite, and no paper-edge tolerance is used: even a 0.0005-point inset can hide source text that Word would otherwise enlarge and expose.

Smart mode also accepts a proven axis-aligned rectangular clip that strictly contains padded text bounds. Per-operation bounds require complete normalized source/extracted text alignment; unmatched or repeated strings cannot be skipped to prove safety. Intersected clips never widen earlier bounds. Missing whitespace glyphs can be ignored only when the active font is proven embedded, valid and non-Type3, and PDF.js cannot paint that glyph. Font metadata includes operator-only font references absent from text-content styles, as found in the Microsoft Word fixture's table cells. Legacy modes retain their stricter full-page-rectangle policy.

The policy does not resolve individual OCG/OCMD visibility expressions. Full-page rasterization uses the renderer's default layer configuration. TXT extraction continues to export its existing text layer; this Word safeguard does not make TXT a visible-content-only export.

The implementation follows the installed PDF.js 6.5.438 build `0a4153349`; see the fixed-source notes in [the research record](./pdf-docx-research.md). Real browser fixtures cover partial and complete path clipping, even-odd holes, a default-OFF OCG, a clipped Form, annotation coverage and restored graphics state in both Word modes. The fixtures retain the generated source and exported DOCX for inspection.

## Local OCR

Word conversion has automatic recognition in smart mode and two explicit OCR modes. They render selected pages, recognize Simplified Chinese + English or English with Tesseract.js, then map recognized boxes into page coordinates. Smart mode rebuilds flowing body paragraphs and basic tables; explicit modes use positioned text. Font size, font choice and text position are approximate.

**OCR with graphics retained (`ocr-layout`)** retains the page graphics and replaces original letters only where they can be safely removed from a uniform background. Text over complex backgrounds, or any line that cannot be safely cleared, remains in the original image. Such text is not editable, and the output can be a mixture of editable text and preserved scan content. A page or the whole result may remain images. The result warns about these preserved portions and avoids placing duplicate recognized text on top of the original letters. It does not promise complete editability or exact background reconstruction.

Background clearing uses conservative pixel checks around each recognized line, including overlap, paper uniformity, foreground color and connected shapes. Accepted text keeps its estimated original ink color. Textured or transparent areas, crossing rules, small solid blocks, closed boxes and detached short rules cause the entire line to remain rasterized. These checks can also preserve ordinary punctuation or text on plain paper. They are heuristics rather than semantic graphic recognition: arbitrary same-color symbols can resemble glyphs, so compare the exported page with the source. An empty OCR result still retains the original page image in this mode and reports the affected page number.

**OCR text only (`ocr`)** exports recognized text without the scanned background, photos or table borders. This produces editable text with approximate layout and no scan image underneath it. The appearance mode remains available for the original rendered page with no editable text reconstruction.

TXT extraction can enable OCR for pages without an existing text layer. Pages with extracted text keep that text, avoiding unnecessary recognition. The dedicated `/tools/pdf-ocr` entry opens TXT conversion with OCR enabled. Route changes clear conversion results and restore the appropriate OCR defaults.

Recognition resources are served from the same origin as the app, including the worker, WASM engine and selected language data. First use needs these resources to load. File bytes, rendered pages and recognized text are not uploaded. Recognition progress and cancellation are connected to the active conversion task; stale work must not replace the current result.

When a page contains one axis-aligned image covering the entire page and no text-drawing operations, OCR rendering uses the source image's pixel density, capped at 216 DPI. This avoids unnecessary interpolation of scan pixels. Other page layouts default to 216 DPI. Pixel and dimension budgets can lower the actual resolution further. Recognized boxes are mapped from the resulting raster's actual pixel dimensions back to PDF points, where 72 points equal one inch.

Smart Word conversion permits up to 50 selected pages, of which at most 10 may require recognition. It rejects an eleventh recognition page before allocating its raster. Each candidate page can use one additional recognition job, counted with that page. Table crops share the cumulative rendering and encoding budgets. A failed recognition worker is discarded before the next page. Explicit OCR modes and TXT with OCR cap the complete selected set at 10 pages. Other limits remain 50 selected pages for Word/images and 100 for text, with a 1,000-page source-document cap. Page rendering and output allocation remain bounded.

| OCR resource                | Limit                                                                |
| --------------------------- | -------------------------------------------------------------------- |
| Smart Word selection        | 50 pages, at most 10 actually recognized                             |
| Explicit OCR selection      | 10, including pages with a text layer                                |
| Requested raster density    | At most 216 DPI, or 3 pixels per PDF point                           |
| Raster allocation per page  | At most 4,096 pixels per dimension and 8,000,000 pixels total        |
| Scan grid analysis          | At most 512 strokes per direction and 4,000,000 pixels per crop      |
| Scan figure analysis        | Up to 8 candidates per page, each at most 35% of the page area       |
| Table verification          | At most 200,000 box comparisons and 1,000,000 compared characters    |
| Table word boxes            | At most 10,000 words and 500,000 UTF-16 code units per reading       |
| Recognition result per page | At most 500,000 UTF-16 code units and 10,000 line entries            |
| UI task deadline            | 300 seconds with OCR enabled; other PDF tasks default to 120 seconds |

OCR results require proofreading against the source, especially numbers, names, punctuation and reading order. Word exports explain the selected mode's approximate layout, omitted graphics or preserved uneditable scan text; low-confidence and empty results include page numbers. Each recognized page's model confidence is shown. A score below 70 on the page or a retained line triggers a warning. For an accepted table the crop score must reach 70. Cell lines use the lowest contributing line or word score. The page uses the lower of the two reading scores when surrounding prose remains, or the crop score for a table alone. These model scores do not measure character accuracy. Resource-loading and recognition failures have distinct messages. The two explicit OCR modes produce positioned text without native tables. Handwriting, equations and complex layouts still need manual review.

### Adapter version and maintenance

The current lockfile resolves Tesseract.js and tesseract.js-core to 7.0.0, with the `eng` and `chi_sim` data packages at 1.0.0. The browser uses a small adapter for the Tesseract.js 7.0.0 worker message protocol, following its `src/createWorker.js` and `src/worker/browser/loadImage.js`. It owns the native Worker from construction so cancellation can terminate it while the engine or language data is still loading.

The adapter currently sends encoded image bytes, uses LSTM-only recognition (`OEM` 1), automatic page segmentation (`PSM` 3) for full pages, and explicitly requests both text and block output. The optional reading uses single-block segmentation (`PSM` 6) for that job only. Side-note rectangles use full-page coordinates. Table crops use crop-relative word coordinates, translated back to the page before placement. The adapter validates job identifiers, action names, coordinates, confidence ranges and result sizes, including optional word boxes for candidate pages and table crops. These details are tied to the installed worker version. On an OCR dependency update, compare the upstream protocol, constants, image payload and output shape again; rerun recognition, failed-loading, cancellation and resource-lifetime checks before releasing the new bundle.

The language packages declare MIT metadata, while the deployed models have verified Apache-2.0 provenance. The [third-party notices](../THIRD_PARTY_NOTICES.md) record the fixed upstream model revision, file identifiers and checked-in license texts. Those records cover the named components and are not a complete licensing audit of every component compiled into the WebAssembly core.

## Verification

### Cell positions and split amounts

The [Chinese ledger](./examples/scan-ledger-zh.pdf) previously produced `1, 250. 00` and `—48. 50`. The [new download](./examples/scan-ledger-zh.docx) contains `1,250.00` and `-48.50`. Both the Chinese and [English](./examples/scan-ledger-en.pdf) cases retained three five-digit references and the blank last amount. [Word reopened both edited copies](./pdf-docx-word-validation.md#scan-ledger) with all six changes intact. A separate simulated conflict moved `Chen` from `Alice Chen` into the cell containing `Li` while preserving the row text. The converter kept the page reading and flagged the page.

The full run passed **658 unit tests** in 27 files and **58 Chromium tests**. Type checking and production build passed. A production run reproduced all seven sample DOCX files entry by entry, with no page errors or requests to other origins. The ledger scans are synthetic. These checks do not establish general OCR accuracy.

### Slightly tilted scanned tables

The [English scan](./examples/scan-table-en-skew.pdf) is rotated 1.5° clockwise and the [Chinese scan](./examples/scan-table-zh-skew.pdf) 1.2° counterclockwise. Neither previously produced a table. The [English DOCX](./examples/scan-table-en-skew.docx) and [Chinese DOCX](./examples/scan-table-zh-skew.docx) each contain one native 4 × 3 table between the title and footer. All 24 cells matched, including the two blanks. Four edits survived [saving and reopening in Word](./pdf-docx-word-validation.md#scan-skew). All five ZIP entries in each production download matched the corresponding checked file.

A separate geometry check rotated the English image from 0.5° through 1.9° in 0.1° steps, in both directions, with stroke widths of two through six pixels. All 150 combinations produced the expected grid and blank cell position. Only the two linked samples went through the complete recognition and Word editing checks. The full run passed **618 unit tests** in 27 files and **56 Chromium tests**, including four intersection cases in one browser test. Type checking and production build passed. ESLint reported no errors and 521 existing Vue warnings.

### Small gaps in scanned table borders

The [English](./examples/scan-table-en-gaps.pdf) and [Chinese](./examples/scan-table-zh-gaps.pdf) fixtures each differ from an intact 1,500 × 1,100 scan by 16 pixels. Each has two gaps, one per direction. Both previously produced zero tables. The new [English DOCX](./examples/scan-table-en-gaps.docx) and [Chinese DOCX](./examples/scan-table-zh-gaps.docx) each have one four-row, three-column table. All 24 cells, including two blanks, matched the samples. Both titles and footers remained in order. Four edits survived saving and reopening in [Microsoft Word](./pdf-docx-word-validation.md#scan-gaps).

The full run passed **591 unit tests** across 27 files and **53 Chromium tests**. Type checking and the production build passed. ESLint reported 521 existing Vue warnings and no errors. Unit cases cover the one-point boundary at three pixel densities, missing intersections, multiple breaks, color and transparency, stray ink, conflicting text and the pixel budget. The browser cases use generated images and local OCR. They do not measure accuracy on physical scans.

### December 15, 2026 · Figures on scanned pages

The full suite passed **553 unit tests** across 27 files and **51 Chromium tests**. Type checking and the production build passed. ESLint reported no errors and 521 warnings in the Vue source. A separate run that included a local development cache reported eight additional warnings. Vite still warns about large chunks and mixed static and dynamic imports of `fflate`.

The [image-only report](./examples/scanned-report.pdf) previously lost its bar chart. Its [new DOCX](./examples/scanned-report.docx) contains the four-row table, the figure heading, one inline PNG and the caption, in that order. The browser checked the panel background and all three bar colors. A second scan contained two charts. A white rectangle hid one completely, and a black rectangle covered one bar in the other. Only the second chart was exported, with the black paint intact. Unit checks also cover side marks, a narrow gutter, overlapping text and grid bands, excessive candidates, resource limits and cancellation.

Microsoft Word reopened all three edited samples with six cell changes intact. The report retained the 750 × 422 picture. Its RGB pixels matched the source crop in both DOCX files and both PDF exports from Word. The final browser run produced the same ZIP entry contents as the three downloads used for the [Word checks](./pdf-docx-word-validation.md). These results describe the linked fixture and the tested version of Word.

### December 14, 2026 · Scanned tables

The scanned-table update on December 14, 2026 passed **541 unit tests** across 26 files and **49 Chromium tests**. Type checking and the production build passed. ESLint reported no errors and 521 existing Vue warnings. The build still reports large chunks and mixed static and dynamic imports of `fflate`.

The browser verified an empty PDF text layer in all four new scans. The original English and Chinese samples lost most of their table text. The rasterized Word report lost the second character of the first heading (`项目`) and flattened its rows into paragraphs. Each now yields a bordered four-row, three-column Word table. All 36 cells match the fixtures, including two blanks and the amounts `480.00`, `160.00` and `640.00`. Six edits survived a Microsoft Word save and reopen. At this stage the report kept its caption but lost its chart. The December 15 update above recovered the chart for this fixture. See the [Word validation record](./pdf-docx-word-validation.md).

In the fourth sample the page reading missed `Contact Sam` between `Review notes` and `Due Friday`. The extra rectangle reading restored it. All three side lines appear once, in order. This sample produces no ruled table and displays a page 1 warning. Only part of the table text survives the full-page reading. Additional tests cover invalid geometry and words, conflicting numbers, separate pictures, crop failures, progress, cancellation and the unchanged explicit OCR and TXT paths.

### Earlier checks

On December 14, 2026 the ruled-table update passed **494 unit tests** across 25 files and **45 Chromium tests**. Type checking, ESLint, formatting, whitespace checks and production build passed. ESLint reported 521 existing Vue template warnings and no errors. The existing large-chunk and mixed `fflate` import warnings remain.

The text-only assignments fixture previously produced six OCR paragraphs. It now exports a four-row, three-column table with a merged heading, a vertically merged label and a blank cell, without OCR. A Chromium-printed Chinese table kept its merged heading under a page clip. A covered grid yielded two paragraphs with all four words exactly once. A thick stroke covering text still triggered recognition. The Word-exported bilingual fixture retained all 12 cells, borders and one inline picture. Microsoft Word reproduced the cell edits after save and reopen and kept two adjacent tables separate. See the [Word validation record](./pdf-docx-word-validation.md) for sample details.

The smart-body continuation on December 12, 2026 passed all **398 unit tests** across 22 files and all **32 Chromium browser tests**. Type checking, ESLint without errors, repository-wide Prettier checking, the whitespace diff check and the production build also passed. ESLint retains 489 existing template-formatting warnings, and the build retains its existing bundle-size and mixed `fflate` import warnings. The final browser output is saved locally under `test-results/full-final`. The real Microsoft Word-exported report keeps its original Chinese and English text without OCR, one native four-row/three-column table and one inline picture. The test fixture records its provenance and SHA-256 in `tests/fixtures/README.md`. Additional browser cases cover generated English/Chinese scans, mixed native/scanned pages, uncertain clipping, hidden layers, invisible white stroke-only text and text completely covered by a later thick stroke.

The report's downloaded DOCX was opened in Microsoft Word 16.0, edited in a body paragraph, saved and reopened. Word retained two pages, one 4 × 3 native table, one inline picture and no floating shapes/text boxes; the inserted edit marker survived. See the [Word validation record](./pdf-docx-word-validation.md) for artifact details. Picture group/mask paths and column placement have independent regression cases. These fixed samples do not establish accuracy for every PDF or OCR input.

The earlier clipping/visibility continuation on December 12, 2026 passed all **300 unit tests** across 21 files and all **23 Chromium browser tests**. Type checking, ESLint without errors, repository-wide Prettier checking, the whitespace diff check and the production build also passed. The build reported the existing large-bundle and mixed static/dynamic `fflate` import warnings. Word compatibility artifacts are recorded separately in [the actual Word validation record](./pdf-docx-word-validation.md).

Before the visibility fix, both new browser cases exposed all six protected strings in DOCX XML. Afterward, each mode's six risk pages had no Word text nodes, retained the same pixels as the source PDF.js rendering, and showed the correct fallback page numbers; ordinary and restored-state pages stayed editable. Full regression initially caught over-conservative treatment of page-sized clips in normal Chinese PDFs. The strict single-rectangle exception fixed both existing Chinese tests while keeping every visibility case protected. Unit checks also cover interleaved state scopes, geometry overflow, and a real PDF with tiny text entirely hidden behind a 0.0005-point inset clip.

Six generated DOCX samples were opened in Microsoft Word, including both eight-page visibility exports. English and Chinese reflow paragraphs survived actual edits, save and reopen; the English document retained its native 3 × 2 table. Both visibility exports remained eight pages and kept all six risk pages as images, with no hidden strings exposed after exporting back to PDF. Twelve embedded risk-page images extracted from those Word PDFs had unchanged RGB pixels compared with their DOCX PNGs. These are fixed-sample results; whole-page raster fallbacks intentionally sacrifice text editing. The thick-stroke limitation identified in that earlier iteration is now covered by conservative later-stroke detection and a real browser regression.

The reading-order update on December 12, 2026 passed all 196 unit tests and all 18 Chromium browser tests, with type checking, lint without errors, formatting checks and a successful production build. Unit coverage includes staggered two/three columns, narrow gutters, section boundaries, compact right-aligned numeric tables, mixed-font baselines, text sanitation, RTL column direction and a 100,000-fragment line. The three new browser cases use real generated PDFs to check TXT ordering, same-baseline mixed sizes and editable DOCX text order while asserting the original text-box geometry. These samples do not establish reliable reading order for every document layout.

The December 12, 2026 run after integrating graphics retention passed 175 unit tests and all 15 Chromium browser tests, with type checking, lint without errors and a successful production build. Both graphics-retention browser cases also passed against the built static application served by Vite preview. These checks do not establish compatibility with every Word application.

The earlier unit-test baseline on December 12, 2026 passed all 147 tests before the OCR graphics-retention mode was added. Coverage includes coordinate transforms, rotations, anisotropic text scaling, glyph colors, opacity/blend/soft-mask and hidden-text fallbacks, text reconstruction, page/image relationships, XML escaping, resource lifetime and allocation limits. Browser tests parse real PDFs and download their converted files, including a Chinese PDF with embedded fonts generated by Chromium. Editable backgrounds are checked for retained graphics and removed text pixels. Browser tests also cover diagonal text, translucent text, hidden OCR text, page-number warnings, scanned pages, selected-page JPEG/TXT output and a narrow viewport.

The earlier Chromium baseline on December 12, 2026 passed all 13 checks before the OCR graphics-retention mode was added. OCR cases used the real engine and local language resources: English scan to TXT, scan to positioned editable Word without the scanned background, two Chinese font samples with mixed English/digits, same-origin resource loading, cancellation during pending language initialization, and cleanup after a language-resource failure.

The new graphics-retention cases use two generated 1200 × 900 image-only PDFs with a title, invoice line and bar chart. In both browser checks, the title became editable and its 8,691 original ink pixels were removed from the background; all 96,712 chart ink pixels remained unchanged. The conservative checks retained the invoice line in the clean sample (6,686 ink pixels), and retained the entire invoice region in the gradient sample (110,000 nonwhite pixels), byte for byte, with no editable duplicate and an explicit page-number warning. These cases validate the generated samples, not arbitrary scans or every graphical symbol. Unit coverage additionally checks colored text, unsafe lines, empty recognition, the ten-page limit, resource cleanup and cancellation while cleaned-image encoding is pending.

Exact output still depends on the Word application's font availability and drawing compatibility. The appearance mode is the appropriate choice when pixel-level visual consistency matters more than editing individual text runs.

The full-page appearance change was checked with 15 Word-export unit tests and a four-page Microsoft Word round trip using portrait, landscape, square and custom page sizes. Word opened four pages with four floating images and no extra blank page. Exported image rectangles matched the source page dimensions within 0.001 PDF points; colored edge bands and corner markers were retained, and 144-DPI source-region raster comparisons matched on all four generated samples. Word's exported PDF paper size rounded custom dimensions by up to 0.08 points in this check. These measurements describe that generated sample, rather than an assurance for every PDF or Word-compatible application.

OCR is an initial implementation. The browser fixtures generate clean, large black text on a white page with Chromium, take a screenshot, and put only that image into a PDF. They exercise genuine recognition of an image-only PDF, but they are generated examples rather than a representative collection of scanned documents. Chinese samples use SimSun and Microsoft YaHei, and their short text includes English letters and digits. The tests retain source images and per-sample recognition measurements so model confidence can be compared with actual character errors.

The earlier local run measured these 16-character generated samples:

| Font            | Character errors | Model confidence | Conversion time |
| --------------- | ---------------- | ---------------- | --------------- |
| SimSun          | 0 / 16           | 93%              | 1,422 ms        |
| Microsoft YaHei | 0 / 16           | 89%              | 1,383 ms        |

Using the source image's pixel density removed a known error in this YaHei sample: the earlier upsampled raster recognized `转` as `苇` and reported 72% confidence. The final sample result demonstrates that specific rendering improvement; these short, clear examples do not establish an overall OCR accuracy rate or predict performance on longer documents. Model confidence remains distinct from measured character errors.

An English OCR DOCX was also opened in Microsoft Word: it contained one page and two editable text shapes, and exporting it back to PDF retained both complete text lines. The recovered font size looked slightly smaller than the source, consistent with the approximate-layout description. This verifies one sample in Word; other documents and LibreOffice still need comparison.

Recognition quality still needs evaluation on physical scans, more severe skew, faint text, low-resolution scans, photos, tables and multiple columns. DOCX package checks verify positioned editable text and the absence of the scanned background. The existing parser and DOCX checks do not establish OCR accuracy across real document types.

## Further conversion work

- Evaluate plots on white paper, monochrome figures and captions beside artwork without duplicating recognized text.
- Extend table recovery to perspective distortion, scanned merges and multi-page layouts and improve paragraph, column and reading-order recovery.
- Add searchable PDF output with a recognized text layer.
- Support queued batch conversions while keeping per-task page and memory limits.
- Maintain realistic quality samples and compare recognition accuracy, retained content and rendering across Word applications.
