import { useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import {
  ageBand,
  canAddTrial,
  enduranceMetres,
  formatSeconds,
  formatValue,
  getTest,
  maxAttempts,
  parseNumber,
  reachDifference,
  roundTo,
  sitUpSeconds,
  valueAllowed,
  variantLabel,
} from "../domain/protocol";
import type { Athlete, Method, TestProtocol, Validity } from "../domain/types";
import { Banner, Button, Field, Screen } from "../ui/ui";

interface LocalTrial {
  value: number | null;
  validity: Validity;
  reasons: string[];
  faultGrant: boolean;
  method: Method;
  detail: string;
}

function useStopwatch() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [running, setRunning] = useState(false);
  const started = useRef(0);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setElapsedMs(performance.now() - started.current);
    }, 40);
    return () => window.clearInterval(id);
  }, [running]);

  return {
    elapsedMs,
    running,
    start() {
      started.current = performance.now();
      setElapsedMs(0);
      setRunning(true);
      navigator.vibrate?.(15);
    },
    pause() {
      const ms = performance.now() - started.current;
      setElapsedMs(ms);
      setRunning(false);
      navigator.vibrate?.(15);
      return ms;
    },
    reset() {
      setRunning(false);
      setElapsedMs(0);
    },
  };
}

function useCountdown(seconds: number) {
  const [leftMs, setLeftMs] = useState(seconds * 1000);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const started = useRef(0);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const left = seconds * 1000 - (performance.now() - started.current);
      if (left <= 0) {
        setLeftMs(0);
        setRunning(false);
        setDone(true);
        navigator.vibrate?.([20, 40, 20]);
        return;
      }
      setLeftMs(left);
    }, 40);
    return () => window.clearInterval(id);
  }, [running, seconds]);

  return {
    leftMs,
    running,
    done,
    start() {
      started.current = performance.now();
      setLeftMs(seconds * 1000);
      setDone(false);
      setRunning(true);
      navigator.vibrate?.(15);
    },
    reset() {
      setRunning(false);
      setDone(false);
      setLeftMs(seconds * 1000);
    },
  };
}

function toggleReason(current: string[], id: string): string[] {
  return current.includes(id) ? current.filter((row) => row !== id) : [...current, id];
}

function Rules({ test }: { test: TestProtocol }) {
  return (
    <details className="rules">
      <summary>Protocol rules</summary>
      <ul>
        {test.procedure.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
    </details>
  );
}

function ReasonPicker({
  test,
  selected,
  onToggle,
}: {
  test: TestProtocol;
  selected: string[];
  onToggle: (id: string) => void;
}) {
  if (test.reasons.length === 0) return null;
  return (
    <div className="chips" role="group" aria-label="Fouls">
      {test.reasons.map((reason) => (
        <button
          key={reason.id}
          type="button"
          className="chip"
          aria-pressed={selected.includes(reason.id)}
          onClick={() => onToggle(reason.id)}
        >
          {reason.label}
        </button>
      ))}
    </div>
  );
}

function TrialLog({ test, trials }: { test: TestProtocol; trials: LocalTrial[] }) {
  if (trials.length === 0) return null;
  return (
    <div className="trial-list">
      {trials.map((trial, index) => (
        <div className="trial" key={`${index}-${trial.value}`}>
          <span>
            Trial {index + 1}
            {trial.method === "Manual" ? " · Manual" : ""}
          </span>
          <b>
            {trial.value == null ? "—" : formatValue(test, trial.value)}
            {trial.validity === "invalid" ? " · out" : ""}
          </b>
        </div>
      ))}
    </div>
  );
}

function readingWarning(test: TestProtocol, value: number | null): string | null {
  if (value == null) return null;
  if (test.id === "height" && (value < 100 || value > 220)) return "Check this height against the stadiometer.";
  if (test.id === "weight" && (value < 20 || value > 160)) return "Check this weight against the scale.";
  return null;
}

function ReadingRun({
  test,
  detail,
  onDirty,
  onFinish,
}: {
  test: TestProtocol;
  detail: string;
  onDirty: () => void;
  onFinish: (trials: LocalTrial[]) => void;
}) {
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [text, setText] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const parsed = parseNumber(text);
  const invalid = reasons.length > 0;
  const rounded = parsed == null ? null : roundTo(parsed, test.precision);
  const acceptable = rounded != null && valueAllowed(test, rounded);
  const canSave = invalid || acceptable;
  const open = canAddTrial(test, trials);

  function saveTrial() {
    if (!canSave) return;
    const next: LocalTrial[] = [
      ...trials,
      {
        value: acceptable ? rounded : null,
        validity: invalid ? "invalid" : "valid",
        reasons,
        faultGrant: test.extraAttemptOnFault && reasons.includes("fault"),
        method: "Manual",
        detail,
      },
    ];
    setTrials(next);
    setText("");
    setReasons([]);
    onDirty();
  }

  return (
    <>
      <p className="meta">
        Trial {Math.min(trials.length + 1, maxAttempts(test, trials))} · up to {maxAttempts(test, trials)}
      </p>
      <TrialLog test={test} trials={trials} />
      {open ? (
        <>
          <Field
            label={test.id === "medicine-ball" ? "Distance in centimetres" : `Reading (${test.unit})`}
            hint={test.id === "medicine-ball" ? "Whole centimetres. 435 is 4 m 35 cm." : detail || undefined}
          >
            <input inputMode="decimal" value={text} onChange={(event) => setText(event.target.value)} />
          </Field>
          {test.id === "medicine-ball" && acceptable && rounded != null ? <p className="meta">{formatValue(test, rounded)}</p> : null}
          {readingWarning(test, rounded) ? <Banner tone="warn">{readingWarning(test, rounded)}</Banner> : null}
          <ReasonPicker test={test} selected={reasons} onToggle={(id) => setReasons((current) => toggleReason(current, id))} />
          <div className="stack">
            <Button disabled={!canSave} onClick={saveTrial}>
              Save trial
            </Button>
          </div>
        </>
      ) : null}
      {trials.length > 0 ? (
        <div className="stack">
          {open ? (
            <Button tone="quiet" onClick={() => onFinish(trials)}>
              End test with trials saved
            </Button>
          ) : (
            <Button onClick={() => onFinish(trials)}>Save result</Button>
          )}
        </div>
      ) : null}
      <Rules test={test} />
    </>
  );
}

function ReachRun({
  test,
  onDirty,
  onFinish,
}: {
  test: TestProtocol;
  onDirty: () => void;
  onFinish: (trials: LocalTrial[]) => void;
}) {
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [standing, setStanding] = useState("");
  const [jump, setJump] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const standingCm = parseNumber(standing);
  const jumpCm = parseNumber(jump);
  const diff = standingCm != null && jumpCm != null ? reachDifference(standingCm, jumpCm) : null;
  const invalid = reasons.length > 0 || (standingCm != null && jumpCm != null && diff == null);
  const open = canAddTrial(test, trials);
  const canSave = reasons.length > 0 || diff != null;

  function saveTrial() {
    if (!canSave) return;
    setTrials((current) => [
      ...current,
      {
        value: diff,
        validity: invalid ? "invalid" : "valid",
        reasons,
        faultGrant: false,
        method: "Manual",
        detail:
          standingCm != null && jumpCm != null
            ? `Standing reach ${Math.round(standingCm)} cm · jump reach ${Math.round(jumpCm)} cm`
            : "",
      },
    ]);
    setStanding("");
    setJump("");
    setReasons([]);
    onDirty();
  }

  return (
    <>
      <TrialLog test={test} trials={trials} />
      {open ? (
        <>
          <div className="split">
            <Field label="Standing reach cm">
              <input inputMode="numeric" value={standing} onChange={(event) => setStanding(event.target.value)} />
            </Field>
            <Field label="Jump reach cm">
              <input inputMode="numeric" value={jump} onChange={(event) => setJump(event.target.value)} />
            </Field>
          </div>
          <p className="score">
            <em>{diff == null ? "—" : diff}</em>
            <span>Centimetres of vertical jump</span>
          </p>
          {standingCm != null && jumpCm != null && diff == null ? (
            <Banner tone="warn">Jump reach has to be higher than standing reach.</Banner>
          ) : null}
          <ReasonPicker test={test} selected={reasons} onToggle={(id) => setReasons((current) => toggleReason(current, id))} />
          <div className="stack">
            <Button disabled={!canSave} onClick={saveTrial}>
              Save trial
            </Button>
          </div>
        </>
      ) : null}
      {trials.length > 0 ? (
        <div className="stack">
          {open ? (
            <Button tone="quiet" onClick={() => onFinish(trials)}>
              End test with trials saved
            </Button>
          ) : (
            <Button onClick={() => onFinish(trials)}>Save result</Button>
          )}
        </div>
      ) : null}
      <Rules test={test} />
    </>
  );
}

function TimerRun({
  test,
  athlete,
  onDirty,
  onFinish,
}: {
  test: TestProtocol;
  athlete: Athlete;
  onDirty: () => void;
  onFinish: (trials: LocalTrial[]) => void;
}) {
  const watch = useStopwatch();
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [reasons, setReasons] = useState<string[]>([]);
  const [held, setHeld] = useState<number | null>(null);
  const [manual, setManual] = useState("");
  const [typed, setTyped] = useState(false);
  const [laps, setLaps] = useState<number[]>([]);
  const band = ageBand(athlete.dob);
  const metres = test.id === "endurance" && band ? enduranceMetres(band) : null;
  const open = canAddTrial(test, trials);
  const typedValue = parseNumber(manual);
  const distance = metres == null ? "" : metres === 800 ? "800 m" : "1.6 km";

  function remember(value: number | null, method: Method) {
    const invalid = reasons.length > 0;
    const usable = value != null && valueAllowed(test, value);
    if (!invalid && !usable) return;
    setTrials((current) => [
      ...current,
      {
        value: usable ? value : null,
        validity: invalid ? "invalid" : "valid",
        reasons,
        faultGrant: false,
        method,
        detail: [distance, laps.length ? `Laps ${laps.map((lap) => formatSeconds(lap)).join(" · ")}` : ""].filter(Boolean).join(". "),
      },
    ]);
    setReasons([]);
    setHeld(null);
    setManual("");
    setTyped(false);
    setLaps([]);
    watch.reset();
    onDirty();
  }

  return (
    <>
      {distance ? <Banner>{distance}. One attempt. Mark a lap each time the athlete passes you.</Banner> : null}
      <TrialLog test={test} trials={trials} />
      {open ? (
        <>
          <p className="clock" aria-live="polite">
            {formatSeconds((held ?? watch.elapsedMs) / (held == null ? 1000 : 1))}
          </p>
          {laps.length > 0 ? <p className="meta">Laps: {laps.map((lap) => formatSeconds(lap)).join(" · ")}</p> : null}
          <div className="stack">
            {!watch.running && held == null && !typed ? (
              <Button
                onClick={() => {
                  setLaps([]);
                  watch.start();
                }}
              >
                Start
              </Button>
            ) : null}
            {watch.running ? (
              <>
                {test.id === "endurance" ? (
                  <Button
                    tone="secondary"
                    onClick={() => setLaps((current) => [...current, roundTo(watch.elapsedMs / 1000, 1)])}
                  >
                    Mark lap
                  </Button>
                ) : null}
                <Button
                  onClick={() => {
                    const ms = watch.pause();
                    setHeld(roundTo(ms / 1000, 1));
                  }}
                >
                  Stop
                </Button>
              </>
            ) : null}
            {held != null ? (
              <>
                <ReasonPicker test={test} selected={reasons} onToggle={(id) => setReasons((current) => toggleReason(current, id))} />
                <Button onClick={() => remember(held, "Timer")}>Save trial</Button>
                <Button
                  tone="secondary"
                  onClick={() => {
                    setHeld(null);
                    watch.reset();
                  }}
                >
                  Time it again
                </Button>
              </>
            ) : null}
            {!watch.running && held == null ? (
              <Button tone="quiet" onClick={() => setTyped((value) => !value)}>
                {typed ? "Hide stopwatch entry" : "Type a stopwatch time"}
              </Button>
            ) : null}
            {typed ? (
              <>
                <Field label="Seconds, to 0.1">
                  <input inputMode="decimal" value={manual} onChange={(event) => setManual(event.target.value)} />
                </Field>
                <Button
                  disabled={typedValue == null || !valueAllowed(test, roundTo(typedValue, 1))}
                  onClick={() => remember(typedValue == null ? null : roundTo(typedValue, 1), "Manual")}
                >
                  Save typed time
                </Button>
              </>
            ) : null}
          </div>
        </>
      ) : null}
      {trials.length > 0 ? (
        <div className="stack">
          {open ? (
            <Button tone="quiet" onClick={() => onFinish(trials)}>
              End test with trials saved
            </Button>
          ) : (
            <Button onClick={() => onFinish(trials)}>Save result</Button>
          )}
        </div>
      ) : null}
      <Rules test={test} />
    </>
  );
}

function CounterRun({
  test,
  athlete,
  onDirty,
  onFinish,
}: {
  test: TestProtocol;
  athlete: Athlete;
  onDirty: () => void;
  onFinish: (trials: LocalTrial[]) => void;
}) {
  const band = ageBand(athlete.dob);
  const seconds = band ? sitUpSeconds(band) : 30;
  const clock = useCountdown(seconds);
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [count, setCount] = useState(0);
  const [fouls, setFouls] = useState(0);
  const [typed, setTyped] = useState(false);
  const [manual, setManual] = useState("");
  const open = canAddTrial(test, trials);
  const retryLeft = open && trials.some((trial) => trial.reasons.includes("unfair"));
  const canRetry = open && trials.length === 0;

  function pushTrial(trial: LocalTrial) {
    setTrials((current) => [...current, trial]);
    setCount(0);
    setFouls(0);
    clock.reset();
    onDirty();
  }

  const detail = `${fouls} foul rep${fouls === 1 ? "" : "s"} left out`;

  return (
    <>
      <Banner>
        {seconds} seconds. A partner holds the feet. A foul rep is not counted.
      </Banner>
      <TrialLog test={test} trials={trials} />
      {open && !typed ? (
        <>
          <p className="clock" aria-live="polite">
            {clock.running || clock.done ? count : seconds}
          </p>
          <p className="meta">
            {clock.done ? `Time. ${detail}` : clock.running ? `${Math.ceil(clock.leftMs / 1000)} seconds left · ${detail}` : "Seconds on the clock"}
          </p>
          <div className="stack">
            {!clock.running && !clock.done ? (
              <Button onClick={clock.start}>{retryLeft ? "Start retrial" : "Start the clock"}</Button>
            ) : null}
            {clock.running ? (
              <>
                <Button onClick={() => setCount((value) => value + 1)}>Count rep</Button>
                <Button tone="secondary" onClick={() => setFouls((value) => value + 1)}>
                  Foul, do not count
                </Button>
              </>
            ) : null}
            {clock.done ? (
              <>
                <Button
                  onClick={() =>
                    pushTrial({
                      value: count,
                      validity: "valid",
                      reasons: [],
                      faultGrant: false,
                      method: "Counter",
                      detail,
                    })
                  }
                >
                  Use this count
                </Button>
                {canRetry ? (
                  <Button
                    tone="secondary"
                    onClick={() =>
                      pushTrial({
                        value: count,
                        validity: "invalid",
                        reasons: ["unfair"],
                        faultGrant: false,
                        method: "Counter",
                        detail: "Tester marked the trial unfair",
                      })
                    }
                  >
                    Unfair trial, run again
                  </Button>
                ) : null}
              </>
            ) : null}
            {!clock.running && !clock.done ? (
              <Button tone="quiet" onClick={() => setTyped(true)}>
                Type the count instead
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      {typed && open ? (
        <div className="stack">
          <Field label="Correct sit-ups">
            <input inputMode="numeric" value={manual} onChange={(event) => setManual(event.target.value)} />
          </Field>
          <Button
            disabled={!valueAllowed(test, Math.round(parseNumber(manual) ?? -1))}
            onClick={() =>
              pushTrial({
                value: Math.round(parseNumber(manual) ?? 0),
                validity: "valid",
                reasons: [],
                faultGrant: false,
                method: "Manual",
                detail: "Counted by the tester",
              })
            }
          >
            Save typed count
          </Button>
        </div>
      ) : null}
      {trials.length > 0 && !open ? (
        <div className="stack">
          <Button onClick={() => onFinish(trials)}>Save result</Button>
        </div>
      ) : null}
      <Rules test={test} />
    </>
  );
}

function ShuttleRun({
  test,
  athlete,
  partner,
  onDirty,
  onFinish,
}: {
  test: TestProtocol;
  athlete: Athlete;
  partner: Athlete;
  onDirty: () => void;
  onFinish: (rows: Array<LocalTrial & { athleteId: string }>) => void;
}) {
  const watch = useStopwatch();
  const [saved, setSaved] = useState<Array<LocalTrial & { athleteId: string }>>([]);
  const [lanes, setLanes] = useState(() => [
    { athleteId: athlete.id, name: athlete.name, seconds: null as number | null, reasons: [] as string[], stopped: false },
    { athleteId: partner.id, name: partner.name, seconds: null as number | null, reasons: [] as string[], stopped: false },
  ]);
  const doneTrials = saved.length / 2;
  const open = doneTrials < test.baseAttempts;

  function stopLane(athleteId: string) {
    const seconds = roundTo(watch.elapsedMs / 1000, 1);
    const next = lanes.map((lane) => (lane.athleteId === athleteId ? { ...lane, seconds, stopped: true } : lane));
    setLanes(next);
    if (next.every((lane) => lane.stopped)) watch.pause();
  }

  function saveTrial() {
    if (!lanes.every((lane) => lane.stopped)) return;
    setSaved((current) => [
      ...current,
      ...lanes.map((lane) => ({
        athleteId: lane.athleteId,
        value: lane.seconds,
        validity: lane.reasons.length > 0 ? ("invalid" as const) : ("valid" as const),
        reasons: lane.reasons,
        faultGrant: false,
        method: "Timer" as const,
        detail: "",
      })),
    ]);
    setLanes((current) => current.map((lane) => ({ ...lane, seconds: null, reasons: [], stopped: false })));
    watch.reset();
    onDirty();
  }

  return (
    <>
      <Banner>Both athletes start on one signal. Stop each lane when that athlete finishes.</Banner>
      <p className="clock" aria-live="polite">
        {formatSeconds(watch.elapsedMs / 1000)}
      </p>
      <p className="meta">
        Trial {Math.min(doneTrials + 1, test.baseAttempts)} of {test.baseAttempts}
      </p>
      {open ? (
        <div className="pair">
          {lanes.map((lane) => (
            <div className="lane" key={lane.athleteId}>
              <strong>{lane.name}</strong>
              <p className="meta">{lane.seconds == null ? "Running" : formatSeconds(lane.seconds)}</p>
              <ReasonPicker
                test={test}
                selected={lane.reasons}
                onToggle={(id) =>
                  setLanes((current) =>
                    current.map((row) =>
                      row.athleteId === lane.athleteId ? { ...row, reasons: toggleReason(row.reasons, id) } : row,
                    ),
                  )
                }
              />
              <div className="stack">
                <Button tone="secondary" disabled={!watch.running || lane.stopped} onClick={() => stopLane(lane.athleteId)}>
                  Stop {lane.name.split(" ")[0]}
                </Button>
              </div>
            </div>
          ))}
          <Button onClick={watch.running ? undefined : watch.start} disabled={watch.running || lanes.some((lane) => lane.stopped)}>
            {watch.running ? "Clock running" : "Start both"}
          </Button>
          <Button disabled={!lanes.every((lane) => lane.stopped)} onClick={saveTrial}>
            Save this trial
          </Button>
        </div>
      ) : null}
      {saved.length > 0 ? (
        <div className="stack">
          <Button onClick={() => onFinish(saved)}>{open ? "End test with trials saved" : "Save both results"}</Button>
        </div>
      ) : null}
      <Rules test={test} />
    </>
  );
}

export function RunScreen() {
  const { data, route, pop, replace, commit } = useApp();
  const [dirty, setDirty] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  const saving = useRef(false);
  if (route.name !== "run") return null;
  const page = route;
  const test = getTest(page.testId);
  const athlete = data.athletes.find((row) => row.id === page.athleteId);
  const partner = data.athletes.find((row) => row.id === page.partnerId);
  const variant = athlete ? variantLabel(test.id, athlete) : null;

  if (!athlete || (test.twoAthletes && !partner)) {
    return (
      <Screen title="Cannot start" onBack={pop}>
        <p className="empty">The athlete for this test is missing.</p>
      </Screen>
    );
  }

  function leave() {
    if (dirty) {
      setAskLeave(true);
      return;
    }
    pop();
  }

  function finishOne(trials: LocalTrial[]) {
    finish([{ athleteId: athlete!.id, trials }]);
  }

  function finish(records: { athleteId: string; trials: LocalTrial[] }[]) {
    if (saving.current) return;
    if (records.every((record) => record.trials.length === 0)) return;
    saving.current = true;
    const ids = records.map(() => crypto.randomUUID());
    const capturedAt = new Date().toISOString();
    commit((draft) => {
      records.forEach((record, index) => {
        const person = draft.athletes.find((row) => row.id === record.athleteId);
        draft.assessments.push({
          id: ids[index],
          athleteId: record.athleteId,
          testId: test.id,
          assessorName: draft.personName,
          variant: person ? variantLabel(test.id, person) : null,
          capturedAt,
          syncStatus: "on-device",
        });
        record.trials.forEach((trial, trialIndex) => {
          draft.attempts.push({
            id: crypto.randomUUID(),
            assessmentId: ids[index],
            trial: trialIndex + 1,
            ...trial,
          });
        });
      });
    });
    replace({
      name: "review",
      assessmentIds: ids,
      testId: test.id,
      queueIds: page.queueIds,
      queueIndex: page.queueIndex,
    });
  }

  const queueLabel = page.queueIds ? `Queue ${(page.queueIndex ?? 0) + 1} of ${page.queueIds.length}` : "Trial";

  return (
    <Screen
      kicker={queueLabel}
      title={test.name}
      lede={`${athlete.name}${partner ? ` and ${partner.name}` : ""}`}
      onBack={leave}
    >
      {variant ? <Banner>{variant}</Banner> : null}
      {askLeave ? (
        <div className="confirm">
          <p>Leave without saving this test?</p>
          <div className="actions">
            <Button tone="secondary" onClick={() => setAskLeave(false)}>
              Stay
            </Button>
            <Button onClick={pop}>Leave</Button>
          </div>
        </div>
      ) : null}
      {test.twoAthletes && partner ? (
        <ShuttleRun
          test={test}
          athlete={athlete}
          partner={partner}
          onDirty={() => setDirty(true)}
          onFinish={(rows) => {
            const ids = [...new Set(rows.map((row) => row.athleteId))];
            finish(
              ids.map((athleteId) => ({
                athleteId,
                trials: rows
                  .filter((row) => row.athleteId === athleteId)
                  .map((row) => ({
                    value: row.value,
                    validity: row.validity,
                    reasons: row.reasons,
                    faultGrant: row.faultGrant,
                    method: row.method,
                    detail: row.detail,
                  })),
              })),
            );
          }}
        />
      ) : null}
      {!test.twoAthletes && test.capture === "reach" ? (
        <ReachRun test={test} onDirty={() => setDirty(true)} onFinish={finishOne} />
      ) : null}
      {!test.twoAthletes && test.capture === "timer" ? (
        <TimerRun test={test} athlete={athlete} onDirty={() => setDirty(true)} onFinish={finishOne} />
      ) : null}
      {!test.twoAthletes && test.capture === "counter" ? (
        <CounterRun test={test} athlete={athlete} onDirty={() => setDirty(true)} onFinish={finishOne} />
      ) : null}
      {!test.twoAthletes && test.capture === "reading" ? (
        <ReadingRun test={test} detail={variant ?? ""} onDirty={() => setDirty(true)} onFinish={finishOne} />
      ) : null}
    </Screen>
  );
}
