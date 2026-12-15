import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

/** Pin and ship every OCR dependency; the runtime never falls back to a CDN. */
function ocrAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const engine = dirname(require.resolve("tesseract.js/package.json"));
  const core = dirname(require.resolve("tesseract.js-core/package.json"));
  const sources = new Map<string, () => Buffer>();
  const project = dirname(fileURLToPath(import.meta.url));
  sources.set("ocr/worker.min.js", () =>
    readFileSync(join(engine, "dist/worker.min.js")),
  );
  sources.set("ocr/worker.min.js.LICENSE.txt", () =>
    readFileSync(join(engine, "dist/worker.min.js.LICENSE.txt")),
  );
  sources.set("ocr/licenses/tesseract.js-LICENSE.txt", () =>
    readFileSync(join(engine, "LICENSE.md")),
  );
  sources.set("ocr/licenses/tesseract.js-core-LICENSE.txt", () =>
    readFileSync(join(core, "LICENSE")),
  );
  sources.set("ocr/licenses/THIRD_PARTY_NOTICES.md", () =>
    readFileSync(join(project, "THIRD_PARTY_NOTICES.md")),
  );
  const licenses = join(project, "docs/licenses");
  if (existsSync(licenses)) {
    for (const file of readdirSync(licenses, { withFileTypes: true })) {
      if (file.isFile())
        sources.set("ocr/licenses/" + file.name, () =>
          readFileSync(join(licenses, file.name)),
        );
    }
  }
  for (const variant of ["lstm", "simd-lstm", "relaxedsimd-lstm"]) {
    for (const suffix of [".wasm.js", ".wasm"]) {
      const name = "tesseract-core-" + variant + suffix;
      sources.set("ocr/core/" + name, () => readFileSync(join(core, name)));
    }
  }
  for (const language of ["eng", "chi_sim"]) {
    const root = dirname(
      require.resolve("@tesseract.js-data/" + language + "/package.json"),
    );
    sources.set("ocr/lang/" + language + ".traineddata", () =>
      gunzipSync(
        readFileSync(
          join(root, "4.0.0_best_int", language + ".traineddata.gz"),
        ),
      ),
    );
  }
  return {
    name: "local-ocr-assets",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        const match = /(?:^|\/)ocr\/(.+)$/.exec(path);
        const source = match && sources.get("ocr/" + match[1]);
        if (!source || !["GET", "HEAD"].includes(request.method ?? ""))
          return next();
        response.setHeader(
          "Content-Type",
          path.endsWith(".wasm")
            ? "application/wasm"
            : path.endsWith(".js")
              ? "text/javascript"
              : "application/octet-stream",
        );
        if (request.method === "HEAD") response.end();
        else {
          try {
            response.end(source());
          } catch {
            response.statusCode = 500;
            response.end("Local OCR resource is unavailable.");
          }
        }
      });
    },
    generateBundle() {
      for (const [fileName, source] of sources) {
        this.emitFile({ type: "asset", fileName, source: source() });
      }
    },
  };
}

/** PDF.js CMaps/fonts and decoders are bundled so conversion needs no CDN. */
function pdfAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  const folders = ["cmaps", "standard_fonts", "wasm", "iccs"];
  return {
    name: "local-pdf-assets",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        const match =
          /\/pdfjs\/(cmaps|standard_fonts|wasm|iccs)\/([a-zA-Z0-9_.-]+)$/.exec(
            path,
          );
        if (!match || !["GET", "HEAD"].includes(request.method ?? ""))
          return next();
        const file = join(root, match[1], match[2]);
        if (!existsSync(file) || match[2].startsWith(".")) return next();
        response.setHeader(
          "Content-Type",
          file.endsWith(".wasm")
            ? "application/wasm"
            : "application/octet-stream",
        );
        if (request.method === "HEAD") response.end();
        else
          createReadStream(file)
            .on("error", () => response.destroy())
            .pipe(response);
      });
    },
    generateBundle() {
      for (const folder of folders) {
        for (const file of readdirSync(join(root, folder), {
          withFileTypes: true,
        })) {
          if (!file.isFile()) continue;
          this.emitFile({
            type: "asset",
            fileName: "pdfjs/" + folder + "/" + file.name,
            source: readFileSync(join(root, folder, file.name)),
          });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [vue(), pdfAssets(), ocrAssets()],
  // SheetJS is only imported inside a worker. Discovering it on the first
  // conversion makes the dev server reload and discard the selected file.
  optimizeDeps: { include: ["xlsx"] },
  worker: { format: "es" },
  server: {
    watch: {
      // Downloads and Word's locked temporary files are validation artifacts.
      ignored: [
        "**/test-results/**",
        "**/test-results-*/**",
        "**/playwright-report/**",
        "**/*.local/**",
      ],
    },
  },
});
