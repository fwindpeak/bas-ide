export interface SampleProgram {
  id: string;
  name: string;
  filename: string;
  baseAddr: number;
  source: string;
}

export const SAMPLE_PROGRAMS: SampleProgram[] = [
  {
    id: 'goldbach',
    name: '哥德巴赫猜想验证 (经典)',
    filename: 'GDBH.BAS',
    baseAddr: 0x0100,
    source: `10 CLS
20 PRINT "哥德巴赫猜想验证"
30 INPUT "请输入大于4的偶数:";N
40 IF N<6 OR N/2<>INT(N/2) THEN PRINT "输入无效!":GOTO 30
50 FOR I=3 TO N/2 STEP 2
60 A=I:GOSUB 200:IF F=0 THEN 100
70 A=N-I:GOSUB 200:IF F=0 THEN 100
80 PRINT N;"=";I;"+";N-I
90 GOTO 120
100 NEXT I
110 PRINT "未找到分解"
120 END
200 REM 判断 A 是否为质数
210 F=1
220 IF A<2 THEN F=0:RETURN
230 FOR K=2 TO INT(SQR(A))
240 IF A/K=INT(A/K) THEN F=0:RETURN
250 NEXT K
260 RETURN`,
  },
  {
    id: 'graphics',
    name: '文曲星图形绘制演示 (GRAPH)',
    filename: 'DEMO_GFX.BAS',
    baseAddr: 0x7000,
    source: `10 REM 文曲星 160x80 屏幕图形绘制示例
20 CLEAR
30 GRAPH
40 CLS
50 BOX 2,2,157,77,0,1
60 BOX 6,6,153,73,0,1
70 FOR R=8 TO 32 STEP 6
80 CIRCLE 80,40,R,0,1
90 NEXT R
100 LINE 6,6,153,73,1
110 LINE 153,6,6,73,1
120 ELLIPSE 80,40,60,24,0,1
130 LOCATE 1,5:INVERSE:PRINT "GVBASIC 图形演示":NORMAL
140 A$=INKEY$
150 IF A$="" THEN 140
160 TEXT:CLS
170 PRINT "已退出图形模式!"
180 END`,
  },
  {
    id: 'music_data',
    name: '小星星音乐演奏 (DATA/PLAY)',
    filename: 'STAR.BAS',
    baseAddr: 0x7000,
    source: `10 REM 经典 DATA/READ 与 PLAY 音频示例
20 CLS
30 LOCATE 2,4:PRINT "正在演奏: 小星星"
40 RESTORE
50 READ M$
60 WHILE M$<>"END"
70 PRINT M$;" ";
80 PLAY M$
90 READ M$
100 WEND
110 BEEP
120 PRINT ""
130 PRINT "演奏完毕!"
140 END
900 DATA "CCGGAAG","FFEEDDC","GGFFEED","GGFFEED","CCGGAAG","FFEEDDC","END"`,
  },
];
