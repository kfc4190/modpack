(function () {
  const grid = document.getElementById("wiki-grid");
  const input = document.getElementById("wiki-q");
  const empty = document.getElementById("wiki-empty");
  if (!grid || !input || !empty) return;
  const params = new URLSearchParams(location.search);
  if (params.get("q")) input.value = params.get("q");
  const buttons = Array.from(document.querySelectorAll("[data-kind-filter]"));
  function apply() {
    const query = input.value.trim().toLowerCase();
    const kind = buttons.find((button) => button.getAttribute("aria-pressed") === "true")?.getAttribute("data-kind-filter") || "all";
    let shown = 0;
    grid.querySelectorAll(".tile").forEach((tile) => {
      const okKind = kind === "all" || tile.getAttribute("data-kind") === kind;
      const text = (tile.getAttribute("data-text") || "").toLowerCase();
      const okText = !query || text.includes(query);
      const visible = okKind && okText;
      tile.hidden = !visible;
      if (visible) shown += 1;
    });
    empty.hidden = shown !== 0;
    empty.textContent =
      kind === "mob"
        ? "No custom mobs. This pack does not add creatures."
        : "Nothing matches that search.";
  }
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      buttons.forEach((other) => other.setAttribute("aria-pressed", other === button ? "true" : "false"));
      apply();
    });
  });
  input.addEventListener("input", apply);
  apply();
})();
