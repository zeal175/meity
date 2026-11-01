import { useApp } from "../state";
import { TESTS } from "../shared";
import { Row, Screen } from "../ui";

export function TestsScreen() {
  const { push, pop } = useApp();
  return (
    <Screen
      title="Fitness battery"
      kicker="10 tests"
      lede="Height and weight come from instruments. The long run is a stopwatch. Every other score is entered from the trial, with fouls left out."
      onBack={pop}
    >
      {TESTS.map((test) => (
        <Row
          key={test.id}
          badge={String(test.number).padStart(2, "0")}
          title={test.name}
          detail={test.measures}
          onPress={() => push({ name: "brief", testId: test.id })}
        />
      ))}
    </Screen>
  );
}
