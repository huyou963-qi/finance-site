type ScreenshotOptions = {
  backgroundColor?: string;
  pixelRatio?: number;
  chartHeader?: {
    title: string;
    layers: readonly { label: string; color: string }[];
  };
};

/**
 * 将 DOM 区域内的 canvas / SVG（ECharts、lightweight-charts、作图叠加层等）
 * 合成带 gekkotech.cn 水印的 PNG 并写入系统剪贴板。不依赖第三方库。
 */
export async function copyElementScreenshotToClipboard(
  el: HTMLElement,
  opts?: ScreenshotOptions,
): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("当前浏览器不支持复制图片到剪贴板");
  }

  // 先在点击事件内提交写入，再异步生成 PNG，保留 Safari 等浏览器要求的用户激活。
  const png = Promise.resolve().then(() => renderElementScreenshot(el, opts));
  // write 可能在消费图片前就因失焦被拒绝，仍须处理图片生成失败。
  void png.catch(() => {});
  const item = new ClipboardItem({ "image/png": png });
  try {
    if (!document.hasFocus()) await waitForScreenshotFocus();
    try {
      await navigator.clipboard.write([item]);
    } catch (e) {
      if (!isScreenshotFocusError(e)) throw e;
      // 仅对失焦重试一次，复用本次图片，不重复渲染或循环请求权限。
      await waitForScreenshotFocus();
      await navigator.clipboard.write([item]);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const name = e instanceof Error ? e.name : "";
    throw new Error(
      isScreenshotFocusError(e)
        ? "复制失败：页面未获得焦点，请返回图表页面后再次点击截图"
        : msg.includes("secure") || name === "NotAllowedError" || msg.includes("NotAllowed")
          ? "复制失败：请在本站页面内操作并允许剪贴板权限"
          : `复制到剪贴板失败：${msg}`,
    );
  }
}

function isScreenshotFocusError(error: unknown): boolean {
  return /document is not focused|页面未获得焦点/i.test(
    error instanceof Error ? error.message : String(error),
  );
}

function waitForScreenshotFocus(): Promise<void> {
  if (document.hasFocus()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", checkFocus);
      document.removeEventListener("visibilitychange", checkFocus);
    };
    const checkFocus = () => {
      if (!document.hasFocus()) return;
      cleanup();
      resolve();
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("页面未获得焦点"));
    }, 1500);
    window.addEventListener("focus", checkFocus);
    document.addEventListener("visibilitychange", checkFocus);
    checkFocus();
  });
}

async function renderElementScreenshot(
  el: HTMLElement,
  opts?: ScreenshotOptions,
): Promise<Blob> {
  const rootRect = el.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rootRect.width));
  const cssH = Math.max(1, Math.round(rootRect.height));
  if (cssW < 2 || cssH < 2) {
    throw new Error("图表区域尚未就绪");
  }

  const dpr = Math.min(Math.max(opts?.pixelRatio ?? window.devicePixelRatio ?? 1, 1), 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(cssW * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");

  // 测量后扩展画布，标题和图例独占顶部空间。
  const header = opts?.chartHeader ? layoutChartHeader(ctx, cssW, opts.chartHeader) : null;
  const headerHeight = header?.height ?? 0;
  const imageHeight = cssH + headerHeight;
  canvas.height = Math.round(imageHeight * dpr);
  ctx.scale(dpr, dpr);
  const computedBg =
    getComputedStyle(el).backgroundColor ||
    getComputedStyle(document.body).backgroundColor ||
    "#ffffff";
  const bg = opts?.backgroundColor ?? computedBg;
  ctx.fillStyle = bg === "rgba(0, 0, 0, 0)" || bg === "transparent" ? "#ffffff" : bg;
  ctx.fillRect(0, 0, cssW, imageHeight);

  const canvases = Array.from(el.querySelectorAll("canvas"));
  const svgs = Array.from(el.querySelectorAll("svg"));
  if (canvases.length === 0 && svgs.length === 0) {
    throw new Error("未找到可截取的图表");
  }

  if (header) {
    ctx.save();
    ctx.translate(0, headerHeight);
    ctx.beginPath();
    ctx.rect(0, 0, cssW, cssH);
    ctx.clip();
  }
  for (const node of canvases) {
    if (node.width < 1 || node.height < 1) continue;
    const r = node.getBoundingClientRect();
    if (!intersects(r, rootRect) || r.width < 1 || r.height < 1) continue;
    try {
      ctx.drawImage(
        node,
        r.left - rootRect.left,
        r.top - rootRect.top,
        r.width,
        r.height,
      );
    } catch {
      // 个别 canvas 可能被污染，跳过以免整张失败
    }
  }

  for (const svg of svgs) {
    const r = svg.getBoundingClientRect();
    if (!intersects(r, rootRect) || r.width < 1 || r.height < 1) continue;
    try {
      await drawSvgToContext(ctx, svg, r.left - rootRect.left, r.top - rootRect.top, r.width, r.height);
    } catch {
      // SVG 序列化失败时跳过
    }
  }

  if (header) ctx.restore();

  ctx.save();
  if (header) {
    const fontSize = Math.max(24, Math.min(64, Math.round(cssW * 0.07)));
    ctx.font = `600 ${fontSize}px Arial, sans-serif`;
    ctx.fillStyle = "rgba(26, 26, 24, 0.09)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("gekkotech.cn", cssW / 2, imageHeight / 2, Math.max(1, cssW - 24));
  } else {
    ctx.font = "600 13px Arial, sans-serif";
    ctx.fillStyle = "rgba(26, 26, 24, 0.25)";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("gekkotech.cn", 12, 12, Math.max(1, cssW - 24));
  }
  ctx.restore();
  header?.draw();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("导出 PNG 失败"))),
      "image/png",
    );
  });
}

function layoutChartHeader(
  ctx: CanvasRenderingContext2D,
  width: number,
  header: NonNullable<ScreenshotOptions["chartHeader"]>,
) {
  const padding = 12;
  const legendInset = 18;
  const titleFont = '600 16px system-ui, "Microsoft YaHei", sans-serif';
  const legendFont = '13px system-ui, "Microsoft YaHei", sans-serif';
  ctx.font = titleFont;
  const title = wrapText(ctx, header.title, Math.max(1, width - padding * 2));
  ctx.font = legendFont;
  const layers = header.layers.map(({ label, color }) => ({
    lines: wrapText(ctx, label, Math.max(1, width - padding * 2 - legendInset)),
    color,
  }));
  const legendTop = padding + title.length * 22 + (layers.length ? 3 : 0);
  const height = legendTop + layers.reduce((sum, layer) => sum + layer.lines.length * 18, 0) + padding;

  return {
    height,
    draw() {
      ctx.save();
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      ctx.fillStyle = "#18181b";
      ctx.font = titleFont;
      title.forEach((line, i) => ctx.fillText(line, padding, padding + i * 22));
      ctx.font = legendFont;
      let y = legendTop;
      for (const { lines, color } of layers) {
        ctx.fillStyle = color;
        ctx.fillRect(padding, y + 6, 12, 3);
        ctx.fillStyle = "#3f3f46";
        for (const line of lines) {
          ctx.fillText(line, padding + legendInset, y);
          y += 18;
        }
      }
      ctx.fillStyle = "#e4e4e7";
      ctx.fillRect(0, height - 1, width, 1);
      ctx.restore();
    },
  };
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const character of text.trim().replace(/\s+/g, " ")) {
    if (line && ctx.measureText(line + character).width > maxWidth) {
      const partialWord = /^(.*\S) ([\w-]+)$/.exec(line);
      if (partialWord && /[\w-]/.test(character)) {
        lines.push(partialWord[1]);
        line = partialWord[2];
      } else {
        lines.push(line.trimEnd());
        line = "";
      }
    }
    if (line || character !== " ") line += character;
  }
  if (line) lines.push(line);
  return lines;
}

function intersects(a: DOMRect, b: DOMRect): boolean {
  return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
}

async function drawSvgToContext(
  ctx: CanvasRenderingContext2D,
  svg: SVGSVGElement,
  dx: number,
  dy: number,
  w: number,
  h: number,
): Promise<void> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute("xmlns")) {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  if (!clone.getAttribute("width")) clone.setAttribute("width", String(w));
  if (!clone.getAttribute("height")) clone.setAttribute("height", String(h));

  const xml = new XMLSerializer().serializeToString(clone);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  const img = new Image();
  img.decoding = "sync";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("SVG 渲染失败"));
    img.src = url;
  });
  ctx.drawImage(img, dx, dy, w, h);
}
