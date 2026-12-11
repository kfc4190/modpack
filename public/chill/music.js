/* Chill skin: calm lo-fi loop (synthesized by scripts/make-chill-loop.py, CC0), site-wide.
   - Volume 0.2, fades in over 2 s.
   - Tries to start by itself. Browsers usually block sound before a gesture: then it starts on the first click, tap or key press.
   - The visible toggle (bottom right) mutes/unmutes and remembers the choice in localStorage across pages.
   - The playback position is saved so the loop continues from where it was when you open another page. */
(function () {
  var root = document.querySelector("[data-music]");
  if (!root) return;
  var button = root.querySelector("button");
  var PREF = "modpack-music";      // "on" | "off"
  var POS = "modpack-music-pos";   // seconds into the loop
  var VOLUME = 0.2;
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  };
  var audio = new Audio();
  audio.loop = true;
  audio.preload = "auto";
  audio.volume = 0;
  var canOgg = audio.canPlayType('audio/ogg; codecs="vorbis"');
  audio.src = canOgg ? root.getAttribute("data-ogg") : root.getAttribute("data-mp3");
  var wanted = store.get(PREF) !== "off";
  var playing = false;
  var fade = null;

  function label() {
    var text, state;
    if (!wanted) { text = "Musique coupée"; state = "off"; }
    else if (playing) { text = "Musique activée"; state = "on"; }
    else { text = "Lancer la musique"; state = "wait"; }
    button.setAttribute("aria-pressed", wanted && playing ? "true" : "false");
    button.setAttribute("aria-label", wanted && playing ? "Couper la musique" : "Activer la musique");
    button.setAttribute("title", wanted && playing ? "Couper la musique" : "Activer la musique");
    button.dataset.state = state;
    button.querySelector(".music-text").textContent = text;
  }

  function ramp(to, ms, done) {
    if (fade) window.clearInterval(fade);
    var from = audio.volume, steps = Math.max(1, Math.round(ms / 50)), i = 0;
    fade = window.setInterval(function () {
      i++;
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * (i / steps)));
      if (i >= steps) { window.clearInterval(fade); fade = null; if (done) done(); }
    }, 50);
  }

  function start() {
    if (!wanted) return Promise.resolve();
    var p = audio.play();
    if (!p || !p.then) { playing = true; ramp(VOLUME, 2000); label(); return Promise.resolve(); }
    return p.then(function () {
      playing = true; ramp(VOLUME, 2000); label(); removeGestureListeners();
    }, function () { playing = false; label(); });
  }

  function stop() {
    playing = false;
    ramp(0, 400, function () { audio.pause(); });
    label();
  }

  var events = ["pointerdown", "keydown", "touchend"];
  function onGesture(ev) {
    if (button.contains(ev.target)) return; // the toggle handles itself
    if (wanted && !playing) start();
  }
  function removeGestureListeners() { events.forEach(function (e) { document.removeEventListener(e, onGesture, true); }); }
  events.forEach(function (e) { document.addEventListener(e, onGesture, true); });

  button.addEventListener("click", function () {
    if (wanted && playing) { wanted = false; store.set(PREF, "off"); stop(); }
    else { wanted = true; store.set(PREF, "on"); start(); }
  });

  var saved = parseFloat(store.get(POS) || "0");
  audio.addEventListener("loadedmetadata", function () {
    if (saved > 0 && audio.duration && saved < audio.duration - 1) { try { audio.currentTime = saved; } catch (e) {} }
  });
  var lastSave = 0;
  audio.addEventListener("timeupdate", function () {
    var now = Date.now();
    if (now - lastSave > 1000) { lastSave = now; store.set(POS, String(audio.currentTime.toFixed(1))); }
  });
  window.addEventListener("pagehide", function () { store.set(POS, String(audio.currentTime.toFixed(1))); });

  label();
  if (wanted) start();
})();
