import { KEYWORD_TO_TOKEN } from './tokens';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface GvbDiagnostic {
  line: number; // 1-based editor line
  severity: DiagnosticSeverity;
  code: string;
  message: string;
}

/**
 * 参考 fancyblock/GVBASIC (Tokenizer.cs, Doc/grammar.txt, GV-BASIC帮助.md)
 * 对 GVBASIC 源码执行静态语法与真机兼容性检查
 */
export function analyzeSource(source: string): GvbDiagnostic[] {
  const diagnostics: GvbDiagnostic[] = [];
  const lines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  const definedLineNums = new Map<number, number>(); // basicLineNum -> editorLine
  const jumpTargets: { editorLine: number; target: number; keyword: string }[] = [];

  let prevLineNum = -1;
  let forDepth = 0;
  let whileDepth = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const editorLine = idx + 1;
    const raw = lines[idx];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // 1. 行号检查
    const lineNumMatch = trimmed.match(/^(\d+)(?:\s+(.*)|$)/);
    if (!lineNumMatch) {
      diagnostics.push({
        line: editorLine,
        severity: 'error',
        code: 'MISSING_LINE_NUM',
        message: '缺少行号：文曲星 GVBASIC 每行必须以 0~9999 的数字行号开头',
      });
      continue;
    }

    const basicLineNum = parseInt(lineNumMatch[1], 10);
    if (basicLineNum < 0 || basicLineNum > 9999) {
      diagnostics.push({
        line: editorLine,
        severity: 'error',
        code: 'LINE_NUM_RANGE',
        message: `行号 ${basicLineNum} 超出文曲星允许范围 (0~9999)`,
      });
    } else {
      if (definedLineNums.has(basicLineNum)) {
        diagnostics.push({
          line: editorLine,
          severity: 'error',
          code: 'DUPLICATE_LINE_NUM',
          message: `行号 ${basicLineNum} 重复定义（首次出现在第 ${definedLineNums.get(basicLineNum)} 行）`,
        });
      } else {
        definedLineNums.set(basicLineNum, editorLine);
      }

      if (prevLineNum >= 0 && basicLineNum < prevLineNum) {
        diagnostics.push({
          line: editorLine,
          severity: 'warning',
          code: 'UNSORTED_LINE_NUM',
          message: `行号 ${basicLineNum} 小于上一行行号 ${prevLineNum}，真机加载时建议按升序排列`,
        });
      }
      prevLineNum = basicLineNum;
    }

    const body = lineNumMatch[2] ?? '';
    if (!body) continue;

    // 2. 扫描本行：引号闭合、括号匹配、REM 忽略、小写变量名告警、跳转目标、循环配对
    let inString = false;
    let parenBalance = 0;
    let i = 0;
    let prevWord = '';
    let hasLowerVarWarned = false;

    while (i < body.length) {
      const ch = body[i];
      if (ch === '"') {
        inString = !inString;
        i++;
        continue;
      }
      if (inString) {
        i++;
        continue;
      }

      if (ch === '(') {
        parenBalance++;
        i++;
        continue;
      }
      if (ch === ')') {
        parenBalance--;
        if (parenBalance < 0) {
          diagnostics.push({
            line: editorLine,
            severity: 'error',
            code: 'SYNTAX_PAREN',
            message: 'SYNTAX ERROR：多余的右括号 ")"',
          });
          parenBalance = 0;
        }
        i++;
        continue;
      }

      if (/[A-Za-z]/.test(ch)) {
        const start = i;
        while (i < body.length && /[A-Za-z0-9]/.test(body[i])) i++;
        if (i < body.length && (body[i] === '$' || body[i] === '%')) i++;
        const word = body.slice(start, i);
        const upper = word.toUpperCase();

        // 若是 REM 注释，忽略该行后续内容
        if (upper === 'REM') {
          break;
        }

        // 检查真机小写变量名规则 (Doc/grammar.txt #3)
        if (!KEYWORD_TO_TOKEN.has(upper) && /[a-z]/.test(word) && !hasLowerVarWarned) {
          // 排除紧跟在关键字后面的粘连写法（如 FORI），检查前缀关键字
          const alphaOnly = word.match(/^[A-Za-z]+\$?/)?.[0] ?? '';
          if (!KEYWORD_TO_TOKEN.has(alphaOnly.toUpperCase())) {
            diagnostics.push({
              line: editorLine,
              severity: 'warning',
              code: 'LOWERCASE_IDENT',
              message: `变量名「${word}」包含小写字母：文曲星真机中会报 SYNTAX ERROR，建议改为大写`,
            });
            hasLowerVarWarned = true;
          }
        }

        if (upper === 'FOR') forDepth++;
        else if (upper === 'NEXT') {
          forDepth--;
          if (forDepth < 0) {
            diagnostics.push({
              line: editorLine,
              severity: 'warning',
              code: 'NEXT_WITHOUT_FOR',
              message: 'NEXT WITHOUT FOR：未找到匹配的 FOR 语句',
            });
            forDepth = 0;
          }
        } else if (upper === 'WHILE') whileDepth++;
        else if (upper === 'WEND') {
          whileDepth--;
          if (whileDepth < 0) {
            diagnostics.push({
              line: editorLine,
              severity: 'error',
              code: 'WEND_WITHOUT_WHILE',
              message: 'WEND WITHOUT WHILE：未找到匹配的 WHILE 语句',
            });
            whileDepth = 0;
          }
        }

        prevWord = upper;
        continue;
      }

      // 捕获 GOTO / GOSUB / THEN 后的跳转行号
      if (/[0-9]/.test(ch) && (prevWord === 'GOTO' || prevWord === 'GOSUB' || prevWord === 'THEN')) {
        const start = i;
        while (i < body.length && /[0-9]/.test(body[i])) i++;
        const target = parseInt(body.slice(start, i), 10);
        jumpTargets.push({ editorLine, target, keyword: prevWord });
        prevWord = '';
        continue;
      }

      if (ch !== ' ' && ch !== '\t') {
        prevWord = '';
      }
      i++;
    }

    if (inString) {
      diagnostics.push({
        line: editorLine,
        severity: 'warning',
        code: 'UNCLOSED_STRING',
        message: '字符串双引号未闭合（文曲星部分行尾可省略闭合引号，但建议补全）',
      });
    }
    if (parenBalance > 0) {
      diagnostics.push({
        line: editorLine,
        severity: 'error',
        code: 'SYNTAX_PAREN',
        message: `SYNTAX ERROR：缺少 ${parenBalance} 个右括号 ")"`,
      });
    }
  }

  // 3. 检查跳转目标行号是否存在 (UNDEF'D STATEMENT)
  for (const jump of jumpTargets) {
    if (!definedLineNums.has(jump.target)) {
      diagnostics.push({
        line: jump.editorLine,
        severity: 'warning',
        code: 'UNDEF_STATEMENT',
        message: `UNDEF'D STATEMENT：${jump.keyword} 指向的行号 ${jump.target} 未定义`,
      });
    }
  }

  return diagnostics;
}
