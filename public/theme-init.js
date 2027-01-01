// Runs before the app loads so the window never flashes the wrong colour.
(function () {
  var wood = "midnight";
  try {
    wood = localStorage.getItem("theme") || "midnight";
  } catch (e) {}
  if (wood === "system") wood = matchMedia("(prefers-color-scheme: dark)").matches ? "midnight" : "light";
  var page = { light: "#FAFAF6", dark: "#1B1613", midnight: "#000000", forest: "#0F2019" };
  if (!page[wood]) wood = "midnight";
  document.documentElement.className = wood;
  document.documentElement.style.backgroundColor = page[wood];
})();
