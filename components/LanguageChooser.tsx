"use client";

import { useI18n, type Lang } from "@/lib/i18n";
import { BootLogo } from "./Icons";
import { Phone } from "./Screen";

const CHOICES: { code: Lang; name: string }[] = [
  { code: "en", name: "English" },
  { code: "hi", name: "हिन्दी" },
  { code: "ta", name: "தமிழ்" },
];

/**
 * First launch: pick the language before anything else loads. The prompt is shown in all three
 * languages because nothing is chosen yet.
 */
export function LanguageChooser() {
  const { setLang } = useI18n();
  return (
    <Phone>
    <main className="screen lang-chooser">
      <div className="lang-chooser-logo" aria-hidden="true">
        <BootLogo size={64} />
      </div>
      <h1 className="lang-chooser-title">
        Choose your language
        <span lang="hi">भाषा चुनें</span>
        <span lang="ta">மொழியைத் தேர்ந்தெடுக்கவும்</span>
      </h1>
      <div className="lang-chooser-list" role="group" aria-label="Language">
        {CHOICES.map((choice) => (
          <button
            key={choice.code}
            type="button"
            className="btn btn-ghost lang-chooser-btn"
            lang={choice.code}
            onClick={() => setLang(choice.code)}
          >
            {choice.name}
          </button>
        ))}
      </div>
      <p className="note lang-chooser-note">
        You can change the language later in Settings.
        <span lang="hi">आप भाषा बाद में सेटिंग्स में बदल सकते हैं।</span>
        <span lang="ta">மொழியை பின்னர் அமைப்புகளில் மாற்றலாம்.</span>
      </p>
    </main>
    </Phone>
  );
}
