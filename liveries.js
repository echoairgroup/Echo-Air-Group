/* Echo Air Group Livery Library — search and filters */
(() => {
  "use strict";
  const grid = document.getElementById("liveryGrid");
  const search = document.getElementById("liverySearch");
  const count = document.getElementById("liveryResultCount");
  const empty = document.getElementById("liveryEmpty");
  const filters = Array.from(document.querySelectorAll(".livery-filter"));
  if (!grid || !search || !count || !empty) return;

  const cards = Array.from(grid.querySelectorAll(".livery-card"));
  let activeFilter = "all";

  function updateResults() {
    const query = search.value.trim().toLocaleLowerCase();
    let visible = 0;
    cards.forEach((card) => {
      const familyMatches = activeFilter === "all" || card.dataset.family === activeFilter;
      const text = (card.dataset.search + " " + card.textContent).toLocaleLowerCase();
      const matches = familyMatches && (!query || text.includes(query));
      card.hidden = !matches;
      if (matches) visible += 1;
    });
    count.textContent = visible + (visible === 1 ? " livery" : " liveries");
    empty.hidden = visible !== 0;
  }

  filters.forEach((button) => {
    button.addEventListener("click", () => {
      activeFilter = button.dataset.filter || "all";
      filters.forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      updateResults();
    });
  });
  search.addEventListener("input", updateResults);
  document.querySelectorAll("[data-current-year]").forEach((item) => {
    item.textContent = String(new Date().getFullYear());
  });
  updateResults();
})();
