// Real-time Web Audio Pro engine for local HTML5 media elements:
// 3-band EQ (LOW / MID / HIGH), Sound Color Filter (LPF/HPF), live RMS VU meter,
// and real waveform peak extraction via decodeAudioData.

let sharedContext = null;
const attachedNodes = new WeakMap();

function getContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedContext) sharedContext = new Ctx();
  if (sharedContext.state === 'suspended') {
    sharedContext.resume().catch(() => {});
  }
  return sharedContext;
}

export function attachDeckAudio(mediaElement) {
  if (!mediaElement || typeof window === 'undefined') return null;
  if (attachedNodes.has(mediaElement)) {
    const existing = attachedNodes.get(mediaElement);
    if (existing.ctx.state === 'suspended') existing.ctx.resume().catch(() => {});
    return existing;
  }
  const ctx = getContext();
  if (!ctx) return null;
  try {
    const source = ctx.createMediaElementSource(mediaElement);
    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 250;
    low.gain.value = 0;

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1000;
    mid.Q.value = 1.0;
    mid.gain.value = 0;

    const high = ctx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 4000;
    high.gain.value = 0;

    const filter = ctx.createBiquadFilter();
    filter.type = 'allpass';
    filter.frequency.value = 1000;
    filter.Q.value = 1.2;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    const samples = new Uint8Array(analyser.fftSize);

    source.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(filter);
    filter.connect(analyser);
    analyser.connect(ctx.destination);

    const chain = {
      ctx,
      setEq(lowDb, midDb, highDb) {
        low.gain.setTargetAtTime(lowDb, ctx.currentTime, 0.02);
        mid.gain.setTargetAtTime(midDb, ctx.currentTime, 0.02);
        high.gain.setTargetAtTime(highDb, ctx.currentTime, 0.02);
      },
      setFilter(amount) {
        // amount in [-1, 1]: negative = low-pass sweep, 0 = bypass, positive = high-pass sweep
        const v = Math.max(-1, Math.min(1, Number(amount) || 0));
        if (Math.abs(v) < 0.03) {
          filter.type = 'allpass';
          filter.frequency.setTargetAtTime(1000, ctx.currentTime, 0.02);
          filter.Q.setTargetAtTime(1.0, ctx.currentTime, 0.02);
        } else if (v < 0) {
          filter.type = 'lowpass';
          const freq = 220 * Math.pow(90, 1 + v); // 20kHz down to 220Hz
          filter.frequency.setTargetAtTime(freq, ctx.currentTime, 0.02);
          filter.Q.setTargetAtTime(1.8 + Math.abs(v) * 2.5, ctx.currentTime, 0.02);
        } else {
          filter.type = 'highpass';
          const freq = 40 * Math.pow(140, v); // 40Hz up to 5.6kHz
          filter.frequency.setTargetAtTime(freq, ctx.currentTime, 0.02);
          filter.Q.setTargetAtTime(1.8 + v * 2.5, ctx.currentTime, 0.02);
        }
      },
      getLevel() {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) {
          const norm = (samples[i] - 128) / 128;
          sum += norm * norm;
        }
        const rms = Math.sqrt(sum / samples.length);
        return Math.min(1, rms * 2.4);
      },
    };
    attachedNodes.set(mediaElement, chain);
    return chain;
  } catch {
    return null;
  }
}

export async function decodeWaveform(url, barCount = 72) {
  if (!url || typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    const response = await fetch(url);
    const buffer = await response.arrayBuffer();
    // Skip decoding huge files (>80 MB) so browser memory stays responsive
    if (buffer.byteLength > 80 * 1024 * 1024) return null;
    const ctx = getContext() || new Ctx();
    const audioBuffer = await ctx.decodeAudioData(buffer.slice(0));
    const channel = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channel.length / barCount));
    const raw = [];
    let peak = 0.01;
    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const step = Math.max(1, Math.floor(blockSize / 64));
      let max = 0;
      for (let j = 0; j < blockSize; j += step) {
        const val = Math.abs(channel[start + j] || 0);
        if (val > max) max = val;
      }
      raw.push(max);
      if (max > peak) peak = max;
    }
    return raw.map(v => Math.round(12 + (v / peak) * 86));
  } catch {
    return null;
  }
}
