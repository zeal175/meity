import { useState } from "react";
import { routeForRun } from "../app/flow";
import { useApp } from "../app/context";
import { isMinor } from "../domain/protocol";
import type { ConsentScopes } from "../domain/types";
import { Button, Field, Screen } from "../ui/ui";

const SCOPE_COPY: { key: keyof ConsentScopes; label: string; detail: string; required: boolean }[] = [
  { key: "capture", label: "Capture", detail: "Run the test and keep the score.", required: true },
  { key: "storage", label: "Storage", detail: "Save the result on this phone.", required: true },
  { key: "analysis", label: "Analysis", detail: "Use the result in the athlete report.", required: true },
  { key: "sharing", label: "Sharing", detail: "Allow a later export. This build does not upload it.", required: false },
];

export function ConsentScreen() {
  const { data, route, pop, replace, commit } = useApp();
  if (route.name !== "consent") return null;
  const page = route;
  const athlete = data.athletes.find((row) => row.id === page.subjectId);
  const minor = athlete ? isMinor(athlete.dob) : true;
  const [grantedBy, setGrantedBy] = useState(minor ? athlete?.guardianName ?? "" : athlete?.name ?? "");
  const [scopes, setScopes] = useState<ConsentScopes>({
    capture: false,
    storage: false,
    analysis: false,
    sharing: false,
  });

  if (!athlete) {
    return (
      <Screen title="Athlete missing" onBack={pop}>
        <p className="empty">That profile is no longer on this device.</p>
      </Screen>
    );
  }

  const person = athlete;
  const ready = Boolean(grantedBy.trim() && scopes.capture && scopes.storage && scopes.analysis);

  function save() {
    if (!ready) return;
    const consent = {
      id: crypto.randomUUID(),
      athleteId: person.id,
      grantedBy: grantedBy.trim(),
      scopes,
      grantedAt: new Date().toISOString(),
      revokedAt: null,
    };
    commit((draft) => {
      draft.consents.push(consent);
    });
    if (!page.testId || !page.athleteId) {
      pop();
      return;
    }
    const next = {
      ...data,
      consents: [...data.consents, consent],
    };
    replace(
      routeForRun(next, {
        testId: page.testId,
        athleteId: page.athleteId,
        partnerId: page.partnerId,
        queueIds: page.queueIds,
        queueIndex: page.queueIndex,
      }),
    );
  }

  return (
    <Screen
      title={minor ? "Guardian consent" : "Consent"}
      lede={
        minor
          ? `${athlete.name} is under 18. A parent or guardian agrees before the test, and can revoke it later.`
          : `${athlete.name} agrees before the test. Consent can be revoked from the profile.`
      }
      onBack={pop}
      footer={
        <Button disabled={!ready} onClick={save}>
          {page.testId ? "Save and continue" : "Save consent"}
        </Button>
      }
    >
      <Field label={minor ? "Guardian name" : "Agreed by"}>
        <input value={grantedBy} onChange={(event) => setGrantedBy(event.target.value)} />
      </Field>
      {SCOPE_COPY.map((scope) => (
        <button
          key={scope.key}
          type="button"
          className="switch"
          aria-pressed={scopes[scope.key]}
          onClick={() => setScopes((current) => ({ ...current, [scope.key]: !current[scope.key] }))}
        >
          <span>
            <strong>{scope.label}</strong>
            <span className="meta">
              {scope.detail}
              {scope.required ? " Required." : ""}
            </span>
          </span>
          <span className="knob" aria-hidden="true">
            <i />
          </span>
        </button>
      ))}
    </Screen>
  );
}
