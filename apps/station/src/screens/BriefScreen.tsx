import { Text, View } from "react-native";
import { useApp } from "../state";
import { attemptRule, getTest, routeForRun, variantLabel } from "../shared";
import { colors } from "../theme";
import { Banner, Button, Screen } from "../ui";

export function BriefScreen() {
  const { data, route, push, pop } = useApp();
  if (route.name !== "brief") return null;
  const test = getTest(route.testId);
  const self = data.role === "athlete" ? data.athletes.find((athlete) => athlete.id === data.selfAthleteId) : null;
  const variant = self ? variantLabel(test.id, self) : null;

  return (
    <Screen
      kicker={`Test ${String(test.number).padStart(2, "0")}`}
      title={test.name}
      lede={test.objective}
      onBack={pop}
      footer={
        self ? (
          test.twoAthletes ? (
            <Button disabled>Needs two athletes, from the teacher station</Button>
          ) : (
            <Button onPress={() => push(routeForRun(data, { testId: test.id, athleteId: self.id }))}>Start test</Button>
          )
        ) : (
          <View style={{ gap: 10 }}>
            <Button onPress={() => push({ name: "pick", testId: test.id, mode: test.twoAthletes ? "pair" : "one" })}>
              {test.twoAthletes ? "Choose two athletes" : "Choose athlete"}
            </Button>
            {test.twoAthletes ? null : (
              <Button tone="secondary" onPress={() => push({ name: "pick", testId: test.id, mode: "queue" })}>Class queue</Button>
            )}
          </View>
        )
      }
    >
      {variant ? <Banner>{variant}</Banner> : null}
      <Banner>{attemptRule(test)}</Banner>
      <Section title="Equipment" lines={test.equipment} />
      <Section title="Procedure" lines={test.procedure} numbered />
      <Text style={{ marginTop: 28, fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase", color: colors.ink }}>Scoring</Text>
      <Text style={{ marginTop: 8, lineHeight: 22, color: colors.ink }}>{test.scoring}</Text>
    </Screen>
  );
}

function Section({ title, lines, numbered = false }: { title: string; lines: string[]; numbered?: boolean }) {
  return (
    <View style={{ marginTop: 28 }}>
      <Text style={{ fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase", color: colors.ink }}>{title}</Text>
      {lines.map((line, index) => (
        <Text key={line} style={{ marginTop: 12, lineHeight: 22, color: colors.ink }}>
          {numbered ? `${index + 1}. ` : ""}
          {line}
        </Text>
      ))}
    </View>
  );
}
