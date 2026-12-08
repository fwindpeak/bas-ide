/**
 * 文曲星蜂鸣器音频模拟器 (Web Audio API)
 * 支持 BEEP 与 PLAY "MML 音符串"（CDEFGAB、升降号 #/+/-、八度 O0-O6 / > <、时值 L1-L64、速度 T、休止符 P/R、附点 .）
 */

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export class WqxAudio {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  beep(freq = 880, durationSec = 0.14): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec);
  }

  /**
   * 播放 GVBASIC PLAY 字符串并返回总时长（毫秒）
   */
  playMml(mml: string): number {
    const ctx = this.getContext();
    const s = mml.toUpperCase();
    let octave = 4;
    let defaultLen = 4;
    let tempo = 120;
    let offsetSec = 0;

    let i = 0;
    const readNumber = (): number | null => {
      const start = i;
      while (i < s.length && s[i] >= '0' && s[i] <= '9') i++;
      if (i === start) return null;
      return parseInt(s.slice(start, i), 10);
    };

    const startTime = ctx ? ctx.currentTime + 0.02 : 0;

    while (i < s.length) {
      const ch = s[i++];
      if (ch === ' ' || ch === '\t' || ch === ';') continue;

      if (ch === 'O') {
        const n = readNumber();
        if (n !== null) octave = Math.max(0, Math.min(6, n));
        continue;
      }
      if (ch === '>') {
        octave = Math.min(6, octave + 1);
        continue;
      }
      if (ch === '<') {
        octave = Math.max(0, octave - 1);
        continue;
      }
      if (ch === 'L') {
        const n = readNumber();
        if (n !== null && n >= 1 && n <= 64) defaultLen = n;
        continue;
      }
      if (ch === 'T') {
        const n = readNumber();
        if (n !== null && n >= 32 && n <= 255) tempo = n;
        continue;
      }

      if (ch === 'P' || ch === 'R') {
        const len = readNumber() ?? defaultLen;
        let dur = (240 / tempo) / Math.max(1, len);
        while (i < s.length && s[i] === '.') {
          dur *= 1.5;
          i++;
        }
        offsetSec += dur;
        continue;
      }

      if (ch in NOTE_SEMITONES) {
        let semi = NOTE_SEMITONES[ch];
        if (i < s.length && (s[i] === '#' || s[i] === '+')) {
          semi++;
          i++;
        } else if (i < s.length && s[i] === '-') {
          semi--;
          i++;
        }
        const len = readNumber() ?? defaultLen;
        let dur = (240 / tempo) / Math.max(1, len);
        while (i < s.length && s[i] === '.') {
          dur *= 1.5;
          i++;
        }

        const midi = (octave + 1) * 12 + semi;
        const freq = 440 * Math.pow(2, (midi - 69) / 12);

        if (ctx) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(freq, startTime + offsetSec);
          gain.gain.setValueAtTime(0.07, startTime + offsetSec);
          gain.gain.exponentialRampToValueAtTime(0.001, startTime + offsetSec + Math.max(0.02, dur * 0.9));
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(startTime + offsetSec);
          osc.stop(startTime + offsetSec + Math.max(0.02, dur * 0.92));
        }

        offsetSec += dur;
      }
    }

    return Math.round(offsetSec * 1000);
  }
}
