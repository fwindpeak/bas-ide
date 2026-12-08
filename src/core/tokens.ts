export type TokenCategory =
  | 'flow'
  | 'io'
  | 'graphics'
  | 'audio'
  | 'file'
  | 'data'
  | 'math'
  | 'string'
  | 'operator'
  | 'system';

export interface TokenDef {
  byte: number;
  keyword: string;
  requiresSpace: boolean;
  category: TokenCategory;
  description: string;
}

/**
 * 完整的文曲星 GVBASIC 二进制关键字字节码表 (0x80 - 0xED)
 * 参考文曲星 GVBASIC 规范与 fancyblock/GVBASIC 文档
 */
export const TOKEN_TABLE: readonly TokenDef[] = [
  { byte: 0x80, keyword: 'END', requiresSpace: false, category: 'flow', description: '结束程序运行' },
  { byte: 0x81, keyword: 'FOR', requiresSpace: false, category: 'flow', description: 'FOR 循环开始' },
  { byte: 0x82, keyword: 'NEXT', requiresSpace: false, category: 'flow', description: 'FOR 循环结束递增' },
  { byte: 0x83, keyword: 'DATA', requiresSpace: true, category: 'data', description: '定义数据区常量' },
  { byte: 0x84, keyword: 'INPUT', requiresSpace: true, category: 'io', description: '从键盘或文件读取输入' },
  { byte: 0x85, keyword: 'DEL', requiresSpace: true, category: 'system', description: '删除指定行号范围的程序行' },
  { byte: 0x86, keyword: 'DIM', requiresSpace: false, category: 'data', description: '声明数组维数与大小' },
  { byte: 0x87, keyword: 'READ', requiresSpace: false, category: 'data', description: '从 DATA 数据区读取数据' },
  { byte: 0x88, keyword: 'SWAP', requiresSpace: true, category: 'data', description: '交换两个变量的值' },
  { byte: 0x89, keyword: 'TRACE', requiresSpace: false, category: 'system', description: '开启行号跟踪调试' },
  { byte: 0x8a, keyword: 'NOTRACE', requiresSpace: false, category: 'system', description: '关闭行号跟踪调试' },
  { byte: 0x8b, keyword: 'POP', requiresSpace: false, category: 'flow', description: '弹出 GOSUB 返回地址栈' },
  { byte: 0x8c, keyword: 'LET', requiresSpace: false, category: 'data', description: '变量赋值（可省略）' },
  { byte: 0x8d, keyword: 'GOTO', requiresSpace: false, category: 'flow', description: '无条件跳转到指定行号' },
  { byte: 0x8e, keyword: 'RUN', requiresSpace: false, category: 'system', description: '运行程序' },
  { byte: 0x8f, keyword: 'IF', requiresSpace: true, category: 'flow', description: '条件分支判断' },
  { byte: 0x90, keyword: 'RESTORE', requiresSpace: false, category: 'data', description: '重置 DATA 数据区指针' },
  { byte: 0x91, keyword: 'GOSUB', requiresSpace: false, category: 'flow', description: '调用子程序' },
  { byte: 0x92, keyword: 'RETURN', requiresSpace: false, category: 'flow', description: '从子程序返回' },
  { byte: 0x93, keyword: 'REM', requiresSpace: true, category: 'system', description: '程序注释' },
  { byte: 0x94, keyword: 'STOP', requiresSpace: false, category: 'flow', description: '暂停程序执行' },
  { byte: 0x95, keyword: 'ON', requiresSpace: true, category: 'flow', description: '多分支跳转 ON expr GOTO/GOSUB' },
  { byte: 0x96, keyword: 'DEF', requiresSpace: false, category: 'data', description: '定义自定义函数 DEF FN' },
  { byte: 0x97, keyword: 'POKE', requiresSpace: true, category: 'system', description: '向指定内存地址写入字节' },
  { byte: 0x98, keyword: 'PRINT', requiresSpace: true, category: 'io', description: '输出文本或表达式到屏幕' },
  { byte: 0x99, keyword: 'CONT', requiresSpace: false, category: 'system', description: '继续执行暂停的程序' },
  { byte: 0x9a, keyword: 'LIST', requiresSpace: false, category: 'system', description: '列出程序源码' },
  { byte: 0x9b, keyword: 'CLEAR', requiresSpace: false, category: 'system', description: '清除所有变量并重置内存' },
  { byte: 0x9c, keyword: 'NEW', requiresSpace: false, category: 'system', description: '清空当前程序' },
  { byte: 0x9d, keyword: 'TEXT', requiresSpace: false, category: 'graphics', description: '切换到文本显示模式' },
  { byte: 0x9e, keyword: 'GRAPH', requiresSpace: false, category: 'graphics', description: '切换到图形显示模式' },
  { byte: 0x9f, keyword: 'SYSTEM', requiresSpace: false, category: 'system', description: '退出 GVBASIC 返回系统' },
  { byte: 0xa0, keyword: 'NORMAL', requiresSpace: false, category: 'graphics', description: '恢复正常显示字符' },
  { byte: 0xa1, keyword: 'INVERSE', requiresSpace: false, category: 'graphics', description: '反白显示字符' },
  { byte: 0xa2, keyword: 'FLASH', requiresSpace: false, category: 'graphics', description: '闪烁显示字符' },
  { byte: 0xa3, keyword: 'PLAY', requiresSpace: true, category: 'audio', description: '演奏音乐字符串' },
  { byte: 0xa4, keyword: 'BEEP', requiresSpace: false, category: 'audio', description: '蜂鸣器发声' },
  { byte: 0xa5, keyword: 'INKEY$', requiresSpace: false, category: 'io', description: '读取当前按键字符' },
  { byte: 0xa6, keyword: 'LOAD', requiresSpace: true, category: 'file', description: '加载程序文件' },
  { byte: 0xa7, keyword: 'SAVE', requiresSpace: false, category: 'file', description: '保存程序文件' },
  { byte: 0xa8, keyword: 'KILL', requiresSpace: false, category: 'file', description: '删除文件' },
  { byte: 0xa9, keyword: 'FILES', requiresSpace: false, category: 'file', description: '列出目录文件' },
  { byte: 0xaa, keyword: 'OPEN', requiresSpace: true, category: 'file', description: '打开数据文件' },
  { byte: 0xab, keyword: 'CLOSE', requiresSpace: true, category: 'file', description: '关闭数据文件' },
  { byte: 0xac, keyword: 'WRITE', requiresSpace: true, category: 'file', description: '向文件或屏幕写入数据' },
  { byte: 0xad, keyword: 'FIELD', requiresSpace: true, category: 'file', description: '定义随机文件缓冲区字段' },
  { byte: 0xae, keyword: 'GET', requiresSpace: true, category: 'file', description: '从随机文件读取记录' },
  { byte: 0xaf, keyword: 'PUT', requiresSpace: true, category: 'file', description: '向随机文件写入记录' },
  { byte: 0xb0, keyword: 'LSET', requiresSpace: true, category: 'file', description: '左对齐写入文件缓冲区变量' },
  { byte: 0xb1, keyword: 'RSET', requiresSpace: true, category: 'file', description: '右对齐写入文件缓冲区变量' },
  { byte: 0xb2, keyword: 'AUTO', requiresSpace: false, category: 'system', description: '自动生成行号' },
  { byte: 0xb3, keyword: 'LOCATE', requiresSpace: true, category: 'graphics', description: '设置光标显示位置 (行, 列)' },
  { byte: 0xb4, keyword: 'DRAW', requiresSpace: true, category: 'graphics', description: '画点 DRAW X,Y[,TYPE]' },
  { byte: 0xb5, keyword: 'LINE', requiresSpace: true, category: 'graphics', description: '画直线 LINE X0,Y0,X1,Y1[,TYPE]' },
  { byte: 0xb6, keyword: 'BOX', requiresSpace: true, category: 'graphics', description: '画矩形 BOX X0,Y0,X1,Y1[,FILL,TYPE]' },
  { byte: 0xb7, keyword: 'CIRCLE', requiresSpace: true, category: 'graphics', description: '画圆 CIRCLE X,Y,R[,FILL,TYPE]' },
  { byte: 0xb8, keyword: 'ELLIPSE', requiresSpace: true, category: 'graphics', description: '画椭圆 ELLIPSE X,Y,A,B[,FILL,TYPE]' },
  { byte: 0xb9, keyword: 'CLS', requiresSpace: false, category: 'graphics', description: '清屏' },
  { byte: 0xba, keyword: 'EDIT', requiresSpace: false, category: 'system', description: '编辑指定程序行' },
  { byte: 0xbb, keyword: 'WHILE', requiresSpace: true, category: 'flow', description: 'WHILE 条件循环开始' },
  { byte: 0xbc, keyword: 'WEND', requiresSpace: false, category: 'flow', description: 'WHILE 循环结束' },
  { byte: 0xbd, keyword: 'CALL', requiresSpace: true, category: 'system', description: '调用指定地址的 6502 机器码' },
  { byte: 0xbe, keyword: 'RENAME', requiresSpace: false, category: 'file', description: '重命名文件' },
  { byte: 0xbf, keyword: 'COPY', requiresSpace: false, category: 'file', description: '复制文件' },
  { byte: 0xc0, keyword: 'TAB', requiresSpace: false, category: 'io', description: 'PRINT 输出定位到第 n 列' },
  { byte: 0xc1, keyword: 'TO', requiresSpace: true, category: 'flow', description: 'FOR 循环终值关键字' },
  { byte: 0xc2, keyword: 'FN', requiresSpace: false, category: 'data', description: '调用自定义函数 FN' },
  { byte: 0xc3, keyword: 'SPC', requiresSpace: false, category: 'io', description: 'PRINT 输出 n 个空格' },
  { byte: 0xc4, keyword: 'THEN', requiresSpace: false, category: 'flow', description: 'IF 条件成立分支' },
  { byte: 0xc5, keyword: 'ELSE', requiresSpace: false, category: 'flow', description: 'IF 条件不成立分支' },
  { byte: 0xc6, keyword: 'AT', requiresSpace: false, category: 'graphics', description: '位置限定符 AT' },
  { byte: 0xc7, keyword: 'NOT', requiresSpace: true, category: 'operator', description: '逻辑非运算符' },
  { byte: 0xc8, keyword: 'STEP', requiresSpace: true, category: 'flow', description: 'FOR 循环步长关键字' },
  { byte: 0xc9, keyword: '+', requiresSpace: false, category: 'operator', description: '加法 / 字符串拼接' },
  { byte: 0xca, keyword: '-', requiresSpace: false, category: 'operator', description: '减法 / 负号' },
  { byte: 0xcb, keyword: '*', requiresSpace: false, category: 'operator', description: '乘法运算符' },
  { byte: 0xcc, keyword: '/', requiresSpace: false, category: 'operator', description: '除法运算符' },
  { byte: 0xcd, keyword: '^', requiresSpace: false, category: 'operator', description: '乘方运算符' },
  { byte: 0xce, keyword: 'AND', requiresSpace: false, category: 'operator', description: '逻辑与运算符' },
  { byte: 0xcf, keyword: 'OR', requiresSpace: false, category: 'operator', description: '逻辑或运算符' },
  { byte: 0xd0, keyword: '>', requiresSpace: false, category: 'operator', description: '大于比较符' },
  { byte: 0xd1, keyword: '=', requiresSpace: false, category: 'operator', description: '等于 / 赋值符号' },
  { byte: 0xd2, keyword: '<', requiresSpace: false, category: 'operator', description: '小于比较符' },
  { byte: 0xd3, keyword: 'SGN', requiresSpace: false, category: 'math', description: '求数值符号 (-1/0/1)' },
  { byte: 0xd4, keyword: 'INT', requiresSpace: false, category: 'math', description: '向下取整' },
  { byte: 0xd5, keyword: 'ABS', requiresSpace: false, category: 'math', description: '求绝对值' },
  { byte: 0xd6, keyword: 'POS', requiresSpace: false, category: 'io', description: '获取光标当前水平列位置' },
  { byte: 0xd7, keyword: 'SQR', requiresSpace: false, category: 'math', description: '求平方根' },
  { byte: 0xd8, keyword: 'RND', requiresSpace: false, category: 'math', description: '生成 (0,1) 随机数' },
  { byte: 0xd9, keyword: 'LOG', requiresSpace: false, category: 'math', description: '自然对数 ln(x)' },
  { byte: 0xda, keyword: 'EXP', requiresSpace: false, category: 'math', description: '指数函数 e^x' },
  { byte: 0xdb, keyword: 'COS', requiresSpace: false, category: 'math', description: '余弦函数' },
  { byte: 0xdc, keyword: 'SIN', requiresSpace: false, category: 'math', description: '正弦函数' },
  { byte: 0xdd, keyword: 'TAN', requiresSpace: false, category: 'math', description: '正切函数' },
  { byte: 0xde, keyword: 'ATN', requiresSpace: false, category: 'math', description: '反正切函数' },
  { byte: 0xdf, keyword: 'PEEK', requiresSpace: false, category: 'system', description: '读取指定内存地址字节值' },
  { byte: 0xe0, keyword: 'LEN', requiresSpace: false, category: 'string', description: '求字符串长度' },
  { byte: 0xe1, keyword: 'STR$', requiresSpace: false, category: 'string', description: '数字转为字符串' },
  { byte: 0xe2, keyword: 'VAL', requiresSpace: false, category: 'string', description: '字符串转为数值' },
  { byte: 0xe3, keyword: 'ASC', requiresSpace: false, category: 'string', description: '求字符串首字符 ASCII 码' },
  { byte: 0xe4, keyword: 'MKS$', requiresSpace: false, category: 'string', description: '实数转为 5 字节二进制串' },
  { byte: 0xe5, keyword: 'MKI$', requiresSpace: false, category: 'string', description: '整数转为 2 字节二进制串' },
  { byte: 0xe6, keyword: 'CVS$', requiresSpace: false, category: 'string', description: '5 字节二进制串转为实数' },
  { byte: 0xe7, keyword: 'CVI$', requiresSpace: false, category: 'string', description: '2 字节二进制串转为整数' },
  { byte: 0xe8, keyword: 'LOF', requiresSpace: false, category: 'file', description: '返回随机文件长度' },
  { byte: 0xe9, keyword: 'EOF', requiresSpace: false, category: 'file', description: '检测顺序文件是否到达末尾' },
  { byte: 0xea, keyword: 'CHR$', requiresSpace: false, category: 'string', description: '将 ASCII 码转为字符' },
  { byte: 0xeb, keyword: 'LEFT$', requiresSpace: false, category: 'string', description: '取字符串左侧 n 个字符' },
  { byte: 0xec, keyword: 'RIGHT$', requiresSpace: false, category: 'string', description: '取字符串右侧 n 个字符' },
  { byte: 0xed, keyword: 'MID$', requiresSpace: false, category: 'string', description: '截取字符串指定位置子串' },
];

export const BYTE_TO_TOKEN = new Map<number, TokenDef>(
  TOKEN_TABLE.map((t) => [t.byte, t]),
);

export const KEYWORD_TO_TOKEN = new Map<string, TokenDef>(
  TOKEN_TABLE.map((t) => [t.keyword, t]),
);

export const CATEGORY_LABELS: Record<TokenCategory, string> = {
  flow: '流程控制',
  io: '输入输出',
  graphics: '图形显示',
  audio: '音频',
  file: '文件操作',
  data: '数据/变量',
  math: '数学函数',
  string: '字符函数',
  operator: '运算符',
  system: '系统/调试',
};
