import './styles.css';
import { EditorState } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { bracketMatching } from '@codemirror/language';
import { lintGutter } from '@codemirror/lint';

import { BYTE_TO_TOKEN, CATEGORY_LABELS, TOKEN_TABLE } from './core/tokens';
import {
  BasCodecError,
  compileBas,
  decompileBas,
  isBinaryBas,
  uppercaseKeywords,
  type ByteKind,
} from './core/basCodec';
import { decodeTextAuto, encodeText } from './core/encoding';
import { analyzeSource } from './core/syntaxCheck';
import {
  gvbasicHighlighting,
  gvbasicLanguage,
  gvbasicLinter,
} from './editor/gvbasicLang';
import { SAMPLE_PROGRAMS } from './samples';
import { GvbasicSimulator } from './sim/interpreter';
import { loadBitmapFont } from './sim/bitmapFont';

// 应用状态
let currentFilename = SAMPLE_PROGRAMS[0].filename;
let currentBaseAddr = SAMPLE_PROGRAMS[0].baseAddr;
let lastBinaryBytes: Uint8Array | null = null;
let diagTimer: number | null = null;

// 模拟器状态
const simulator = new GvbasicSimulator();
let simRafId: number | null = null;
let lcdTheme: 'wqx-green' | 'classic-gray' = 'wqx-green';

// DOM 引用
const editorContainer = document.getElementById('editor-container')!;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const sampleSelect = document.getElementById('sample-select') as HTMLSelectElement;
const txtEncodingSelect = document.getElementById('txt-encoding') as HTMLSelectElement;
const baseAddrSelect = document.getElementById('base-addr-select') as HTMLSelectElement;
const btnRun = document.getElementById('btn-run') as HTMLButtonElement;
const btnStop = document.getElementById('btn-stop') as HTMLButtonElement;
const btnCompile = document.getElementById('btn-compile') as HTMLButtonElement;
const btnDownloadBas = document.getElementById('btn-download-bas') as HTMLButtonElement;
const btnDecompile = document.getElementById('btn-decompile') as HTMLButtonElement;
const btnDownloadTxt = document.getElementById('btn-download-txt') as HTMLButtonElement;
const btnFormat = document.getElementById('btn-format') as HTMLButtonElement;

const currentFilenameEl = document.getElementById('current-filename')!;
const fileModeBadgeEl = document.getElementById('file-mode-badge')!;
const hexStatsEl = document.getElementById('hex-stats')!;
const hexViewEl = document.getElementById('hex-view')!;
const diagnosticsListEl = document.getElementById('diagnostics-list')!;
const diagBadgeEl = document.getElementById('diag-badge')!;
const tokenSearchInput = document.getElementById('token-search') as HTMLInputElement;
const tokenTableWrapEl = document.getElementById('token-table-wrap')!;
const statusMessageEl = document.getElementById('status-message')!;
const statusLeftEl = statusMessageEl.parentElement!;
const statLinesEl = document.getElementById('stat-lines')!;
const statSrcBytesEl = document.getElementById('stat-src-bytes')!;
const statBinBytesEl = document.getElementById('stat-bin-bytes')!;
const statBaseAddrEl = document.getElementById('stat-base-addr')!;
const dropZone = document.getElementById('drop-zone')!;
const dropOverlay = document.getElementById('drop-overlay')!;

// 模拟器 DOM
const simDotEl = document.getElementById('sim-dot')!;
const simStatePillEl = document.getElementById('sim-state-pill')!;
const simLineInfoEl = document.getElementById('sim-line-info')!;
const simModeTagEl = document.getElementById('sim-mode-tag')!;
const lcdBezelEl = document.getElementById('lcd-bezel')!;
const lcdCanvas = document.getElementById('lcd-canvas') as HTMLCanvasElement;
const lcdThemeSelect = document.getElementById('lcd-theme-select') as HTMLSelectElement;
const btnSimMute = document.getElementById('btn-sim-mute') as HTMLButtonElement;
const btnSimReset = document.getElementById('btn-sim-reset') as HTMLButtonElement;
const simInputForm = document.getElementById('sim-input-form') as HTMLFormElement;
const simInputPromptEl = document.getElementById('sim-input-prompt')!;
const simInputField = document.getElementById('sim-input-field') as HTMLInputElement;
const simConsoleEl = document.getElementById('sim-console')!;

function setStatus(message: string, kind: 'normal' | 'success' | 'error' = 'normal'): void {
  statusMessageEl.textContent = message;
  statusLeftEl.classList.remove('is-success', 'is-error');
  if (kind === 'success') statusLeftEl.classList.add('is-success');
  if (kind === 'error') statusLeftEl.classList.add('is-error');
}

function setModeBadge(label: string, isBinary: boolean): void {
  fileModeBadgeEl.textContent = label;
  fileModeBadgeEl.className = isBinary ? 'pill pill-bin' : 'pill pill-info';
}

function switchTab(target: 'sim' | 'hex' | 'diagnostics' | 'tokens'): void {
  document.querySelectorAll('.tab').forEach((b) => {
    const el = b as HTMLButtonElement;
    el.classList.toggle('active', el.dataset.tab === target);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${target}`);
  });
}

function syncBaseAddrSelect(addr: number): void {
  currentBaseAddr = addr;
  const hex = `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`;
  let matched = false;
  for (const opt of Array.from(baseAddrSelect.options)) {
    if (parseInt(opt.value, 16) === addr) {
      baseAddrSelect.value = opt.value;
      matched = true;
      break;
    }
  }
  if (!matched) {
    const customOpt = document.createElement('option');
    customOpt.value = hex;
    customOpt.textContent = `基址 ${hex} (原文件检测)`;
    baseAddrSelect.appendChild(customOpt);
    baseAddrSelect.value = hex;
  }
  statBaseAddrEl.textContent = `基址 ${hex}`;
}

// 初始化 CodeMirror 6 编辑器
const editorView = new EditorView({
  state: EditorState.create({
    doc: SAMPLE_PROGRAMS[0].source,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      bracketMatching(),
      highlightSelectionMatches(),
      gvbasicLanguage,
      gvbasicHighlighting,
      lintGutter(),
      gvbasicLinter,
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          scheduleRefreshDiagnostics();
        }
      }),
    ],
  }),
  parent: editorContainer,
});

function setEditorContent(text: string): void {
  editorView.dispatch({
    changes: { from: 0, to: editorView.state.doc.length, insert: text },
  });
}

function getEditorContent(): string {
  return editorView.state.doc.toString();
}

function updateStats(): void {
  const src = getEditorContent();
  const lineCount = src.split('\n').filter((l) => l.trim().length > 0).length;
  const srcBytes = new TextEncoder().encode(src).length;
  statLinesEl.textContent = `${lineCount} 行`;
  statSrcBytesEl.textContent = `源码 ${srcBytes} B`;
  statBinBytesEl.textContent = `BAS ${lastBinaryBytes ? lastBinaryBytes.length : 0} B`;
}

// ==================== 模拟器控制与渲染 ====================

function renderSimUi(): void {
  simulator.screen.renderToCanvas(lcdCanvas, 3, lcdTheme);
  simModeTagEl.textContent = simulator.screen.screenMode.toUpperCase();

  simDotEl.className = 'sim-dot';
  switch (simulator.status) {
    case 'running':
      simDotEl.classList.add('running');
      simStatePillEl.textContent = '运行中';
      simStatePillEl.className = 'pill pill-bin';
      break;
    case 'waiting_key':
      simDotEl.classList.add('waiting');
      simStatePillEl.textContent = '等待按键 (INKEY$)';
      simStatePillEl.className = 'pill pill-info';
      break;
    case 'waiting_input':
      simDotEl.classList.add('waiting');
      simStatePillEl.textContent = '等待输入 (INPUT)';
      simStatePillEl.className = 'pill pill-info';
      break;
    case 'paused':
      simStatePillEl.textContent = '已停止';
      simStatePillEl.className = 'pill pill-info';
      break;
    case 'ended':
      simStatePillEl.textContent = '运行结束';
      simStatePillEl.className = 'pill pill-bin';
      break;
    case 'error':
      simDotEl.classList.add('error');
      simStatePillEl.textContent = '运行出错';
      simStatePillEl.className = 'pill pill-info';
      break;
    default:
      simStatePillEl.textContent = '空闲';
      simStatePillEl.className = 'pill pill-info';
  }

  simLineInfoEl.textContent =
    simulator.currentLineNum > 0
      ? `行 ${simulator.currentLineNum} · ${simulator.stepsExecuted} 步`
      : '160×80 LCD';

  const prompt = simulator.getInputPrompt();
  if (simulator.status === 'waiting_input' && prompt !== null) {
    simInputPromptEl.textContent = prompt;
    if (simInputForm.classList.contains('hidden')) {
      simInputForm.classList.remove('hidden');
      simInputField.value = '';
      simInputField.focus();
    }
  } else {
    simInputForm.classList.add('hidden');
  }

  const logLines = simulator.outputLog.slice(-100);
  if (simulator.status === 'error' && simulator.errorMessage) {
    simConsoleEl.textContent = [...logLines, `[ERROR] ${simulator.errorMessage}`].join('\n');
  } else {
    simConsoleEl.textContent = logLines.join('\n');
  }
  simConsoleEl.scrollTop = simConsoleEl.scrollHeight;
}

function stopSimLoop(): void {
  if (simRafId !== null) {
    cancelAnimationFrame(simRafId);
    simRafId = null;
  }
}

function scheduleSimTick(): void {
  stopSimLoop();
  const tick = () => {
    const st = simulator.step(250);
    renderSimUi();

    if (st === 'running') {
      simRafId = requestAnimationFrame(tick);
    } else {
      simRafId = null;
      if (st === 'ended') {
        setStatus(`程序运行完毕（共执行 ${simulator.stepsExecuted} 条语句）`, 'success');
      } else if (st === 'error') {
        setStatus(simulator.errorMessage, 'error');
      } else if (st === 'waiting_key') {
        setStatus('程序正在等待按键 (INKEY$) — 请点击 LCD 屏幕按键或使用下方虚拟键盘', 'normal');
      } else if (st === 'waiting_input') {
        setStatus('程序正在等待输入 (INPUT) — 请在模拟器下方输入框提交内容', 'normal');
      }
    }
  };
  simRafId = requestAnimationFrame(tick);
}

const fontReadyPromise = loadBitmapFont('./fonts.dat')
  .then((font) => {
    simulator.screen.setFont(font);
  })
  .catch((err) => {
    console.warn('点阵字库 fonts.dat 加载失败，将回退至系统字体渲染:', err);
  });

async function startSimulator(): Promise<void> {
  stopSimLoop();
  switchTab('sim');
  if (!simulator.screen.hasFont()) {
    setStatus('正在加载文曲星点阵字库 fonts.dat…', 'normal');
    await fontReadyPromise;
  }
  simulator.load(getEditorContent());
  renderSimUi();
  if (simulator.status === 'error') {
    setStatus(simulator.errorMessage, 'error');
    return;
  }
  setStatus('正在文曲星模拟器中运行…', 'normal');
  scheduleSimTick();
}

function stopSimulator(): void {
  stopSimLoop();
  simulator.stop();
  renderSimUi();
  setStatus('已停止模拟运行', 'normal');
}

function resetSimulator(): void {
  stopSimLoop();
  simulator.load('');
  simulator.status = 'idle';
  simulator.currentLineNum = 0;
  renderSimUi();
  setStatus('模拟器已重置', 'normal');
}

function sendWqxKey(code: number): void {
  simulator.pushKey(code);
  if (simulator.status === 'running' && simRafId === null) {
    scheduleSimTick();
  }
}

// 键盘映射（参考 arucil/wqxtools 与文曲星 NC1020/PC1000 键值）
lcdBezelEl.addEventListener('keydown', (e) => {
  if (
    simulator.status !== 'running' &&
    simulator.status !== 'waiting_key'
  ) {
    return;
  }
  let code: number | null = null;
  switch (e.key) {
    case 'ArrowUp': code = 20; break;
    case 'ArrowDown': code = 21; break;
    case 'ArrowRight': code = 22; break;
    case 'ArrowLeft': code = 23; break;
    case 'Enter': code = 13; break;
    case 'Escape': code = 27; break;
    case 'F1': code = 28; break;
    case 'F2': code = 29; break;
    case 'F3': code = 30; break;
    case 'F4': code = 31; break;
    default:
      if (e.key.length === 1) {
        code = e.key.charCodeAt(0) & 0x7f;
      }
  }
  if (code !== null) {
    e.preventDefault();
    sendWqxKey(code);
  }
});

// 虚拟按键绑定
document.querySelectorAll<HTMLButtonElement>('.kbtn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const code = parseInt(btn.dataset.key ?? '0', 10);
    if (code > 0) {
      sendWqxKey(code);
      lcdBezelEl.focus();
    }
  });
});

simInputForm.addEventListener('submit', (e) => {
  e.preventDefault();
  simulator.submitInput(simInputField.value);
  simInputField.value = '';
  renderSimUi();
  if (simulator.status === 'running') {
    scheduleSimTick();
  }
});

lcdThemeSelect.addEventListener('change', () => {
  lcdTheme = lcdThemeSelect.value as 'wqx-green' | 'classic-gray';
  renderSimUi();
});

btnSimMute.addEventListener('click', () => {
  const nextMuted = !simulator.audio.isMuted();
  simulator.audio.setMuted(nextMuted);
  btnSimMute.textContent = nextMuted ? '🔇' : '🔊';
});

btnSimReset.addEventListener('click', resetSimulator);
btnRun.addEventListener('click', () => void startSimulator());
btnStop.addEventListener('click', stopSimulator);

// F5 快捷运行
window.addEventListener('keydown', (e) => {
  if (e.key === 'F5') {
    e.preventDefault();
    void startSimulator();
  }
});

// ==================== 语法检查 / Hex / Token 表 ====================

function renderDiagnostics(): void {
  const src = getEditorContent();
  const issues = analyzeSource(src);

  const errCount = issues.filter((d) => d.severity === 'error').length;
  const warnCount = issues.filter((d) => d.severity === 'warning').length;

  diagBadgeEl.textContent = String(issues.length);
  diagBadgeEl.classList.remove('has-errors', 'has-warnings');
  if (errCount > 0) diagBadgeEl.classList.add('has-errors');
  else if (warnCount > 0) diagBadgeEl.classList.add('has-warnings');

  if (issues.length === 0) {
    diagnosticsListEl.innerHTML =
      '<div class="empty-state">未发现语法或真机兼容性问题。</div>';
    return;
  }

  diagnosticsListEl.innerHTML = '';
  for (const item of issues) {
    const row = document.createElement('div');
    row.className = `diag-item ${item.severity}`;
    row.innerHTML = `
      <span class="diag-line">L${item.line}</span>
      <span class="diag-msg">${escapeHtml(item.message)}</span>
    `;
    row.addEventListener('click', () => {
      const targetLine = Math.min(item.line, editorView.state.doc.lines);
      const lineInfo = editorView.state.doc.line(targetLine);
      editorView.dispatch({
        selection: { anchor: lineInfo.from },
        effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
      });
      editorView.focus();
    });
    diagnosticsListEl.appendChild(row);
  }
}

function scheduleRefreshDiagnostics(): void {
  updateStats();
  if (diagTimer !== null) window.clearTimeout(diagTimer);
  diagTimer = window.setTimeout(() => {
    renderDiagnostics();
    diagTimer = null;
  }, 180);
}

function describeByte(byte: number, kind: ByteKind, offset: number): string {
  const hex = `0x${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  const offHex = `0x${offset.toString(16).toUpperCase().padStart(4, '0')}`;
  switch (kind) {
    case 'header':
      return `${offHex}: ${hex} 文件头/结束标记`;
    case 'ptr':
      return `${offHex}: ${hex} 下一行内存地址指针`;
    case 'linenum':
      return `${offHex}: ${hex} 行号 (uint16 LE)`;
    case 'token': {
      const tok = BYTE_TO_TOKEN.get(byte);
      return `${offHex}: ${hex} 关键字 [${tok ? tok.keyword : 'UNKNOWN'}]`;
    }
    case 'gb':
      return byte === 0x1f
        ? `${offHex}: 0x1F 全角/中文字符转义前缀`
        : `${offHex}: ${hex} GB2312/WQX 双字节字符数据`;
    case 'eol':
      return `${offHex}: 0x00 行尾结束符`;
    default:
      return `${offHex}: ${hex} ASCII '${byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.'}'`;
  }
}

function renderHexView(bytes: Uint8Array, byteKinds: ByteKind[], baseAddr: number): void {
  const maxRenderBytes = 8192;
  const truncated = bytes.length > maxRenderBytes;
  const displayLen = truncated ? maxRenderBytes : bytes.length;

  hexStatsEl.textContent = `${bytes.length} 字节 · 基址 0x${baseAddr
    .toString(16)
    .toUpperCase()
    .padStart(4, '0')}${truncated ? ` (仅预览前 ${maxRenderBytes} B)` : ''}`;

  const frag = document.createDocumentFragment();
  const cols = 16;

  for (let rowStart = 0; rowStart < displayLen; rowStart += cols) {
    const row = document.createElement('div');
    row.className = 'hex-row';

    const offSpan = document.createElement('span');
    offSpan.className = 'hex-offset';
    offSpan.textContent = rowStart.toString(16).toUpperCase().padStart(4, '0');
    row.appendChild(offSpan);

    const bytesWrap = document.createElement('span');
    bytesWrap.className = 'hex-bytes';
    let asciiStr = '';

    for (let c = 0; c < cols; c++) {
      const idx = rowStart + c;
      if (idx >= displayLen) break;
      const b = bytes[idx];
      const kind = byteKinds[idx] ?? 'ascii';
      const cell = document.createElement('span');
      cell.className = `hb hb-${kind}`;
      cell.textContent = b.toString(16).toUpperCase().padStart(2, '0');
      cell.title = describeByte(b, kind, idx);
      bytesWrap.appendChild(cell);
      asciiStr += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
    }

    row.appendChild(bytesWrap);

    const asciiSpan = document.createElement('span');
    asciiSpan.className = 'hex-ascii';
    asciiSpan.textContent = asciiStr;
    row.appendChild(asciiSpan);

    frag.appendChild(row);
  }

  hexViewEl.innerHTML = '';
  hexViewEl.appendChild(frag);
}

function renderTokenTable(filter = ''): void {
  const q = filter.trim().toLowerCase();
  const filtered = TOKEN_TABLE.filter((t) => {
    if (!q) return true;
    const hex = t.byte.toString(16).toLowerCase();
    const cat = CATEGORY_LABELS[t.category].toLowerCase();
    return (
      t.keyword.toLowerCase().includes(q) ||
      hex.includes(q) ||
      `0x${hex}`.includes(q) ||
      t.description.toLowerCase().includes(q) ||
      cat.includes(q)
    );
  });

  const rows = filtered
    .map(
      (t) => `
      <tr>
        <td class="tok-hex">0x${t.byte.toString(16).toUpperCase().padStart(2, '0')}</td>
        <td class="tok-kw">${escapeHtml(t.keyword)}</td>
        <td class="tok-cat">${CATEGORY_LABELS[t.category]}</td>
        <td>${escapeHtml(t.description)}</td>
      </tr>`,
    )
    .join('');

  tokenTableWrapEl.innerHTML = `
    <table class="token-table">
      <thead>
        <tr>
          <th>字节码</th>
          <th>关键字</th>
          <th>分类</th>
          <th>说明</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function triggerDownload(bytes: Uint8Array, filename: string, mime: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function replaceExt(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.');
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  return `${stem}${ext}`;
}

// 核心操作：编译
function handleCompile(downloadAfter = false, focusHex = false): boolean {
  try {
    const res = compileBas(getEditorContent(), { baseAddr: currentBaseAddr });
    lastBinaryBytes = res.bytes;
    renderHexView(res.bytes, res.byteKinds, res.baseAddr);
    updateStats();
    if (focusHex) switchTab('hex');
    setStatus(
      `编译成功：${res.lineCount} 行 → ${res.bytes.length} 字节 (基址 0x${res.baseAddr
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')})`,
      'success',
    );
    if (downloadAfter) {
      triggerDownload(res.bytes, replaceExt(currentFilename, '.BAS'), 'application/octet-stream');
    }
    return true;
  } catch (err) {
    const msg = err instanceof BasCodecError ? err.message : String(err);
    setStatus(`编译失败：${msg}`, 'error');
    if (err instanceof BasCodecError && err.line) {
      const target = Math.min(err.line, editorView.state.doc.lines);
      const info = editorView.state.doc.line(target);
      editorView.dispatch({
        selection: { anchor: info.from },
        effects: EditorView.scrollIntoView(info.from, { y: 'center' }),
      });
    }
    return false;
  }
}

// 核心操作：反编译
function handleDecompile(): void {
  if (!lastBinaryBytes) {
    setStatus('当前没有可反编译的二进制 .BAS 数据，请先打开 .BAS 文件或执行编译', 'error');
    return;
  }
  try {
    const res = decompileBas(lastBinaryBytes);
    setEditorContent(res.source);
    syncBaseAddrSelect(res.baseAddr);
    renderHexView(res.rawBytes, res.byteKinds, res.baseAddr);
    setModeBadge('已反编译 (.BAS)', true);
    renderDiagnostics();
    updateStats();
    setStatus(
      `反编译成功：${res.lineCount} 行，检测到基址 0x${res.baseAddr
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}`,
      'success',
    );
  } catch (err) {
    const msg = err instanceof BasCodecError ? err.message : String(err);
    setStatus(`反编译失败：${msg}`, 'error');
  }
}

// 核心操作：导入文件
async function loadFile(file: File): Promise<void> {
  stopSimulator();
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  currentFilename = file.name;
  currentFilenameEl.textContent = file.name;

  if (isBinaryBas(bytes)) {
    try {
      const res = decompileBas(bytes);
      lastBinaryBytes = bytes;
      setEditorContent(res.source);
      syncBaseAddrSelect(res.baseAddr);
      renderHexView(bytes, res.byteKinds, res.baseAddr);
      setModeBadge('二进制 .BAS', true);
      renderDiagnostics();
      updateStats();
      setStatus(
        `已加载并反编译二进制 BAS「${file.name}」：${res.lineCount} 行 (${bytes.length} B)`,
        'success',
      );
      return;
    } catch (err) {
      const msg = err instanceof BasCodecError ? err.message : String(err);
      setStatus(`解析二进制 BAS 失败：${msg}`, 'error');
      return;
    }
  }

  const { text, encoding } = decodeTextAuto(bytes);
  setEditorContent(text.replace(/\r\n/g, '\n'));
  setModeBadge(`文本源码 (${encoding.toUpperCase()})`, false);
  renderDiagnostics();
  handleCompile(false, false);
  setStatus(
    `已加载文本源码「${file.name}」(自动识别编码: ${encoding.toUpperCase()})`,
    'success',
  );
}

// 绑定事件
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) {
    void loadFile(file);
    fileInput.value = '';
  }
});

for (const sample of SAMPLE_PROGRAMS) {
  const opt = document.createElement('option');
  opt.value = sample.id;
  opt.textContent = sample.name;
  sampleSelect.appendChild(opt);
}

sampleSelect.addEventListener('change', () => {
  const sample = SAMPLE_PROGRAMS.find((s) => s.id === sampleSelect.value);
  if (!sample) return;
  stopSimulator();
  currentFilename = sample.filename;
  currentFilenameEl.textContent = sample.filename;
  syncBaseAddrSelect(sample.baseAddr);
  setEditorContent(sample.source);
  setModeBadge('内置示例', false);
  renderDiagnostics();
  handleCompile(false, false);
  sampleSelect.value = '';
});

btnCompile.addEventListener('click', () => handleCompile(false, true));
btnDownloadBas.addEventListener('click', () => handleCompile(true, false));
btnDecompile.addEventListener('click', () => handleDecompile());

btnDownloadTxt.addEventListener('click', () => {
  const enc = txtEncodingSelect.value as 'utf-8' | 'gbk';
  const { bytes, unmappedChars } = encodeText(getEditorContent(), enc);
  triggerDownload(bytes, replaceExt(currentFilename, '.txt'), 'text/plain;charset=' + enc);
  if (unmappedChars.length > 0) {
    setStatus(
      `已导出 ${enc.toUpperCase()} 源码，注意有 ${unmappedChars.length} 个字符无法映射到 GBK 已替换为 '?'`,
      'error',
    );
  } else {
    setStatus(`已导出 ${enc.toUpperCase()} 源码文件 (${bytes.length} B)`, 'success');
  }
});

baseAddrSelect.addEventListener('change', () => {
  const val = parseInt(baseAddrSelect.value, 16);
  if (!Number.isNaN(val)) {
    currentBaseAddr = val;
    statBaseAddrEl.textContent = `基址 0x${val.toString(16).toUpperCase().padStart(4, '0')}`;
    handleCompile(false, false);
  }
});

btnFormat.addEventListener('click', () => {
  const formatted = uppercaseKeywords(getEditorContent());
  setEditorContent(formatted);
  renderDiagnostics();
  setStatus('已将 GVBASIC 关键字统一规范为大写', 'success');
});

document.querySelectorAll<HTMLButtonElement>('.tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    const target = tabBtn.dataset.tab as 'sim' | 'hex' | 'diagnostics' | 'tokens';
    switchTab(target);
  });
});

tokenSearchInput.addEventListener('input', () => {
  renderTokenTable(tokenSearchInput.value);
});

// 拖拽上传支持
let dragDepth = 0;
dropZone.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.add('visible');
});
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
});
dropZone.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.remove('visible');
});
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove('visible');
  const file = e.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
});

// 初始化界面
currentFilenameEl.textContent = currentFilename;
syncBaseAddrSelect(currentBaseAddr);
renderTokenTable();
renderDiagnostics();
handleCompile(false, false);
renderSimUi();
setStatus('就绪 — 点击「▶ 运行」或按 F5 在文曲星 LCD 模拟器中运行程序', 'normal');
