/** Gesture-unlocked Web Audio. All tones are synthesized locally. */
export class AudioManager {
  constructor(preferences) {
    this.preferences = preferences;
    this.muted = preferences.muted === true;
    this.error = null;
    this.available = typeof (globalThis.AudioContext || globalThis.webkitAudioContext) === "function";
    this.context = null;
    this.master = null;
    this.musicGain = null;
    this.effectsGain = null;
    this.voices = new Set();
    this.timer = null;
    this.nextNote = 0;
    this.musicStep = 0;
    this.closed = false;
    this.melody = [
      [261.63, 130.81], [329.63, 130.81], [392, 164.81], [293.66, 164.81],
      [349.23, 146.83], [440, 146.83], [392, 130.81], [329.63, 130.81],
      [293.66, 110], [349.23, 110], [261.63, 130.81], [392, 130.81],
      [329.63, 98], [293.66, 98], [246.94, 130.81], [261.63, 130.81],
    ];
  }

  /** Call from a pointer/key gesture; browsers may suspend audio until then. */
  async unlock() {
    if (this.closed || !this.available) return false;
    try {
      if (!this.context) {
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        this.context = new Context();
        this.master = this.context.createGain();
        this.musicGain = this.context.createGain();
        this.effectsGain = this.context.createGain();
        this.musicGain.connect(this.master);
        this.effectsGain.connect(this.master);
        this.master.connect(this.context.destination);
      }
      if (this.context.state === "suspended") await this.context.resume();
      this.sync();
      return this.context.state === "running";
    } catch {
      this.error = "Audio is unavailable. You can still play.";
      this.available = false;
      this.stopMusic();
      return false;
    }
  }

  volume(value) {
    return typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.min(1, value)) : 0;
  }

  sync() {
    this.preferences.volume = this.volume(this.preferences.volume);
    if (!this.context || this.closed) return;
    try {
      const time = this.context.currentTime;
      this.master.gain.setValueAtTime(this.muted ? 0 : this.preferences.volume, time);
      this.musicGain.gain.setValueAtTime(this.preferences.music ? 0.45 : 0, time);
      this.effectsGain.gain.setValueAtTime(this.preferences.sfx ? 0.6 : 0, time);
      const musicEnabled = this.preferences.music && !this.muted &&
        this.preferences.volume > 0 && this.context.state === "running";
      if (musicEnabled && this.timer === null) {
        this.nextNote = this.context.currentTime + 0.04;
        this.scheduleMusic();
        this.timer = globalThis.setInterval(() => this.scheduleMusic(), 60);
      } else if (!musicEnabled) {
        this.stopMusic();
      }
      if (this.muted || !this.preferences.sfx || this.preferences.volume === 0) {
        this.stopVoices("effect");
      }
    } catch {
      this.error = "Audio is unavailable. You can still play.";
      this.available = false;
      this.stopMusic();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    this.sync();
    return this.muted;
  }

  setVolume(value) {
    this.preferences.volume = this.volume(value);
    this.sync();
  }

  /** Short envelopes prevent clicks; retain each voice until it has finished. */
  tone(frequency, start, duration, amplitude, category, type = "sine") {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const voice = { oscillator, gain, category };
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(amplitude, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain);
    gain.connect(category === "music" ? this.musicGain : this.effectsGain);
    this.voices.add(voice);
    oscillator.onended = () => {
      this.voices.delete(voice);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(start + duration + 0.015);
  }

  play(type) {
    if (!this.context || this.context.state !== "running" || this.closed ||
        !this.available || this.muted || !this.preferences.sfx || this.preferences.volume <= 0) return;
    const effects = {
      move: [[220, 0.045]],
      rotate: [[330, 0.055], [440, 0.055]],
      lock: [[110, 0.055], [82, 0.07]],
      line_clear: [[660, 0.07], [880, 0.07], [990, 0.09]],
      tetris: [[523, 0.09], [659, 0.09], [784, 0.09], [1046, 0.16]],
      level_up: [[440, 0.09], [554, 0.09], [659, 0.09], [880, 0.15]],
      game_over: [[330, 0.15], [294, 0.15], [247, 0.15], [165, 0.26]],
      hard_drop: [[180, 0.045], [90, 0.085]],
    };
    const notes = effects[type];
    if (!Array.isArray(notes)) return;
    try {
      let start = this.context.currentTime + 0.005;
      for (const [frequency, duration] of notes) {
        this.tone(frequency, start, duration, 0.18, "effect", "triangle");
        start += duration;
      }
    } catch {
      this.error = "A sound could not be played.";
    }
  }

  scheduleMusic() {
    if (this.closed || !this.context || this.context.state !== "running") return;
    try {
      const now = this.context.currentTime;
      // A background tab can throttle timers. Skip missed time instead of
      // scheduling a burst of old notes when the tab becomes visible again.
      if (this.nextNote < now) this.nextNote = now + 0.02;
      while (this.nextNote < now + 0.24) {
        const [lead, bass] = this.melody[this.musicStep % this.melody.length];
        this.tone(lead, this.nextNote, 0.36, 0.15, "music");
        this.tone(bass, this.nextNote, 0.38, 0.09, "music");
        this.nextNote += 0.4;
        this.musicStep += 1;
      }
    } catch {
      this.error = "Background music is unavailable.";
      this.stopMusic();
    }
  }

  stopVoices(category) {
    for (const voice of [...this.voices]) {
      if (category && voice.category !== category) continue;
      try { voice.oscillator.stop(); } catch { /* A voice may already be done. */ }
      try { voice.oscillator.disconnect(); voice.gain.disconnect(); } catch { /* Device lost. */ }
      this.voices.delete(voice);
    }
  }

  stopMusic() {
    if (this.timer !== null) globalThis.clearInterval(this.timer);
    this.timer = null;
    this.stopVoices("music");
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopMusic();
    this.stopVoices();
    if (this.context && this.context.state !== "closed") {
      try { Promise.resolve(this.context.close()).catch(() => {}); } catch { /* Already closed. */ }
    }
    this.available = false;
  }
}
