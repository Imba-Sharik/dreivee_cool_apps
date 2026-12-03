const graceMs = 350;
const duration = 0.18;

export function scheduleWaitCue(context: AudioContext, onStarted: () => void, delay = graceMs) {
  let oscillator: OscillatorNode | undefined;
  let volume: GainNode | undefined;
  const timer = window.setTimeout(() => {
    if (document.hidden || context.state !== "running") return;
    const now = context.currentTime;
    oscillator = context.createOscillator();
    volume = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(392, now);
    oscillator.frequency.setValueAtTime(494, now + 0.075);
    volume.gain.setValueAtTime(0.001, now);
    volume.gain.linearRampToValueAtTime(0.035, now + 0.025);
    volume.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(volume).connect(context.destination);
    const tone = oscillator, envelope = volume;
    tone.onended = () => {
      tone.disconnect();
      envelope.disconnect();
      oscillator = volume = undefined;
    };
    tone.start(now);
    tone.stop(now + duration);
    onStarted();
  }, delay);
  return () => {
    window.clearTimeout(timer);
    if (!oscillator || !volume || context.state === "closed") return;
    const now = context.currentTime;
    volume.gain.cancelScheduledValues(now);
    volume.gain.setTargetAtTime(0.001, now, 0.005);
    oscillator.stop(now + 0.02);
  };
}
