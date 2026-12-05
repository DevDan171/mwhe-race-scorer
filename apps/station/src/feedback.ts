/** A short buzz, and a quiet beep when the checker turned that on. */
export function confirmSaved(
  beep: boolean,
  pattern: "saved" | "unknown" = "saved",
): void {
  navigator.vibrate?.(pattern === "unknown" ? [120, 60, 120, 60, 280] : [40]);
  if (!beep || typeof AudioContext === "undefined") return;
  const context = new AudioContext();
  const tone = context.createOscillator();
  const level = context.createGain();
  tone.frequency.value = 880;
  level.gain.value = 0.04;
  tone.connect(level);
  level.connect(context.destination);
  tone.start();
  tone.stop(context.currentTime + 0.07);
  tone.onended = () => {
    void context.close();
  };
}
