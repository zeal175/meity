export type ThemeId = "dark" | "aura" | "sun";

export const THEME_KEY = "athletevision.theme";
export const THEME_ORDER: ThemeId[] = ["dark", "aura", "sun"];

export function readTheme(): ThemeId {
  if (typeof document === "undefined") return "dark";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "aura" || attr === "sun") return attr;
  return "dark";
}

export function applyTheme(id: ThemeId): void {
  if (id === "dark") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", id);
  try {
    localStorage.setItem(THEME_KEY, id);
  } catch {
    // Private mode: the choice lasts for this visit.
  }
}

export function nextTheme(current: ThemeId): ThemeId {
  const index = THEME_ORDER.indexOf(current);
  return THEME_ORDER[(index + 1) % THEME_ORDER.length];
}

export function themeLabel(id: ThemeId): string {
  if (id === "sun") return "Sunlight mode";
  if (id === "aura") return "Aura mode";
  return "Charcoal mode";
}
