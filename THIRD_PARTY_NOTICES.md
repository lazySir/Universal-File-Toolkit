# Third-party notices

The production bundle includes the following open-source dependencies. Versions below are locked by `package-lock.json`. Installed packages contain their upstream license files where supplied. A static deployment must also distribute the applicable license texts and notices alongside the built assets; the lockfile alone does not include those texts.

| Package                    | Version | License                                                           | Use                                       | Source                                      |
| -------------------------- | ------- | ----------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------- |
| Vue                        | 3.5.47  | MIT                                                               | UI framework                              | https://github.com/vuejs/core               |
| Vue Router                 | 4.6.5   | MIT                                                               | Client-side routes                        | https://github.com/vuejs/router             |
| Lucide Vue Next            | 0.468.0 | ISC                                                               | Interface icons                           | https://github.com/lucide-icons/lucide      |
| pdf-lib                    | 1.17.1  | MIT                                                               | PDF creation and page operations          | https://github.com/Hopding/pdf-lib          |
| pdfjs-dist                 | 6.5.438 | Apache-2.0                                                        | PDF extraction, preview and rendering     | https://github.com/mozilla/pdf.js           |
| xlsx (SheetJS CE)          | 0.20.3  | Apache-2.0                                                        | Spreadsheet parsing and writing           | https://git.sheetjs.com/SheetJS/sheetjs     |
| fflate                     | 0.8.4   | MIT                                                               | DOCX and ZIP export packaging             | https://github.com/101arrowz/fflate         |
| tesseract.js               | 7.0.0   | Apache-2.0                                                        | Local OCR worker                          | https://github.com/naptha/tesseract.js      |
| tesseract.js-core          | 7.0.0   | Apache-2.0                                                        | OCR WebAssembly engine                    | https://github.com/naptha/tesseract.js-core |
| @tesseract.js-data/eng     | 1.0.0   | MIT package metadata; Apache-2.0 model provenance described below | English OCR model distribution            | https://github.com/naptha/tessdata          |
| @tesseract.js-data/chi_sim | 1.0.0   | MIT package metadata; Apache-2.0 model provenance described below | Simplified Chinese OCR model distribution | https://github.com/naptha/tessdata          |

## OCR resources and language-model provenance

The app distributes the Tesseract.js worker, the LSTM WebAssembly core variants, and the `eng` / `chi_sim` models from the packages' `4.0.0_best_int` directories. The build decompresses each `.traineddata.gz` file into a local `.traineddata` asset without modifying the model data. The engine's license is supplied by `tesseract.js/LICENSE.md`, and the core's license by `tesseract.js-core/LICENSE`; both are Apache-2.0.

Both language packages declare `"license": "MIT"` in their `package.json`, and neither installed 1.0.0 package contains a standalone license file. This package metadata must be distinguished from the model source license. The [naptha/tessdata repository](https://github.com/naptha/tessdata/tree/806cd9adc8c6e8abc11c782db1818c990576bebc) identifies `4.0.0_best_int` as a model set also distributed through the language-specific npm packages. Its [license at that fixed revision](https://github.com/naptha/tessdata/blob/806cd9adc8c6e8abc11c782db1818c990576bebc/LICENSE) is Apache-2.0.

The installed compressed model files were compared byte-for-byte with the corresponding files at upstream revision `806cd9adc8c6e8abc11c782db1818c990576bebc` on December 12, 2026. Their matching Git blob identifiers are:

| File                                    | Git blob SHA-1                             |
| --------------------------------------- | ------------------------------------------ |
| `4.0.0_best_int/eng.traineddata.gz`     | `730a6a59010b9440e38dd85f9fe6b6bf0637e6eb` |
| `4.0.0_best_int/chi_sim.traineddata.gz` | `7defede2087a726a0f01a8f9b3b9c092c12160cc` |

The distributed model data is therefore recorded under its upstream Apache-2.0 license. The packages' MIT metadata is retained as package metadata, rather than being used to relabel the models or invent missing copyright notices.

## OCR notices in static deployments

Complete model and worker-component license texts are checked into `docs/licenses/ocr-models-LICENSE.txt` and `docs/licenses/ocr-worker-dependencies.txt`. The latter records component versions from the official Tesseract.js v7.0.0 build lockfile and the source of each license text. The asset build publishes these files, the engine/core license texts and this notice under `ocr/licenses/`.

The production OCR asset distribution needs to retain these files:

- The full Apache-2.0 license text for Tesseract.js, its WebAssembly core and the language models, with this model provenance record.
- `ocr/worker.min.js.LICENSE.txt`, copied unmodified from `tesseract.js/dist/worker.min.js.LICENSE.txt`. The distributed worker references that adjacent filename in its first line.
- Full licenses for bundled worker components identified by that notice: Buffer (MIT), ieee754 (BSD-3-Clause), regenerator-runtime (MIT), and zlib.js (MIT). The extracted worker notice contains attribution comments and does not replace their complete license texts.

The fixed upstream sources and installed package license files are the evidence for the entries above. When updating OCR versions, inspect the new worker notice, core build dependencies and model provenance again, and update the distributed license files. The core package contains compiled third-party code; its Apache-2.0 package metadata is not a substitute for reviewing those embedded components' notices.

Development-only packages include Vite, TypeScript, Vue Test Utils, Vitest, ESLint, `@typescript-eslint/parser`, Vue ESLint integration, Prettier, and `@types/node`. Their licenses remain available in the installed package metadata and are not required at runtime.

The app does not bundle remote fonts, tracking scripts, conversion APIs, or hosted file-processing services.
