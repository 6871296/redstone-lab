// 音符盒音效：WebAudio 拨弦（harp）音色
let ctx: AudioContext | null = null;

function audioCtx(): AudioContext | null {
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** pitch: 0-24，对应 MC 音符盒 F#3 起两个八度 */
export function playNote(pitch: number) {
  const ac = audioCtx();
  if (!ac) return;
  const freq = 185 * Math.pow(2, pitch / 12);
  const t = ac.currentTime;
  const osc = ac.createOscillator();
  const osc2 = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "triangle";
  osc2.type = "sine";
  osc.frequency.value = freq;
  osc2.frequency.value = freq * 2;
  const g2 = ac.createGain();
  g2.gain.value = 0.25;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.5, t + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
  osc.connect(gain);
  osc2.connect(g2);
  g2.connect(gain);
  gain.connect(ac.destination);
  osc.start(t);
  osc2.start(t);
  osc.stop(t + 1);
  osc2.stop(t + 1);
}
