import { Share, Text, View } from "react-native";
import { useApp } from "../state";
import { TESTS, bestTrial, formatValue, getTest } from "../shared";
import { colors } from "../theme";
import { Button, Screen } from "../ui";

export function ReportScreen() {
  const { data, route, pop } = useApp();
  if (route.name !== "report") return null;
  const athlete = data.athletes.find((row) => row.id === route.athleteId);
  if (!athlete) {
    return (
      <Screen title="Report" onBack={pop}>
        <Text>That athlete is not on this phone.</Text>
      </Screen>
    );
  }

  const lines = TESTS.map((test) => {
    const attempts = data.assessments
      .filter((row) => row.athleteId === athlete.id && row.testId === test.id)
      .flatMap((session) => data.attempts.filter((attempt) => attempt.assessmentId === session.id));
    const best = bestTrial(test, attempts);
    return `${test.number}. ${test.name}: ${best?.value == null ? "not assessed" : formatValue(test, best.value)}`;
  });

  return (
    <Screen
      kicker={athlete.externalId}
      title={athlete.name}
      lede={`${athlete.organisation} · recorded by ${data.personName || "the station"}`}
      onBack={pop}
      footer={
        <Button
          tone="secondary"
          onPress={() => {
            void Share.share({ message: `${athlete.name}\n${lines.join("\n")}` });
          }}
        >
          Share report
        </Button>
      }
    >
      {TESTS.map((test) => {
        const sessions = data.assessments
          .filter((row) => row.athleteId === athlete.id && row.testId === test.id)
          .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
        const allAttempts = sessions.flatMap((session) => data.attempts.filter((attempt) => attempt.assessmentId === session.id));
        const best = bestTrial(test, allAttempts);
        return (
          <View key={test.id} style={{ marginTop: 28 }}>
            <Text style={{ fontSize: 13, fontWeight: "700", letterSpacing: 1.1, textTransform: "uppercase" }}>
              {String(test.number).padStart(2, "0")} · {test.name}
            </Text>
            <Text style={{ marginTop: 8, fontSize: 40, fontWeight: "700", color: colors.orange }}>{best?.value == null ? "—" : formatValue(test, best.value)}</Text>
            <Text style={{ color: colors.muted, marginTop: 4 }}>{sessions.length === 0 ? "Not assessed" : "Personal best on this phone"}</Text>
            {sessions.map((session) => {
              const attempts = data.attempts.filter((attempt) => attempt.assessmentId === session.id).sort((a, b) => a.trial - b.trial);
              const sessionBest = bestTrial(getTest(test.id), attempts);
              return (
                <Text key={session.id} style={{ marginTop: 8, color: colors.muted, lineHeight: 20 }}>
                  {new Date(session.capturedAt).toLocaleString()} · {session.variant ?? "No variant"} ·{" "}
                  {sessionBest?.value == null ? "no valid score" : formatValue(test, sessionBest.value)} · {sessionBest?.method ?? ""}
                </Text>
              );
            })}
          </View>
        );
      })}
    </Screen>
  );
}
