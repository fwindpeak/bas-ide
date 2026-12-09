import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WqxBitmapFont } from './bitmapFont';
import { WqxScreen } from './screen';

describe('WqxBitmapFont (fonts.dat)', () => {
  const fontPath = path.resolve(process.cwd(), 'public/fonts.dat');
  const raw = new Uint8Array(fs.readFileSync(fontPath));
  const font = new WqxBitmapFont(raw);

  it('decodes 8x16 ASCII glyph for "A"', () => {
    const glyph = font.getCharBitmap('A');
    expect(glyph).not.toBeNull();
    expect(glyph!.width).toBe(8);
    expect(glyph!.height).toBe(16);
    expect(glyph!.data.some((b) => b !== 0)).toBe(true);
  });

  it('decodes 16x16 GB2312 glyphs for Chinese characters', () => {
    const zhong = font.getCharBitmap('中');
    expect(zhong).not.toBeNull();
    expect(zhong!.width).toBe(16);
    expect(zhong!.height).toBe(16);
    expect(zhong!.data.length).toBe(32);
    expect(zhong!.data.some((b) => b !== 0)).toBe(true);

    const wen = font.getCharBitmap('文');
    expect(wen).not.toBeNull();
    expect(wen!.data.some((b) => b !== 0)).toBe(true);
  });

  it('renders dot-matrix glyphs directly onto WqxScreen 160x80 framebuffer', () => {
    const screen = new WqxScreen();
    screen.setFont(font);
    screen.printText('中文A');

    // 第一个字 '中' 占据 x:0..15, y:0..15，应有亮像素
    let litCount = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 40; x++) {
        if (screen.getPixel(x, y) === 1) litCount++;
      }
    }
    expect(litCount).toBeGreaterThan(30);
    // '中'(2列) + '文'(2列) + 'A'(1列) = 5 列
    expect(screen.col).toBe(5);
  });
});
