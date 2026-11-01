import { useApp } from "../app/context";
import { TESTS } from "../domain/protocol";
import { ChevronIcon } from "../ui/icons";
import { Screen } from "../ui/ui";

export function TestsScreen() {
  const { push, pop } = useApp();
  return (
    <Screen
      title="Fitness battery"
      kicker="10 tests"
      lede="Height and weight come from instruments. The long run is a stopwatch. Every other score is entered from the trial, with fouls left out."
      onBack={pop}
    >
      <div className="list">
        {TESTS.map((test) => (
          <button key={test.id} type="button" className="row" onClick={() => push({ name: "brief", testId: test.id })}>
            <span className="num">{String(test.number).padStart(2, "0")}</span>
            <span className="copy">
              <strong>{test.name}</strong>
              <p>{test.measures}</p>
            </span>
            <ChevronIcon />
          </button>
        ))}
      </div>
    </Screen>
  );
}
