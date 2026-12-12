# Universal File Toolkit

Universal File Toolkit is a static Vue 3 + TypeScript application for processing files locally in a modern browser. The application does not include a backend, database, upload endpoint, or cloud conversion service. Selected files remain in the current tab while a tool runs, and downloads are created with browser `Blob` APIs.

## Included first release tools

- **PDF:** merge, split, extract, delete pages, rotate, reorder, preview, PDF to PNG, and PNG/JPEG to PDF. PDF mutations run in a dedicated Worker with `pdf-lib`; previews and raster export use PDF.js.
- **Images:** format conversion, compression, crop, resize, rotate, and text watermark. Image work is performed with Canvas/OffscreenCanvas and a Worker when available.
- **Spreadsheets:** Excel to CSV/JSON, CSV to Excel, JSON to Excel, and worksheet splitting. SheetJS CE runs in a Worker; CSV exports protect formula-like values.
- **Text:** JSON format/minify, Base64, URL encode/decode, text comparison, and duplicate-line removal.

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
npm run build
```

`npm run lint` currently reports template-formatting warnings inherited from the compact Vue templates; it exits without errors. Production build output is static and can be deployed to any static host.

## Privacy and limitations

No file bytes or extracted document text are sent to a remote service by the application. Large files and complex/encrypted documents can exceed browser memory or library support. PDF password cracking, macro execution, and server-side conversion are intentionally unsupported. PDF.js and SheetJS are loaded as bundled static assets; no runtime CDN is required.

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for dependency and license records.
