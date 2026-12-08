import { WqxScreen, type DrawType } from './screen';
import { WqxAudio } from './audio';

export type SimStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_key'
  | 'waiting_input'
  | 'ended'
  | 'error';

export type GvbValue = number | string;

interface Tok {
  kind: 'num' | 'str' | 'ident' | 'op' | 'punct' | 'hash';
  value: string;
}

interface ParsedLine {
  lineNum: number;
  tokens: Tok[];
  rawBody: string;
}

interface ForFrame {
  kind: 'for';
  varName: string;
  target: number;
  step: number;
  returnLineIdx: number;
  returnStmtIdx: number;
}

interface WhileFrame {
  kind: 'while';
  lineIdx: number;
  stmtIdx: number;
}

interface GosubFrame {
  kind: 'gosub';
  returnLineIdx: number;
  returnStmtIdx: number;
}

type ControlFrame = ForFrame | WhileFrame | GosubFrame;

interface UserFn {
  param: string;
  bodyTokens: Tok[];
}

interface ArrayObj {
  dims: number[];
  isString: boolean;
  isInt: boolean;
  data: GvbValue[];
}

interface OpenFile {
  name: string;
  mode: 'INPUT' | 'OUTPUT' | 'APPEND' | 'RANDOM';
  cursor: number;
  recordLen: number;
  buffer: string;
  fields: { varName: string; width: number }[];
}

export class GvbRuntimeError extends Error {
  readonly lineNum: number;
  constructor(message: string, lineNum: number) {
    super(message);
    this.name = 'GvbRuntimeError';
    this.lineNum = lineNum;
  }
}

interface PendingInput {
  prompt: string;
  targets: LValueTarget[];
  collected: string[];
}

type LValueTarget =
  | { kind: 'var'; name: string }
  | { kind: 'array'; name: string; indices: number[] };

/**
 * 将单行 GVBASIC 代码拆分为词法 Token 列表
 */
function lexLine(body: string): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  const n = body.length;

  while (i < n) {
    const ch = body[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }

    // 字符串字面量
    if (ch === '"') {
      i++;
      let s = '';
      while (i < n && body[i] !== '"') {
        s += body[i++];
      }
      if (i < n && body[i] === '"') i++;
      tokens.push({ kind: 'str', value: s });
      continue;
    }

    // 数字常量
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && body[i + 1] >= '0' && body[i + 1] <= '9')) {
      const start = i;
      while (i < n && body[i] >= '0' && body[i] <= '9') i++;
      if (i < n && body[i] === '.') {
        i++;
        while (i < n && body[i] >= '0' && body[i] <= '9') i++;
      }
      if (i < n && (body[i] === 'E' || body[i] === 'e')) {
        let j = i + 1;
        if (j < n && (body[j] === '+' || body[j] === '-')) j++;
        if (j < n && body[j] >= '0' && body[j] <= '9') {
          i = j;
          while (i < n && body[i] >= '0' && body[i] <= '9') i++;
        }
      }
      tokens.push({ kind: 'num', value: body.slice(start, i) });
      continue;
    }

    // 标识符 / 关键字
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
      const start = i;
      while (
        i < n &&
        ((body[i] >= 'A' && body[i] <= 'Z') ||
          (body[i] >= 'a' && body[i] <= 'z') ||
          (body[i] >= '0' && body[i] <= '9'))
      ) {
        i++;
      }
      if (i < n && (body[i] === '$' || body[i] === '%')) {
        i++;
      }
      const word = body.slice(start, i).toUpperCase();
      if (word === 'REM') {
        // REM 之后整行注释
        break;
      }
      tokens.push({ kind: 'ident', value: word });
      continue;
    }

    // 文件号 #
    if (ch === '#') {
      tokens.push({ kind: 'hash', value: '#' });
      i++;
      continue;
    }

    // 双字符比较运算符
    if (i + 1 < n) {
      const two = body.slice(i, i + 2);
      if (two === '<>' || two === '<=' || two === '>=') {
        tokens.push({ kind: 'op', value: two });
        i += 2;
        continue;
      }
    }

    // 单字符运算符
    if ('+-*/^=<>'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }

    // 分隔符
    if (':;,()'.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch });
      i++;
      continue;
    }

    // '?' 作为 PRINT 简写
    if (ch === '?') {
      tokens.push({ kind: 'ident', value: 'PRINT' });
      i++;
      continue;
    }

    i++;
  }

  return tokens;
}

/**
 * 将一行的 token 列表按顶层冒号 `:` 拆分为多个子语句，
 * 注意 `IF ... THEN ... ELSE ...` 之后的整行都归属该 IF 语句自身处理。
 */
function splitStatements(tokens: Tok[]): Tok[][] {
  const stmts: Tok[][] = [];
  let cur: Tok[] = [];
  let parenDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'ident' && t.value === 'IF' && cur.length === 0) {
      stmts.push(tokens.slice(i));
      return stmts;
    }
    if (t.kind === 'punct' && t.value === '(') parenDepth++;
    else if (t.kind === 'punct' && t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (t.kind === 'punct' && t.value === ':' && parenDepth === 0) {
      if (cur.length > 0) stmts.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length > 0) stmts.push(cur);
  return stmts;
}

/**
 * 从 DATA 语句的原始文本中解析常量列表
 */
function parseDataValues(body: string): string[] {
  const out: string[] = [];
  let i = 0;
  const n = body.length;
  while (i < n) {
    while (i < n && (body[i] === ' ' || body[i] === '\t')) i++;
    if (i >= n) break;
    if (body[i] === '"') {
      i++;
      let s = '';
      while (i < n && body[i] !== '"') s += body[i++];
      if (i < n && body[i] === '"') i++;
      out.push(s);
      while (i < n && body[i] !== ',' && body[i] !== ':') i++;
      if (i < n && body[i] === ':') break;
      if (i < n && body[i] === ',') i++;
    } else {
      const start = i;
      while (i < n && body[i] !== ',' && body[i] !== ':') i++;
      out.push(body.slice(start, i).trim());
      if (i < n && body[i] === ':') break;
      if (i < n && body[i] === ',') i++;
    }
  }
  return out;
}

export class GvbasicSimulator {
  readonly screen = new WqxScreen();
  readonly audio = new WqxAudio();
  readonly memory = new Uint8Array(65536);

  status: SimStatus = 'idle';
  errorMessage = '';
  currentLineNum = 0;
  stepsExecuted = 0;
  outputLog: string[] = [];

  private lines: ParsedLine[] = [];
  private lineStmts: Tok[][][] = [];
  private lineNumToIdx = new Map<number, number>();
  private dataItems: { lineNum: number; value: string }[] = [];
  private dataPtr = 0;

  private lineIdx = 0;
  private stmtIdx = 0;

  private vars = new Map<string, GvbValue>();
  private arrays = new Map<string, ArrayObj>();
  private userFns = new Map<string, UserFn>();
  private controlStack: ControlFrame[] = [];

  private keyQueue: number[] = [];
  private pendingInput: PendingInput | null = null;
  private lastRand = 0.5;
  private sleepUntilMs = 0;

  // 虚拟内存文件系统
  private virtualFiles = new Map<string, string>();
  private openFiles = new Map<number, OpenFile>();

  load(source: string): void {
    this.resetRuntimeState();
    this.lines = [];
    this.lineStmts = [];
    this.lineNumToIdx.clear();
    this.dataItems = [];

    const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const parsed: ParsedLine[] = [];

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const m = trimmed.match(/^(\d+)(?:\s+(.*)|$)/);
      if (!m) {
        this.status = 'error';
        this.errorMessage = `加载失败：缺少行号「${trimmed.slice(0, 24)}」`;
        return;
      }
      const lineNum = parseInt(m[1], 10);
      const rawBody = m[2] ?? '';
      const tokens = lexLine(rawBody);
      parsed.push({ lineNum, tokens, rawBody });
    }

    // 文曲星按行号升序存储并执行
    parsed.sort((a, b) => a.lineNum - b.lineNum);
    this.lines = parsed;

    for (let idx = 0; idx < parsed.length; idx++) {
      const pl = parsed[idx];
      this.lineNumToIdx.set(pl.lineNum, idx);
      const stmts = splitStatements(pl.tokens);
      this.lineStmts.push(stmts);

      // 预扫描所有 DATA 语句（遵循 fancyblock/GVBASIC Doc/grammar.txt #2）
      const dataMatch = pl.rawBody.match(/(?:^|:)\s*DATA\s+(.*)$/i);
      if (dataMatch) {
        const vals = parseDataValues(dataMatch[1]);
        for (const v of vals) {
          this.dataItems.push({ lineNum: pl.lineNum, value: v });
        }
      }
    }

    this.status = this.lines.length > 0 ? 'running' : 'ended';
    this.currentLineNum = this.lines[0]?.lineNum ?? 0;
  }

  private resetRuntimeState(): void {
    this.screen.reset();
    this.memory.fill(0);
    this.vars.clear();
    this.arrays.clear();
    this.userFns.clear();
    this.controlStack = [];
    this.keyQueue = [];
    this.pendingInput = null;
    this.openFiles.clear();
    this.dataPtr = 0;
    this.lineIdx = 0;
    this.stmtIdx = 0;
    this.stepsExecuted = 0;
    this.outputLog = [];
    this.errorMessage = '';
    this.sleepUntilMs = 0;
  }

  stop(): void {
    if (this.status === 'running' || this.status === 'waiting_key' || this.status === 'waiting_input') {
      this.status = 'paused';
    }
  }

  resume(): void {
    if (this.status === 'paused') {
      if (this.pendingInput) this.status = 'waiting_input';
      else this.status = 'running';
    }
  }

  /**
   * 压入按键（ASCII 码或文曲星功能键码：上20/下21/右22/左23/回车13/ESC27/F1-28..F4-31）
   */
  pushKey(code: number): void {
    const k = code & 0x7f;
    // 更新 NC1020/PC1000 键盘缓冲区地址 199 (0xC7)
    this.memory[199] = k | 0x80;
    this.keyQueue.push(k);
    if (this.status === 'waiting_key') {
      this.status = 'running';
    }
  }

  getInputPrompt(): string | null {
    return this.pendingInput ? this.pendingInput.prompt : null;
  }

  submitInput(rawText: string): void {
    if (!this.pendingInput || this.status !== 'waiting_input') return;
    const parts = rawText.split(',');
    const pending = this.pendingInput;

    this.screen.printText(rawText + '\n');
    this.outputLog.push(rawText);

    for (const p of parts) {
      pending.collected.push(p.trim());
    }

    if (pending.collected.length < pending.targets.length) {
      // 还需要更多输入项
      this.screen.printText('??');
      pending.prompt = '??';
      return;
    }

    try {
      for (let i = 0; i < pending.targets.length; i++) {
        const target = pending.targets[i];
        const rawVal = pending.collected[i] ?? '';
        const isStr = target.name.endsWith('$');
        const val: GvbValue = isStr ? rawVal : this.parseNumStrict(rawVal);
        this.assignLValue(target, val);
      }
      this.pendingInput = null;
      this.advancePointer();
      this.status = 'running';
    } catch (err) {
      this.screen.printText('?REENTER\n');
      pending.collected = [];
      pending.prompt = '?';
      if (err instanceof Error) {
        this.outputLog.push('?REENTER');
      }
    }
  }

  private parseNumStrict(s: string): number {
    if (s === '') return 0;
    const n = Number(s);
    if (Number.isNaN(n)) throw new Error('REENTER');
    return n;
  }

  /**
   * 协同推进最多 maxSteps 条语句，返回当前运行状态
   */
  step(maxSteps = 200): SimStatus {
    if (this.status !== 'running') return this.status;

    if (this.sleepUntilMs > 0) {
      if (Date.now() < this.sleepUntilMs) {
        return this.status;
      }
      this.sleepUntilMs = 0;
    }

    for (let s = 0; s < maxSteps; s++) {
      if (this.status !== 'running') break;

      if (this.lineIdx >= this.lines.length) {
        this.status = 'ended';
        break;
      }

      const stmts = this.lineStmts[this.lineIdx];
      if (!stmts || this.stmtIdx >= stmts.length) {
        this.lineIdx++;
        this.stmtIdx = 0;
        continue;
      }

      const lineNum = this.lines[this.lineIdx].lineNum;
      this.currentLineNum = lineNum;
      const stmt = stmts[this.stmtIdx];

      try {
        const result = this.execStatement(stmt, lineNum);
        this.stepsExecuted++;

        if (result === 'wait_key') {
          this.status = 'waiting_key';
          break;
        }
        if (result === 'wait_input') {
          this.status = 'waiting_input';
          break;
        }
        if (result === 'ended') {
          this.status = 'ended';
          break;
        }
        if (result === 'jumped') {
          continue;
        }
        if (result === 'sleep') {
          this.advancePointer();
          break;
        }
        this.advancePointer();
      } catch (err) {
        this.status = 'error';
        if (err instanceof GvbRuntimeError) {
          this.errorMessage = `第 ${err.lineNum} 行错误: ${err.message}`;
        } else {
          this.errorMessage = `第 ${lineNum} 行错误: ${String(err)}`;
        }
        this.screen.printText(`\n?${this.errorMessage}\n`);
        break;
      }
    }

    return this.status;
  }

  private advancePointer(): void {
    const stmts = this.lineStmts[this.lineIdx];
    if (stmts && this.stmtIdx + 1 < stmts.length) {
      this.stmtIdx++;
    } else {
      this.lineIdx++;
      this.stmtIdx = 0;
    }
  }

  private jumpToLine(targetLineNum: number, fromLineNum: number): void {
    const idx = this.lineNumToIdx.get(targetLineNum);
    if (idx === undefined) {
      throw new GvbRuntimeError(`UNDEF'D STATEMENT (${targetLineNum})`, fromLineNum);
    }
    this.lineIdx = idx;
    this.stmtIdx = 0;
  }

  // ==================== 变量与数组 ====================

  private coerceVarValue(name: string, val: GvbValue, lineNum: number): GvbValue {
    if (name.endsWith('$')) {
      if (typeof val !== 'string') {
        throw new GvbRuntimeError(`TYPE MISMATCH (${name})`, lineNum);
      }
      return val.slice(0, 255);
    }
    if (typeof val !== 'number' || Number.isNaN(val)) {
      throw new GvbRuntimeError(`TYPE MISMATCH (${name})`, lineNum);
    }
    if (name.endsWith('%')) {
      const iv = Math.trunc(val);
      if (iv < -32768 || iv > 32767) {
        throw new GvbRuntimeError(`OVERFLOW (${name})`, lineNum);
      }
      return iv;
    }
    return val;
  }

  private getVar(name: string): GvbValue {
    const existing = this.vars.get(name);
    if (existing !== undefined) return existing;
    return name.endsWith('$') ? '' : 0;
  }

  private setVar(name: string, val: GvbValue, lineNum: number): void {
    this.vars.set(name, this.coerceVarValue(name, val, lineNum));
  }

  private ensureArray(name: string, dims: number[], explicitDim: boolean, lineNum: number): ArrayObj {
    const existing = this.arrays.get(name);
    if (existing) {
      if (explicitDim) {
        throw new GvbRuntimeError(`REDIM'D ARRAY (${name})`, lineNum);
      }
      return existing;
    }
    const sizes = dims.map((d) => Math.floor(d) + 1);
    let total = 1;
    for (const sz of sizes) {
      if (sz <= 0 || sz > 65536) {
        throw new GvbRuntimeError(`BAD SUBSCRIPT (${name})`, lineNum);
      }
      total *= sz;
    }
    if (total > 200000) {
      throw new GvbRuntimeError(`OUT OF MEMORY (${name})`, lineNum);
    }
    const isString = name.endsWith('$');
    const isInt = name.endsWith('%');
    const arr: ArrayObj = {
      dims: sizes,
      isString,
      isInt,
      data: new Array<GvbValue>(total).fill(isString ? '' : 0),
    };
    this.arrays.set(name, arr);
    return arr;
  }

  private getArrayFlatIndex(arr: ArrayObj, name: string, indices: number[], lineNum: number): number {
    if (indices.length !== arr.dims.length) {
      throw new GvbRuntimeError(`BAD SUBSCRIPT (${name})`, lineNum);
    }
    let flat = 0;
    let stride = 1;
    for (let i = arr.dims.length - 1; i >= 0; i--) {
      const idx = Math.floor(indices[i]);
      if (idx < 0 || idx >= arr.dims[i]) {
        throw new GvbRuntimeError(`BAD SUBSCRIPT (${name})`, lineNum);
      }
      flat += idx * stride;
      stride *= arr.dims[i];
    }
    return flat;
  }

  private getArrayElem(name: string, indices: number[], lineNum: number): GvbValue {
    let arr = this.arrays.get(name);
    if (!arr) {
      arr = this.ensureArray(
        name,
        indices.map(() => 10),
        false,
        lineNum,
      );
    }
    const flat = this.getArrayFlatIndex(arr, name, indices, lineNum);
    return arr.data[flat];
  }

  private setArrayElem(name: string, indices: number[], val: GvbValue, lineNum: number): void {
    let arr = this.arrays.get(name);
    if (!arr) {
      arr = this.ensureArray(
        name,
        indices.map(() => 10),
        false,
        lineNum,
      );
    }
    const flat = this.getArrayFlatIndex(arr, name, indices, lineNum);
    arr.data[flat] = this.coerceVarValue(name, val, lineNum);
  }

  private assignLValue(target: LValueTarget, val: GvbValue): void {
    if (target.kind === 'var') {
      this.setVar(target.name, val, this.currentLineNum);
    } else {
      this.setArrayElem(target.name, target.indices, val, this.currentLineNum);
    }
  }

  private readLValue(target: LValueTarget): GvbValue {
    if (target.kind === 'var') return this.getVar(target.name);
    return this.getArrayElem(target.name, target.indices, this.currentLineNum);
  }

  // ==================== 语句执行 ====================

  private execStatement(
    tokens: Tok[],
    lineNum: number,
  ): 'next' | 'jumped' | 'wait_key' | 'wait_input' | 'sleep' | 'ended' {
    if (tokens.length === 0) return 'next';

    // 裸行号语句（如 THEN W$="m":65）等价于 GOTO 65
    if (tokens.length === 1 && tokens[0].kind === 'num') {
      this.jumpToLine(parseInt(tokens[0].value, 10), lineNum);
      return 'jumped';
    }

    const first = tokens[0];
    if (first.kind !== 'ident') {
      throw new GvbRuntimeError(`SYNTAX ERROR (${first.value})`, lineNum);
    }

    const kw = first.value;

    switch (kw) {
      case 'REM':
      case 'DATA':
        return 'next';

      case 'END':
      case 'STOP':
        return 'ended';

      case 'CLEAR':
        this.vars.clear();
        this.arrays.clear();
        this.userFns.clear();
        this.controlStack = [];
        return 'next';

      case 'CLS':
        this.screen.cls();
        return 'next';

      case 'TEXT':
        this.screen.setScreenMode('text');
        return 'next';

      case 'GRAPH':
        this.screen.setScreenMode('graph');
        return 'next';

      case 'NORMAL':
        this.screen.setPrintMode('normal');
        return 'next';

      case 'INVERSE':
        this.screen.setPrintMode('inverse');
        return 'next';

      case 'BEEP':
        this.audio.beep();
        return 'next';

      case 'PLAY': {
        const res = this.evalExprTokens(tokens.slice(1), lineNum);
        if (res === 'wait_key') return 'wait_key';
        const durMs = this.audio.playMml(String(res));
        if (durMs > 0) {
          this.sleepUntilMs = Date.now() + Math.min(durMs, 15000);
          return 'sleep';
        }
        return 'next';
      }

      case 'LOCATE': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 2) throw new GvbRuntimeError('SYNTAX ERROR (LOCATE)', lineNum);
        this.screen.locate(this.asNum(args[0], lineNum), this.asNum(args[1], lineNum));
        return 'next';
      }

      case 'DRAW': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 2) throw new GvbRuntimeError('SYNTAX ERROR (DRAW)', lineNum);
        const type = (args.length >= 3 ? this.asNum(args[2], lineNum) : 1) as DrawType;
        this.screen.setPixel(this.asNum(args[0], lineNum), this.asNum(args[1], lineNum), type);
        return 'next';
      }

      case 'LINE': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 4) throw new GvbRuntimeError('SYNTAX ERROR (LINE)', lineNum);
        const type = (args.length >= 5 ? this.asNum(args[4], lineNum) : 1) as DrawType;
        this.screen.drawLine(
          this.asNum(args[0], lineNum),
          this.asNum(args[1], lineNum),
          this.asNum(args[2], lineNum),
          this.asNum(args[3], lineNum),
          type,
        );
        return 'next';
      }

      case 'BOX': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 4) throw new GvbRuntimeError('SYNTAX ERROR (BOX)', lineNum);
        const fill = args.length >= 5 ? this.asNum(args[4], lineNum) !== 0 : false;
        const type = (args.length >= 6 ? this.asNum(args[5], lineNum) : 1) as DrawType;
        this.screen.drawBox(
          this.asNum(args[0], lineNum),
          this.asNum(args[1], lineNum),
          this.asNum(args[2], lineNum),
          this.asNum(args[3], lineNum),
          fill,
          type,
        );
        return 'next';
      }

      case 'CIRCLE': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 3) throw new GvbRuntimeError('SYNTAX ERROR (CIRCLE)', lineNum);
        const fill = args.length >= 4 ? this.asNum(args[3], lineNum) !== 0 : false;
        const type = (args.length >= 5 ? this.asNum(args[4], lineNum) : 1) as DrawType;
        this.screen.drawCircle(
          this.asNum(args[0], lineNum),
          this.asNum(args[1], lineNum),
          this.asNum(args[2], lineNum),
          fill,
          type,
        );
        return 'next';
      }

      case 'ELLIPSE': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 4) throw new GvbRuntimeError('SYNTAX ERROR (ELLIPSE)', lineNum);
        const fill = args.length >= 5 ? this.asNum(args[4], lineNum) !== 0 : false;
        const type = (args.length >= 6 ? this.asNum(args[5], lineNum) : 1) as DrawType;
        this.screen.drawEllipse(
          this.asNum(args[0], lineNum),
          this.asNum(args[1], lineNum),
          this.asNum(args[2], lineNum),
          this.asNum(args[3], lineNum),
          fill,
          type,
        );
        return 'next';
      }

      case 'PRINT':
        return this.execPrint(tokens.slice(1), lineNum);

      case 'INPUT':
        return this.execInput(tokens.slice(1), lineNum);

      case 'LET':
        return this.execAssign(tokens.slice(1), lineNum);

      case 'DIM':
        return this.execDim(tokens.slice(1), lineNum);

      case 'GOTO': {
        if (tokens.length < 2 || tokens[1].kind !== 'num') {
          throw new GvbRuntimeError('SYNTAX ERROR (GOTO)', lineNum);
        }
        this.jumpToLine(parseInt(tokens[1].value, 10), lineNum);
        return 'jumped';
      }

      case 'GOSUB': {
        if (tokens.length < 2 || tokens[1].kind !== 'num') {
          throw new GvbRuntimeError('SYNTAX ERROR (GOSUB)', lineNum);
        }
        const { nextLineIdx, nextStmtIdx } = this.getNextPosition();
        this.controlStack.push({
          kind: 'gosub',
          returnLineIdx: nextLineIdx,
          returnStmtIdx: nextStmtIdx,
        });
        this.jumpToLine(parseInt(tokens[1].value, 10), lineNum);
        return 'jumped';
      }

      case 'RETURN': {
        for (let i = this.controlStack.length - 1; i >= 0; i--) {
          const frame = this.controlStack[i];
          if (frame.kind === 'gosub') {
            this.controlStack.splice(i);
            this.lineIdx = frame.returnLineIdx;
            this.stmtIdx = frame.returnStmtIdx;
            return 'jumped';
          }
        }
        throw new GvbRuntimeError('RETURN WITHOUT GOSUB', lineNum);
      }

      case 'POP': {
        for (let i = this.controlStack.length - 1; i >= 0; i--) {
          if (this.controlStack[i].kind === 'gosub') {
            this.controlStack.splice(i, 1);
            return 'next';
          }
        }
        throw new GvbRuntimeError('RETURN WITHOUT GOSUB', lineNum);
      }

      case 'ON':
        return this.execOn(tokens.slice(1), lineNum);

      case 'IF':
        return this.execIf(tokens.slice(1), lineNum);

      case 'FOR':
        return this.execFor(tokens.slice(1), lineNum);

      case 'NEXT':
        return this.execNext(tokens.slice(1), lineNum);

      case 'WHILE':
        return this.execWhile(tokens.slice(1), lineNum);

      case 'WEND':
        return this.execWend(lineNum);

      case 'READ':
        return this.execRead(tokens.slice(1), lineNum);

      case 'RESTORE': {
        if (tokens.length >= 2 && tokens[1].kind === 'num') {
          const target = parseInt(tokens[1].value, 10);
          const idx = this.dataItems.findIndex((d) => d.lineNum >= target);
          this.dataPtr = idx >= 0 ? idx : this.dataItems.length;
        } else {
          this.dataPtr = 0;
        }
        return 'next';
      }

      case 'SWAP':
        return this.execSwap(tokens.slice(1), lineNum);

      case 'DEF':
        return this.execDefFn(tokens.slice(1), lineNum);

      case 'POKE': {
        const args = this.evalArgList(tokens.slice(1), lineNum);
        if (args === 'wait_key') return 'wait_key';
        if (args.length < 2) throw new GvbRuntimeError('SYNTAX ERROR (POKE)', lineNum);
        const addr = Math.floor(this.asNum(args[0], lineNum)) & 0xffff;
        const val = Math.floor(this.asNum(args[1], lineNum)) & 0xff;
        this.memory[addr] = val;
        return 'next';
      }

      case 'OPEN':
        return this.execOpen(tokens.slice(1), lineNum);

      case 'CLOSE':
        return this.execClose(tokens.slice(1), lineNum);

      case 'WRITE':
        return this.execWrite(tokens.slice(1), lineNum);

      case 'FIELD':
      case 'LSET':
      case 'RSET':
      case 'GET':
      case 'PUT':
        return this.execRandomFileOp(kw, tokens.slice(1), lineNum);

      default:
        // 省略 LET 的赋值语句
        return this.execAssign(tokens, lineNum);
    }
  }

  private getNextPosition(): { nextLineIdx: number; nextStmtIdx: number } {
    const stmts = this.lineStmts[this.lineIdx];
    if (stmts && this.stmtIdx + 1 < stmts.length) {
      return { nextLineIdx: this.lineIdx, nextStmtIdx: this.stmtIdx + 1 };
    }
    return { nextLineIdx: this.lineIdx + 1, nextStmtIdx: 0 };
  }

  private execPrint(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    if (tokens.length === 0) {
      this.screen.newline();
      this.outputLog.push('');
      return 'next';
    }

    let i = 0;
    let suppressNewline = false;
    let lineText = '';

    while (i < tokens.length) {
      const t = tokens[i];
      if (t.kind === 'punct' && t.value === ';') {
        suppressNewline = true;
        i++;
        continue;
      }
      if (t.kind === 'punct' && t.value === ',') {
        this.screen.newline();
        lineText += '\n';
        suppressNewline = false;
        i++;
        continue;
      }

      suppressNewline = false;

      // 解析单个表达式（遇到顶层 ; 或 , 停止）
      const start = i;
      let depth = 0;
      while (i < tokens.length) {
        const tk = tokens[i];
        if (tk.kind === 'punct' && tk.value === '(') depth++;
        else if (tk.kind === 'punct' && tk.value === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && tk.kind === 'punct' && (tk.value === ';' || tk.value === ',')) {
          break;
        }
        i++;
      }

      const exprToks = tokens.slice(start, i);
      if (exprToks.length === 0) continue;

      // 特殊处理 TAB(n) 与 SPC(n)
      if (
        exprToks.length >= 4 &&
        exprToks[0].kind === 'ident' &&
        (exprToks[0].value === 'TAB' || exprToks[0].value === 'SPC') &&
        exprToks[1].kind === 'punct' &&
        exprToks[1].value === '(' &&
        exprToks[exprToks.length - 1].kind === 'punct' &&
        exprToks[exprToks.length - 1].value === ')'
      ) {
        const arg = this.evalExprTokens(exprToks.slice(2, -1), lineNum);
        if (arg === 'wait_key') return 'wait_key';
        const n = Math.max(0, Math.floor(this.asNum(arg, lineNum)));
        if (exprToks[0].value === 'SPC') {
          const spaces = ' '.repeat(n);
          this.screen.printText(spaces);
          lineText += spaces;
        } else {
          const targetCol = Math.max(0, n - 1);
          if (this.screen.col > targetCol) {
            this.screen.newline();
            lineText += '\n';
          }
          const pad = ' '.repeat(Math.max(0, targetCol - this.screen.col));
          this.screen.printText(pad);
          lineText += pad;
        }
        continue;
      }

      const val = this.evalExprTokens(exprToks, lineNum);
      if (val === 'wait_key') return 'wait_key';
      const formatted = this.formatValue(val);
      this.screen.printText(formatted);
      lineText += formatted;
    }

    if (!suppressNewline) {
      this.screen.newline();
    }
    this.outputLog.push(lineText);
    return 'next';
  }

  private formatValue(val: GvbValue): string {
    if (typeof val === 'string') return val;
    if (Object.is(val, -0)) return '0';
    // 消除浮点微小精度噪声
    const rounded = Number(val.toPrecision(9));
    return String(rounded);
  }

  private execInput(tokens: Tok[], lineNum: number): 'next' | 'wait_input' | 'wait_key' {
    let i = 0;

    // 文件输入 INPUT #n, var1, var2...
    if (tokens[0]?.kind === 'hash') {
      i++;
      const fnumTok = tokens[i++];
      if (!fnumTok || fnumTok.kind !== 'num') {
        throw new GvbRuntimeError('FILE NUMBER', lineNum);
      }
      const fnum = parseInt(fnumTok.value, 10);
      const of = this.openFiles.get(fnum);
      if (!of) throw new GvbRuntimeError('FILE NOT OPEN', lineNum);
      if (tokens[i]?.kind === 'punct' && tokens[i].value === ',') i++;
      const targets = this.parseLValueList(tokens.slice(i), lineNum);
      if (targets === 'wait_key') return 'wait_key';

      const content = this.virtualFiles.get(of.name) ?? '';
      const rest = content.slice(of.cursor);
      const nlIdx = rest.indexOf('\n');
      const line = nlIdx >= 0 ? rest.slice(0, nlIdx) : rest;
      of.cursor += nlIdx >= 0 ? nlIdx + 1 : rest.length;
      const values = parseDataValues(line);
      for (let k = 0; k < targets.length; k++) {
        const t = targets[k];
        const rawVal = values[k] ?? '';
        const val: GvbValue = t.name.endsWith('$') ? rawVal : Number(rawVal) || 0;
        this.assignLValue(t, val);
      }
      return 'next';
    }

    let prompt = '?';
    if (tokens[0]?.kind === 'str') {
      prompt = tokens[0].value;
      i = 1;
      if (tokens[i]?.kind === 'punct' && (tokens[i].value === ';' || tokens[i].value === ',')) {
        if (tokens[i].value === ';') prompt += '?';
        i++;
      }
    }

    const targets = this.parseLValueList(tokens.slice(i), lineNum);
    if (targets === 'wait_key') return 'wait_key';
    if (targets.length === 0) {
      throw new GvbRuntimeError('SYNTAX ERROR (INPUT)', lineNum);
    }

    this.screen.printText(prompt);
    this.pendingInput = { prompt, targets, collected: [] };
    return 'wait_input';
  }

  private execAssign(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    // 找到顶层 '='
    let eqIdx = -1;
    let depth = 0;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].kind === 'punct' && tokens[i].value === '(') depth++;
      else if (tokens[i].kind === 'punct' && tokens[i].value === ')') depth--;
      else if (depth === 0 && tokens[i].kind === 'op' && tokens[i].value === '=') {
        eqIdx = i;
        break;
      }
    }
    if (eqIdx <= 0) {
      throw new GvbRuntimeError(`SYNTAX ERROR`, lineNum);
    }

    const target = this.parseSingleLValue(tokens.slice(0, eqIdx), lineNum);
    if (target === 'wait_key') return 'wait_key';
    const val = this.evalExprTokens(tokens.slice(eqIdx + 1), lineNum);
    if (val === 'wait_key') return 'wait_key';
    this.assignLValue(target, val);
    return 'next';
  }

  private execDim(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    let i = 0;
    while (i < tokens.length) {
      const nameTok = tokens[i++];
      if (!nameTok || nameTok.kind !== 'ident') {
        throw new GvbRuntimeError('SYNTAX ERROR (DIM)', lineNum);
      }
      if (tokens[i]?.kind !== 'punct' || tokens[i].value !== '(') {
        throw new GvbRuntimeError('SYNTAX ERROR (DIM)', lineNum);
      }
      i++;
      let depth = 1;
      const argStart = i;
      while (i < tokens.length && depth > 0) {
        if (tokens[i].kind === 'punct' && tokens[i].value === '(') depth++;
        else if (tokens[i].kind === 'punct' && tokens[i].value === ')') depth--;
        if (depth > 0) i++;
      }
      const dimToks = tokens.slice(argStart, i);
      i++; // skip ')'
      const dims = this.evalArgList(dimToks, lineNum);
      if (dims === 'wait_key') return 'wait_key';
      this.ensureArray(
        nameTok.value,
        dims.map((d) => this.asNum(d, lineNum)),
        true,
        lineNum,
      );
      if (tokens[i]?.kind === 'punct' && tokens[i].value === ',') i++;
    }
    return 'next';
  }

  private execOn(tokens: Tok[], lineNum: number): 'next' | 'jumped' | 'wait_key' {
    const modeIdx = tokens.findIndex(
      (t) => t.kind === 'ident' && (t.value === 'GOTO' || t.value === 'GOSUB'),
    );
    if (modeIdx <= 0) {
      throw new GvbRuntimeError('SYNTAX ERROR (ON)', lineNum);
    }
    const val = this.evalExprTokens(tokens.slice(0, modeIdx), lineNum);
    if (val === 'wait_key') return 'wait_key';
    const choice = Math.floor(this.asNum(val, lineNum));
    const isGosub = tokens[modeIdx].value === 'GOSUB';

    const targets: number[] = [];
    for (let i = modeIdx + 1; i < tokens.length; i++) {
      if (tokens[i].kind === 'num') targets.push(parseInt(tokens[i].value, 10));
    }

    if (choice >= 1 && choice <= targets.length) {
      if (isGosub) {
        const { nextLineIdx, nextStmtIdx } = this.getNextPosition();
        this.controlStack.push({
          kind: 'gosub',
          returnLineIdx: nextLineIdx,
          returnStmtIdx: nextStmtIdx,
        });
      }
      this.jumpToLine(targets[choice - 1], lineNum);
      return 'jumped';
    }
    return 'next';
  }

  private execIf(
    tokens: Tok[],
    lineNum: number,
  ): 'next' | 'jumped' | 'wait_key' | 'wait_input' | 'sleep' | 'ended' {
    // 查找 THEN 或直接 GOTO
    let depth = 0;
    let thenIdx = -1;
    let isDirectGoto = false;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.kind === 'punct' && t.value === '(') depth++;
      else if (t.kind === 'punct' && t.value === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && t.kind === 'ident' && (t.value === 'THEN' || t.value === 'GOTO')) {
        thenIdx = i;
        isDirectGoto = t.value === 'GOTO';
        break;
      }
    }
    if (thenIdx < 0) {
      throw new GvbRuntimeError('SYNTAX ERROR (IF 缺少 THEN)', lineNum);
    }

    const condVal = this.evalExprTokens(tokens.slice(0, thenIdx), lineNum);
    if (condVal === 'wait_key') return 'wait_key';
    const condTrue = typeof condVal === 'number' ? condVal !== 0 : condVal.length > 0;

    // 拆分 THEN 分支与顶层 ELSE 分支
    const afterThen = isDirectGoto ? tokens.slice(thenIdx) : tokens.slice(thenIdx + 1);
    let elseIdx = -1;
    let nestedIf = 0;
    for (let i = 0; i < afterThen.length; i++) {
      if (afterThen[i].kind === 'ident' && afterThen[i].value === 'IF') nestedIf++;
      else if (afterThen[i].kind === 'ident' && afterThen[i].value === 'ELSE') {
        if (nestedIf === 0) {
          elseIdx = i;
          break;
        }
        nestedIf--;
      }
    }

    const branchToks = condTrue
      ? elseIdx >= 0
        ? afterThen.slice(0, elseIdx)
        : afterThen
      : elseIdx >= 0
        ? afterThen.slice(elseIdx + 1)
        : [];

    if (branchToks.length === 0) return 'next';

    const subStmts = splitStatements(branchToks);
    for (const sub of subStmts) {
      const res = this.execStatement(sub, lineNum);
      if (res !== 'next') return res;
    }
    return 'next';
  }

  private execFor(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    if (tokens.length < 5 || tokens[0].kind !== 'ident' || tokens[1].value !== '=') {
      throw new GvbRuntimeError('SYNTAX ERROR (FOR)', lineNum);
    }
    const varName = tokens[0].value;
    const toIdx = tokens.findIndex((t) => t.kind === 'ident' && t.value === 'TO');
    if (toIdx < 0) throw new GvbRuntimeError('SYNTAX ERROR (FOR 缺少 TO)', lineNum);

    const stepIdx = tokens.findIndex((t, idx) => idx > toIdx && t.kind === 'ident' && t.value === 'STEP');

    const startVal = this.evalExprTokens(tokens.slice(2, toIdx), lineNum);
    if (startVal === 'wait_key') return 'wait_key';
    const endVal = this.evalExprTokens(
      stepIdx >= 0 ? tokens.slice(toIdx + 1, stepIdx) : tokens.slice(toIdx + 1),
      lineNum,
    );
    if (endVal === 'wait_key') return 'wait_key';
    const stepVal =
      stepIdx >= 0 ? this.evalExprTokens(tokens.slice(stepIdx + 1), lineNum) : 1;
    if (stepVal === 'wait_key') return 'wait_key';

    this.setVar(varName, this.asNum(startVal, lineNum), lineNum);

    // 移除同名旧 FOR 帧（兼容重入）
    for (let i = this.controlStack.length - 1; i >= 0; i--) {
      const f = this.controlStack[i];
      if (f.kind === 'for' && f.varName === varName) {
        this.controlStack.splice(i, 1);
        break;
      }
    }

    const { nextLineIdx, nextStmtIdx } = this.getNextPosition();
    this.controlStack.push({
      kind: 'for',
      varName,
      target: this.asNum(endVal, lineNum),
      step: this.asNum(stepVal, lineNum),
      returnLineIdx: nextLineIdx,
      returnStmtIdx: nextStmtIdx,
    });
    return 'next';
  }

  private execNext(tokens: Tok[], lineNum: number): 'next' | 'jumped' {
    const varNames = tokens.filter((t) => t.kind === 'ident').map((t) => t.value);
    const targetVar = varNames[0] ?? null;

    let frameIdx = -1;
    for (let i = this.controlStack.length - 1; i >= 0; i--) {
      const f = this.controlStack[i];
      if (f.kind === 'for' && (targetVar === null || f.varName === targetVar)) {
        frameIdx = i;
        break;
      }
    }
    if (frameIdx < 0) {
      throw new GvbRuntimeError('NEXT WITHOUT FOR', lineNum);
    }

    const frame = this.controlStack[frameIdx] as ForFrame;
    const cur = this.asNum(this.getVar(frame.varName), lineNum);
    const nextVal = cur + frame.step;
    this.setVar(frame.varName, nextVal, lineNum);

    const done = frame.step >= 0 ? nextVal > frame.target : nextVal < frame.target;
    if (done) {
      this.controlStack.splice(frameIdx);
      return 'next';
    }

    this.lineIdx = frame.returnLineIdx;
    this.stmtIdx = frame.returnStmtIdx;
    return 'jumped';
  }

  private execWhile(tokens: Tok[], lineNum: number): 'next' | 'jumped' | 'wait_key' {
    const condVal = this.evalExprTokens(tokens, lineNum);
    if (condVal === 'wait_key') return 'wait_key';
    const condTrue = typeof condVal === 'number' ? condVal !== 0 : condVal.length > 0;

    if (condTrue) {
      // 若栈顶不是当前 WHILE，则压栈
      const top = this.controlStack[this.controlStack.length - 1];
      if (!top || top.kind !== 'while' || top.lineIdx !== this.lineIdx || top.stmtIdx !== this.stmtIdx) {
        this.controlStack.push({
          kind: 'while',
          lineIdx: this.lineIdx,
          stmtIdx: this.stmtIdx,
        });
      }
      return 'next';
    }

    // 条件为假：弹出当前 WHILE 帧并跳到匹配的 WEND 之后
    const top = this.controlStack[this.controlStack.length - 1];
    if (top && top.kind === 'while' && top.lineIdx === this.lineIdx && top.stmtIdx === this.stmtIdx) {
      this.controlStack.pop();
    }

    let depth = 1;
    let li = this.lineIdx;
    let si = this.stmtIdx + 1;
    while (li < this.lineStmts.length) {
      const stmts = this.lineStmts[li];
      while (si < stmts.length) {
        const first = stmts[si][0];
        if (first?.kind === 'ident') {
          if (first.value === 'WHILE') depth++;
          else if (first.value === 'WEND') {
            depth--;
            if (depth === 0) {
              this.lineIdx = li;
              this.stmtIdx = si;
              this.advancePointer();
              return 'jumped';
            }
          }
        }
        si++;
      }
      li++;
      si = 0;
    }

    throw new GvbRuntimeError('WHILE WITHOUT WEND', lineNum);
  }

  private execWend(lineNum: number): 'jumped' {
    for (let i = this.controlStack.length - 1; i >= 0; i--) {
      const frame = this.controlStack[i];
      if (frame.kind === 'while') {
        this.lineIdx = frame.lineIdx;
        this.stmtIdx = frame.stmtIdx;
        return 'jumped';
      }
    }
    throw new GvbRuntimeError('WEND WITHOUT WHILE', lineNum);
  }

  private execRead(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    const targets = this.parseLValueList(tokens, lineNum);
    if (targets === 'wait_key') return 'wait_key';

    for (const target of targets) {
      if (this.dataPtr >= this.dataItems.length) {
        throw new GvbRuntimeError('OUT OF DATA', lineNum);
      }
      const raw = this.dataItems[this.dataPtr++].value;
      const val: GvbValue = target.name.endsWith('$') ? raw : Number(raw);
      if (typeof val === 'number' && Number.isNaN(val)) {
        throw new GvbRuntimeError(`TYPE MISMATCH (READ "${raw}")`, lineNum);
      }
      this.assignLValue(target, val);
    }
    return 'next';
  }

  private execSwap(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    const targets = this.parseLValueList(tokens, lineNum);
    if (targets === 'wait_key') return 'wait_key';
    if (targets.length !== 2) {
      throw new GvbRuntimeError('SYNTAX ERROR (SWAP)', lineNum);
    }
    const v1 = this.readLValue(targets[0]);
    const v2 = this.readLValue(targets[1]);
    this.assignLValue(targets[0], v2);
    this.assignLValue(targets[1], v1);
    return 'next';
  }

  private execDefFn(tokens: Tok[], lineNum: number): 'next' {
    // DEF FN name(param) = expr
    if (
      tokens.length < 6 ||
      tokens[0].value !== 'FN' ||
      tokens[1].kind !== 'ident' ||
      tokens[2].value !== '(' ||
      tokens[3].kind !== 'ident' ||
      tokens[4].value !== ')' ||
      tokens[5].value !== '='
    ) {
      throw new GvbRuntimeError('SYNTAX ERROR (DEF FN)', lineNum);
    }
    this.userFns.set(tokens[1].value, {
      param: tokens[3].value,
      bodyTokens: tokens.slice(6),
    });
    return 'next';
  }

  // ==================== 虚拟文件 I/O ====================

  private execOpen(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    // OPEN file$ [FOR mode] AS #n [LEN=r]
    const forIdx = tokens.findIndex((t) => t.kind === 'ident' && t.value === 'FOR');
    const asIdx = tokens.findIndex((t) => t.kind === 'ident' && t.value === 'AS');
    if (asIdx < 0) throw new GvbRuntimeError('SYNTAX ERROR (OPEN)', lineNum);

    const nameEnd = forIdx >= 0 ? forIdx : asIdx;
    const nameVal = this.evalExprTokens(tokens.slice(0, nameEnd), lineNum);
    if (nameVal === 'wait_key') return 'wait_key';
    const fileName = String(nameVal).toUpperCase();

    const modeRaw = forIdx >= 0 ? (tokens[forIdx + 1]?.value ?? 'RANDOM') : 'RANDOM';
    const mode = (['INPUT', 'OUTPUT', 'APPEND', 'RANDOM'].includes(modeRaw)
      ? modeRaw
      : 'RANDOM') as OpenFile['mode'];

    let pos = asIdx + 1;
    if (tokens[pos]?.kind === 'hash') pos++;
    const numVal = this.evalExprTokens([tokens[pos]], lineNum);
    if (numVal === 'wait_key') return 'wait_key';
    const fnum = Math.floor(this.asNum(numVal, lineNum));

    let recordLen = 32;
    const lenIdx = tokens.findIndex((t) => t.kind === 'ident' && t.value === 'LEN');
    if (lenIdx >= 0 && tokens[lenIdx + 1]?.value === '=') {
      const lv = this.evalExprTokens(tokens.slice(lenIdx + 2), lineNum);
      if (lv === 'wait_key') return 'wait_key';
      recordLen = Math.max(1, Math.floor(this.asNum(lv, lineNum)));
    }

    if (mode === 'OUTPUT') {
      this.virtualFiles.set(fileName, '');
    } else if (!this.virtualFiles.has(fileName)) {
      if (mode === 'INPUT') {
        throw new GvbRuntimeError(`FILE NOT EXIST (${fileName})`, lineNum);
      }
      this.virtualFiles.set(fileName, '');
    }

    const existing = this.virtualFiles.get(fileName) ?? '';
    this.openFiles.set(fnum, {
      name: fileName,
      mode,
      cursor: mode === 'APPEND' ? existing.length : 0,
      recordLen,
      buffer: ' '.repeat(recordLen),
      fields: [],
    });
    return 'next';
  }

  private execClose(tokens: Tok[], lineNum: number): 'next' {
    if (tokens.length === 0) {
      this.openFiles.clear();
      return 'next';
    }
    for (const t of tokens) {
      if (t.kind === 'num') {
        this.openFiles.delete(parseInt(t.value, 10));
      }
    }
    void lineNum;
    return 'next';
  }

  private execWrite(tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    if (tokens[0]?.kind === 'hash') {
      const fnum = parseInt(tokens[1]?.value ?? '0', 10);
      const of = this.openFiles.get(fnum);
      if (!of) throw new GvbRuntimeError('FILE NOT OPEN', lineNum);
      let start = 2;
      if (tokens[start]?.value === ',') start++;
      const args = this.evalArgList(tokens.slice(start), lineNum);
      if (args === 'wait_key') return 'wait_key';
      const line = args
        .map((v) => (typeof v === 'string' ? `"${v}"` : this.formatValue(v)))
        .join(',') + '\n';
      const prev = this.virtualFiles.get(of.name) ?? '';
      this.virtualFiles.set(of.name, prev + line);
      of.cursor = prev.length + line.length;
      return 'next';
    }
    return this.execPrint(tokens, lineNum);
  }

  private execRandomFileOp(kw: string, tokens: Tok[], lineNum: number): 'next' | 'wait_key' {
    if (kw === 'LSET' || kw === 'RSET') {
      return this.execAssign(tokens, lineNum);
    }
    if (kw === 'FIELD') {
      let i = tokens[0]?.kind === 'hash' ? 1 : 0;
      const fnum = parseInt(tokens[i++]?.value ?? '0', 10);
      const of = this.openFiles.get(fnum);
      if (!of) throw new GvbRuntimeError('FILE NOT OPEN', lineNum);
      if (tokens[i]?.value === ',') i++;
      of.fields = [];
      while (i < tokens.length) {
        const w = parseInt(tokens[i++]?.value ?? '0', 10);
        if (tokens[i]?.value === 'AS') i++;
        const varName = tokens[i++]?.value ?? '';
        if (varName) of.fields.push({ varName, width: w });
        if (tokens[i]?.value === ',') i++;
      }
      return 'next';
    }
    if (kw === 'GET' || kw === 'PUT') {
      let i = tokens[0]?.kind === 'hash' ? 1 : 0;
      const fnum = parseInt(tokens[i++]?.value ?? '0', 10);
      const of = this.openFiles.get(fnum);
      if (!of) throw new GvbRuntimeError('FILE NOT OPEN', lineNum);
      if (tokens[i]?.value === ',') i++;
      const recVal = i < tokens.length ? this.evalExprTokens(tokens.slice(i), lineNum) : 1;
      if (recVal === 'wait_key') return 'wait_key';
      const recNum = Math.max(1, Math.floor(this.asNum(recVal, lineNum)));
      const offset = (recNum - 1) * of.recordLen;
      let content = this.virtualFiles.get(of.name) ?? '';

      if (kw === 'PUT') {
        let rec = '';
        for (const f of of.fields) {
          const val = String(this.getVar(f.varName));
          rec += val.padEnd(f.width, ' ').slice(0, f.width);
        }
        rec = rec.padEnd(of.recordLen, ' ').slice(0, of.recordLen);
        if (content.length < offset) content = content.padEnd(offset, ' ');
        content = content.slice(0, offset) + rec + content.slice(offset + of.recordLen);
        this.virtualFiles.set(of.name, content);
      } else {
        const rec = content.slice(offset, offset + of.recordLen).padEnd(of.recordLen, ' ');
        let p = 0;
        for (const f of of.fields) {
          this.setVar(f.varName, rec.slice(p, p + f.width), lineNum);
          p += f.width;
        }
      }
      return 'next';
    }
    return 'next';
  }

  // ==================== 左值与参数列表解析 ====================

  private parseSingleLValue(tokens: Tok[], lineNum: number): LValueTarget | 'wait_key' {
    if (tokens.length === 0 || tokens[0].kind !== 'ident') {
      throw new GvbRuntimeError('SYNTAX ERROR', lineNum);
    }
    const name = tokens[0].value;
    if (tokens.length === 1) {
      return { kind: 'var', name };
    }
    if (tokens[1].value === '(' && tokens[tokens.length - 1].value === ')') {
      const idxVals = this.evalArgList(tokens.slice(2, -1), lineNum);
      if (idxVals === 'wait_key') return 'wait_key';
      return {
        kind: 'array',
        name,
        indices: idxVals.map((v) => this.asNum(v, lineNum)),
      };
    }
    throw new GvbRuntimeError('SYNTAX ERROR', lineNum);
  }

  private parseLValueList(tokens: Tok[], lineNum: number): LValueTarget[] | 'wait_key' {
    const groups = this.splitTopLevelCommas(tokens);
    const out: LValueTarget[] = [];
    for (const g of groups) {
      if (g.length === 0) continue;
      const lv = this.parseSingleLValue(g, lineNum);
      if (lv === 'wait_key') return 'wait_key';
      out.push(lv);
    }
    return out;
  }

  private splitTopLevelCommas(tokens: Tok[]): Tok[][] {
    const groups: Tok[][] = [];
    let cur: Tok[] = [];
    let depth = 0;
    for (const t of tokens) {
      if (t.kind === 'punct' && t.value === '(') depth++;
      else if (t.kind === 'punct' && t.value === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && t.kind === 'punct' && t.value === ',') {
        groups.push(cur);
        cur = [];
        continue;
      }
      cur.push(t);
    }
    if (cur.length > 0) groups.push(cur);
    return groups;
  }

  private evalArgList(tokens: Tok[], lineNum: number): GvbValue[] | 'wait_key' {
    const groups = this.splitTopLevelCommas(tokens);
    const vals: GvbValue[] = [];
    for (const g of groups) {
      if (g.length === 0) continue;
      const v = this.evalExprTokens(g, lineNum);
      if (v === 'wait_key') return 'wait_key';
      vals.push(v);
    }
    return vals;
  }

  private asNum(val: GvbValue, lineNum: number): number {
    if (typeof val !== 'number') {
      throw new GvbRuntimeError('TYPE MISMATCH', lineNum);
    }
    return val;
  }

  private asStr(val: GvbValue, lineNum: number): string {
    if (typeof val !== 'string') {
      throw new GvbRuntimeError('TYPE MISMATCH', lineNum);
    }
    return val;
  }

  // ==================== 递归下降表达式求值器 ====================

  private evalExprTokens(tokens: Tok[], lineNum: number): GvbValue | 'wait_key' {
    if (tokens.length === 0) throw new GvbRuntimeError('SYNTAX ERROR', lineNum);
    let pos = 0;
    let needKey = false;

    const peek = (): Tok | undefined => tokens[pos];
    const next = (): Tok => tokens[pos++];

    const parseOr = (): GvbValue => {
      let left = parseAnd();
      while (!needKey && peek()?.kind === 'ident' && peek()?.value === 'OR') {
        next();
        const right = parseAnd();
        if (needKey) return 0;
        left = (this.asNum(left, lineNum) !== 0 || this.asNum(right, lineNum) !== 0) ? 1 : 0;
      }
      return left;
    };

    const parseAnd = (): GvbValue => {
      let left = parseNot();
      while (!needKey && peek()?.kind === 'ident' && peek()?.value === 'AND') {
        next();
        const right = parseNot();
        if (needKey) return 0;
        left = (this.asNum(left, lineNum) !== 0 && this.asNum(right, lineNum) !== 0) ? 1 : 0;
      }
      return left;
    };

    const parseNot = (): GvbValue => {
      if (peek()?.kind === 'ident' && peek()?.value === 'NOT') {
        next();
        const v = parseNot();
        if (needKey) return 0;
        return this.asNum(v, lineNum) === 0 ? 1 : 0;
      }
      return parseCompare();
    };

    const parseCompare = (): GvbValue => {
      let left = parseAddSub();
      while (
        !needKey &&
        peek()?.kind === 'op' &&
        ['=', '<>', '<', '>', '<=', '>='].includes(peek()!.value)
      ) {
        const op = next().value;
        const right = parseAddSub();
        if (needKey) return 0;
        if (typeof left !== typeof right) {
          throw new GvbRuntimeError('TYPE MISMATCH', lineNum);
        }
        let res = false;
        switch (op) {
          case '=': res = left === right; break;
          case '<>': res = left !== right; break;
          case '<': res = left < right; break;
          case '>': res = left > right; break;
          case '<=': res = left <= right; break;
          case '>=': res = left >= right; break;
        }
        left = res ? 1 : 0;
      }
      return left;
    };

    const parseAddSub = (): GvbValue => {
      let left = parseMulDiv();
      while (!needKey && peek()?.kind === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
        const op = next().value;
        const right = parseMulDiv();
        if (needKey) return 0;
        if (op === '+') {
          if (typeof left === 'string' && typeof right === 'string') {
            left = left + right;
          } else {
            left = this.asNum(left, lineNum) + this.asNum(right, lineNum);
          }
        } else {
          left = this.asNum(left, lineNum) - this.asNum(right, lineNum);
        }
      }
      return left;
    };

    const parseMulDiv = (): GvbValue => {
      let left = parseUnary();
      while (!needKey && peek()?.kind === 'op' && (peek()!.value === '*' || peek()!.value === '/')) {
        const op = next().value;
        const right = parseUnary();
        if (needKey) return 0;
        const l = this.asNum(left, lineNum);
        const r = this.asNum(right, lineNum);
        if (op === '/') {
          if (r === 0) throw new GvbRuntimeError('DIVISION BY ZERO', lineNum);
          left = l / r;
        } else {
          left = l * r;
        }
      }
      return left;
    };

    const parseUnary = (): GvbValue => {
      if (peek()?.kind === 'op' && peek()!.value === '-') {
        next();
        const v = parseUnary();
        if (needKey) return 0;
        return -this.asNum(v, lineNum);
      }
      if (peek()?.kind === 'op' && peek()!.value === '+') {
        next();
        return parseUnary();
      }
      return parsePower();
    };

    const parsePower = (): GvbValue => {
      let left = parseAtom();
      while (!needKey && peek()?.kind === 'op' && peek()!.value === '^') {
        next();
        const right = parseUnary();
        if (needKey) return 0;
        left = Math.pow(this.asNum(left, lineNum), this.asNum(right, lineNum));
      }
      return left;
    };

    const parseParenArgs = (): GvbValue[] => {
      if (peek()?.kind !== 'punct' || peek()!.value !== '(') {
        throw new GvbRuntimeError('SYNTAX ERROR', lineNum);
      }
      next(); // '('
      const args: GvbValue[] = [];
      if (peek()?.kind === 'punct' && peek()!.value === ')') {
        next();
        return args;
      }
      while (!needKey) {
        args.push(parseOr());
        if (needKey) return args;
        if (peek()?.kind === 'punct' && peek()!.value === ',') {
          next();
          continue;
        }
        if (peek()?.kind === 'punct' && peek()!.value === ')') {
          next();
          break;
        }
        throw new GvbRuntimeError('SYNTAX ERROR', lineNum);
      }
      return args;
    };

    const parseAtom = (): GvbValue => {
      const t = peek();
      if (!t) throw new GvbRuntimeError('SYNTAX ERROR', lineNum);

      if (t.kind === 'num') {
        next();
        return parseFloat(t.value);
      }
      if (t.kind === 'str') {
        next();
        return t.value;
      }
      if (t.kind === 'punct' && t.value === '(') {
        next();
        const v = parseOr();
        if (needKey) return 0;
        if (peek()?.kind !== 'punct' || peek()!.value !== ')') {
          throw new GvbRuntimeError('SYNTAX ERROR (缺少右括号)', lineNum);
        }
        next();
        return v;
      }
      if (t.kind === 'ident') {
        next();
        const name = t.value;

        // INKEY$（阻塞等待按键）
        if (name === 'INKEY$') {
          if (this.keyQueue.length === 0) {
            needKey = true;
            return '';
          }
          const code = this.keyQueue.shift()!;
          return String.fromCharCode(code);
        }

        // 自定义函数 FN name(arg)
        if (name === 'FN') {
          const fnNameTok = next();
          const fn = this.userFns.get(fnNameTok.value);
          if (!fn) throw new GvbRuntimeError(`UNDEF'D FUNCTION (${fnNameTok.value})`, lineNum);
          const args = parseParenArgs();
          if (needKey) return 0;
          const prevVal = this.vars.get(fn.param);
          this.setVar(fn.param, args[0] ?? 0, lineNum);
          try {
            const res = this.evalExprTokens(fn.bodyTokens, lineNum);
            if (res === 'wait_key') {
              needKey = true;
              return 0;
            }
            return res;
          } finally {
            if (prevVal === undefined) this.vars.delete(fn.param);
            else this.vars.set(fn.param, prevVal);
          }
        }

        // 内置函数或数组元素
        if (peek()?.kind === 'punct' && peek()!.value === '(') {
          const args = parseParenArgs();
          if (needKey) return 0;
          const builtin = this.callBuiltin(name, args, lineNum);
          if (builtin !== undefined) return builtin;
          return this.getArrayElem(
            name,
            args.map((a) => this.asNum(a, lineNum)),
            lineNum,
          );
        }

        return this.getVar(name);
      }

      throw new GvbRuntimeError(`SYNTAX ERROR (${t.value})`, lineNum);
    };

    const result = parseOr();
    if (needKey) return 'wait_key';
    return result;
  }

  private callBuiltin(name: string, args: GvbValue[], lineNum: number): GvbValue | undefined {
    const n0 = () => this.asNum(args[0], lineNum);
    const s0 = () => this.asStr(args[0], lineNum);

    switch (name) {
      case 'ABS': return Math.abs(n0());
      case 'SGN': { const v = n0(); return v > 0 ? 1 : v < 0 ? -1 : 0; }
      case 'INT': return Math.floor(n0());
      case 'SIN': return Math.sin(n0());
      case 'COS': return Math.cos(n0());
      case 'TAN': return Math.tan(n0());
      case 'ATN': return Math.atan(n0());
      case 'SQR': {
        const v = n0();
        if (v < 0) throw new GvbRuntimeError('ILLEGAL QUANTITY (SQR)', lineNum);
        return Math.sqrt(v);
      }
      case 'EXP': return Math.exp(n0());
      case 'LOG': {
        const v = n0();
        if (v <= 0) throw new GvbRuntimeError('ILLEGAL QUANTITY (LOG)', lineNum);
        return Math.log(v);
      }
      case 'RND': {
        const v = n0();
        if (v === 0) return this.lastRand;
        this.lastRand = Math.random();
        return this.lastRand;
      }
      case 'ASC': {
        const s = s0();
        if (s.length === 0) throw new GvbRuntimeError('ILLEGAL QUANTITY (ASC)', lineNum);
        return s.charCodeAt(0);
      }
      case 'LEN': return s0().length;
      case 'CHR$': return String.fromCharCode(Math.floor(n0()) & 0xff);
      case 'LEFT$': {
        const s = s0();
        const cnt = Math.max(0, Math.floor(this.asNum(args[1], lineNum)));
        return s.slice(0, cnt);
      }
      case 'RIGHT$': {
        const s = s0();
        const cnt = Math.max(0, Math.floor(this.asNum(args[1], lineNum)));
        return cnt === 0 ? '' : s.slice(-cnt);
      }
      case 'MID$': {
        const s = s0();
        const start = Math.max(1, Math.floor(this.asNum(args[1], lineNum))) - 1;
        const len = args.length >= 3 ? Math.max(0, Math.floor(this.asNum(args[2], lineNum))) : s.length;
        return s.slice(start, start + len);
      }
      case 'STR$': return this.formatValue(n0());
      case 'VAL': {
        const parsed = parseFloat(s0().trim());
        return Number.isNaN(parsed) ? 0 : parsed;
      }
      case 'POS': return this.screen.col + 1;
      case 'PEEK': {
        const addr = Math.floor(n0()) & 0xffff;
        return this.memory[addr];
      }
      case 'POINT':
      case 'CHECK': {
        const x = this.asNum(args[0], lineNum);
        const y = this.asNum(args[1], lineNum);
        return this.screen.getPixel(x, y);
      }
      case 'EOF': {
        const fnum = Math.floor(n0());
        const of = this.openFiles.get(fnum);
        if (!of) return 1;
        const content = this.virtualFiles.get(of.name) ?? '';
        return of.cursor >= content.length ? 1 : 0;
      }
      case 'LOF': {
        const fnum = Math.floor(n0());
        const of = this.openFiles.get(fnum);
        if (!of) return 0;
        return (this.virtualFiles.get(of.name) ?? '').length;
      }
      case 'MKI$': {
        const v = Math.trunc(n0()) & 0xffff;
        return String.fromCharCode(v & 0xff, (v >> 8) & 0xff);
      }
      case 'CVI$': {
        const s = s0();
        const lo = s.charCodeAt(0) || 0;
        const hi = s.charCodeAt(1) || 0;
        const u = (hi << 8) | lo;
        return u >= 32768 ? u - 65536 : u;
      }
      case 'MKS$': {
        const buf = new ArrayBuffer(4);
        new DataView(buf).setFloat32(0, n0(), true);
        const u8 = new Uint8Array(buf);
        return String.fromCharCode(u8[0], u8[1], u8[2], u8[3], 0);
      }
      case 'CVS$': {
        const s = s0();
        const buf = new ArrayBuffer(4);
        const u8 = new Uint8Array(buf);
        for (let i = 0; i < 4; i++) u8[i] = s.charCodeAt(i) || 0;
        return new DataView(buf).getFloat32(0, true);
      }
      default:
        return undefined;
    }
  }
}
