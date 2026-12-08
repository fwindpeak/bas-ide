/**
 * 纯前端 GB2312 / GBK 双向编解码器（零外部依赖）
 * 利用浏览器与 Node 原生 TextDecoder('gbk') 动态构建 Unicode -> GB2312/GBK 反向映射表，
 * 并支持文曲星专有图形符号 / 非 GB2312 双字节的无损 \{XXXX} 转义。
 */

let unicodeToGbkMap: Map<string, number> | null = null;
const gbkDecoder = new TextDecoder('gbk', { fatal: false });
const utf8DecoderStrict = new TextDecoder('utf-8', { fatal: true });

function isGb2312Pair(hi: number, lo: number): boolean {
  return hi >= 0xa1 && hi <= 0xf7 && lo >= 0xa1 && lo <= 0xfe;
}

function ensureReverseTable(): Map<string, number> {
  if (unicodeToGbkMap) return unicodeToGbkMap;

  const map = new Map<string, number>();

  // 第一遍优先填充标准 GB2312 区域 (0xA1A1 - 0xF7FE)，确保优先映射到文曲星兼容的 GB2312 编码
  const gb2312Bytes: number[] = [];
  const gb2312Codes: number[] = [];
  for (let hi = 0xa1; hi <= 0xf7; hi++) {
    for (let lo = 0xa1; lo <= 0xfe; lo++) {
      gb2312Bytes.push(hi, lo);
      gb2312Codes.push((hi << 8) | lo);
    }
  }
  const gb2312Decoded = gbkDecoder.decode(new Uint8Array(gb2312Bytes));
  if (gb2312Decoded.length === gb2312Codes.length) {
    for (let i = 0; i < gb2312Codes.length; i++) {
      const ch = gb2312Decoded[i];
      if (ch !== '\ufffd' && !map.has(ch)) {
        map.set(ch, gb2312Codes[i]);
      }
    }
  } else {
    const pair = new Uint8Array(2);
    for (let i = 0; i < gb2312Codes.length; i++) {
      const code = gb2312Codes[i];
      pair[0] = code >> 8;
      pair[1] = code & 0xff;
      const ch = gbkDecoder.decode(pair);
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) {
        map.set(ch, code);
      }
    }
  }

  // 第二遍补充扩展 GBK 区域 (0x8140 - 0xFEFE，排除 0x7F)，兼容源码中输入的扩展汉字
  const pair = new Uint8Array(2);
  for (let hi = 0x81; hi <= 0xfe; hi++) {
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo === 0x7f) continue;
      if (isGb2312Pair(hi, lo)) continue;
      pair[0] = hi;
      pair[1] = lo;
      const ch = gbkDecoder.decode(pair);
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) {
        map.set(ch, (hi << 8) | lo);
      }
    }
  }

  unicodeToGbkMap = map;
  return map;
}

/**
 * 将文曲星 BAS 中的 0x1F 后双字节 (hi, lo) 解码为 Unicode 字符。
 * 文曲星字库基于 GB2312 (0xA1A1-0xF7FE)；超出 GB2312 的区域多为文曲星专有图标/符号，
 * 统一以 \{HHLL} 转义输出，保证编译回 .BAS 时 100% 字节无损。
 */
export function decodeWqxDoubleByte(hi: number, lo: number): string {
  const code = (hi << 8) | lo;

  if (isGb2312Pair(hi, lo)) {
    const pair = new Uint8Array([hi, lo]);
    const ch = gbkDecoder.decode(pair);
    if (ch.length === 1 && ch !== '\ufffd') {
      const rev = ensureReverseTable().get(ch);
      if (rev === code) {
        return ch;
      }
    }
  }

  const hex = code.toString(16).toUpperCase().padStart(4, '0');
  return `\\{${hex}}`;
}

/**
 * 将单个非 ASCII 字符编码为 GB2312/GBK 双字节 (0xHHLL)，找不到返回 null
 */
export function encodeCharToGbk(ch: string): number | null {
  const map = ensureReverseTable();
  return map.get(ch) ?? null;
}

/**
 * 自动识别文本文件编码（UTF-8 或 GBK/GB2312）并解码为字符串
 */
export function decodeTextAuto(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'gbk' } {
  let slice = bytes;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    slice = bytes.subarray(3);
    return { text: new TextDecoder('utf-8').decode(slice), encoding: 'utf-8' };
  }

  try {
    const text = utf8DecoderStrict.decode(slice);
    return { text, encoding: 'utf-8' };
  } catch {
    return { text: gbkDecoder.decode(slice), encoding: 'gbk' };
  }
}

/**
 * 将字符串编码为 UTF-8 或 GBK 字节数组（用于导出 .txt 源码文件）
 */
export function encodeText(
  text: string,
  encoding: 'utf-8' | 'gbk',
): { bytes: Uint8Array; unmappedChars: string[] } {
  if (encoding === 'utf-8') {
    return { bytes: new TextEncoder().encode(text), unmappedChars: [] };
  }

  const out: number[] = [];
  const unmappedChars: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (
      text[i] === '\\' &&
      i + 6 < text.length &&
      text[i + 1] === '{' &&
      text[i + 6] === '}'
    ) {
      const hex = text.slice(i + 2, i + 6);
      if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
        const code = parseInt(hex, 16);
        out.push((code >> 8) & 0xff, code & 0xff);
        i += 7;
        continue;
      }
    }

    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    i += ch.length;

    if (cp < 0x80) {
      out.push(cp);
    } else {
      const gbk = encodeCharToGbk(ch);
      if (gbk !== null) {
        out.push((gbk >> 8) & 0xff, gbk & 0xff);
      } else {
        unmappedChars.push(ch);
        out.push(0x3f);
      }
    }
  }
  return { bytes: new Uint8Array(out), unmappedChars };
}
