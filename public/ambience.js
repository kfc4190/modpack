/* Original synthesized pad for the chill skin. Off until the button is pressed.
   These tones are generated in the browser. There is no recorded track. */
(function () {
  const button = document.getElementById("ambience");
  if (!button) return;
  let context = null;
  let playing = false;
  button.addEventListener("click", async () => {
    if (!context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      context = new AudioContext();
      const master = context.createGain();
      master.gain.value = 0.03;
      master.connect(context.destination);
      [196, 246.94, 293.66].forEach((freq, index) => {
        const osc = context.createOscillator();
        osc.type = "sine";
        osc.frequency.value = freq;
        const gain = context.createGain();
        gain.gain.value = index === 0 ? 0.5 : 0.22;
        osc.connect(gain);
        gain.connect(master);
        osc.start();
      });
    }
    playing = !playing;
    if (playing) await context.resume();
    else await context.suspend();
    button.setAttribute("aria-pressed", playing ? "true" : "false");
    button.textContent = playing ? "Calm sounds on" : "Calm sounds";
  });
})();
