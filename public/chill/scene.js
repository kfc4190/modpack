/* Chill skin: gentle parallax for the background hills (scroll and pointer). Does nothing when motion is reduced. */
(function () {
  var scene = document.querySelector(".chill-scene");
  if (!scene || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
  var layers = Array.prototype.slice.call(scene.querySelectorAll("[data-depth]"));
  var px = 0, queued = false;
  function draw() {
    queued = false;
    var y = Math.min(window.scrollY, 1600);
    layers.forEach(function (el) {
      var d = parseFloat(el.getAttribute("data-depth")) || 0;
      el.style.setProperty("--py", (-y * d).toFixed(1) + "px");
      el.style.setProperty("--px", (px * d * 220).toFixed(1) + "px");
    });
  }
  function queue() { if (!queued) { queued = true; window.requestAnimationFrame(draw); } }
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("pointermove", function (e) { px = e.clientX / window.innerWidth - 0.5; queue(); }, { passive: true });
  draw();
})();
