"use client";

import { nativePrepareVoice, nativeSpeak } from "../native";
import { isAppleMobile } from "./frames";

/**
 * Spoken prompts: ready, go, stop. The tones in audio.ts stay the timing signal; speech starts a
 * few hundred milliseconds late and at no fixed delay, so nothing is ever timed from it. Only
 * voices already on the phone are used. A language with no voice simply stays silent.
 */

export type VoiceLang = "en" | "hi" | "ta";

let native = false;

function webVoice(lang: VoiceLang): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  // iOS: speechSynthesis takes the audio session and interrupts camera capture (both tracks go
  // muted and the preview freezes), so the web voice stays off there; the tones still sound.
  if (isAppleMobile()) return null;
  return window.speechSynthesis.getVoices().find((voice) => voice.localService && voice.lang.toLowerCase().startsWith(lang)) ?? null;
}

/** Call when the camera opens: the first spoken word would otherwise be late. */
export async function prepareVoice(lang: VoiceLang): Promise<void> {
  native = await nativePrepareVoice(lang);
  // Browsers load their voice list on the first ask.
  webVoice(lang);
}

/** iOS speaks only after a first utterance made in answer to a tap. Call at the start of a tap's work. */
export function unlockVoice(): void {
  if (!native && !isAppleMobile() && typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
  }
}

/** Says it now, cutting off anything still being said. False: there is no voice to say it. */
export function say(text: string, lang: VoiceLang): boolean {
  if (native) {
    nativeSpeak(text);
    return true;
  }
  const voice = webVoice(lang);
  if (!voice) return false;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
  return true;
}
