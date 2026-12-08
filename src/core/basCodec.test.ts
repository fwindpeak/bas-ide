import { describe, expect, it } from 'vitest';
import {
  compileBas,
  decompileBas,
  isBinaryBas,
  uppercaseKeywords,
} from './basCodec';
import { analyzeSource } from './syntaxCheck';
import { decodeTextAuto, encodeText } from './encoding';

describe('GVBASIC BAS Codec', () => {
  it('compiles and decompiles basic program with Chinese text', () => {
    const src = [
      '10 CLS',
      '20 PRINT "哥德巴赫猜想"',
      '30 FOR I=1 TO 10 STEP 2',
      '40 IF I>5 THEN PRINT I ELSE PRINT "小"',
      '50 NEXT I',
      '60 END',
    ].join('\n');

    const compiled = compileBas(src, { baseAddr: 0x7000 });
    expect(isBinaryBas(compiled.bytes)).toBe(true);
    expect(compiled.lineCount).toBe(6);
    expect(compiled.bytes[0]).toBe(0x00);
    expect(compiled.bytes[compiled.bytes.length - 1]).toBe(0x00);
    expect(compiled.bytes[compiled.bytes.length - 2]).toBe(0x00);

    const decompiled = decompileBas(compiled.bytes);
    expect(decompiled.baseAddr).toBe(0x7000);
    expect(decompiled.lineCount).toBe(6);
    expect(decompiled.source).toContain('哥德巴赫猜想');
    expect(decompiled.source).toContain('PRINT');

    // 二次编译应与首次字节完全一致（幂等）
    const recompiled = compileBas(decompiled.source, { baseAddr: decompiled.baseAddr });
    expect(Array.from(recompiled.bytes)).toEqual(Array.from(compiled.bytes));
  });

  it('preserves Wenquxing custom 0x1F double-byte symbols losslessly via \\{XXXX}', () => {
    // 构造一行: 10 PRINT "\{FA49}"
    const src = '10 PRINT "\\{FA49}"';
    const compiled = compileBas(src, { baseAddr: 0x19c0 });
    // 确认 0x1F 0xFA 0x49 存在于编译结果中
    const idx = compiled.bytes.indexOf(0x1f);
    expect(idx).toBeGreaterThan(0);
    expect(compiled.bytes[idx + 1]).toBe(0xfa);
    expect(compiled.bytes[idx + 2]).toBe(0x49);

    const decompiled = decompileBas(compiled.bytes);
    expect(decompiled.source).toContain('\\{FA49}');

    const recompiled = compileBas(decompiled.source, { baseAddr: decompiled.baseAddr });
    expect(Array.from(recompiled.bytes)).toEqual(Array.from(compiled.bytes));
  });

  it('distinguishes binary BAS from plain text BAS', () => {
    const plain = new TextEncoder().encode('10 PRINT "HELLO"\n20 END\n');
    expect(isBinaryBas(plain)).toBe(false);

    const bin = compileBas('10 PRINT "HELLO"\n20 END').bytes;
    expect(isBinaryBas(bin)).toBe(true);
  });

  it('formats lowercase keywords to uppercase without altering strings', () => {
    const input = '10 print "print hello":for i=1 to 5:next i';
    const out = uppercaseKeywords(input);
    expect(out).toBe('10 PRINT "print hello":FOR i=1 TO 5:NEXT i');
  });

  it('auto-detects UTF-8 and GBK text files', () => {
    const text = '10 PRINT "文曲星"\n20 END';
    const utf8 = encodeText(text, 'utf-8').bytes;
    const gbk = encodeText(text, 'gbk').bytes;

    expect(decodeTextAuto(utf8)).toEqual({ text, encoding: 'utf-8' });
    expect(decodeTextAuto(gbk)).toEqual({ text, encoding: 'gbk' });
  });

  it('reports syntax errors and WQX compatibility warnings', () => {
    const bad = [
      '10 a=1',
      '20 PRINT (1+2',
      '30 GOTO 999',
      '40 WEND',
    ].join('\n');
    const diags = analyzeSource(bad);
    const codes = diags.map((d) => d.code);
    expect(codes).toContain('LOWERCASE_IDENT');
    expect(codes).toContain('SYNTAX_PAREN');
    expect(codes).toContain('UNDEF_STATEMENT');
    expect(codes).toContain('WEND_WITHOUT_WHILE');
  });
});
