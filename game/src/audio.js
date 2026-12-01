// Ember Isle v2 — WebAudio sound synthesis. No audio files: every effect is
// built from oscillators and filtered noise, so the game stays offline and
// dependency-free. All calls are safe before any user gesture (the context
// is created lazily and resumed on the first call) and no-op when audio is
// unavailable. Mute is owned by main.js / input.js (N key) via setMuted();
// this module never binds keys itself.
//
// API: createAudio() returns
//   resume()            unlock/resume the context after a user gesture
//   play(name)          play a named effect: chop, mine, pick, gather, cook,
//                       feed, tame, uiClick, goal, event, bite, growl,
//                       craft, dawn, win, lose, crackle
//   chop(), mine(), ... direct effect methods (same sounds as play())
//   setMuted(value)     set mute; toggleMute() flips it; isMuted() reads it;
//                       `audio.muted` is a getter for main.js
//   setNight(night)     shift the ambient pad darker at night
//   startAmbient()      begin the low ambient pad (call once after start)
//   stopAmbient()       stop the ambient pad

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let muted = false;
  let ambient = null;

  function ensure() {
    if (ctx) return ctx;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ctx.destination);
      const len = Math.floor(ctx.sampleRate * 0.5);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    } catch {
      ctx = null;
    }
    return ctx;
  }

  function resume() {
    const c = ensure();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
  }

  /** One oscillator blip: freq slides to freqEnd over dur seconds. */
  function tone({ freq = 440, freqEnd = 0, dur = 0.1, type = 'sine', vol = 0.3, delay = 0, attack = 0.005 }) {
    const c = ensure();
    if (!c || muted) return;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, freq), t0);
    if (freqEnd > 0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  /** Filtered noise burst: the thud / crunch behind chop, mine and bites. */
  function noise({ dur = 0.1, vol = 0.3, freq = 1200, q = 1, type = 'lowpass', delay = 0 }) {
    const c = ensure();
    if (!c || muted || !noiseBuf) return;
    const t0 = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  /** Two-note chime; `notes` are [freq, delay] pairs. */
  function chime(notes, type, vol) {
    for (const [freq, delay] of notes) {
      tone({ freq, dur: 0.35, type: type || 'triangle', vol: vol || 0.22, delay });
      tone({ freq: freq * 2, dur: 0.18, type: 'sine', vol: (vol || 0.22) * 0.4, delay });
    }
  }

  function toggleMute() {
    muted = !muted;
    if (master) master.gain.value = muted ? 0 : 0.5;
    return muted;
  }

  function setMuted(value) {
    muted = !!value;
    if (master) master.gain.value = muted ? 0 : 0.5;
  }

  const api = {
    resume,
    toggleMute,
    setMuted,
    isMuted() {
      return muted;
    },
    get muted() {
      return muted;
    },
    /** Axe thunk: low noise crunch + woody knock. */
    chop() {
      resume();
      noise({ dur: 0.09, vol: 0.35, freq: 900 });
      tone({ freq: 180, freqEnd: 70, dur: 0.08, type: 'triangle', vol: 0.3 });
    },
    /** Pick on stone: brighter click + tick. */
    mine() {
      resume();
      noise({ dur: 0.06, vol: 0.3, freq: 3200, type: 'highpass' });
      tone({ freq: 900, freqEnd: 500, dur: 0.05, type: 'square', vol: 0.12 });
    },
    /** Berry / fibre pickup pop. */
    pick() {
      resume();
      tone({ freq: 520, freqEnd: 880, dur: 0.09, type: 'sine', vol: 0.25 });
    },
    /** Gather success: pop + soft blip. */
    gather() {
      resume();
      tone({ freq: 440, freqEnd: 660, dur: 0.08, type: 'triangle', vol: 0.22 });
      tone({ freq: 660, freqEnd: 990, dur: 0.1, type: 'sine', vol: 0.18, delay: 0.06 });
    },
    /** Cooking sizzle: short noise wash + warm blip. */
    cook() {
      resume();
      noise({ dur: 0.5, vol: 0.16, freq: 5200, type: 'highpass' });
      tone({ freq: 300, freqEnd: 520, dur: 0.2, type: 'triangle', vol: 0.18, delay: 0.1 });
    },
    /** Feeding the Ember: warm whoosh up + ember chime. */
    feed() {
      resume();
      noise({ dur: 0.35, vol: 0.14, freq: 700, q: 2, type: 'bandpass' });
      tone({ freq: 220, freqEnd: 440, dur: 0.3, type: 'sine', vol: 0.2, delay: 0.08 });
      tone({ freq: 660, dur: 0.25, type: 'triangle', vol: 0.14, delay: 0.22 });
    },
    /** Befriending a wolf: soft harp arpeggio. */
    tame() {
      resume();
      chime([[523, 0], [659, 0.09], [784, 0.18], [1047, 0.27]], 'triangle', 0.18);
    },
    uiClick() {
      resume();
      tone({ freq: 700, dur: 0.05, type: 'square', vol: 0.08 });
    },
    /** Goal complete: bright two-note chime. */
    goal() {
      resume();
      chime([[784, 0], [1047, 0.1]], 'triangle', 0.24);
    },
    /** Island event: wandering three-note chime. */
    event() {
      resume();
      chime([[587, 0], [740, 0.12], [880, 0.24]], 'sine', 0.2);
    },
    /** Wolf bite: low growl + crunch. */
    bite() {
      resume();
      tone({ freq: 140, freqEnd: 55, dur: 0.28, type: 'sawtooth', vol: 0.32 });
      noise({ dur: 0.14, vol: 0.3, freq: 500 });
    },
    /** Distant growl: low sawtooth wobble. */
    growl() {
      resume();
      tone({ freq: 90, freqEnd: 65, dur: 0.6, type: 'sawtooth', vol: 0.16 });
      tone({ freq: 95, freqEnd: 70, dur: 0.6, type: 'square', vol: 0.06, delay: 0.05 });
    },
    /** Dawn: warm major chord. */
    dawn() {
      resume();
      chime([[262, 0], [330, 0.08], [392, 0.16], [523, 0.3]], 'triangle', 0.2);
    },
    /** Victory: rising major arpeggio. */
    win() {
      resume();
      chime([[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36], [1319, 0.5]], 'triangle', 0.22);
    },
    /** Defeat: slow descending minor line. */
    lose() {
      resume();
      chime([[392, 0], [370, 0.25], [330, 0.5], [262, 0.8]], 'sine', 0.22);
    },
    /** Crafting at the bench: bright hammer clink. */
    craft() {
      resume();
      tone({ freq: 880, dur: 0.08, type: 'triangle', vol: 0.2 });
      tone({ freq: 1174, dur: 0.14, type: 'triangle', vol: 0.16, delay: 0.07 });
      noise({ dur: 0.04, vol: 0.12, freq: 3000, type: 'highpass' });
    },
    /** Wolf friend: same soft harp as tame(). */
    friend() {
      resume();
      chime([[587, 0], [880, 0.1]], 'triangle', 0.18);
    },
    /** Pickup: same pop as pick(). */
    pickup() {
      resume();
      tone({ freq: 660, freqEnd: 990, dur: 0.09, type: 'sine', vol: 0.22 });
    },
    /** Named dispatch for main.js: audio.play('chop') etc. Unknown names no-op. */
    play(name) {
      if (muted) return;
      const fn = api[name] || api[{ friend: 'tame', pickup: 'pick' }[name]];
      if (typeof fn === 'function' && name !== 'play') {
        try {
          fn.call(api);
        } catch {
          // Audio is best-effort.
        }
      }
    },
    /** Fire crackle: a burst of tiny random pops. */
    crackle() {
      const c = ensure();
      if (!c || muted) return;
      resume();
      for (let i = 0; i < 7; i += 1) {
        noise({ dur: 0.03 + Math.random() * 0.04, vol: 0.08 + Math.random() * 0.1, freq: 2400 + Math.random() * 2400, type: 'bandpass', q: 3, delay: Math.random() * 0.5 });
      }
    },
    /** Low ambient pad: two detuned triangles + slow filter breathing. */
    startAmbient() {
      const c = ensure();
      if (!c || ambient) return;
      resume();
      const gain = c.createGain();
      gain.gain.value = 0.05;
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      const o1 = c.createOscillator();
      o1.type = 'triangle';
      o1.frequency.value = 110;
      const o2 = c.createOscillator();
      o2.type = 'triangle';
      o2.frequency.value = 164.8;
      const lfo = c.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.07;
      const lfoGain = c.createGain();
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      o1.connect(filter);
      o2.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      o1.start();
      o2.start();
      lfo.start();
      ambient = { o1, o2, lfo, gain, filter };
    },
    setNight(night) {
      if (!ambient || !ctx) return;
      const t = ctx.currentTime;
      ambient.filter.frequency.cancelScheduledValues(t);
      ambient.filter.frequency.linearRampToValueAtTime(night ? 240 : 460, t + 2);
      ambient.gain.gain.cancelScheduledValues(t);
      ambient.gain.gain.linearRampToValueAtTime(night ? 0.035 : 0.055, t + 2);
    },
    stopAmbient() {
      if (!ambient || !ctx) return;
      try {
        ambient.o1.stop();
        ambient.o2.stop();
        ambient.lfo.stop();
      } catch {
        // Already stopped.
      }
      ambient = null;
    },
  };

  return api;
}
