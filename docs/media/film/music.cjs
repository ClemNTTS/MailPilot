// The film's music, written as code: a pad with one chord per plan, a soft pulse and a
// plucked line from the moment the product appears, and a swell into each cut.
//   node music.cjs <out.wav>
const fs = require("node:fs");
const RATE = 44100, DURATION = 45, N = RATE * DURATION;
const CUTS = [0, 6, 13.5, 20.5, 27.5, 34, 40];
// One chord per plan (MIDI notes): unsettled for the problem, resolved for the signature.
const CHORDS = [[50, 57, 60, 64], [53, 57, 60, 64], [57, 60, 64, 67], [48, 55, 60, 64], [53, 57, 60, 67], [55, 59, 62, 69], [48, 55, 64, 67]];
const hz = (note) => 440 * Math.pow(2, (note - 69) / 12);
const L = new Float64Array(N), R = new Float64Array(N);
let seed = 7;
const noise = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 2147483648 - 1; };

// Pad: each chord fades in over the cut and out under the next one.
CHORDS.forEach((chord, c) => {
  const from = CUTS[c] - 0.5, to = (CUTS[c + 1] ?? DURATION) + 0.9;
  chord.forEach((note, v) => {
    const f = hz(note), pan = 0.5 + (v - 1.5) * 0.18;
    for (let i = Math.max(0, Math.floor(from * RATE)); i < Math.min(N, to * RATE); i++) {
      const t = i / RATE;
      const env = Math.min(1, (t - from) / 1.2) * Math.min(1, (to - t) / 1.4);
      const x = Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 1.004 * t + 1) + 0.18 * Math.sin(4 * Math.PI * f * t);
      const y = x * env * 0.055 * (1 + 0.15 * Math.sin(2 * Math.PI * 0.23 * t + v));
      L[i] += y * (1 - pan); R[i] += y * pan;
    }
  });
});
// Pulse and plucked line at 100 beats a minute, from the first plan of the product.
const BEAT = 0.6;
for (let beat = 0; 6 + beat * BEAT < DURATION - 2.4; beat++) {
  const at = 6 + beat * BEAT;
  for (let i = 0; i < 0.22 * RATE; i++) {               // a soft, low thump
    const t = i / RATE, k = Math.floor(at * RATE) + i;
    const y = Math.sin(2 * Math.PI * (48 * t + 30 * (1 - Math.exp(-t * 30)) / 30)) * Math.exp(-t * 16) * 0.2;
    L[k] += y; R[k] += y;
  }
  for (let half = 0; half < 2; half++) {                 // two plucked notes a beat
    const when = at + half * BEAT / 2;
    const chord = CHORDS[CUTS.filter((cut) => cut <= when).length - 1];
    const step = beat * 2 + half, f = hz(chord[[0, 2, 1, 3, 2, 1][step % 6]] + 12), pan = step % 2 ? 0.72 : 0.28;
    for (let i = 0; i < 0.5 * RATE; i++) {
      const t = i / RATE, k = Math.floor(when * RATE) + i;
      if (k >= N) break;
      const y = (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * Math.exp(-t * 9) * Math.min(1, t * 400) * 0.07;
      L[k] += y * (1 - pan); R[k] += y * pan;
    }
  }
}
// A breath of air rising into each cut, and a bell on it.
CUTS.slice(1).forEach((cut, c) => {
  let low = 0;
  for (let i = 0; i < 0.9 * RATE; i++) {
    const t = i / RATE, k = Math.floor((cut - 0.9) * RATE) + i;
    low += (noise() - low) * (0.02 + 0.25 * t);
    const y = low * Math.pow(t / 0.9, 2.5) * 0.11;
    L[k] += y; R[k] += y;
  }
  const f = hz(CHORDS[c + 1][3] + 12);
  for (let i = 0; i < 1.6 * RATE; i++) {
    const t = i / RATE, k = Math.floor(cut * RATE) + i;
    if (k >= N) break;
    const y = (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 2.76 * t)) * Math.exp(-t * 3.5) * 0.06;
    L[k] += y * 0.6; R[k] += y * 0.4;
  }
});
// Fades, a soft limit, then 16-bit stereo.
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / RATE, fade = Math.min(1, t / 0.6) * Math.min(1, (DURATION - t) / 2.2);
  L[i] = Math.tanh(L[i] * 1.6) * fade; R[i] = Math.tanh(R[i] * 1.6) * fade;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const data = Buffer.alloc(N * 4), gain = 0.7 / peak;
for (let i = 0; i < N; i++) { data.writeInt16LE(Math.round(L[i] * gain * 32767), i * 4); data.writeInt16LE(Math.round(R[i] * gain * 32767), i * 4 + 2); }
const head = Buffer.alloc(44);
head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 4, 28);
head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
fs.writeFileSync(process.argv[2], Buffer.concat([head, data]));
