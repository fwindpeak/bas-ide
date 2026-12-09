# BAS IDE — 文曲星 GVBASIC 在线编辑器、编解码器与模拟器

纯前端文曲星 GVBASIC 集成工具，基于 **Vite + TypeScript + CodeMirror 6** 构建，零后端依赖，支持直接部署至 GitHub Pages。

## 核心功能

### 1. `.BAS` ⇄ 源码双向转换（编译 / 反编译）
- **二进制 `.BAS` 反编译**：自动识别文曲星二进制 `.BAS` 文件与机型内存基址（`0x7000` NC1020/NC3000、`0x19C0` CC800/PC1000、`0x0100` 等），完整还原 110 项字节码（`0x80`–`0xED`）。
- **源码编译为 `.BAS`**：支持将编辑后的源码编译为标准文曲星二进制 `.BAS` 文件并一键下载。
- **中文与特殊符号无损编码**：内置纯前端 GB2312/GBK 双向编解码器（零外部编码库依赖），自动处理文曲星 `0x1F + GB2312` 双字节转义；对文曲星专有图形/符号字节采用 `\{XXXX}` 无损转义，保证往返编解码不丢数据。
- **自动编码识别与拖拽导入**：直接拖入 `.BAS`（二进制或文本）或 `.TXT`（自动识别 UTF-8 / GB2312 / GBK）。

### 2. GVBASIC 代码编辑器与调试辅助
- **语法高亮**：基于 CodeMirror 6 定制 GVBASIC 词法高亮（行号、流程控制、图形/音频命令、内置函数、运算符、字符串、整型 `%` / 字符串 `$` 变量、文件句柄 `#1`、`REM` 注释）。
- **实时静态检查**：行号范围（`0`–`9999`）与重复检查、括号匹配、引号闭合、`FOR/NEXT` 与 `WHILE/WEND` 配对、`GOTO/GOSUB` 目标行号检查、文曲星真机小写变量名告警。
- **彩色二进制 Hex 视图**：按文件头/行指针/行号/Token/中文 `0x1F` 着色，悬停显示每个字节对应的语义与关键字名称。
- **内置 Token 速查表**：支持按关键字、十六进制码或功能分类实时检索全部 110 项 GVBASIC 字节码。

### 3. 文曲星 GVBASIC 模拟器（模拟运行）
参考 [arucil/wqxtools](https://github.com/arucil/wqxtools) 的设备与虚拟机架构实现纯 TypeScript 解释器：
- **160×80 单色点阵 LCD 屏幕**：内置原生文曲星 `fonts.dat` 点阵字库（8×16 ASCII + 16×16 GB2312 汉字），支持 5 行 × 20 列中英文清晰点阵混排、`TEXT`/`GRAPH` 模式、`NORMAL`/`INVERSE` 反显、`CLS`、`LOCATE`、自动滚屏，以及 `DRAW`、`LINE`、`BOX`、`CIRCLE`、`ELLIPSE`、`POINT` 全部绘图原语；提供「文曲星绿屏 / 经典灰屏」切换。
- **键盘与输入交互**：支持阻塞式 `INKEY$`、非阻塞 `PEEK(199)` 键盘缓冲区及 `INPUT` 交互输入栏；点击 LCD 屏幕即可直接用电脑键盘操作，也可使用下方文曲星虚拟按键。
- **Web Audio 音频合成**：支持 `BEEP` 与 `PLAY` MML 乐谱演奏（音名 `C–B`、升降号 `#/+/-`、八度 `O`/`>`/`<`、时值 `L`、速度 `T`、休止符 `P`/`R`、附点 `.`）。
- **完整语言与虚拟文件系统**：支持 `FOR/NEXT`、`WHILE/WEND`、`IF/THEN/ELSE`、`GOTO/GOSUB/RETURN/POP`、`ON...GOTO/GOSUB`、`DATA/READ/RESTORE`、`DIM` 多维数组、`DEF FN` 自定义函数、`SWAP`、`PEEK/POKE`（64KB 虚拟内存）、全部数学/字符函数以及内存虚拟文件 I/O（`OPEN`/`CLOSE`/`WRITE`/`INPUT #`/`FIELD`/`LSET`/`RSET`/`GET`/`PUT`/`EOF`/`LOF`）。

### 模拟器按键映射

| 电脑键盘 | 虚拟按键 | 文曲星键值 (ASCII) |
| --- | --- | --- |
| `↑` / `↓` / `→` / `←` | 方向键 | `20` / `21` / `22` / `23` |
| `Enter` | 输入↵ | `13` |
| `Esc` | ESC | `27` |
| `F1` – `F4` | F1 – F4 | `28` – `31` |
| 字母 / 数字 / 空格 | 空格 / 直接按键 | 对应 ASCII 码 |
| `F5` | 顶部「▶ 运行」 | 启动模拟运行 |

## 本地开发与构建

```bash
# 安装依赖
npm install

# 启动开发服务器
npm run dev

# 运行单元测试（编解码 + 模拟器）
npm test

# 构建生产包（输出至 dist/）
npm run build

# 本地预览生产构建
npm run preview
```

## GitHub Pages 自动部署

仓库已包含 `.github/workflows/deploy-pages.yml` 工作流：

1. 将代码推送到 `main` 分支。
2. 在 GitHub 仓库页面打开 **Settings → Pages**。
3. 将 **Build and deployment → Source** 设置为 **GitHub Actions**。
4. 每次推送到 `main` 分支（或手动触发工作流）时，Actions 会自动执行单元测试、构建 Vite 静态产物并部署到 GitHub Pages。

## 项目结构

```text
├── .github/workflows/
│   └── deploy-pages.yml      # GitHub Pages 自动测试与部署
├── index.html                # 页面入口
├── vite.config.ts            # Vite 配置 (base: './')
├── src/
│   ├── main.ts               # UI 控制器与模拟器调度循环
│   ├── styles.css            # 界面与文曲星 LCD 样式
│   ├── samples.ts            # 内置经典 GVBASIC 示例程序
│   ├── core/
│   │   ├── tokens.ts         # 110 项文曲星字节码表 (0x80–0xED)
│   │   ├── encoding.ts       # 纯前端 GB2312/GBK 与 \{XXXX} 编解码
│   │   ├── basCodec.ts       # 二进制 .BAS 编译与反编译引擎
│   │   ├── syntaxCheck.ts    # 静态语法与真机兼容性检查
│   │   └── basCodec.test.ts  # 编解码单元测试
│   ├── editor/
│   │   └── gvbasicLang.ts    # CodeMirror 6 语法高亮与 Linter
├── public/
│   └── fonts.dat             # 文曲星原生 8×16 / 16×16 点阵字库
│   └── sim/
│       ├── bitmapFont.ts     # fonts.dat 点阵字库解析器
│       ├── screen.ts         # 160×80 单色点阵 LCD 与绘图原语
│       ├── audio.ts          # Web Audio BEEP / PLAY 合成器
│       ├── interpreter.ts    # GVBASIC 协同步进解释器
│       └── interpreter.test.ts # 模拟器单元测试
```

## 参考项目

- [fancyblock/GVBASIC](https://github.com/fancyblock/GVBASIC) — GVBASIC 词法/语法文档与 `.bas` 测试样本
- [arucil/wqxtools](https://github.com/arucil/wqxtools) — 文曲星 GVBASIC 二进制规范、机型参数与模拟器设计参考
