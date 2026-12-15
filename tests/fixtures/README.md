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
