"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { HI } from "./hi";
import { TA } from "./ta";

/**
 * English is the source language: every UI string is written in English and used as its own
 * key. The Hindi and Tamil tables map those strings. A missing entry falls back to English, so
 * nothing ever shows a raw key. `{name}` placeholders are filled from the second argument.
 *
 * Strings built at run time (an analyzer's "Landed {m} m", a result line with several
 * sentences) are matched against the table's templates: "Landed {m} m" catches "Landed 4.94 m"
 * and fills the translated template with the same values. A string that matches nothing as a
 * whole is translated sentence by sentence.
 */
export type Lang = "en" | "hi" | "ta";

const STORAGE_KEY = "athletevision.lang";
export const LANG_ORDER: Lang[] = ["en", "hi", "ta"];

type Params = Record<string, string | number>;
export type Translate = (text: string, params?: Params) => string;

function fill(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in params ? String(params[key]) : match));
}

interface Template {
  re: RegExp;
  names: string[];
  target: string;
  /** Literal characters in the template; more literal text means a more specific match. */
  weight: number;
}

function compile(table: Record<string, string>): Template[] {
  const list: Template[] = [];
  for (const [source, target] of Object.entries(table)) {
    if (!source.includes("{")) continue;
    const names: string[] = [];
    const pattern = source
      .split(/(\{\w+\})/)
      .map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (m) {
          names.push(m[1]);
          return "(.+?)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("");
    const weight = source.replace(/\{\w+\}/g, "").trim().length;
    // A template that is almost all placeholder would swallow unrelated text.
    if (!names.length || weight < 3) continue;
    list.push({ re: new RegExp(`^${pattern}$`), names, target, weight });
  }
  return list.sort((a, b) => b.weight - a.weight);
}

/** Sentence breaks inside composed text: ". " before a capital, a digit or a sign. */
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z0-9(“"±+−])/;

function makeTranslator(table: Record<string, string>) {
  let templates: Template[] | null = null;
  const cache = new Map<string, string>();

  function lookup(text: string, depth: number): string | null {
    const direct = table[text];
    if (direct != null) return direct;
    if (depth > 2 || !/[A-Za-z]/.test(text)) return null;
    templates ??= compile(table);
    for (const tpl of templates) {
      const m = tpl.re.exec(text);
      if (!m) continue;
      const values: Params = {};
      tpl.names.forEach((name, i) => {
        const raw = m[i + 1];
        values[name] = lookup(raw, depth + 1) ?? raw;
      });
      return fill(tpl.target, values);
    }
    return null;
  }

  return (text: string): string => {
    const hit = cache.get(text);
    if (hit != null) return hit;
    let out = lookup(text, 0);
    if (out == null) {
      const parts = text.split(SENTENCE_BREAK);
      out = text;
      if (parts.length > 1) {
        let any = false;
        const done = parts.map((part) => {
          const value = lookup(part, 0);
          if (value != null) any = true;
          return value ?? part;
        });
        if (any) out = done.join(" ");
      }
    }
    if (cache.size > 4000) cache.clear();
    cache.set(text, out);
    return out;
  };
}

const toHindi = makeTranslator(HI);
const toTamil = makeTranslator(TA);

export function translate(lang: Lang, text: string, params?: Params): string {
  if (lang === "en" || !text) return fill(text, params);
  const table = lang === "hi" ? HI : TA;
  if (params) return fill(table[text] ?? text, params);
  return (lang === "hi" ? toHindi : toTamil)(text);
}

export function nextLang(lang: Lang): Lang {
  const i = LANG_ORDER.indexOf(lang);
  return LANG_ORDER[(i < 0 ? 0 : i + 1) % LANG_ORDER.length];
}

export function langNativeName(lang: Lang): string {
  if (lang === "hi") return "हिन्दी";
  if (lang === "ta") return "தமிழ்";
  return "English";
}

interface I18n {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** null until storage is read; false on a first launch, before the user picks a language. */
  chosen: boolean | null;
  t: Translate;
}

const Context = createContext<I18n>({
  lang: "en",
  setLang: () => {},
  chosen: true,
  t: (text, params) => fill(text, params),
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  const [chosen, setChosen] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "ta" || saved === "en" || saved === "hi") {
        setLangState(saved);
        setChosen(true);
        return;
      }
      if (saved) window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage blocked: stay in English.
    }
    setChosen(false);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    setChosen(true);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Not persisted; still switches for this visit.
    }
  }, []);

  const t = useCallback<Translate>((text, params) => translate(lang, text, params), [lang]);
  const value = useMemo(() => ({ lang, setLang, chosen, t }), [lang, setLang, chosen, t]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useI18n(): I18n {
  return useContext(Context);
}

export function useT(): Translate {
  return useContext(Context).t;
}

/** Locale for dates and numbers. */
export function localeOf(lang: Lang): string {
  if (lang === "ta") return "ta-IN";
  if (lang === "hi") return "hi-IN";
  return "en-IN";
}
