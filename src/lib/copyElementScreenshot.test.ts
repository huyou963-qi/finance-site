import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { copyElementScreenshotToClipboard } from "./copyElementScreenshot";

function setup(t: TestContext, width = 200) {
  const events = new EventTarget();
  const documentEvents = new EventTarget();
  const blob = new Blob(["png"], { type: "image/png" });
  const rect = { left: 0, top: 0, right: width, bottom: 100, width, height: 100 };
  let focused = true;
  let renders = 0;
  let timer: (() => void) | undefined;
  let cleared = 0;
  const watermark: { text: string; x: number; y: number; color: string }[] = [];
  const translations: [number, number][] = [];
  const ctx = {
    scale() {}, fillRect() {}, drawImage() {}, save() {}, restore() {},
    beginPath() {}, rect() {}, clip() {},
    translate(x: number, y: number) { translations.push([x, y]); },
    measureText(text: string) { return { width: text.length * 10 }; },
    fillStyle: "",
    fillText(text: string, x: number, y: number) { watermark.push({ text, x, y, color: this.fillStyle }); },
  };
  const canvas = {
    width, height: 100,
    getBoundingClientRect: () => rect,
    getContext: () => ctx,
    toBlob(callback: (value: Blob) => void) { renders++; callback(blob); },
  };
  const el = {
    getBoundingClientRect: () => rect,
    querySelectorAll: (selector: string) => selector === "canvas" ? [canvas] : [],
  } as unknown as HTMLElement;
  class Item {
    constructor(public data: Record<string, Promise<Blob>>) {}
  }
  const clipboard = { write: async (items: Item[]) => { await items[0].data["image/png"]; } };
  const globals = {
    navigator: { clipboard },
    ClipboardItem: Item,
    getComputedStyle: () => ({ backgroundColor: "#fff" }),
    document: {
      body: {}, hasFocus: () => focused, createElement: () => canvas,
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    },
    window: {
      devicePixelRatio: 1,
      setTimeout(callback: () => void) { timer = callback; return 1; },
      clearTimeout() { cleared++; timer = undefined; },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return {
    el, blob, clipboard, canvas, watermark, translations,
    renders: () => renders,
    cleared: () => cleared,
    setFocus(value: boolean) { focused = value; },
    focus() { focused = true; events.dispatchEvent(new Event("focus")); },
    timeout() { assert.ok(timer); timer(); },
  };
}

test("desktop/mobile: clipboard write starts in the click before PNG rendering", async (t) => {
  const s = setup(t);
  let writes = 0;
  s.clipboard.write = async (items) => {
    writes++;
    assert.equal(s.renders(), 0);
    assert.equal(await items[0].data["image/png"], s.blob);
  };
  const result = copyElementScreenshotToClipboard(s.el);
  assert.equal(writes, 1);
  await result;
  assert.equal(s.renders(), 1);
});

test("watermark overlays the upper left without increasing screenshot dimensions", async (t) => {
  const s = setup(t);
  await copyElementScreenshotToClipboard(s.el);
  assert.equal(s.canvas.width, 200);
  assert.equal(s.canvas.height, 100);
  assert.deepEqual(s.watermark, [{ text: "gekkotech.cn", x: 12, y: 12, color: "rgba(26, 26, 24, 0.25)" }]);
});

test("market screenshot adds a title above the chart and centers a faint watermark", async (t) => {
  const s = setup(t, 1000);
  await copyElementScreenshotToClipboard(s.el, {
    pixelRatio: 2,
    chartHeader: { title: "AAPL · 苹果公司", layers: [] },
  });
  assert.equal(s.canvas.width, 2000);
  assert.equal(s.canvas.height, 276);
  assert.deepEqual(s.translations, [[0, 38]]);
  assert.deepEqual(s.watermark, [
    { text: "gekkotech.cn", x: 500, y: 69, color: "rgba(26, 26, 24, 0.09)" },
    { text: "AAPL · 苹果公司", x: 12, y: 19, color: "#18181b" },
  ]);
});

test("market screenshot lays out title and layer legends horizontally in one compact row when wide enough", async (t) => {
  const s = setup(t, 1200);
  await copyElementScreenshotToClipboard(s.el, {
    chartHeader: {
      title: "^GSPC · 标普500指数 · 日K",
      layers: [
        { label: "BOLL(20,2)", color: "#a78bfa" },
        { label: "XLK / XLP 1.888", color: "#38bdf8" },
        { label: "美国高收益债 OAS · % 3.71%", color: "#f472b6" },
      ],
    },
  });
  assert.equal(s.canvas.height, 138);
  assert.deepEqual(s.translations, [[0, 38]]);
  const headerEntries = s.watermark.slice(1);
  assert.deepEqual(headerEntries.map(({ text }) => text), [
    "^GSPC · 标普500指数 · 日K",
    "BOLL(20,2)",
    "XLK / XLP 1.888",
    "美国高收益债 OAS · % 3.71%",
  ]);
  // All items share the same single row y and advance strictly left-to-right
  assert.ok(headerEntries.every(({ y }) => y === 19));
  for (let i = 1; i < headerEntries.length; i++) {
    assert.ok(headerEntries[i]!.x > headerEntries[i - 1]!.x);
  }
});

test("market screenshot grows the legend instead of clipping long layer names", async (t) => {
  const s = setup(t, 200);
  await copyElementScreenshotToClipboard(s.el, {
    chartHeader: {
      title: "AAPL",
      layers: [
        { label: "SPY · 美国标普500指数对比组合", color: "#38bdf8" },
        { label: "QQQ", color: "#f472b6" },
      ],
    },
  });
  assert.equal(s.canvas.width, 200);
  assert.equal(s.canvas.height, 196);
  assert.deepEqual(s.translations, [[0, 96]]);
  assert.deepEqual(s.watermark.slice(1).map(({ text }) => text), [
    "AAPL", "SPY · 美国标普500指数", "对比组合", "QQQ",
  ]);
});

test("temporary focus loss retries once with the same image after focus returns", async (t) => {
  const s = setup(t);
  let writes = 0;
  let first: unknown;
  s.clipboard.write = async (items) => {
    writes++;
    if (writes === 1) {
      first = items[0];
      s.setFocus(false);
      throw new DOMException("Document is not focused.", "NotAllowedError");
    }
    assert.equal(items[0], first);
    assert.equal(await items[0].data["image/png"], s.blob);
  };
  const result = copyElementScreenshotToClipboard(s.el);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(writes, 1);
  s.focus();
  await result;
  assert.equal(writes, 2);
  assert.equal(s.renders(), 1);
  assert.equal(s.cleared(), 1);
});

test("initially unfocused page waits before writing", async (t) => {
  const s = setup(t);
  s.setFocus(false);
  let writes = 0;
  s.clipboard.write = async (items) => { writes++; await items[0].data["image/png"]; };
  const result = copyElementScreenshotToClipboard(s.el);
  assert.equal(writes, 0);
  s.focus();
  await result;
  assert.equal(writes, 1);
});

test("focus timeout stops and gives a Chinese retry instruction", async (t) => {
  const s = setup(t);
  s.setFocus(false);
  let writes = 0;
  s.clipboard.write = async () => { writes++; };
  const result = copyElementScreenshotToClipboard(s.el);
  s.timeout();
  await assert.rejects(result, /页面未获得焦点.*再次点击截图/);
  s.focus();
  assert.equal(writes, 0);
  assert.equal(s.cleared(), 1);
});

test("permission denial is not retried and uses the exception name", async (t) => {
  const s = setup(t);
  let writes = 0;
  s.clipboard.write = async () => { writes++; throw new DOMException("Write permission denied.", "NotAllowedError"); };
  await assert.rejects(copyElementScreenshotToClipboard(s.el), /允许剪贴板权限/);
  assert.equal(writes, 1);
});

test("repeated focus errors stop after one retry", async (t) => {
  const s = setup(t);
  let writes = 0;
  s.clipboard.write = async () => { writes++; throw new DOMException("Document is not focused.", "NotAllowedError"); };
  await assert.rejects(copyElementScreenshotToClipboard(s.el), /页面未获得焦点/);
  assert.equal(writes, 2);
});

test("PNG generation errors reject without an unhandled promise", async (t) => {
  const s = setup(t);
  s.el.getBoundingClientRect = () => ({ width: 0, height: 0 }) as DOMRect;
  await assert.rejects(copyElementScreenshotToClipboard(s.el), /图表区域尚未就绪/);
});

test("paneBadges draw pill and bar sub-pane labels inside the translated chart area", async (t) => {
  const s = setup(t, 800);
  await copyElementScreenshotToClipboard(s.el, {
    chartHeader: {
      title: "SPX · 标普500指数 · 日K",
      layers: [{ label: "XLK / XLP  1.888", color: "#38bdf8" }],
    },
    paneBadges: [
      {
        x: 16,
        y: 66,
        maxWidth: 400,
        layout: "pill",
        items: [
          {
            label: "滚动相关性 · ^GSPC / XAUUSD",
            value: "0.5177",
            color: "#34d399",
            shape: "dot",
          },
        ],
      },
      {
        x: 8,
        y: 30,
        maxWidth: 400,
        layout: "bar",
        title: "MACD(12, 26, 9)",
        items: [{ label: "DIF", value: "12.34", color: "#38bdf8", shape: "dot" }],
      },
    ],
  });
  const drawnTexts = s.watermark.map((entry) => entry.text);
  assert.ok(drawnTexts.includes("滚动相关性 · ^GSPC / XAUUSD"));
  assert.ok(drawnTexts.includes("0.5177"));
  assert.ok(drawnTexts.includes("MACD(12, 26, 9)"));
  assert.ok(drawnTexts.includes("DIF"));
  assert.ok(drawnTexts.includes("12.34"));
  assert.ok(drawnTexts.includes("SPX · 标普500指数 · 日K"));
  assert.ok(drawnTexts.includes("XLK / XLP 1.888"));
});
