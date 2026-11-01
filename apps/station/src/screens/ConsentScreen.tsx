import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useApp } from "../state";
import { isMinor, routeForRun, type ConsentScopes } from "../shared";
import { uid } from "../storage";
import { colors } from "../theme";
import { Button, Field, Screen, TextField } from "../ui";

const SCOPES: { key: keyof ConsentScopes; label: string; detail: string; required: boolean }[] = [
  { key: "capture", label: "Capture", detail: "Run the test and keep the score.", required: true },
  { key: "storage", label: "Storage", detail: "Save the result on this phone.", required: true },
  { key: "analysis", label: "Analysis", detail: "Use the result in the athlete report.", required: true },
  { key: "sharing", label: "Sharing", detail: "Allow a later export. This build does not upload it.", required: false },
];

export function ConsentScreen() {
  const { data, route, pop, replace, commit } = useApp();
  const page = route.name === "consent" ? route : null;
  const athlete = data.athletes.find((row) => row.id === page?.subjectId);
  const minor = athlete ? isMinor(athlete.dob) : true;
  const [grantedBy, setGrantedBy] = useState(minor ? athlete?.guardianName ?? "" : athlete?.name ?? "");
  const [scopes, setScopes] = useState<ConsentScopes>({ capture: false, storage: false, analysis: false, sharing: false });
  if (!page) return null;
  if (!athlete) {
    return (
      <Screen title="Athlete missing" onBack={pop}>
        <Text>That profile is no longer on this phone.</Text>
      </Screen>
    );
  }
  const person = athlete;
  const ready = Boolean(grantedBy.trim() && scopes.capture && scopes.storage && scopes.analysis);

  function save() {
    if (!ready || !page) return;
    const consent = {
      id: uid(),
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
    replace(routeForRun({ ...data, consents: [...data.consents, consent] }, {
      testId: page.testId,
      athleteId: page.athleteId,
      partnerId: page.partnerId,
      queueIds: page.queueIds,
      queueIndex: page.queueIndex,
    }));
  }

  return (
    <Screen
      title={minor ? "Guardian consent" : "Consent"}
      lede={minor ? `${person.name} is under 18. A parent or guardian agrees before the test, and can revoke it later.` : `${person.name} agrees before the test. Consent can be revoked from the profile.`}
      onBack={pop}
      footer={<Button disabled={!ready} onPress={save}>{page.testId ? "Save and continue" : "Save consent"}</Button>}
    >
      <Field label={minor ? "Guardian name" : "Agreed by"}>
        <TextField value={grantedBy} onChangeText={setGrantedBy} />
      </Field>
      {SCOPES.map((scope) => (
        <Pressable
          key={scope.key}
          accessibilityRole="button"
          onPress={() => setScopes((current) => ({ ...current, [scope.key]: !current[scope.key] }))}
          style={{ marginTop: 12, minHeight: 64, borderWidth: 1.5, borderColor: scopes[scope.key] ? colors.ink : colors.line, borderLeftWidth: scopes[scope.key] ? 4 : 1.5, borderLeftColor: scopes[scope.key] ? colors.orange : colors.line, borderRadius: 14, padding: 14, flexDirection: "row", alignItems: "center", gap: 12 }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: "700", color: colors.ink }}>{scope.label}</Text>
            <Text style={{ color: colors.muted, marginTop: 4 }}>{scope.detail}{scope.required ? " Required." : ""}</Text>
          </View>
          <View style={{ width: 44, height: 28, borderRadius: 99, borderWidth: 1.5, borderColor: colors.ink, backgroundColor: scopes[scope.key] ? colors.orange : colors.paper, justifyContent: "center", paddingHorizontal: 3 }}>
            <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: colors.ink, marginLeft: scopes[scope.key] ? 18 : 0 }} />
          </View>
        </Pressable>
      ))}
    </Screen>
  );
}
