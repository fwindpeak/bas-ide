import { BYTE_TO_TOKEN, KEYWORD_TO_TOKEN } from './tokens';
import { decodeWqxDoubleByte, encodeCharToGbk } from './encoding';

export const DEFAULT_BASE_ADDR = 0x7000;

export type ByteKind = 'header' | 'ptr' | 'linenum' | 'token' | 'gb' | 'ascii' | 'eol';

export interface LineByteSpan {
  lineNumber: number;
  offset: number;
  length: number;
  nextAddr: number;
}

export interface DecompileResult {
  source: string;
  baseAddr: number;
  lineCount: number;
  lines: LineByteSpan[];
  byteKinds: ByteKind[];
  rawBytes: Uint8Array;
}

export interface CompileOptions {
  baseAddr?: number;
  allowEmptyLines?: boolean;
}

export interface CompileResult {
  bytes: Uint8Array;
  baseAddr: number;
  lineCount: number;
  lines: LineByteSpan[];
  byteKinds: ByteKind[];
}

export class BasCodecError extends Error {
  readonly line?: number;
  readonly offset?: number;

  constructor(message: string, info?: { line?: number; offset?: number }) {
    super(message);
    this.name = 'BasCodecError';
    this.line = info?.line;
    this.offset = info?.offset;
  }
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isAsciiAlphaNum(code: number): boolean {
  return isAsciiAlpha(code) || isAsciiDigit(code);
}

/**
 * 自动判断字节流是否为文曲星二进制 .BAS 文件
 * 二进制 .BAS 以 0x00 开头，后续为合法的行链表结构，以 0x00 0x00 结尾
 */
export function isBinaryBas(bytes: Uint8Array): boolean {
  if (bytes.length < 3 || bytes[0] !== 0x00) {
    return false;
  }
  const firstNextAddr = bytes[1] | (bytes[2] << 8);
  if (firstNextAddr === 0 && bytes.length === 3) {
    return true;
  }
  if (bytes.length < 6) {
    return false;
  }
  // 检查第一行是否能在合理范围内找到行尾 0x00
  let i = 5;
  while (i < bytes.length) {
    if (bytes[i] === 0x00) {
      return true;
    }
    if (bytes[i] === 0x1f) {
      if (i + 2 >= bytes.length) return false;
      i += 3;
      continue;
    }
    if (bytes[i] >= 0x80 && !BYTE_TO_TOKEN.has(bytes[i])) {
      return false;
    }
    i++;
  }
  return false;
}

/**
 * 反编译文曲星二进制 .BAS 文件为可读 GVBASIC 源码
 */
export function decompileBas(bytes: Uint8Array): DecompileResult {
  if (bytes.length < 3) {
    throw new BasCodecError('文件损坏：长度不足（小于 3 字节）', { offset: bytes.length });
  }
  if (bytes[0] !== 0x00) {
    throw new BasCodecError(
      `文件格式错误：文曲星二进制 BAS 应以 0x00 开头，实际为 0x${bytes[0].toString(16).toUpperCase().padStart(2, '0')}`,
      { offset: 0 },
    );
  }

  const byteKinds: ByteKind[] = new Array(bytes.length).fill('ascii');
  byteKinds[0] = 'header';

  const lineSpans: LineByteSpan[] = [];
  const rawLines: { lineNumber: number; body: Uint8Array }[] = [];

  let offset = 0;
  let secondLineAddr = 0;
  let baseAddr = DEFAULT_BASE_ADDR;
  let gotBaseAddr = false;

  while (true) {
    if (offset + 3 > bytes.length) {
      throw new BasCodecError('文件损坏：未遇到结束标记即到达文件末尾', { offset });
    }
    if (bytes[offset] !== 0x00) {
      throw new BasCodecError(
        `文件损坏：行首期望 0x00，实际为 0x${bytes[offset].toString(16).toUpperCase().padStart(2, '0')}`,
        { offset },
      );
    }

    const nextAddr = bytes[offset + 1] | (bytes[offset + 2] << 8);
    if (nextAddr === 0) {
      byteKinds[offset + 1] = 'header';
      byteKinds[offset + 2] = 'header';
      break;
    }

    if (offset + 5 > bytes.length) {
      throw new BasCodecError('文件损坏：行头不完整', { offset });
    }

    if (secondLineAddr === 0) {
      secondLineAddr = nextAddr;
    } else if (!gotBaseAddr) {
      const candidate = secondLineAddr - (offset + 1);
      if (candidate >= 0) {
        baseAddr = candidate;
        gotBaseAddr = true;
      }
    }

    byteKinds[offset + 1] = 'ptr';
    byteKinds[offset + 2] = 'ptr';
    byteKinds[offset + 3] = 'linenum';
    byteKinds[offset + 4] = 'linenum';

    const lineNumber = bytes[offset + 3] | (bytes[offset + 4] << 8);

    let i = offset + 5;
    let foundEol = false;
    while (i < bytes.length) {
      const b = bytes[i];
      if (b === 0x00) {
        byteKinds[i] = 'eol';
        foundEol = true;
        break;
      }
      if (b === 0x1f) {
        if (i + 2 >= bytes.length) {
          throw new BasCodecError('文件损坏：0x1F 全角字符转义不完整', { offset: i });
        }
        byteKinds[i] = 'gb';
        byteKinds[i + 1] = 'gb';
        byteKinds[i + 2] = 'gb';
        i += 3;
      } else if (b >= 0x80) {
        if (!BYTE_TO_TOKEN.has(b)) {
          throw new BasCodecError(
            `无法识别的字节码 0x${b.toString(16).toUpperCase().padStart(2, '0')}`,
            { offset: i },
          );
        }
        byteKinds[i] = 'token';
        i += 1;
      } else {
        byteKinds[i] = 'ascii';
        i += 1;
      }
    }

    if (!foundEol) {
      throw new BasCodecError(`第 ${lineNumber} 行缺少 0x00 行尾结束符`, { offset });
    }

    const lineLen = i - offset;
    lineSpans.push({
      lineNumber,
      offset: offset + 1,
      length: lineLen,
      nextAddr,
    });
    rawLines.push({
      lineNumber,
      body: bytes.subarray(offset + 5, i),
    });

    offset = i;
  }

  // 如果只有一行，尝试根据 nextAddr 推算基址
  if (!gotBaseAddr && lineSpans.length === 1) {
    const candidate = secondLineAddr - (lineSpans[0].length + 1);
    if (candidate >= 0) {
      baseAddr = candidate;
    }
  }

  const outputLines: string[] = [];

  for (const { lineNumber, body } of rawLines) {
    let text = `${lineNumber} `;
    let lastIsKeyword = false;
    let i = 0;

    while (i < body.length) {
      const b = body[i];
      if (b === 0x1f) {
        const hi = body[i + 1];
        const lo = body[i + 2];
        text += decodeWqxDoubleByte(hi, lo);
        lastIsKeyword = false;
        i += 3;
      } else if (b >= 0x80) {
        const tok = BYTE_TO_TOKEN.get(b)!;
        const kw = tok.keyword;
        const lastCharCode = text.charCodeAt(text.length - 1);
        const firstCharCode = kw.charCodeAt(0);

        if (
          isAsciiAlpha(firstCharCode) &&
          (lastCharCode === 0x24 /* $ */ || isAsciiAlphaNum(lastCharCode))
        ) {
          text += ' ';
        } else if (
          (kw === 'THEN' || kw === 'ELSE' || kw === 'TO') &&
          lastCharCode !== 0x20
        ) {
          text += ' ';
        }

        text += kw;

        if (tok.requiresSpace) {
          text += ' ';
        }

        lastIsKeyword = true;
        i += 1;
      } else {
        if (lastIsKeyword && isAsciiAlphaNum(b)) {
          const lastCharCode = text.charCodeAt(text.length - 1);
          if (lastCharCode === 0x24 || isAsciiAlphaNum(lastCharCode)) {
            text += ' ';
          }
        }
        text += String.fromCharCode(b);
        lastIsKeyword = false;
        i += 1;
      }
    }

    outputLines.push(text);
  }

  return {
    source: outputLines.join('\n'),
    baseAddr,
    lineCount: rawLines.length,
    lines: lineSpans,
    byteKinds,
    rawBytes: bytes,
  };
}

/**
 * 将单个非 ASCII 字符或 \{XXXX} 编码写入输出字节流（带 0x1F 前缀）
 */
function pushWqxFullWidthChar(
  bytes: number[],
  byteKinds: ByteKind[],
  ch: string,
  lineIdx: number,
): void {
  const gbk = encodeCharToGbk(ch);
  if (gbk === null) {
    throw new BasCodecError(
      `第 ${lineIdx + 1} 行包含无法映射到 GB2312/GBK 的字符「${ch}」(U+${ch
        .codePointAt(0)!
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')})`,
      { line: lineIdx + 1 },
    );
  }
  bytes.push(0x1f, (gbk >> 8) & 0xff, gbk & 0xff);
  byteKinds.push('gb', 'gb', 'gb');
}

/**
 * 编译 GVBASIC 源码为文曲星二进制 .BAS 文件
 */
export function compileBas(source: string, options?: CompileOptions): CompileResult {
  const baseAddr = options?.baseAddr ?? DEFAULT_BASE_ADDR;
  const allowEmptyLines = options?.allowEmptyLines ?? true;

  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  const bytes: number[] = [0x00];
  const byteKinds: ByteKind[] = ['header'];
  const lineSpans: LineByteSpan[] = [];

  let lineStartAddr = baseAddr + 1;

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    const lineStr = rawLines[lineIdx];
    if (allowEmptyLines && lineStr.trim().length === 0) {
      continue;
    }

    let pos = 0;
    while (pos < lineStr.length && (lineStr[pos] === ' ' || lineStr[pos] === '\t')) {
      pos++;
    }

    // 解析行号
    const numStart = pos;
    while (pos < lineStr.length && isAsciiDigit(lineStr.charCodeAt(pos))) {
      pos++;
    }
    if (pos === numStart) {
      throw new BasCodecError(`第 ${lineIdx + 1} 行缺少行号（每行必须以 0~9999 的行号开头）`, {
        line: lineIdx + 1,
      });
    }

    const lineNumber = parseInt(lineStr.slice(numStart, pos), 10);
    if (!Number.isFinite(lineNumber) || lineNumber < 0 || lineNumber > 9999) {
      throw new BasCodecError(`第 ${lineIdx + 1} 行行号 ${lineNumber} 超出文曲星范围 (0~9999)`, {
        line: lineIdx + 1,
      });
    }

    const lineStartOffset = bytes.length;
    // 占位：2 字节下一行地址指针 + 2 字节行号 (little-endian)
    bytes.push(0x00, 0x00, lineNumber & 0xff, (lineNumber >> 8) & 0xff);
    byteKinds.push('ptr', 'ptr', 'linenum', 'linenum');

    let skipSpace = true;
    let inRem = false;

    while (pos < lineStr.length) {
      const ch = lineStr[pos];
      const code = lineStr.charCodeAt(pos);

      // 支持 \{XXXX} 无损还原文曲星特殊 0x1F 双字节
      if (
        ch === '\\' &&
        pos + 6 < lineStr.length &&
        lineStr[pos + 1] === '{' &&
        lineStr[pos + 6] === '}'
      ) {
        const hex = lineStr.slice(pos + 2, pos + 6);
        if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
          const val = parseInt(hex, 16);
          bytes.push(0x1f, (val >> 8) & 0xff, val & 0xff);
          byteKinds.push('gb', 'gb', 'gb');
          pos += 7;
          skipSpace = true;
          continue;
        }
      }

      if (code >= 0x80) {
        const cp = lineStr.codePointAt(pos)!;
        const fullChar = String.fromCodePoint(cp);
        pushWqxFullWidthChar(bytes, byteKinds, fullChar, lineIdx);
        pos += fullChar.length;
        skipSpace = true;
      } else if (inRem) {
        if (ch === ' ' && skipSpace) {
          skipSpace = false;
          pos++;
          continue;
        }
        bytes.push(code);
        byteKinds.push('ascii');
        skipSpace = false;
        pos++;
      } else if (isAsciiAlpha(code)) {
        const wordStart = pos;
        while (pos < lineStr.length && isAsciiAlpha(lineStr.charCodeAt(pos))) {
          pos++;
        }
        if (pos < lineStr.length && lineStr[pos] === '$') {
          pos++;
        }
        const word = lineStr.slice(wordStart, pos);
        const tok = KEYWORD_TO_TOKEN.get(word.toUpperCase());
        if (tok) {
          bytes.push(tok.byte);
          byteKinds.push('token');
          skipSpace = true;
          if (tok.byte === 0x93) {
            inRem = true;
          }
        } else {
          for (let k = 0; k < word.length; k++) {
            bytes.push(word.charCodeAt(k));
            byteKinds.push('ascii');
          }
          skipSpace = false;
        }
      } else if (ch === ' ' || ch === '\t') {
        if (!skipSpace) {
          bytes.push(0x20);
          byteKinds.push('ascii');
          skipSpace = true;
        }
        pos++;
      } else if (ch === '"') {
        bytes.push(0x22);
        byteKinds.push('ascii');
        pos++;
        while (pos < lineStr.length && lineStr[pos] !== '"') {
          const sc = lineStr[pos];
          const sCode = lineStr.charCodeAt(pos);
          if (
            sc === '\\' &&
            pos + 6 < lineStr.length &&
            lineStr[pos + 1] === '{' &&
            lineStr[pos + 6] === '}'
          ) {
            const hex = lineStr.slice(pos + 2, pos + 6);
            if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
              const val = parseInt(hex, 16);
              bytes.push(0x1f, (val >> 8) & 0xff, val & 0xff);
              byteKinds.push('gb', 'gb', 'gb');
              pos += 7;
              continue;
            }
          }
          if (sCode >= 0x80) {
            const cp = lineStr.codePointAt(pos)!;
            const fullChar = String.fromCodePoint(cp);
            pushWqxFullWidthChar(bytes, byteKinds, fullChar, lineIdx);
            pos += fullChar.length;
          } else {
            bytes.push(sCode);
            byteKinds.push('ascii');
            pos++;
          }
        }
        if (pos < lineStr.length && lineStr[pos] === '"') {
          bytes.push(0x22);
          byteKinds.push('ascii');
          pos++;
        }
        skipSpace = true;
      } else {
        const opTok = KEYWORD_TO_TOKEN.get(ch);
        if (opTok) {
          bytes.push(opTok.byte);
          byteKinds.push('token');
          skipSpace = true;
        } else {
          bytes.push(code);
          byteKinds.push('ascii');
          skipSpace = ch === ':' || ch === ';' || ch === ',' || ch === '(' || ch === ')';
        }
        pos++;
      }
    }

    // 行尾 0x00
    bytes.push(0x00);
    byteKinds.push('eol');

    const lineLen = bytes.length - lineStartOffset;
    const nextLineStartAddr = lineStartAddr + lineLen;
    if (nextLineStartAddr > 0xffff) {
      throw new BasCodecError(
        `第 ${lineIdx + 1} 行编译后内存地址超过 64KB 上限 (0xFFFF)，请降低基址或精简代码`,
        { line: lineIdx + 1 },
      );
    }

    bytes[lineStartOffset] = nextLineStartAddr & 0xff;
    bytes[lineStartOffset + 1] = (nextLineStartAddr >> 8) & 0xff;

    lineSpans.push({
      lineNumber,
      offset: lineStartOffset,
      length: lineLen,
      nextAddr: nextLineStartAddr,
    });

    lineStartAddr = nextLineStartAddr;
  }

  // 文件结束标记 0x00 0x00
  bytes.push(0x00, 0x00);
  byteKinds.push('header', 'header');

  if (bytes.length > 65536) {
    throw new BasCodecError('编译后的 .BAS 文件超过文曲星 64KB 大小限制');
  }

  return {
    bytes: new Uint8Array(bytes),
    baseAddr,
    lineCount: lineSpans.length,
    lines: lineSpans,
    byteKinds,
  };
}

/**
 * 格式化辅助：将 GVBASIC 源码中的关键字统一转换为大写（保留字符串内容不变）
 */
export function uppercaseKeywords(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      let out = '';
      let i = 0;
      let inStr = false;
      while (i < line.length) {
        const ch = line[i];
        if (ch === '"') {
          inStr = !inStr;
          out += ch;
          i++;
          continue;
        }
        if (inStr) {
          out += ch;
          i++;
          continue;
        }
        if (isAsciiAlpha(line.charCodeAt(i))) {
          const start = i;
          while (i < line.length && isAsciiAlpha(line.charCodeAt(i))) i++;
          if (i < line.length && line[i] === '$') i++;
          const word = line.slice(start, i);
          const upper = word.toUpperCase();
          out += KEYWORD_TO_TOKEN.has(upper) ? upper : word;
          continue;
        }
        out += ch;
        i++;
      }
      return out;
    })
    .join('\n');
}
