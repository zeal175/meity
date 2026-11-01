import { Pressable, Text, View } from "react-native";
import { ChevronIcon, ShieldIcon } from "../icons";
import { useApp } from "../state";
import { ageBand, ageInYears, bandLabel, bestTrial, formatValue, getTest, sampleAthletes, sampleConsents } from "../shared";
import { Button, Row, Screen } from "../ui";
import { colors } from "../theme";

export function HomeScreen() {
  const { data, commit, push } = useApp();
  const recent = [...data.assessments].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)).slice(0, 5);
  const self = data.athletes.find((athlete) => athlete.id === data.selfAthleteId) ?? null;
  const title = data.role === "athlete" ? (self ? self.name : "Choose your profile") : `Hello, ${data.personName.split(" ")[0] || "coach"}`;
  const count = data.role === "coach" ? data.athletes.length : data.assessments.filter((row) => row.athleteId === self?.id).length;

  function addSample() {
    commit((draft) => {
      for (const athlete of sampleAthletes()) {
        if (!draft.athletes.some((row) => row.id === athlete.id)) draft.athletes.push(athlete);
      }
      for (const consent of sampleConsents()) {
        if (!draft.consents.some((row) => row.id === consent.id)) draft.consents.push(consent);
      }
    });
  }

  return (
    <Screen
      edge
      brand
      kicker="On this device"
      title={title}
      lede="Guide the test, record every trial, and keep the best score. Nothing is uploaded."
      footer={
        data.role === "athlete" && !self ? (
          <Button onPress={() => push({ name: "athletes", purpose: "self" })}>Choose profile</Button>
        ) : (
          <View style={{ gap: 10 }}>
            <Button onPress={() => push({ name: "tests" })}>Start a test</Button>
            {data.role === "coach" ? (
              <Button tone="secondary" onPress={() => push({ name: "athletes", purpose: "manage" })}>Athletes</Button>
            ) : self ? (
              <Button tone="secondary" onPress={() => push({ name: "report", athleteId: self.id })}>My report</Button>
            ) : null}
          </View>
        )
      }
    >
      <View style={{ marginTop: 28, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
        <View>
          <Text style={{ fontWeight: "700", fontSize: 16, color: colors.ink }}>{data.role === "coach" ? "Athletes" : "Tests saved"}</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>{data.role === "coach" ? "Ready for a session" : "Your history on this phone"}</Text>
        </View>
        <Text style={{ fontSize: 56, fontWeight: "700", color: colors.orange, lineHeight: 60 }}>{count}</Text>
      </View>
      {data.athletes.length === 0 ? (
        <View style={{ marginTop: 28, gap: 16 }}>
          <Text style={{ color: colors.muted, lineHeight: 22 }}>Add athletes before the first session, or load a sample class to learn the flow.</Text>
          <Button tone="secondary" onPress={addSample}>Load a sample class</Button>
        </View>
      ) : null}
      {recent.length > 0 ? (
        <View style={{ marginTop: 28 }}>
          <Text style={{ fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase" }}>Recent</Text>
          {recent.map((assessment) => {
            const athlete = data.athletes.find((row) => row.id === assessment.athleteId);
            const test = getTest(assessment.testId);
            const attempts = data.attempts.filter((row) => row.assessmentId === assessment.id);
            const best = bestTrial(test, attempts);
            const score = best?.value == null ? "No valid trial" : formatValue(test, best.value);
            return (
              <Row
                key={assessment.id}
                badge={String(test.number).padStart(2, "0")}
                title={athlete?.name ?? "Athlete"}
                detail={`${test.name} · ${score}`}
                onPress={() => athlete && push({ name: "report", athleteId: athlete.id })}
              />
            );
          })}
        </View>
      ) : null}
      {self && ageBand(self.dob) ? (
        <Text style={{ marginTop: 16, color: colors.muted }}>{bandLabel(ageBand(self.dob)!)} · {ageInYears(self.dob)} years</Text>
      ) : null}
      <Pressable accessibilityRole="button" onPress={() => push({ name: "privacy" })} style={{ marginTop: 28, minHeight: 64, flexDirection: "row", alignItems: "center", gap: 14, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 16 }}>
        <ShieldIcon />
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: "700", fontSize: 17, color: colors.ink }}>Privacy</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>Results stay on this phone.</Text>
        </View>
        <ChevronIcon />
      </Pressable>
    </Screen>
  );
}
