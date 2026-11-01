import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AppData } from "./shared";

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

export async function loadData(): Promise<AppData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return blankData();
    const parsed = JSON.parse(raw) as AppData;
    if (parsed.version !== 1 || !Array.isArray(parsed.athletes)) return blankData();
    return { ...blankData(), ...parsed };
  } catch {
    return blankData();
  }
}

export async function saveData(data: AppData): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
}

export function uid(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") return cryptoObj.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
