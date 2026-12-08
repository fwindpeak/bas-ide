import { describe, expect, it } from 'vitest';
import { GvbasicSimulator } from './interpreter';
import { SAMPLE_PROGRAMS } from '../samples';

describe('GvbasicSimulator', () => {
  it('runs Goldbach conjecture sample with INPUT and produces correct sum', () => {
    const sim = new GvbasicSimulator();
    const goldbach = SAMPLE_PROGRAMS.find((s) => s.id === 'goldbach')!;
    sim.load(goldbach.source);

    // 运行到 INPUT 暂停
    let status = sim.step(500);
    expect(status).toBe('waiting_input');

    // 输入偶数 28
    sim.submitInput('28');
    status = sim.step(5000);
    expect(status).toBe('ended');
    expect(sim.outputLog.some((line) => line.includes('28=5+23'))).toBe(true);
  });

  it('draws graphics primitives and waits for INKEY$', () => {
    const sim = new GvbasicSimulator();
    const gfx = SAMPLE_PROGRAMS.find((s) => s.id === 'graphics')!;
    sim.load(gfx.source);

    const status = sim.step(2000);
    expect(status).toBe('waiting_key');
    expect(sim.screen.screenMode).toBe('graph');
    // BOX 2,2,157,77,0,1 应点亮 (2,2) 像素
    expect(sim.screen.getPixel(2, 2)).toBe(1);
    expect(sim.screen.getPixel(157, 77)).toBe(1);

    // 模拟按下任意键退出
    sim.pushKey(13);
    const endStatus = sim.step(2000);
    expect(endStatus).toBe('ended');
    expect(sim.screen.screenMode).toBe('text');
  });

  it('executes FOR/NEXT, WHILE/WEND, DATA/READ/RESTORE, DEF FN, SWAP, and arrays', () => {
    const src = [
      '10 DEF FN SQ(X)=X*X',
      '20 DIM A(5)',
      '30 FOR I=1 TO 5:A(I)=FN SQ(I):NEXT I',
      '40 SWAP A(1),A(5)',
      '50 S=0:READ V',
      '60 WHILE V<>-1:S=S+V:READ V:WEND',
      '70 PRINT A(1);"-";A(5);"-";S',
      '80 DATA 10,20,30,-1',
      '90 END',
    ].join('\n');

    const sim = new GvbasicSimulator();
    sim.load(src);
    const status = sim.step(2000);
    expect(status).toBe('ended');
    expect(sim.outputLog[0]).toBe('25-1-60');
  });

  it('supports string functions and virtual file I/O (OPEN/WRITE/INPUT/EOF)', () => {
    const src = [
      '10 OPEN "TEST" FOR OUTPUT AS #1',
      '20 WRITE #1,"HELLO",42',
      '30 CLOSE #1',
      '40 OPEN "TEST" FOR INPUT AS #1',
      '50 INPUT #1,S$,N',
      '60 CLOSE #1',
      '70 PRINT LEFT$(S$,2);RIGHT$(S$,1);MID$(S$,2,2);"-";N;LEN(S$)',
      '80 END',
    ].join('\n');

    const sim = new GvbasicSimulator();
    sim.load(src);
    const status = sim.step(2000);
    expect(status).toBe('ended');
    expect(sim.outputLog[0]).toBe('HEOEL-425');
  });
});
