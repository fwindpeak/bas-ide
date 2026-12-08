import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { linter, type Diagnostic } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import { KEYWORD_TO_TOKEN, type TokenCategory } from '../core/tokens';
import { analyzeSource } from '../core/syntaxCheck';

interface GvbState {
  sol: boolean;
  inRem: boolean;
}

function categoryToTag(cat: TokenCategory): string {
  switch (cat) {
    case 'flow':
      return 'controlKeyword';
    case 'graphics':
    case 'audio':
    case 'io':
    case 'file':
      return 'keyword';
    case 'math':
    case 'string':
      return 'standard(function(variableName))';
    case 'operator':
      return 'operatorKeyword';
    case 'data':
      return 'definitionKeyword';
    case 'system':
      return 'meta';
    default:
      return 'keyword';
  }
}

export const gvbasicLanguage = StreamLanguage.define<GvbState>({
  name: 'gvbasic',
  startState: () => ({ sol: true, inRem: false }),
  token(stream, state) {
    if (stream.sol()) {
      state.sol = true;
      state.inRem = false;
    }

    if (state.inRem) {
      stream.skipToEnd();
      return 'comment';
    }

    if (stream.eatSpace()) {
      return null;
    }

    // 行首行号
    if (state.sol) {
      state.sol = false;
      if (stream.match(/^\d+/)) {
        return 'labelName';
      }
    }

    // 字符串字面量
    if (stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        if (stream.next() === '"') break;
      }
      return 'string';
    }

    // 文件句柄 #1, #2, #3
    if (stream.match(/^#\d+/)) {
      return 'special(variableName)';
    }

    // 数字常量（整数 / 浮点数 / 科学计数法）
    if (stream.match(/^(?:\d+\.\d*|\.\d+|\d+)(?:[Ee][+-]?\d+)?/)) {
      return 'number';
    }

    // 比较与算术运算符
    if (stream.match(/^(?:<>|<=|>=|[+\-*/^=<>])/)) {
      return 'operator';
    }

    // 分隔符
    if (stream.match(/^[:;,()]/)) {
      return 'punctuation';
    }

    // 关键字、内置函数与变量标识符
    if (stream.match(/^[A-Za-z][A-Za-z0-9]*[$%]?/)) {
      const word = stream.current();
      const upper = word.toUpperCase();

      if (upper === 'REM') {
        state.inRem = true;
        return 'comment';
      }

      const exact = KEYWORD_TO_TOKEN.get(upper);
      if (exact) {
        return categoryToTag(exact.category);
      }

      // 识别字符串变量 (A$) 与整型变量 (A%)
      if (word.endsWith('$')) return 'typeName';
      if (word.endsWith('%')) return 'atom';
      return 'variableName';
    }

    // 文曲星特殊符号转义 \{XXXX}
    if (stream.match(/^\\\{[0-9A-Fa-f]{4}\}/)) {
      return 'escape';
    }

    stream.next();
    return null;
  },
});

export const gvbasicHighlightStyle = HighlightStyle.define([
  { tag: t.labelName, color: '#7ee787', fontWeight: '700' }, // 行号（文曲星绿）
  { tag: t.controlKeyword, color: '#ff7b72', fontWeight: '600' }, // IF/THEN/FOR/GOTO/WHILE
  { tag: t.keyword, color: '#79c0ff', fontWeight: '600' }, // PRINT/GRAPH/LOCATE/BOX/OPEN
  { tag: t.definitionKeyword, color: '#d2a8ff', fontWeight: '600' }, // DIM/DATA/READ/LET/DEF
  { tag: t.operatorKeyword, color: '#ffa657', fontWeight: '600' }, // AND/OR/NOT
  { tag: t.standard(t.function(t.variableName)), color: '#56d4dd' }, // SIN/CHR$/LEFT$/VAL/ABS
  { tag: t.meta, color: '#f2cc60' }, // CLS/CLEAR/POKE/PEEK/CALL
  { tag: t.string, color: '#a5d6ff' }, // "..."
  { tag: t.number, color: '#79c0ff' }, // 123, 3.14
  { tag: t.operator, color: '#ffa657' }, // +, -, =, <>
  { tag: t.comment, color: '#8b949e', fontStyle: 'italic' }, // REM ...
  { tag: t.typeName, color: '#e3b341' }, // 字符串变量 A$
  { tag: t.atom, color: '#d2a8ff' }, // 整型变量 I%
  { tag: t.special(t.variableName), color: '#f778ba' }, // #1 文件号
  { tag: t.escape, color: '#ff9bce', fontWeight: '600' }, // \{FA49}
  { tag: t.punctuation, color: '#8b949e' },
  { tag: t.variableName, color: '#e6edf3' },
]);

export const gvbasicHighlighting = syntaxHighlighting(gvbasicHighlightStyle);

export const gvbasicLinter = linter((view) => {
  const doc = view.state.doc;
  const text = doc.toString();
  const issues = analyzeSource(text);
  const cmDiags: Diagnostic[] = [];

  for (const issue of issues) {
    if (issue.line < 1 || issue.line > doc.lines) continue;
    const lineInfo = doc.line(issue.line);
    cmDiags.push({
      from: lineInfo.from,
      to: lineInfo.to,
      severity: issue.severity,
      message: issue.message,
      source: 'GVBASIC',
    });
  }

  return cmDiags;
});
