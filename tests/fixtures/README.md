# PDF conversion fixtures

`word-generated-report.pdf` is a synthetic two-page report created for conversion acceptance tests with Microsoft Word 16.0, build 16.0.20625, then exported using Word's PDF export. It is not a user document and contains no personal information.

The report contains Chinese and English body paragraphs, wrapped English sentences, one four-row/three-column numeric table, and one independent illustration. Its native text layer must remain editable without OCR, while the illustration remains a separate inline picture.

- Size: 232,122 bytes
- SHA-256: `d68fe2cdd20aa30df2611ee9ec250fe4a93a569605a22be880ef32fb4f82d02a`

## Samples linked from the README

The [editable-body browser test](../pdf-editable-body.spec.ts) renders page 1 of this report at 3× with PDF.js. It embeds the resulting 1,787 × 2,526 PNG as the only image on a new PDF page and verifies that the page has no text layer. The sample DOCX is the original browser download from the recommended Word mode using Simplified Chinese and English OCR. It precedes the edits in the [Word comparison](../../docs/images/scan-to-word-en.png).

| File                                                           | Bytes   | SHA-256                                                            |
| -------------------------------------------------------------- | ------- | ------------------------------------------------------------------ |
| [scanned-report.pdf](../../docs/examples/scanned-report.pdf)   | 149,389 | `b2cd0b60c7b8dfa4338e91cd1e186662877f8e22e3b710d1a7c40072acee316f` |
| [scanned-report.docx](../../docs/examples/scanned-report.docx) | 8,723   | `14709e303581e4cff2485dcb7e584faaabe1ffe83c5e073b303d19e857d16db9` |

## Scans with small gaps in the grid

The same browser test renders an upright four-row table in English and Simplified Chinese. Each 1,500 × 1,100 image differs from its intact counterpart by 16 pixels. A two-pixel white gap crosses the four-pixel horizontal rule above the third row's middle cell. A second gap crosses its left border. All intersections remain intact. Run `npx playwright test tests/pdf-editable-body.spec.ts --grep "and small gaps"` to regenerate the two cases and check all cells, the surrounding text and the absence of page pictures.

The PDFs below contain only the synthetic image. The DOCX files are unedited downloads. The third row's last cell is empty in both. The [Word checks](../../docs/pdf-docx-word-validation.md#scan-gaps) use separately saved copies. The checksums identify the linked files. Regenerating the samples can change timestamps.

| File                                                                   | Bytes  | SHA-256                                                            |
| ---------------------------------------------------------------------- | ------ | ------------------------------------------------------------------ |
| [scan-table-en-gaps.docx](../../docs/examples/scan-table-en-gaps.docx) | 2,210  | `20879874650ee1dc2e6795c2b6471939cb808df4b2ad6c7999beba76b8c39d81` |
| [scan-table-en-gaps.pdf](../../docs/examples/scan-table-en-gaps.pdf)   | 32,532 | `4681a2266aeecebba92e67375645ce5954bab17f19f6df6d561612eb497b96cb` |
| [scan-table-zh-gaps.docx](../../docs/examples/scan-table-zh-gaps.docx) | 2,323  | `0747e9e4f7bc21d944c2984d49e5003a6e876e80ffd149bf68ac925b9312915e` |
| [scan-table-zh-gaps.pdf](../../docs/examples/scan-table-zh-gaps.pdf)   | 33,587 | `f0880838e28a8ec6ad8f7b180e1c22ec3a0989f597917e780b4db46c094a6492` |

## Scans with a slight tilt

`tests/pdf-editable-body.spec.ts` draws the intact 1,500 × 1,100 table and rotates the entire screenshot about its center on a white canvas. The English image turns 1.5° clockwise and the Simplified Chinese image 1.2° counterclockwise. Each PDF embeds just that image. Run `npx playwright test tests/pdf-editable-body.spec.ts --grep "with skew|rotation at intersections"` to reproduce both conversions and the separate intersection checks. Fonts and file timestamps may differ when regenerating the samples.

These DOCX downloads still have the original owner in row two and an empty status cell in row three. The [Word comparison images](../../docs/pdf-docx-word-validation.md#scan-skew) show edits made to separate copies.

| File                                                                   |   Bytes | SHA-256                                                            |
| ---------------------------------------------------------------------- | ------: | ------------------------------------------------------------------ |
| [scan-table-en-skew.docx](../../docs/examples/scan-table-en-skew.docx) |   2,235 | `f10e93fff009f934bdcc26ae2c1c4c8c046b1a68f3de1d2e23a1ad3fc6196448` |
| [scan-table-en-skew.pdf](../../docs/examples/scan-table-en-skew.pdf)   | 132,196 | `66fa1b238a9ec8a04a0e362b8ef8da47bc94e9dafb34589bb88756e3062a2fb2` |
| [scan-table-zh-skew.docx](../../docs/examples/scan-table-zh-skew.docx) |   2,331 | `0475fdfebd5fd6f1a946769043e94db367dbe01e097d2beac1b0942cc7195266` |
| [scan-table-zh-skew.pdf](../../docs/examples/scan-table-zh-skew.pdf)   | 121,004 | `871b280ca5894f2f910ab603bac422d1b736922789f874f8f9dfe5e0b6e56930` |

## Names, reference numbers and signed amounts

The [browser test](../pdf-editable-body.spec.ts) renders one synthetic 1,500 × 1,100 image per language and embeds it in a PDF without a text layer. Run `npx playwright test tests/pdf-editable-body.spec.ts --grep "reference numbers"` to regenerate both files and check the 12 cells on each page. The DOCX downloads are unedited. The [Word checks](../../docs/pdf-docx-word-validation.md#scan-ledger) use separate copies. File timestamps and fonts may differ on another machine.

| File                                                           |  Bytes | SHA-256                                                            |
| -------------------------------------------------------------- | -----: | ------------------------------------------------------------------ |
| [scan-ledger-en.docx](../../docs/examples/scan-ledger-en.docx) |  2,229 | `f11a86eca52b1bb3b66462df2c43d46e47cb1cb6f2de529ab6716fa95d9ed4bd` |
| [scan-ledger-en.pdf](../../docs/examples/scan-ledger-en.pdf)   | 32,154 | `2339f81cfd462ee233d14d3e942a2646b330e49a3c152957b4b8d04a68e05f7c` |
| [scan-ledger-zh.docx](../../docs/examples/scan-ledger-zh.docx) |  2,315 | `ac8dc045f40cc491ce102b44799a709f598b6ca4bc7af5df4723b6a699ac239f` |
| [scan-ledger-zh.pdf](../../docs/examples/scan-ledger-zh.pdf)   | 33,207 | `591eaecc99adca8074312c173f86f84faeb9f43ae1cbcba834a6cc75b97c42dc` |
