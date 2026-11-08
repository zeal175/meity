export type PaletteId = "charcoal" | "aura";
export type AppearanceId = "dark" | "light";

/** @deprecated Legacy single-toggle ids — migrated on read. */
export type ThemeId = "dark" | "aura" | "sun";

export const PALETTE_KEY = "athletevision.palette";
export const APPEARANCE_KEY = "athletevision.appearance";
/** Old key from Charcoal → Aura → Sun cycle. */
export const THEME_KEY = "athletevision.theme";

export function readPalette(): PaletteId {
  if (typeof document === "undefined") return "charcoal";
  if (document.documentElement.getAttribute("data-palette") === "aura") return "aura";
  return "charcoal";
}

export function readAppearance(): AppearanceId {
  if (typeof document === "undefined") return "dark";
  if (document.documentElement.getAttribute("data-appearance") === "light") return "light";
  return "dark";
}

/** Combined read for callers that still expect the old ThemeId shape. */
export function readTheme(): ThemeId {
  const palette = readPalette();
  const appearance = readAppearance();
  if (palette === "aura") return "aura";
  return appearance === "light" ? "sun" : "dark";
}

function persist(palette: PaletteId, appearance: AppearanceId): void {
  try {
    localStorage.setItem(PALETTE_KEY, palette);
    localStorage.setItem(APPEARANCE_KEY, appearance);
    localStorage.removeItem(THEME_KEY);
  } catch {
    // Private mode: the choice lasts for this visit.
  }
}

export function applyPalette(palette: PaletteId): void {
  const appearance = readAppearance();
  if (palette === "aura") document.documentElement.setAttribute("data-palette", "aura");
  else document.documentElement.removeAttribute("data-palette");
  persist(palette, appearance);
  try {
    window.dispatchEvent(new Event("athletevision:palette"));
  } catch {
    // SSR / non-DOM
  }
  // Home-screen icon follows palette on native (pre-bundled Charcoal / Aura).
  void import("@/lib/native").then(({ syncLauncherIcon }) => syncLauncherIcon(palette));
}

export function applyAppearance(appearance: AppearanceId): void {
  const palette = readPalette();
  if (appearance === "light") document.documentElement.setAttribute("data-appearance", "light");
  else document.documentElement.removeAttribute("data-appearance");
  persist(palette, appearance);
}

export function applyTheme(id: ThemeId): void {
  if (id === "aura") {
    applyPalette("aura");
    return;
  }
  applyPalette("charcoal");
  applyAppearance(id === "sun" ? "light" : "dark");
}

export function nextAppearance(current: AppearanceId): AppearanceId {
  return current === "dark" ? "light" : "dark";
}

export function paletteLabel(id: PaletteId): string {
  return id === "aura" ? "Aura" : "Charcoal";
}

export function appearanceLabel(id: AppearanceId): string {
  return id === "light" ? "Light mode" : "Dark mode";
}

export function themeLabel(id: ThemeId): string {
  if (id === "sun") return "Light mode";
  if (id === "aura") return "Aura";
  return "Dark mode";
}

/**
 * Map the old single theme key into palette + appearance attributes before paint.
 * Call from the layout boot script and once on the client.
 */
export function migrateLegacyTheme(): { palette: PaletteId; appearance: AppearanceId } {
  let palette: PaletteId = "charcoal";
  let appearance: AppearanceId = "dark";
  try {
    const storedPalette = localStorage.getItem(PALETTE_KEY);
    const storedAppearance = localStorage.getItem(APPEARANCE_KEY);
    if (storedPalette === "aura" || storedPalette === "charcoal") palette = storedPalette;
    if (storedAppearance === "light" || storedAppearance === "dark") appearance = storedAppearance;

    if (!storedPalette && !storedAppearance) {
      const legacy = localStorage.getItem(THEME_KEY);
      if (legacy === "aura") palette = "aura";
      else if (legacy === "sun") appearance = "light";
    }
  } catch {
    // ignore
  }

  if (palette === "aura") document.documentElement.setAttribute("data-palette", "aura");
  else document.documentElement.removeAttribute("data-palette");
  if (appearance === "light") document.documentElement.setAttribute("data-appearance", "light");
  else document.documentElement.removeAttribute("data-appearance");

  try {
    window.dispatchEvent(new Event("athletevision:palette"));
  } catch {
    // SSR
  }

  return { palette, appearance };
}
