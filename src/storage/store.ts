import type { AppData } from "./model";

const KEY = "athletevision.v1";

export function blankData(): AppData {
  return {
    version: 1,
    personName: "",
    role: null,
    selfAthleteId: null,
    athletes: [],
    consents: [],
    assessments: [],
    attempts: [],
  };
}

export function loadData(): AppData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blankData();
    const parsed = JSON.parse(raw) as AppData;
    if (parsed.version !== 1 || !Array.isArray(parsed.athletes)) return blankData();
    return { ...blankData(), ...parsed };
  } catch {
    return blankData();
  }
}

export function saveData(data: AppData): void {
  localStorage.setItem(KEY, JSON.stringify(data));
}

export function downloadData(data: AppData): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "athletevision-export.json";
  link.click();
  URL.revokeObjectURL(url);
}
