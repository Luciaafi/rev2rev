/**
 * The light/dark toggle, for the pages that are only pages.
 *
 * The home page carries the tool, and app.js binds the same control there
 * because it also has to repaint the canvas when the palette changes. This
 * file is left out of that page; both write the same key, so the choice
 * follows you around the site either way.
 */
const root = document.documentElement;
const btn = document.getElementById("theme");

if (btn) {
  btn.addEventListener("click", () => {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const now = root.dataset.theme || (dark ? "dark" : "light");
    root.dataset.theme = now === "dark" ? "light" : "dark";
    try {
      localStorage.setItem("rev2rev.theme", root.dataset.theme);
    } catch {
      /* private browsing: the choice just will not stick */
    }
  });
}
