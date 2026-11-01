import { Text, View } from "react-native";
import { useApp } from "../state";
import { bestTrial, feedbackLines, formatValue, getTest, routeForRun } from "../shared";
import { colors } from "../theme";
import { Button, Screen } from "../ui";

export function ReviewScreen() {
  const { data, route, replace, reset } = useApp();
  if (route.name !== "review") return null;
  const page = route;
  const test = getTest(page.testId);
  const more = page.queueIds != null && (page.queueIndex ?? 0) + 1 < page.queueIds.length;

  function nextAthlete() {
    if (!page.queueIds) {
      reset({ name: "home" });
      return;
    }
    const queueIndex = (page.queueIndex ?? 0) + 1;
    if (queueIndex >= page.queueIds.length) {
      reset({ name: "home" });
      return;
    }
    replace(routeForRun(data, { testId: page.testId, athleteId: page.queueIds[queueIndex], queueIds: page.queueIds, queueIndex }));
  }

  return (
    <Screen
      kicker="Result"
      title={test.name}
      lede="The best valid trial is the score. Fouls stay on the record and do not count."
      onBack={() => reset({ name: "home" })}
      footer={
        <View style={{ gap: 10 }}>
          <Button onPress={more ? nextAthlete : () => reset({ name: "home" })}>{more ? "Next athlete" : "Done"}</Button>
          <Button
            tone="secondary"
            onPress={() => {
              const first = data.assessments.find((row) => row.id === page.assessmentIds[0]);
              if (first) replace({ name: "report", athleteId: first.athleteId });
            }}
          >
            Open report
          </Button>
        </View>
      }
    >
      {page.assessmentIds.map((assessmentId) => {
        const assessment = data.assessments.find((row) => row.id === assessmentId);
        const athlete = data.athletes.find((row) => row.id === assessment?.athleteId);
        const attempts = data.attempts.filter((row) => row.assessmentId === assessmentId).sort((a, b) => a.trial - b.trial);
        const best = bestTrial(test, attempts);
        return (
          <View key={assessmentId} style={{ marginTop: 28 }}>
            <Text style={{ fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase" }}>{athlete?.name ?? "Athlete"}</Text>
            <Text style={{ marginTop: 8, fontSize: 48, fontWeight: "700", color: colors.orange }}>{best?.value == null ? "—" : formatValue(test, best.value)}</Text>
            <Text style={{ color: colors.muted, marginTop: 6 }}>
              {best ? `Best valid trial · ${best.method}` : "No valid trial"}
              {assessment?.variant ? ` · ${assessment.variant}` : ""}
            </Text>
            {attempts.map((attempt) => (
              <Text key={attempt.id} style={{ marginTop: 10, color: colors.ink }}>
                Trial {attempt.trial} · {attempt.method}
                {attempt.validity === "invalid" ? " · not counted" : ""} · {attempt.value == null ? "—" : formatValue(test, attempt.value)}
              </Text>
            ))}
            {attempts.flatMap((attempt) => feedbackLines(attempt.reasons)).map((line) => (
              <Text key={line} style={{ marginTop: 8, color: colors.muted, lineHeight: 20 }}>{line}</Text>
            ))}
            <Text style={{ marginTop: 12, color: colors.muted }}>Saved on this phone. Not uploaded.</Text>
          </View>
        );
      })}
    </Screen>
  );
}
