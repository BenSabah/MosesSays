/**
 * Web Audio API synthesizer matching the musical pentatonic palette
 * and fail tones from MosesSaysGui.java.
 */

const NOTE_HZ = [262, 294, 330, 392, 440, 523, 587, 659, 784];
const NOTE_NAMES = ["C4", "D4", "E4", "G4", "A4", "C5", "D5", "E5", "G5"];
const MAX_GAIN = 0.4;
const START_SOUND_HZ = NOTE_HZ[5]; // C5 (523 Hz)
const ONE_SAMPLE_COUNT = 1;
const INIT_SOUND_TIMEOUT_MS = 100;

class SoundEngine {
    constructor() {
        this.ctx = null;
        this.muted = false;
        this.volume = 0.28; // Gain ceiling scaled via setVolume(0..100)
        this._failTimer = null;
    }

    setVolume(percent) {
        const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
        this.volume = (clamped / 100) * MAX_GAIN;
        this.muted = clamped === 0;
    }

    /**
     * Lazily creates and resumes the AudioContext directly inside a user gesture.
     */
    unlock() {
        try {
            if (!this.ctx) {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) {
                    return null;
                }
                this.ctx = new AudioCtx();
            }
            if (this.ctx.state === "suspended") {
                this.ctx.resume().catch(() => {
                });
            }
            return this.ctx;
        } catch {
            return null;
        }
    }

    /**
     * Waits until the AudioContext is actively running (or gracefully falls back).
     */
    async ensureReady() {
        const ctx = this.unlock();
        if (!ctx) {
            return null;
        }
        if (ctx.state === "suspended") {
            try {
                await ctx.resume();
            } catch {
                // Keep the game playable even if audio resume fails.
            }
        }
        return ctx;
    }

    freqForButton(id) {
        if (id >= 1 && id <= NOTE_HZ.length) {
            return NOTE_HZ[id - 1];
        }
        return 100 * (1 + id);
    }

    /**
     * Plays a warm, click-free musical tone for the given pad ID.
     * @param {number} id 1-based pad ID
     * @param {number} durationMs Tone duration in milliseconds
     */
    playPad(id, durationMs = 260) {
        this.playTone(this.freqForButton(id), durationMs, "sine");
    }

    /**
     * Init hack to enable sounds for the player: plays a 1-sample tone directly
     * inside the first Play click so the browser unlocks Web Audio from a user gesture.
     * @returns {Promise<void>} Resolves when the dummy tone finishes playing.
     */
    initSoundHackForPlayer() {
        if (this.muted || this.volume <= 0) {
            return Promise.resolve();
        }
        const ctx = this.unlock();
        if (!ctx || ctx.state === "closed") {
            return Promise.resolve();
        }

        const now = ctx.currentTime;
        const minDurationSec = ONE_SAMPLE_COUNT / ctx.sampleRate;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(this.volume, now);
        gain.connect(ctx.destination);

        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(START_SOUND_HZ, now);
        osc.connect(gain);

        return new Promise((resolve) => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                resolve();
            };
            const timer = window.setTimeout(finish, INIT_SOUND_TIMEOUT_MS);
            osc.addEventListener("ended", finish, {once: true});
            osc.start(now);
            osc.stop(now + minDurationSec);
        });
    }

    /**
     * Plays a synthesized tone synchronously with a smooth linear attack/release envelope.
     * @param {number} hz Frequency in Hz
     * @param {number} durationMs Duration in milliseconds
     * @param {OscillatorType} type Primary oscillator waveform
     * @returns {Promise<void>} Resolves when the oscillator finishes playing.
     */
    playTone(hz, durationMs = 260, type = "sine") {
        if (this.muted || durationMs <= 0 || this.volume <= 0) {
            return Promise.resolve();
        }
        const ctx = this.unlock();
        if (!ctx || ctx.state === "closed") {
            return Promise.resolve();
        }

        const now = ctx.currentTime;
        const duration = durationMs / 1000;
        const attack = Math.min(0.015, duration * 0.2);
        const release = Math.min(0.09, duration * 0.45);

        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(0, now);
        masterGain.gain.linearRampToValueAtTime(this.volume, now + attack);
        masterGain.gain.setValueAtTime(this.volume, Math.max(now + attack, now + duration - release));
        masterGain.gain.linearRampToValueAtTime(0, now + duration);
        masterGain.connect(ctx.destination);

        // Primary oscillator
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(hz, now);
        osc.connect(masterGain);

        // Subtle upper harmonic for warmth
        const subGain = ctx.createGain();
        subGain.gain.value = 0.16;
        const overtone = ctx.createOscillator();
        overtone.type = "triangle";
        overtone.frequency.setValueAtTime(hz * 2, now);
        overtone.connect(subGain);
        subGain.connect(masterGain);

        return new Promise((resolve) => {
            osc.addEventListener("ended", () => resolve(), {once: true});
            osc.start(now);
            overtone.start(now);
            osc.stop(now + duration + 0.02);
            overtone.stop(now + duration + 0.02);
        });
    }

    cancelFail() {
        if (this._failTimer !== null) {
            window.clearTimeout(this._failTimer);
            this._failTimer = null;
        }
    }

    /**
     * Exact descending fail motif from MosesSaysGui.java (165Hz then 130Hz).
     */
    playFail() {
        this.cancelFail();
        if (this.muted) {
            return;
        }
        this.playTone(165, 220, "sawtooth");
        this._failTimer = window.setTimeout(() => {
            this._failTimer = null;
            if (!this.muted) {
                this.playTone(130, 320, "sawtooth");
            }
        }, 220);
    }
}
