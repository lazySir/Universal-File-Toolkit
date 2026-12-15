import { afterEach, describe, expect, it, vi } from "vitest";
import { createPdfTaskManager } from "./pdf-runtime";
import { createOcrSession } from "./ocr";

interface Packet {
  workerId: string;
  jobId: string;
  action: string;
  payload: Record<string, unknown>;
}
function result() {
  return {
    text: "你好 world\n第二行\n",
    confidence: 91,
    blocks: [
      {
        paragraphs: [
          {
            lines: [
              {
                text: "你好 world",
                confidence: 93,
                bbox: { x0: 12, y0: 20, x1: 220, y1: 48 },
              },
              {
                text: "第二行",
                confidence: 89,
                bbox: { x0: 12, y0: 64, x1: 110, y1: 92 },
              },
            ],
          },
        ],
      },
    ],
  };
}
class LocalWorker {
  static instances: LocalWorker[] = [];
  static hold: string | undefined;
  static reject: string | undefined;
  static data = result();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault: () => void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  messages: Packet[] = [];
  transfers: Transferable[][] = [];
  terminate = vi.fn();
  constructor(public url: string) {
    LocalWorker.instances.push(this);
  }
  postMessage(packet: Packet, transfer: Transferable[]) {
    this.messages.push(packet);
    this.transfers.push(transfer);
    if (packet.action !== LocalWorker.hold) {
      queueMicrotask(() =>
        this.answer(
          packet,
          packet.action === LocalWorker.reject ? "reject" : "resolve",
          packet.action === LocalWorker.reject
            ? "private document words"
            : packet.action === "recognize"
              ? LocalWorker.data
              : {},
        ),
      );
    }
  }
  answer(packet: Packet, status: string, data: unknown) {
    this.onmessage?.({ data: { ...packet, status, data } });
  }
}
const managers: ReturnType<typeof createPdfTaskManager>[] = [];
const sessions: ReturnType<typeof createOcrSession>[] = [];
function fixture() {
  vi.stubGlobal(
    "location",
    new URL("https://toolkit.example/tools/pdf-to-word"),
  );
  vi.stubGlobal("Worker", LocalWorker);
  const manager = createPdfTaskManager();
  managers.push(manager);
  return { manager, task: manager.start() };
}
function session(...args: Parameters<typeof createOcrSession>) {
  const value = createOcrSession(...args);
  sessions.push(value);
  return value;
}

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((value) => value.dispose()));
  managers.splice(0).forEach((value) => value.cancel());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  LocalWorker.instances = [];
  LocalWorker.hold = undefined;
  LocalWorker.reject = undefined;
  LocalWorker.data = result();
});

describe("local OCR sessions", () => {
  it("loads one same-origin worker lazily, recognizes line layout and reuses it for consecutive pages", async () => {
    const { task } = fixture();
    const local = session(task, "chi_sim+eng");
    expect(LocalWorker.instances).toHaveLength(0);
    const input = new Blob(["image"], { type: "image/png" });
    const page = await local.recognize(input);
    expect(page).toEqual({
      text: "你好 world\n第二行\n",
      confidence: 91,
      lines: [
        {
          text: "你好 world",
          confidence: 93,
          bbox: { x0: 12, y0: 20, x1: 220, y1: 48 },
        },
        {
          text: "第二行",
          confidence: 89,
          bbox: { x0: 12, y0: 64, x1: 110, y1: 92 },
        },
      ],
    });
    await local.recognize(input);
    expect(LocalWorker.instances).toHaveLength(1);
    const worker = LocalWorker.instances[0];
    expect(worker.url).toBe("https://toolkit.example/ocr/worker.min.js");
    expect(worker.messages.map((packet) => packet.action)).toEqual([
      "load",
      "loadLanguage",
      "initialize",
      "setParameters",
      "recognize",
      "recognize",
    ]);
    expect(worker.messages[0].payload).toEqual({
      options: {
        lstmOnly: true,
        corePath: "https://toolkit.example/ocr/core/",
        logging: false,
      },
    });
    expect(worker.messages[1].payload).toEqual({
      langs: "chi_sim+eng",
      options: {
        langPath: "https://toolkit.example/ocr/lang/",
        gzip: false,
        lstmOnly: true,
        cacheMethod: "none",
      },
    });
    expect(worker.messages[2].payload).toEqual({
      langs: "chi_sim+eng",
      oem: 1,
      config: {},
    });
    expect(worker.messages[3].payload).toEqual({
      params: { tessedit_pageseg_mode: "3" },
    });
    const bytes = worker.messages[4].payload.image as Uint8Array;
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect([...bytes]).toEqual([105, 109, 97, 103, 101]);
    expect(worker.messages[4].payload).toEqual({
      image: bytes,
      options: {},
      output: { blocks: true, text: true },
    });
    expect(worker.transfers[4]).toEqual([bytes.buffer]);
    await local.dispose();
    await local.dispose();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("limits a missing side line to its rectangle and resets the page options", async () => {
    const { task } = fixture();
    const local = session(task, "eng");
    const rectangle = { left: 100, top: 25, width: 200, height: 80 };
    await local.recognize(new Blob(["page"]), rectangle);
    await local.recognize(new Blob(["next"]));
    expect(
      LocalWorker.instances[0].messages.slice(-2).map((m) => m.payload.options),
    ).toEqual([{ tessedit_pageseg_mode: "6", rectangle }, {}]);
  });
  it("keeps word boxes for grid checks without changing full-page segmentation", async () => {
    const { task } = fixture();
    const local = session(task, "eng");
    const line = LocalWorker.data.blocks[0].paragraphs[0].lines[0];
    const words = [
      {
        text: "你好",
        confidence: 94,
        bbox: { x0: 12, y0: 20, x1: 55, y1: 48 },
      },
      {
        text: "world",
        confidence: 90,
        bbox: { x0: 140, y0: 20, x1: 220, y1: 48 },
      },
    ];
    Object.assign(line, { words });
    const original = await local.recognize(new Blob(["scan"]), "grid-page");
    expect(original.lines[0].words).toEqual(words);
    const crop = await local.recognize(new Blob(["grid"]), "table");
    const page = await local.recognize(new Blob(["page"]));
    expect(crop.lines[0].words).toEqual(words);
    expect(page.lines[0].words).toBeUndefined();
    expect(
      LocalWorker.instances[0].messages.slice(-2).map((m) => m.payload.options),
    ).toEqual([{ tessedit_pageseg_mode: "6" }, {}]);
    expect(LocalWorker.instances[0].messages.at(-3)?.payload.options).toEqual(
      {},
    );
  });
  it.each([
    [
      "invalid coordinates",
      [{ text: "X", confidence: 99, bbox: { x0: 0, y0: 0, x1: NaN, y1: 8 } }],
      "ocr-invalid-result",
    ],
    [
      "too many words",
      Array(10001).fill({
        text: "X",
        confidence: 90,
        bbox: { x0: 0, y0: 0, x1: 5, y1: 10 },
      }),
      "ocr-result-limit",
    ],
  ] as const)("rejects table crops with %s", async (_, words, code) => {
    const { task } = fixture();
    Object.assign(LocalWorker.data.blocks[0].paragraphs[0].lines[0], { words });
    const original = await session(task, "eng").recognize(
      new Blob(["scan"]),
      "grid-page",
    );
    expect(original.lines[0].text).toBe("你好 world");
    expect(original.invalidWordLayout).toBe(true);
    expect(original.lines[0].words).toBeUndefined();
    await expect(
      session(task, "eng").recognize(new Blob(["grid"]), "table"),
    ).rejects.toMatchObject({ code });
  });
  it("clamps progress, sanitizes statuses and suppresses late callbacks after disposal", async () => {
    const { task } = fixture();
    LocalWorker.hold = "load";
    const progress = vi.fn();
    const local = session(task, "eng", progress);
    const pending = local.recognize(new Blob(["image"]));
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(LocalWorker.instances).toHaveLength(1));
    const worker = LocalWorker.instances[0];
    const packet = worker.messages[0];
    worker.answer(packet, "progress", {
      status: "loading tesseract core",
      progress: -0.5,
    });
    worker.answer(packet, "progress", {
      status: "recognizing text",
      progress: 1.5,
    });
    worker.answer(packet, "progress", {
      status: "private document words",
      progress: NaN,
      text: "sensitive data",
    });
    expect(progress).toHaveBeenCalledWith(0, "loading tesseract core");
    expect(progress).toHaveBeenCalledWith(1, "recognizing text");
    expect(progress).toHaveBeenCalledWith(0, "processing OCR");
    expect(progress.mock.calls.flat()).not.toContain("private document words");
    expect(progress.mock.calls.flat()).not.toContain("sensitive data");
    const late = worker.onmessage;
    await local.dispose();
    await rejected;
    const count = progress.mock.calls.length;
    late?.({
      data: {
        ...packet,
        status: "progress",
        data: { progress: 0.5, status: "recognizing text" },
      },
    });
    expect(progress).toHaveBeenCalledTimes(count);
  });
  it.each(["load", "loadLanguage", "initialize", "setParameters"])(
    "immediately terminates a native worker cancelled during %s",
    async (stage) => {
      const { task, manager } = fixture();
      LocalWorker.hold = stage;
      const local = session(task, "eng");
      const pending = local.recognize(new Blob(["image"]));
      const rejected = expect(pending).rejects.toMatchObject({
        name: "AbortError",
      });
      await vi.waitFor(() =>
        expect(LocalWorker.instances[0]?.messages.at(-1)?.action).toBe(stage),
      );
      const worker = LocalWorker.instances[0];
      const packet = worker.messages.at(-1)!;
      const late = worker.onmessage;
      manager.cancel();
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      await rejected;
      late?.({ data: { ...packet, status: "resolve", data: {} } });
      expect(
        worker.messages.some((message) => message.action === "recognize"),
      ).toBe(false);
    },
  );
  it("serializes page recognition and rejects both active and queued pages on disposal", async () => {
    const { task } = fixture();
    LocalWorker.hold = "recognize";
    const local = session(task, "eng");
    const first = local.recognize(new Blob(["first"]));
    const second = local.recognize(new Blob(["second"]));
    const rejected = [first, second].map((page) =>
      expect(page).rejects.toMatchObject({ name: "AbortError" }),
    );
    await vi.waitFor(() =>
      expect(LocalWorker.instances[0]?.messages.at(-1)?.action).toBe(
        "recognize",
      ),
    );
    const worker = LocalWorker.instances[0];
    expect(
      worker.messages.filter((message) => message.action === "recognize"),
    ).toHaveLength(1);
    await local.dispose();
    await Promise.all(rejected);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    await expect(local.recognize(new Blob(["later"]))).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it.each(["load", "loadLanguage", "initialize", "setParameters", "recognize"])(
    "rejects an engine %s failure, terminates the worker and hides raw errors",
    async (stage) => {
      const { task } = fixture();
      LocalWorker.reject = stage;
      const local = session(task, "eng");
      const error = await local
        .recognize(new Blob(["image"]))
        .catch((value: unknown) => value);
      expect(error).toMatchObject({
        code: stage === "recognize" ? "ocr-failed" : "ocr-unavailable",
      });
      expect(String(error)).not.toContain("private document words");
      expect(LocalWorker.instances[0].terminate).toHaveBeenCalledTimes(1);
    },
  );
  it.each(["error", "messageerror"])(
    "handles worker %s events without waiting for initialization",
    async (kind) => {
      const { task } = fixture();
      LocalWorker.hold = "load";
      const pending = session(task, "eng").recognize(new Blob(["image"]));
      const rejected = expect(pending).rejects.toMatchObject({
        code: "ocr-failed",
      });
      await vi.waitFor(() => expect(LocalWorker.instances).toHaveLength(1));
      const worker = LocalWorker.instances[0];
      if (kind === "error") worker.onerror?.({ preventDefault: vi.fn() });
      else worker.onmessageerror?.();
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      await rejected;
    },
  );
  it("rejects malformed layout coordinates before returning document positions", async () => {
    const { task } = fixture();
    LocalWorker.data.blocks[0].paragraphs[0].lines[0].bbox.x1 = NaN;
    await expect(
      session(task, "eng").recognize(new Blob(["image"])),
    ).rejects.toMatchObject({ code: "ocr-invalid-result" });
    expect(LocalWorker.instances[0].terminate).toHaveBeenCalledTimes(1);
  });
  it("rejects excessive output before returning document text", async () => {
    const { task } = fixture();
    LocalWorker.data.text = "x".repeat(500001);
    await expect(
      session(task, "eng").recognize(new Blob(["image"])),
    ).rejects.toMatchObject({ code: "ocr-result-limit" });
  });
  it("bounds line count even when individual recognized lines are small", async () => {
    const { task } = fixture();
    const line = LocalWorker.data.blocks[0].paragraphs[0].lines[0];
    LocalWorker.data.blocks[0].paragraphs[0].lines = Array.from(
      { length: 10001 },
      () => line,
    );
    await expect(
      session(task, "eng").recognize(new Blob(["image"])),
    ).rejects.toMatchObject({ code: "ocr-result-limit" });
  });
});
