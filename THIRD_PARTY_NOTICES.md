# Third-party notices

The production bundle includes the following open-source dependencies. Versions below are locked by `package-lock.json`. License texts are distributed in each package under `node_modules/<package>/LICENSE*` and are included in the source distribution through the lockfile-resolved packages.

| Package           | Version | License    | Use                                 | Source                                  |
| ----------------- | ------- | ---------- | ----------------------------------- | --------------------------------------- |
| Vue               | 3.5.47  | MIT        | UI framework                        | https://github.com/vuejs/core           |
| Vue Router        | 4.6.5   | MIT        | Client-side routes                  | https://github.com/vuejs/router         |
| Lucide Vue Next   | 0.468.0 | ISC        | Interface icons                     | https://github.com/lucide-icons/lucide  |
| pdf-lib           | 1.17.1  | MIT        | PDF creation and page operations    | https://github.com/Hopding/pdf-lib      |
| pdfjs-dist        | 6.5.438 | Apache-2.0 | PDF preview and raster rendering    | https://github.com/mozilla/pdf.js       |
| xlsx (SheetJS CE) | 0.20.3  | Apache-2.0 | Spreadsheet parsing and writing     | https://git.sheetjs.com/SheetJS/sheetjs |
| fflate            | 0.8.4   | MIT        | ZIP packaging for worksheet exports | https://github.com/101arrowz/fflate     |

Development-only packages include Vite, TypeScript, Vue Test Utils, Vitest, ESLint, `@typescript-eslint/parser`, Vue ESLint integration, Prettier, and `@types/node`. Their licenses remain available in the installed package metadata and are not required at runtime.

The app does not bundle remote fonts, tracking scripts, conversion APIs, or hosted file-processing services.
