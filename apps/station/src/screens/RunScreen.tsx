import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useApp } from "../state";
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
  type Athlete,
  type Method,
  type TestProtocol,
  type Validity,
} from "../shared";
import { uid } from "../storage";
import { colors } from "../theme";
import { Banner, Button, Chip, Field, Screen, TextField } from "../ui";

interface LocalTrial {
  value: number | null;
  validity: Validity;
  reasons: string[];
  faultGrant: boolean;
  method: Method;
  detail: string;
}

function tap() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
}

function useStopwatch() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [running, setRunning] = useState(false);
  const started = useRef(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setElapsedMs(Date.now() - started.current), 40);
    return () => clearInterval(id);
  }, [running]);
  return {
    seconds: elapsedMs / 1000,
    running,
    start() {
      started.current = Date.now();
      setElapsedMs(0);
      setRunning(true);
      tap();
    },
    pause() {
      const seconds = (Date.now() - started.current) / 1000;
      setElapsedMs(seconds * 1000);
      setRunning(false);
      tap();
      return seconds;
    },
    reset() {
      setRunning(false);
      setElapsedMs(0);
    },
  };
}

function useCountdown(total: number) {
  const [leftMs, setLeftMs] = useState(total * 1000);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const started = useRef(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const left = total * 1000 - (Date.now() - started.current);
      if (left <= 0) {
        setLeftMs(0);
        setRunning(false);
        setDone(true);
        tap();
        return;
      }
      setLeftMs(left);
    }, 40);
    return () => clearInterval(id);
  }, [running, total]);
  return {
    leftMs,
    running,
    done,
    start() {
      started.current = Date.now();
      setLeftMs(total * 1000);
      setDone(false);
      setRunning(true);
      tap();
    },
    reset() {
      setRunning(false);
      setDone(false);
      setLeftMs(total * 1000);
    },
  };
}

function toggleReason(current: string[], id: string) {
  return current.includes(id) ? current.filter((row) => row !== id) : [...current, id];
}

function ReasonPicker({ test, selected, onToggle }: { test: TestProtocol; selected: string[]; onToggle: (id: string) => void }) {
  if (test.reasons.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
      {test.reasons.map((reason) => (
        <Chip key={reason.id} label={reason.label} selected={selected.includes(reason.id)} onPress={() => onToggle(reason.id)} />
      ))}
    </View>
  );
}

function TrialLog({ test, trials }: { test: TestProtocol; trials: LocalTrial[] }) {
  if (trials.length === 0) return null;
  return (
    <View style={{ marginTop: 16 }}>
      {trials.map((trial, index) => (
        <Text key={`${index}-${trial.value}`} style={{ marginTop: 8, color: colors.ink }}>
          Trial {index + 1}
          {trial.method === "Manual" ? " · Manual" : ""} · {trial.value == null ? "—" : formatValue(test, trial.value)}
          {trial.validity === "invalid" ? " · out" : ""}
        </Text>
      ))}
    </View>
  );
}

function readingWarning(test: TestProtocol, value: number | null): string | null {
  if (value == null) return null;
  if (test.id === "height" && (value < 100 || value > 220)) return "Check this height against the stadiometer.";
  if (test.id === "weight" && (value < 20 || value > 160)) return "Check this weight against the scale.";
  return null;
}

function ReadingRun({ test, detail, onDirty, onFinish }: { test: TestProtocol; detail: string; onDirty: () => void; onFinish: (trials: LocalTrial[]) => void }) {
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [text, setText] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const parsed = parseNumber(text);
  const invalid = reasons.length > 0;
  const rounded = parsed == null ? null : roundTo(parsed, test.precision);
  const acceptable = rounded != null && valueAllowed(test, rounded);
  const open = canAddTrial(test, trials);
  const warning = readingWarning(test, rounded);

  function saveTrial() {
    if (!(invalid || acceptable)) return;
    setTrials((current) => [
      ...current,
      {
        value: acceptable ? rounded : null,
        validity: invalid ? "invalid" : "valid",
        reasons,
        faultGrant: test.extraAttemptOnFault && reasons.includes("fault"),
        method: "Manual",
        detail,
      },
    ]);
    setText("");
    setReasons([]);
    onDirty();
  }

  return (
    <View>
      <Text style={{ marginTop: 12, color: colors.muted }}>Trial {Math.min(trials.length + 1, maxAttempts(test, trials))} · up to {maxAttempts(test, trials)}</Text>
      <TrialLog test={test} trials={trials} />
      {open ? (
        <>
          <Field label={test.id === "medicine-ball" ? "Distance in centimetres" : `Reading (${test.unit})`} hint={test.id === "medicine-ball" ? "Whole centimetres. 435 is 4 m 35 cm." : detail || undefined}>
            <TextField value={text} onChangeText={setText} keyboard="decimal-pad" />
          </Field>
          {test.id === "medicine-ball" && acceptable && rounded != null ? <Text style={{ marginTop: 8, color: colors.muted }}>{formatValue(test, rounded)}</Text> : null}
          {warning ? <Banner warn>{warning}</Banner> : null}
          <ReasonPicker test={test} selected={reasons} onToggle={(id) => setReasons((current) => toggleReason(current, id))} />
          <View style={{ marginTop: 16 }}>
            <Button disabled={!(invalid || acceptable)} onPress={saveTrial}>Save trial</Button>
          </View>
        </>
      ) : null}
      {trials.length > 0 ? (
        <View style={{ marginTop: 12 }}>
          <Button tone={open ? "quiet" : "primary"} onPress={() => onFinish(trials)}>{open ? "End test with trials saved" : "Save result"}</Button>
        </View>
      ) : null}
    </View>
  );
}

function ReachRun({ test, onDirty, onFinish }: { test: TestProtocol; onDirty: () => void; onFinish: (trials: LocalTrial[]) => void }) {
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [standing, setStanding] = useState("");
  const [jump, setJump] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const standingCm = parseNumber(standing);
  const jumpCm = parseNumber(jump);
  const diff = standingCm != null && jumpCm != null ? reachDifference(standingCm, jumpCm) : null;
  const invalid = reasons.length > 0 || (standingCm != null && jumpCm != null && diff == null);
  const open = canAddTrial(test, trials);

  function saveTrial() {
    if (!(reasons.length > 0 || diff != null)) return;
    setTrials((current) => [
      ...current,
      {
        value: diff,
        validity: invalid ? "invalid" : "valid",
        reasons,
        faultGrant: false,
        method: "Manual",
        detail: standingCm != null && jumpCm != null ? `Standing reach ${Math.round(standingCm)} cm · jump reach ${Math.round(jumpCm)} cm` : "",
      },
    ]);
    setStanding("");
    setJump("");
    setReasons([]);
    onDirty();
  }

  return (
    <View>
      <TrialLog test={test} trials={trials} />
      {open ? (
        <>
          <Field label="Standing reach cm">
            <TextField value={standing} onChangeText={setStanding} keyboard="number-pad" />
          </Field>
          <Field label="Jump reach cm">
            <TextField value={jump} onChangeText={setJump} keyboard="number-pad" />
          </Field>
          <Text style={{ marginTop: 16, fontSize: 48, fontWeight: "700", color: colors.orange }}>{diff == null ? "—" : diff}</Text>
          <Text style={{ color: colors.muted }}>Centimetres of vertical jump</Text>
          {standingCm != null && jumpCm != null && diff == null ? <Banner warn>Jump reach has to be higher than standing reach.</Banner> : null}
          <ReasonPicker test={test} selected={reasons} onToggle={(id) => setReasons((current) => toggleReason(current, id))} />
          <View style={{ marginTop: 16 }}>
            <Button disabled={!(reasons.length > 0 || diff != null)} onPress={saveTrial}>Save trial</Button>
          </View>
        </>
      ) : null}
      {trials.length > 0 ? (
        <View style={{ marginTop: 12 }}>
          <Button tone={open ? "quiet" : "primary"} onPress={() => onFinish(trials)}>{open ? "End test with trials saved" : "Save result"}</Button>
        </View>
      ) : null}
    </View>
  );
}

function TimerRun({ test, athlete, onDirty, onFinish }: { test: TestProtocol; athlete: Athlete; onDirty: () => void; onFinish: (trials: LocalTrial[]) => void }) {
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
    const detail = [distance, laps.length ? `Laps ${laps.map((lap) => formatSeconds(lap)).join(" · ")}` : ""].filter(Boolean).join(". ");
    setTrials((current) => [...current, { value: usable ? value : null, validity: invalid ? "invalid" : "valid", reasons, faultGrant: false, method, detail }]);
    setReasons([]);
    setHeld(null);
    setManual("");
    setTyped(false);
    setLaps([]);
    watch.reset();
    onDirty();
  }

  return (
    <View>
      {distance ? <Banner>{`${distance}. One attempt. Mark a lap each time the athlete passes you.`}</Banner> : null}
      <TrialLog test={test} trials={trials} />
      {open ? (
        <>
          <Text style={{ marginTop: 12, fontSize: 64, fontWeight: "700", color: colors.ink }}>{formatSeconds(held ?? watch.seconds)}</Text>
          {laps.length > 0 ? <Text style={{ color: colors.muted }}>Laps: {laps.map((lap) => formatSeconds(lap)).join(" · ")}</Text> : null}
          {!watch.running && held == null && !typed ? <View style={{ marginTop: 16 }}><Button onPress={() => { setLaps([]); watch.start(); }}>Start</Button></View> : null}
          {watch.running ? (
            <View style={{ marginTop: 16, gap: 10 }}>
              {test.id === "endurance" ? <Button tone="secondary" onPress={() => setLaps((current) => [...current, roundTo(watch.seconds, 1)])}>Mark lap</Button> : null}
              <Button onPress={() => setHeld(roundTo(watch.pause(), 1))}>Stop</Button>
            </View>
          ) : null}
          {held != null ? (
            <View style={{ marginTop: 8 }}>
              <ReasonPicker test={test} selected={reasons} onToggle={(id) => setReasons((current) => toggleReason(current, id))} />
              <View style={{ marginTop: 12, gap: 10 }}>
                <Button onPress={() => remember(held, "Timer")}>Save trial</Button>
                <Button tone="secondary" onPress={() => { setHeld(null); watch.reset(); }}>Time it again</Button>
              </View>
            </View>
          ) : null}
          {!watch.running && held == null ? (
            <View style={{ marginTop: 8 }}>
              <Button tone="quiet" onPress={() => setTyped((value) => !value)}>{typed ? "Hide stopwatch entry" : "Type a stopwatch time"}</Button>
            </View>
          ) : null}
          {typed ? (
            <View>
              <Field label="Seconds, to 0.1">
                <TextField value={manual} onChangeText={setManual} keyboard="decimal-pad" />
              </Field>
              <View style={{ marginTop: 12 }}>
                <Button disabled={typedValue == null || !valueAllowed(test, roundTo(typedValue, 1))} onPress={() => remember(typedValue == null ? null : roundTo(typedValue, 1), "Manual")}>Save typed time</Button>
              </View>
            </View>
          ) : null}
        </>
      ) : null}
      {trials.length > 0 ? (
        <View style={{ marginTop: 12 }}>
          <Button tone={open ? "quiet" : "primary"} onPress={() => onFinish(trials)}>{open ? "End test with trials saved" : "Save result"}</Button>
        </View>
      ) : null}
    </View>
  );
}

function CounterRun({ test, athlete, onDirty, onFinish }: { test: TestProtocol; athlete: Athlete; onDirty: () => void; onFinish: (trials: LocalTrial[]) => void }) {
  const band = ageBand(athlete.dob);
  const seconds = band ? sitUpSeconds(band) : 30;
  const clock = useCountdown(seconds);
  const [trials, setTrials] = useState<LocalTrial[]>([]);
  const [count, setCount] = useState(0);
  const [fouls, setFouls] = useState(0);
  const [typed, setTyped] = useState(false);
  const [manual, setManual] = useState("");
  const open = canAddTrial(test, trials);
  const canRetry = open && trials.length === 0;
  const detail = `${fouls} foul rep${fouls === 1 ? "" : "s"} left out`;

  function pushTrial(trial: LocalTrial) {
    setTrials((current) => [...current, trial]);
    setCount(0);
    setFouls(0);
    clock.reset();
    onDirty();
  }

  return (
    <View>
      <Banner>{`${seconds} seconds. A partner holds the feet. A foul rep is not counted.`}</Banner>
      <TrialLog test={test} trials={trials} />
      {open && !typed ? (
        <>
          <Text style={{ marginTop: 12, fontSize: 64, fontWeight: "700" }}>{clock.running || clock.done ? count : seconds}</Text>
          <Text style={{ color: colors.muted }}>{clock.done ? `Time. ${detail}` : clock.running ? `${Math.ceil(clock.leftMs / 1000)} seconds left · ${detail}` : "Seconds on the clock"}</Text>
          {!clock.running && !clock.done ? (
            <View style={{ marginTop: 16, gap: 8 }}>
              <Button onPress={clock.start}>{trials.some((trial) => trial.reasons.includes("unfair")) ? "Start retrial" : "Start the clock"}</Button>
              <Button tone="quiet" onPress={() => setTyped(true)}>Type the count instead</Button>
            </View>
          ) : null}
          {clock.running ? (
            <View style={{ marginTop: 16, gap: 10 }}>
              <Button onPress={() => setCount((value) => value + 1)}>Count rep</Button>
              <Button tone="secondary" onPress={() => setFouls((value) => value + 1)}>Foul, do not count</Button>
            </View>
          ) : null}
          {clock.done ? (
            <View style={{ marginTop: 16, gap: 10 }}>
              <Button onPress={() => pushTrial({ value: count, validity: "valid", reasons: [], faultGrant: false, method: "Counter", detail })}>Use this count</Button>
              {canRetry ? <Button tone="secondary" onPress={() => pushTrial({ value: count, validity: "invalid", reasons: ["unfair"], faultGrant: false, method: "Counter", detail: "Tester marked the trial unfair" })}>Unfair trial, run again</Button> : null}
            </View>
          ) : null}
        </>
      ) : null}
      {typed && open ? (
        <View>
          <Field label="Correct sit-ups">
            <TextField value={manual} onChangeText={setManual} keyboard="number-pad" />
          </Field>
          <View style={{ marginTop: 12 }}>
            <Button
              disabled={!valueAllowed(test, Math.round(parseNumber(manual) ?? -1))}
              onPress={() => pushTrial({ value: Math.round(parseNumber(manual) ?? 0), validity: "valid", reasons: [], faultGrant: false, method: "Manual", detail: "Counted by the tester" })}
            >
              Save typed count
            </Button>
          </View>
        </View>
      ) : null}
      {trials.length > 0 && !open ? <View style={{ marginTop: 16 }}><Button onPress={() => onFinish(trials)}>Save result</Button></View> : null}
    </View>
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
  const [lanes, setLanes] = useState([
    { athleteId: athlete.id, name: athlete.name, seconds: null as number | null, reasons: [] as string[], stopped: false },
    { athleteId: partner.id, name: partner.name, seconds: null as number | null, reasons: [] as string[], stopped: false },
  ]);
  const doneTrials = saved.length / 2;
  const open = doneTrials < test.baseAttempts;

  function stopLane(athleteId: string) {
    const seconds = roundTo(watch.seconds, 1);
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
    <View>
      <Banner>Both athletes start on one signal. Stop each lane when that athlete finishes.</Banner>
      <Text style={{ marginTop: 12, fontSize: 64, fontWeight: "700" }}>{formatSeconds(watch.seconds)}</Text>
      <Text style={{ color: colors.muted }}>Trial {Math.min(doneTrials + 1, test.baseAttempts)} of {test.baseAttempts}</Text>
      {open ? (
        <View style={{ marginTop: 16, gap: 12 }}>
          {lanes.map((lane) => (
            <View key={lane.athleteId} style={{ borderWidth: 1.5, borderColor: colors.line, borderRadius: 16, padding: 14 }}>
              <Text style={{ fontWeight: "700", fontSize: 17 }}>{lane.name}</Text>
              <Text style={{ color: colors.muted, marginTop: 4 }}>{lane.seconds == null ? "Running" : formatSeconds(lane.seconds)}</Text>
              <ReasonPicker
                test={test}
                selected={lane.reasons}
                onToggle={(id) => setLanes((current) => current.map((row) => row.athleteId === lane.athleteId ? { ...row, reasons: toggleReason(row.reasons, id) } : row))}
              />
              <View style={{ marginTop: 10 }}>
                <Button tone="secondary" disabled={!watch.running || lane.stopped} onPress={() => stopLane(lane.athleteId)}>{`Stop ${lane.name.split(" ")[0]}`}</Button>
              </View>
            </View>
          ))}
          <Button disabled={watch.running || lanes.some((lane) => lane.stopped)} onPress={watch.start}>{watch.running ? "Clock running" : "Start both"}</Button>
          <Button disabled={!lanes.every((lane) => lane.stopped)} onPress={saveTrial}>Save this trial</Button>
        </View>
      ) : null}
      {saved.length > 0 ? (
        <View style={{ marginTop: 16 }}>
          <Button onPress={() => onFinish(saved)}>{open ? "End test with trials saved" : "Save both results"}</Button>
        </View>
      ) : null}
    </View>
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
        <Text>The athlete for this test is missing.</Text>
      </Screen>
    );
  }
  const person = athlete;

  function finish(records: { athleteId: string; trials: LocalTrial[] }[]) {
    if (saving.current || records.every((record) => record.trials.length === 0)) return;
    saving.current = true;
    const ids = records.map(() => uid());
    const capturedAt = new Date().toISOString();
    commit((draft) => {
      records.forEach((record, index) => {
        const who = draft.athletes.find((row) => row.id === record.athleteId);
        draft.assessments.push({
          id: ids[index],
          athleteId: record.athleteId,
          testId: test.id,
          assessorName: draft.personName,
          variant: who ? variantLabel(test.id, who) : null,
          capturedAt,
          syncStatus: "on-device",
        });
        record.trials.forEach((trial, trialIndex) => {
          draft.attempts.push({ id: uid(), assessmentId: ids[index], trial: trialIndex + 1, ...trial });
        });
      });
    });
    replace({ name: "review", assessmentIds: ids, testId: test.id, queueIds: page.queueIds, queueIndex: page.queueIndex });
  }

  return (
    <Screen
      kicker={page.queueIds ? `Queue ${(page.queueIndex ?? 0) + 1} of ${page.queueIds.length}` : "Trial"}
      title={test.name}
      lede={`${person.name}${partner ? ` and ${partner.name}` : ""}`}
      onBack={() => (dirty ? setAskLeave(true) : pop())}
    >
      {variant ? <Banner>{variant}</Banner> : null}
      {askLeave ? (
        <View style={{ marginTop: 16, gap: 10 }}>
          <Text>Leave without saving this test?</Text>
          <Button tone="secondary" onPress={() => setAskLeave(false)}>Stay</Button>
          <Button onPress={pop}>Leave</Button>
        </View>
      ) : null}
      {test.twoAthletes && partner ? (
        <ShuttleRun
          test={test}
          athlete={person}
          partner={partner}
          onDirty={() => setDirty(true)}
          onFinish={(rows) => {
            const ids = [...new Set(rows.map((row) => row.athleteId))];
            finish(ids.map((athleteId) => ({
              athleteId,
              trials: rows.filter((row) => row.athleteId === athleteId).map((row) => ({
                value: row.value,
                validity: row.validity,
                reasons: row.reasons,
                faultGrant: row.faultGrant,
                method: row.method,
                detail: row.detail,
              })),
            })));
          }}
        />
      ) : null}
      {!test.twoAthletes && test.capture === "reach" ? <ReachRun test={test} onDirty={() => setDirty(true)} onFinish={(trials) => finish([{ athleteId: person.id, trials }])} /> : null}
      {!test.twoAthletes && test.capture === "timer" ? <TimerRun test={test} athlete={person} onDirty={() => setDirty(true)} onFinish={(trials) => finish([{ athleteId: person.id, trials }])} /> : null}
      {!test.twoAthletes && test.capture === "counter" ? <CounterRun test={test} athlete={person} onDirty={() => setDirty(true)} onFinish={(trials) => finish([{ athleteId: person.id, trials }])} /> : null}
      {!test.twoAthletes && test.capture === "reading" ? <ReadingRun test={test} detail={variant ?? ""} onDirty={() => setDirty(true)} onFinish={(trials) => finish([{ athleteId: person.id, trials }])} /> : null}
    </Screen>
  );
}
