import type { WqxBitmapFont } from './bitmapFont';

/**
 * 文曲星 160×80 单色点阵 LCD 屏幕模拟器
 * 规格参考 arucil/wqxtools (device/default.rs):
 * - 分辨率: 160 × 80 像素 (1-bit 单色)
 * - 文本模式: 5 行 × 20 列 (每字符 8×16 半角 / 16×16 全角)
 * - 支持 TEXT / GRAPH 模式、NORMAL / INVERSE 反显、CLS、LOCATE、滚屏及全部绘图原语
 */

export const LCD_WIDTH = 160;
export const LCD_HEIGHT = 80;
export const TEXT_ROWS = 5;
export const TEXT_COLS = 20;
export const CHAR_WIDTH = 8;
export const CHAR_HEIGHT = 16;

export type ScreenMode = 'text' | 'graph';
export type PrintMode = 'normal' | 'inverse';
export type DrawType = 0 | 1 | 2; // 0: 清除, 1: 绘制(OR), 2: 异或(XOR)

export interface LcdTheme {
  bg: string;
  fg: string;
  grid: string;
}

export const LCD_THEMES: Record<'wqx-green' | 'classic-gray', LcdTheme> = {
  'wqx-green': {
    bg: '#a8bc8c',
    fg: '#1b2b18',
    grid: 'rgba(27, 43, 24, 0.08)',
  },
  'classic-gray': {
    bg: '#cfd8ce',
    fg: '#1a201c',
    grid: 'rgba(26, 32, 28, 0.07)',
  },
};

export class WqxScreen {
  /** 160×80 像素帧缓冲，每个元素为 0 或 1 */
  readonly pixels = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);

  row = 0; // 0..4
  col = 0; // 0..19
  screenMode: ScreenMode = 'text';
  printMode: PrintMode = 'normal';

  private bitmapFont: WqxBitmapFont | null = null;
  private glyphCanvas: HTMLCanvasElement | null = null;
  private glyphCtx: CanvasRenderingContext2D | null = null;

  constructor(font?: WqxBitmapFont) {
    if (font) this.bitmapFont = font;
    if (typeof document !== 'undefined') {
      this.glyphCanvas = document.createElement('canvas');
      this.glyphCanvas.width = 16;
      this.glyphCanvas.height = 16;
      this.glyphCtx = this.glyphCanvas.getContext('2d', { willReadFrequently: true });
    }
  }

  setFont(font: WqxBitmapFont): void {
    this.bitmapFont = font;
  }

  hasFont(): boolean {
    return this.bitmapFont !== null;
  }

  reset(): void {
    this.pixels.fill(0);
    this.row = 0;
    this.col = 0;
    this.screenMode = 'text';
    this.printMode = 'normal';
  }

  cls(): void {
    this.pixels.fill(0);
    this.row = 0;
    this.col = 0;
  }

  setScreenMode(mode: ScreenMode): void {
    this.screenMode = mode;
  }

  setPrintMode(mode: PrintMode): void {
    this.printMode = mode;
  }

  locate(row1Based: number, col1Based: number): void {
    this.row = Math.max(0, Math.min(TEXT_ROWS - 1, Math.floor(row1Based) - 1));
    this.col = Math.max(0, Math.min(TEXT_COLS - 1, Math.floor(col1Based) - 1));
  }

  private scrollUpOneRow(): void {
    const rowPixels = LCD_WIDTH * CHAR_HEIGHT;
    this.pixels.copyWithin(0, rowPixels);
    this.pixels.fill(0, this.pixels.length - rowPixels);
  }

  newline(): void {
    this.col = 0;
    if (this.row < TEXT_ROWS - 1) {
      this.row++;
    } else {
      this.scrollUpOneRow();
    }
  }

  private drawGlyphAt(ch: string, row: number, col: number, isWide: boolean): void {
    const w = isWide ? 16 : 8;
    const h = CHAR_HEIGHT;
    const dstX = col * CHAR_WIDTH;
    const dstY = row * CHAR_HEIGHT;
    const invert = this.printMode === 'inverse';

    // 先清空目标字符格（反显时填 1）
    for (let y = 0; y < h; y++) {
      const py = dstY + y;
      if (py < 0 || py >= LCD_HEIGHT) continue;
      for (let x = 0; x < w; x++) {
        const px = dstX + x;
        if (px < 0 || px >= LCD_WIDTH) continue;
        this.pixels[py * LCD_WIDTH + px] = invert ? 1 : 0;
      }
    }

    if (ch === ' ') {
      return;
    }

    // 优先使用文曲星原生点阵字库 (fonts.dat: 8×16 ASCII / 16×16 GB2312)
    if (this.bitmapFont) {
      const glyph = this.bitmapFont.getCharBitmap(ch);
      if (glyph) {
        const gw = glyph.width;
        const bpr = glyph.bytesPerRow;
        for (let y = 0; y < glyph.height; y++) {
          const py = dstY + y;
          if (py < 0 || py >= LCD_HEIGHT) continue;
          const rowBase = y * bpr;
          for (let x = 0; x < gw; x++) {
            const px = dstX + x;
            if (px < 0 || px >= LCD_WIDTH) continue;
            const byte = glyph.data[rowBase + (x >> 3)];
            const on = (byte & (0x80 >> (x & 7))) !== 0;
            if (on) {
              this.pixels[py * LCD_WIDTH + px] = invert ? 0 : 1;
            }
          }
        }
        return;
      }
    }

    if (!this.glyphCtx || !this.glyphCanvas) {
      return;
    }

    const ctx = this.glyphCtx;
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.font = isWide
      ? '14px "SimSun", "Songti SC", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif'
      : '13px "JetBrains Mono", "Courier New", Consolas, monospace';
    ctx.fillText(ch, isWide ? 1 : 0, isWide ? 1 : 2);

    const img = ctx.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y++) {
      const py = dstY + y;
      if (py < 0 || py >= LCD_HEIGHT) continue;
      for (let x = 0; x < w; x++) {
        const px = dstX + x;
        if (px < 0 || px >= LCD_WIDTH) continue;
        const alpha = img[(y * w + x) * 4 + 3];
        const on = alpha >= 100;
        if (on) {
          this.pixels[py * LCD_WIDTH + px] = invert ? 0 : 1;
        }
      }
    }
  }

  printText(text: string): void {
    for (const ch of text) {
      if (ch === '\n') {
        this.newline();
        continue;
      }
      if (ch === '\r') continue;

      const cp = ch.codePointAt(0) ?? 0x20;
      const isWide = cp >= 0x80;
      const colsNeeded = isWide ? 2 : 1;

      if (this.col + colsNeeded > TEXT_COLS) {
        this.newline();
      }

      this.drawGlyphAt(ch, this.row, this.col, isWide);
      this.col += colsNeeded;

      if (this.col >= TEXT_COLS) {
        this.newline();
      }
    }
  }

  // ==================== 绘图原语 ====================

  setPixel(x: number, y: number, type: DrawType = 1): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= LCD_WIDTH || iy < 0 || iy >= LCD_HEIGHT) return;
    const idx = iy * LCD_WIDTH + ix;
    if (type === 0) this.pixels[idx] = 0;
    else if (type === 2) this.pixels[idx] ^= 1;
    else this.pixels[idx] = 1;
  }

  getPixel(x: number, y: number): number {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= LCD_WIDTH || iy < 0 || iy >= LCD_HEIGHT) return 0;
    return this.pixels[iy * LCD_WIDTH + ix];
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, type: DrawType = 1): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);

    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      this.setPixel(ix0, iy0, type);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  drawBox(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    fill = false,
    type: DrawType = 1,
  ): void {
    const left = Math.round(Math.min(x0, x1));
    const right = Math.round(Math.max(x0, x1));
    const top = Math.round(Math.min(y0, y1));
    const bottom = Math.round(Math.max(y0, y1));

    if (fill) {
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
          this.setPixel(x, y, type);
        }
      }
    } else {
      for (let x = left; x <= right; x++) {
        this.setPixel(x, top, type);
        if (bottom !== top) this.setPixel(x, bottom, type);
      }
      for (let y = top + 1; y < bottom; y++) {
        this.setPixel(left, y, type);
        if (right !== left) this.setPixel(right, y, type);
      }
    }
  }

  drawCircle(
    cx: number,
    cy: number,
    r: number,
    fill = false,
    type: DrawType = 1,
  ): void {
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    const ir = Math.max(0, Math.round(r));

    if (fill) {
      const r2 = ir * ir;
      for (let dy = -ir; dy <= ir; dy++) {
        const dxMax = Math.floor(Math.sqrt(r2 - dy * dy));
        for (let dx = -dxMax; dx <= dxMax; dx++) {
          this.setPixel(icx + dx, icy + dy, type);
        }
      }
      return;
    }

    let x = ir;
    let y = 0;
    let err = 1 - x;
    const plotted = new Set<number>();
    const plot = (px: number, py: number) => {
      const key = (py + 512) * 2048 + (px + 512);
      if (plotted.has(key)) return;
      plotted.add(key);
      this.setPixel(px, py, type);
    };

    while (x >= y) {
      plot(icx + x, icy + y);
      plot(icx + y, icy + x);
      plot(icx - y, icy + x);
      plot(icx - x, icy + y);
      plot(icx - x, icy - y);
      plot(icx - y, icy - x);
      plot(icx + y, icy - x);
      plot(icx + x, icy - y);
      y++;
      if (err < 0) {
        err += 2 * y + 1;
      } else {
        x--;
        err += 2 * (y - x + 1);
      }
    }
  }

  drawEllipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    fill = false,
    type: DrawType = 1,
  ): void {
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    const a = Math.max(0, Math.round(rx));
    const b = Math.max(0, Math.round(ry));

    if (a === 0 && b === 0) {
      this.setPixel(icx, icy, type);
      return;
    }
    if (a === 0) {
      this.drawLine(icx, icy - b, icx, icy + b, type);
      return;
    }
    if (b === 0) {
      this.drawLine(icx - a, icy, icx + a, icy, type);
      return;
    }

    if (fill) {
      const a2 = a * a;
      const b2 = b * b;
      for (let dy = -b; dy <= b; dy++) {
        const dxMax = Math.floor(Math.sqrt(Math.max(0, a2 * (1 - (dy * dy) / b2))));
        for (let dx = -dxMax; dx <= dxMax; dx++) {
          this.setPixel(icx + dx, icy + dy, type);
        }
      }
      return;
    }

    // 中点椭圆算法
    const a2 = a * a;
    const b2 = b * b;
    let x = 0;
    let y = b;
    let d1 = b2 - a2 * b + 0.25 * a2;
    let dx = 2 * b2 * x;
    let dy = 2 * a2 * y;

    const plotted = new Set<number>();
    const plot4 = (px: number, py: number) => {
      const pts = [
        [icx + px, icy + py],
        [icx - px, icy + py],
        [icx + px, icy - py],
        [icx - px, icy - py],
      ];
      for (const [qx, qy] of pts) {
        const key = (qy + 512) * 2048 + (qx + 512);
        if (!plotted.has(key)) {
          plotted.add(key);
          this.setPixel(qx, qy, type);
        }
      }
    };

    while (dx < dy) {
      plot4(x, y);
      if (d1 < 0) {
        x++;
        dx += 2 * b2;
        d1 += dx + b2;
      } else {
        x++;
        y--;
        dx += 2 * b2;
        dy -= 2 * a2;
        d1 += dx - dy + b2;
      }
    }

    let d2 = b2 * (x + 0.5) * (x + 0.5) + a2 * (y - 1) * (y - 1) - a2 * b2;
    while (y >= 0) {
      plot4(x, y);
      if (d2 > 0) {
        y--;
        dy -= 2 * a2;
        d2 += a2 - dy;
      } else {
        y--;
        x++;
        dx += 2 * b2;
        dy -= 2 * a2;
        d2 += dx - dy + a2;
      }
    }
  }

  /**
   * 将 160×80 帧缓冲渲染到 HTML5 Canvas 上（带清晰像素缩放与轻微 LCD 点阵网格）
   */
  renderToCanvas(
    canvas: HTMLCanvasElement,
    scale = 2,
    themeKey: 'wqx-green' | 'classic-gray' = 'wqx-green',
  ): void {
    const width = LCD_WIDTH * scale;
    const height = LCD_HEIGHT * scale;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const theme = LCD_THEMES[themeKey];
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = theme.fg;
    for (let y = 0; y < LCD_HEIGHT; y++) {
      const rowOffset = y * LCD_WIDTH;
      for (let x = 0; x < LCD_WIDTH; x++) {
        if (this.pixels[rowOffset + x]) {
          ctx.fillRect(x * scale, y * scale, scale, scale);
        }
      }
    }

    if (scale >= 2) {
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = 0; x <= LCD_WIDTH; x += 8) {
        ctx.moveTo(x * scale, 0);
        ctx.lineTo(x * scale, height);
      }
      for (let y = 0; y <= LCD_HEIGHT; y += 16) {
        ctx.moveTo(0, y * scale);
        ctx.lineTo(width, y * scale);
      }
      ctx.stroke();
    }
  }
}
