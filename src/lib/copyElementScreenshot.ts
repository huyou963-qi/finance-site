export type ScreenshotPaneBadgeItem = {
  label: string;
  value?: string;
  color: string;
  shape?: "dot" | "line";
};

export type ScreenshotPaneBadge = {
  x: number;
  y: number;
  maxWidth: number;
  /** 可选副图标题（如 "MACD(12, 26, 9)"），置于各序列图例之前 */
  title?: string;
  /** "pill"：每个序列独立胶囊（如叠加副图）；"bar"：单行水平排布（如经典/公式副图顶栏） */
  layout?: "pill" | "bar";
  items: readonly ScreenshotPaneBadgeItem[];
};

export type ScreenshotOptions = {
  backgroundColor?: string;
  pixelRatio?: number;
  chartHeader?: {
    title: string;
    layers: readonly { label: string; color: string }[];
  };
  paneBadges?: readonly ScreenshotPaneBadge[];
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

  if (opts?.paneBadges?.length) {
    for (const badge of opts.paneBadges) {
      drawPaneBadge(ctx, badge);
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
  const paddingX = 12;
  const paddingY = 8;
  const rowHeight = 22;
  const wrappedLineHeight = 18;
  const swatchW = 12;
  const legendInset = 18;
  const titleGap = 18;
  const itemGap = 16;
  const contentWidth = Math.max(1, width - paddingX * 2);
  const titleFont = '600 15px system-ui, "Microsoft YaHei", sans-serif';
  const legendFont = '13px system-ui, "Microsoft YaHei", sans-serif';

  type PlacedTitle = { text: string; x: number; y: number };
  type PlacedLayer = {
    x: number;
    y: number;
    color: string;
    lines: string[];
    lineHeight: number;
  };

  const placedTitle: PlacedTitle[] = [];
  const placedLayers: PlacedLayer[] = [];

  ctx.font = titleFont;
  const titleLines = wrapText(ctx, header.title, contentWidth);
  let y = paddingY;
  let cursorX = paddingX;
  let rowBottom = paddingY;

  if (titleLines.length === 1) {
    const line = titleLines[0]!;
    placedTitle.push({ text: line, x: paddingX, y });
    cursorX = paddingX + ctx.measureText(line).width + titleGap;
    rowBottom = y + rowHeight;
  } else {
    for (const line of titleLines) {
      placedTitle.push({ text: line, x: paddingX, y });
      y += rowHeight;
    }
    cursorX = paddingX;
    rowBottom = y;
  }

  ctx.font = legendFont;
  for (const { label, color } of header.layers) {
    const normalized = label.trim().replace(/\s+/g, " ");
    if (!normalized) continue;
    const singleW = legendInset + ctx.measureText(normalized).width;
    const remaining = paddingX + contentWidth - cursorX;

    if (singleW <= remaining) {
      placedLayers.push({
        x: cursorX,
        y,
        color,
        lines: [normalized],
        lineHeight: rowHeight,
      });
      cursorX += singleW + itemGap;
      rowBottom = Math.max(rowBottom, y + rowHeight);
      continue;
    }

    if (cursorX > paddingX) {
      y = rowBottom;
      cursorX = paddingX;
    }

    if (singleW <= contentWidth) {
      placedLayers.push({
        x: paddingX,
        y,
        color,
        lines: [normalized],
        lineHeight: rowHeight,
      });
      cursorX = paddingX + singleW + itemGap;
      rowBottom = Math.max(rowBottom, y + rowHeight);
      continue;
    }

    const wrapped = wrapText(ctx, normalized, Math.max(1, contentWidth - legendInset));
    placedLayers.push({
      x: paddingX,
      y,
      color,
      lines: wrapped,
      lineHeight: wrappedLineHeight,
    });
    y += wrapped.length * wrappedLineHeight;
    cursorX = paddingX;
    rowBottom = Math.max(rowBottom, y);
  }

  const height = Math.max(paddingY * 2 + rowHeight, rowBottom + paddingY);

  return {
    height,
    draw() {
      ctx.save();
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillStyle = "#18181b";
      ctx.font = titleFont;
      for (const t of placedTitle) {
        ctx.fillText(t.text, t.x, t.y + rowHeight / 2);
      }
      ctx.font = legendFont;
      for (const layer of placedLayers) {
        const firstMidY = layer.y + layer.lineHeight / 2;
        ctx.fillStyle = layer.color;
        ctx.fillRect(layer.x, firstMidY - 1.5, swatchW, 3);
        ctx.fillStyle = "#3f3f46";
        layer.lines.forEach((line, idx) => {
          ctx.fillText(
            line,
            layer.x + legendInset,
            layer.y + idx * layer.lineHeight + layer.lineHeight / 2,
          );
        });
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

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = "…";
  const ellipsisW = ctx.measureText(ellipsis).width;
  if (ellipsisW >= maxWidth) return ellipsis;
  let out = "";
  for (const ch of text) {
    if (ctx.measureText(out + ch).width + ellipsisW > maxWidth) break;
    out += ch;
  }
  return out ? `${out}${ellipsis}` : ellipsis;
}

function drawBadgeBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 4,
): void {
  const hasRoundRect = typeof ctx.roundRect === "function";
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  if (hasRoundRect && typeof ctx.fill === "function") {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    if (typeof ctx.stroke === "function") {
      ctx.strokeStyle = "rgba(228, 228, 231, 0.95)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    return;
  }
  ctx.fillRect(x, y, w, h);
  if (typeof ctx.strokeRect === "function") {
    ctx.strokeStyle = "rgba(228, 228, 231, 0.95)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
  }
}

function drawBadgeSwatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  cy: number,
  color: string,
  shape: "dot" | "line",
): number {
  ctx.fillStyle = color;
  if (shape === "line") {
    ctx.fillRect(x, cy - 1.5, 10, 3);
    return 10;
  }
  if (typeof ctx.arc === "function" && typeof ctx.fill === "function") {
    ctx.beginPath();
    ctx.arc(x + 3.5, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    return 7;
  }
  ctx.fillRect(x, cy - 3, 6, 6);
  return 6;
}

function drawPaneBadge(ctx: CanvasRenderingContext2D, badge: ScreenshotPaneBadge): void {
  const maxWidth = Math.max(40, badge.maxWidth);
  const layout = badge.layout ?? "pill";
  const labelFont = '11px system-ui, "Microsoft YaHei", sans-serif';
  const titleFont = '600 12px system-ui, "Microsoft YaHei", sans-serif';
  const valueFont = '11px ui-monospace, SFMono-Regular, Menlo, monospace';

  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  if (layout === "bar") {
    const padX = 8;
    const h = 22;
    const cy = badge.y + h / 2;
    const segments: { kind: "title"; text: string; width: number }[] = [];
    let usedW = padX * 2;
    if (badge.title) {
      ctx.font = titleFont;
      const t = truncateText(ctx, badge.title, maxWidth - padX * 2);
      const tw = ctx.measureText(t).width;
      segments.push({ kind: "title", text: t, width: tw });
      usedW += tw;
    }
    const fittedItems: {
      label: string;
      labelW: number;
      value?: string;
      valueW: number;
      color: string;
      shape: "dot" | "line";
    }[] = [];
    for (const item of badge.items) {
      const shape = item.shape ?? "dot";
      const swatchW = shape === "line" ? 10 : 7;
      ctx.font = labelFont;
      const labelW = ctx.measureText(item.label).width;
      let valueW = 0;
      if (item.value) {
        ctx.font = valueFont;
        valueW = ctx.measureText(item.value).width;
      }
      const gapBefore = segments.length > 0 || fittedItems.length > 0 ? 10 : 0;
      const itemW = swatchW + 5 + labelW + (item.value ? 4 + valueW : 0);
      if (usedW + gapBefore + itemW > maxWidth) break;
      usedW += gapBefore + itemW;
      fittedItems.push({ label: item.label, labelW, value: item.value, valueW, color: item.color, shape });
    }
    if (segments.length === 0 && fittedItems.length === 0) {
      ctx.restore();
      return;
    }
    drawBadgeBox(ctx, badge.x, badge.y, Math.min(maxWidth, usedW), h);
    let cursorX = badge.x + padX;
    for (const seg of segments) {
      ctx.font = titleFont;
      ctx.fillStyle = "#18181b";
      ctx.fillText(seg.text, cursorX, cy);
      cursorX += seg.width;
    }
    for (let i = 0; i < fittedItems.length; i++) {
      const item = fittedItems[i]!;
      if (segments.length > 0 || i > 0) cursorX += 10;
      const sw = drawBadgeSwatch(ctx, cursorX, cy, item.color, item.shape);
      cursorX += sw + 5;
      ctx.font = labelFont;
      ctx.fillStyle = "#52525b";
      ctx.fillText(item.label, cursorX, cy);
      cursorX += item.labelW;
      if (item.value) {
        cursorX += 4;
        ctx.font = valueFont;
        ctx.fillStyle = "#18181b";
        ctx.fillText(item.value, cursorX, cy);
        cursorX += item.valueW;
      }
    }
    ctx.restore();
    return;
  }

  // pill 布局：每个序列一行紧凑胶囊，与页面内叠加副图左上角标签保持一致
  const padX = 8;
  const pillH = 20;
  const gapY = 4;
  let y = badge.y;
  for (const item of badge.items) {
    const shape = item.shape ?? "dot";
    const swatchW = shape === "line" ? 10 : 7;
    const swatchGap = 6;
    const valueGap = item.value ? 6 : 0;
    ctx.font = valueFont;
    const valueW = item.value ? ctx.measureText(item.value).width : 0;
    const labelBudget = Math.max(20, maxWidth - padX * 2 - swatchW - swatchGap - valueGap - valueW);
    ctx.font = labelFont;
    const label = truncateText(ctx, item.label, labelBudget);
    const labelW = ctx.measureText(label).width;
    const pillW = Math.min(maxWidth, padX * 2 + swatchW + swatchGap + labelW + valueGap + valueW);
    const cy = y + pillH / 2;

    drawBadgeBox(ctx, badge.x, y, pillW, pillH);
    let cursorX = badge.x + padX;
    const sw = drawBadgeSwatch(ctx, cursorX, cy, item.color, shape);
    cursorX += sw + swatchGap;
    ctx.font = labelFont;
    ctx.fillStyle = "#52525b";
    ctx.fillText(label, cursorX, cy);
    cursorX += labelW;
    if (item.value) {
      cursorX += valueGap;
      ctx.font = valueFont;
      ctx.fillStyle = "#18181b";
      ctx.fillText(item.value, cursorX, cy);
    }
    y += pillH + gapY;
  }
  ctx.restore();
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
