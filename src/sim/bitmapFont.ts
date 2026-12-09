import { encodeCharToGbk } from '../core/encoding';

export interface GlyphBitmap {
  width: 8 | 16;
  height: 16;
  bytesPerRow: 1 | 2;
  data: Uint8Array;
}

/**
 * 文曲星点阵字库 (fonts.dat) 解析器
 * 文件头 (32 字节 = 8 × uint32 LE):
 *   [0] ascii16Offset  [4] ascii16Size  (8×16 半角点阵，从 0x20 起始，每字 16 字节)
 *   [1] ascii12Offset  [5] ascii12Size  (6×12 半角点阵)
 *   [2] gb16Offset     [6] gb16Size     (16×16 GB2312 全角点阵，94×94×32 字节)
 *   [3] gb12Offset     [7] gb12Size     (12×12 GB2312 全角点阵，94×94×24 字节)
 */
export class WqxBitmapFont {
  private readonly raw: Uint8Array;
  private readonly ascii16Offset: number;
  private readonly ascii16Size: number;
  private readonly gb16Offset: number;
  private readonly gb16Size: number;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    const raw = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (raw.byteLength < 32) {
      throw new Error('fonts.dat 文件头不完整（小于 32 字节）');
    }

    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    this.raw = raw;
    this.ascii16Offset = view.getUint32(0, true);
    this.gb16Offset = view.getUint32(8, true);
    this.ascii16Size = view.getUint32(16, true);
    this.gb16Size = view.getUint32(24, true);

    if (
      this.ascii16Offset + this.ascii16Size > raw.byteLength ||
      this.gb16Offset + this.gb16Size > raw.byteLength
    ) {
      throw new Error('fonts.dat 段偏移超出文件长度');
    }
  }

  /**
   * 获取 8×16 ASCII 字符点阵（0x20–0xFF）
   */
  getAscii16(code: number): GlyphBitmap | null {
    if (code < 0x20 || code > 0xff) return null;
    const rel = (code - 0x20) * 16;
    if (rel + 16 > this.ascii16Size) return null;
    const start = this.ascii16Offset + rel;
    return {
      width: 8,
      height: 16,
      bytesPerRow: 1,
      data: this.raw.subarray(start, start + 16),
    };
  }

  /**
   * 获取 16×16 GB2312 字符点阵（区码 0xA1–0xFE，位码 0xA1–0xFE）
   */
  getGb2312_16(hi: number, lo: number): GlyphBitmap | null {
    if (hi < 0xa1 || hi > 0xfe || lo < 0xa1 || lo > 0xfe) return null;
    const qu = hi - 0xa1;
    const wei = lo - 0xa1;
    const rel = (qu * 94 + wei) * 32;
    if (rel + 32 > this.gb16Size) return null;
    const start = this.gb16Offset + rel;
    return {
      width: 16,
      height: 16,
      bytesPerRow: 2,
      data: this.raw.subarray(start, start + 32),
    };
  }

  /**
   * 根据 Unicode 字符获取 8×16 或 16×16 文曲星点阵字模
   */
  getCharBitmap(ch: string): GlyphBitmap | null {
    const cp = ch.codePointAt(0);
    if (cp === undefined) return null;
    if (cp < 0x80) {
      return this.getAscii16(cp);
    }
    const gbk = encodeCharToGbk(ch);
    if (gbk === null) return null;
    return this.getGb2312_16((gbk >> 8) & 0xff, gbk & 0xff);
  }
}

let cachedFontPromise: Promise<WqxBitmapFont> | null = null;

/**
 * 异步加载 public/fonts.dat 点阵字库（自动缓存）
 */
export function loadBitmapFont(url = './fonts.dat'): Promise<WqxBitmapFont> {
  if (!cachedFontPromise) {
    cachedFontPromise = fetch(url).then(async (res) => {
      if (!res.ok) {
        throw new Error(`加载字库失败 (${res.status} ${res.statusText})`);
      }
      const buf = await res.arrayBuffer();
      return new WqxBitmapFont(buf);
    });
  }
  return cachedFontPromise;
}
