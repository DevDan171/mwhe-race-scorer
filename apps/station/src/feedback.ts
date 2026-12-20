let sharedAudio: AudioContext | null = null;

function getAudio(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  try {
    if (!sharedAudio || sharedAudio.state === "closed") {
      sharedAudio = new AudioContext();
    }
    if (sharedAudio.state === "suspended") {
      void sharedAudio.resume();
    }
    return sharedAudio;
  } catch {
    return null;
  }
}

function playTone(freq: number, delaySec: number, durationSec: number): void {
  const context = getAudio();
  if (!context) return;
  try {
    const startAt = context.currentTime + delaySec;
    const tone = context.createOscillator();
    const level = context.createGain();
    tone.frequency.value = freq;
    level.gain.value = 0.05;
    tone.connect(level);
    level.connect(context.destination);
    tone.start(startAt);
    tone.stop(startAt + durationSec);
  } catch {
    // Audio feedback is best-effort.
  }
}

/** Tactile + optional audio feedback for punches and row starts. */
export function confirmSaved(
  beep: boolean,
  pattern: "saved" | "unknown" | "row_start" = "saved",
): void {
  if (pattern === "row_start") {
    navigator.vibrate?.([160, 90, 160]);
    if (beep) {
      playTone(880, 0, 0.1);
      playTone(1100, 0.14, 0.14);
    }
    return;
  }
  if (pattern === "unknown") {
    navigator.vibrate?.([120, 60, 120, 60, 260]);
    if (beep) playTone(360, 0, 0.18);
    return;
  }
  navigator.vibrate?.([70]);
  if (beep) playTone(880, 0, 0.07);
}
