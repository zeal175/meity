"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n";
import type { AttemptEvent, Validity } from "@/lib/types";
import { beep, countdown, silence, TONES, unlockAudio, vibrate } from "@/lib/vision/audio";
import { keepAwake } from "@/lib/vision/sensors";

export interface TimerResult {
  value: number | null;
  validity: Validity;
  invalidReason: string | null;
  feedback: string;
  modelVersion: string;
  durationMs: number | null;
  events: AttemptEvent[];
  metrics: Record<string, number | string | boolean | null>;
  source: "timer" | "gps";
}

type Mode = "laps" | "gps";
type Phase = "setup" | "countdown" | "running" | "done";

interface Fix {
  t: number;
  lat: number;
  lon: number;
  acc: number;
}

const TIMER_MODEL = "lap-timer-1";
const GPS_MODEL = "gps-distance-1";
/** Fixes worse than this are ignored. */
const MAX_ACCURACY_M = 25;
/** Faster than any 800 m runner: a jump in position this fast is GPS noise. */
const MAX_SPEED = 10;

function metres(a: Fix, b: Fix): number {
  const R = 6371008.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatClock(ms: number, decimals = 1): string {
  const total = Math.max(0, ms) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${minutes}:${seconds.toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0")}`;
}

export function EnduranceTimer({
  title,
  distanceM,
  gpsOption = false,
  onClose,
  onResult,
}: {
  title: string;
  distanceM: number;
  /** Offers GPS timing beside the coach timer. Off for KHOJ results: the handbook says stopwatch. */
  gpsOption?: boolean;
  onClose: () => void;
  onResult: (result: TimerResult) => void;
}) {
  const t = useT();
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<Mode>("laps");
  const [track, setTrack] = useState(400);
  const [phase, setPhase] = useState<Phase>("setup");
  const [now, setNow] = useState(0);
  const [laps, setLaps] = useState<number[]>([]);
  const [countLeft, setCountLeft] = useState<number | null>(null);
  const [gps, setGps] = useState<{ acc: number | null; distance: number; error: string }>({ acc: null, distance: 0, error: "" });
  const startRef = useRef<number | null>(null);
  const runRef = useRef<{ cancel: () => void } | null>(null);
  const watchRef = useRef<number | null>(null);
  const fixesRef = useRef<Fix[]>([]);
  const distanceRef = useRef(0);
  const lastFixRef = useRef<Fix | null>(null);
  const rejectedRef = useRef(0);
  const finishedRef = useRef(false);
  const phaseRef = useRef<Phase>("setup");
  const lapsRef = useRef<number[]>([]);

  const lapTarget = Math.max(1, Math.round(distanceM / track));

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    let release: (() => void) | null = null;
    let cancelled = false;
    void keepAwake().then((fn) => {
      if (cancelled) fn();
      else release = fn;
    });
    return () => {
      cancelled = true;
      release?.();
      runRef.current?.cancel();
      silence();
      if (watchRef.current != null) navigator.geolocation?.clearWatch(watchRef.current);
    };
  }, []);

  // Running clock.
  useEffect(() => {
    if (phase !== "running") return;
    let raf = 0;
    const loop = () => {
      setNow(performance.now());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // GPS watch while in GPS mode.
  useEffect(() => {
    if (mode !== "gps" || !mounted) return;
    if (!navigator.geolocation) {
      setGps((g) => ({ ...g, error: t("This phone has no location service.") }));
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (position) => {
        const fix: Fix = {
          t: performance.now() - (Date.now() - position.timestamp),
          lat: position.coords.latitude,
          lon: position.coords.longitude,
          acc: position.coords.accuracy,
        };
        setGps((g) => ({ ...g, acc: Math.round(fix.acc), error: "" }));
        onFix(fix);
      },
      (error) => {
        setGps((g) => ({
          ...g,
          error: error.code === error.PERMISSION_DENIED ? t("Location permission is off. Allow it for AthleteVision, or use the coach timer.") : t("Waiting for GPS…"),
        }));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    watchRef.current = id;
    return () => {
      navigator.geolocation.clearWatch(id);
      watchRef.current = null;
    };
    // onFix reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mounted, t]);

  function setPhaseBoth(next: Phase) {
    phaseRef.current = next;
    setPhase(next);
  }

  function onFix(fix: Fix) {
    if (phaseRef.current !== "running" || startRef.current == null || finishedRef.current) return;
    if (fix.acc > MAX_ACCURACY_M) {
      rejectedRef.current += 1;
      return;
    }
    const last = lastFixRef.current;
    if (!last) {
      lastFixRef.current = fix;
      fixesRef.current.push(fix);
      return;
    }
    const dt = (fix.t - last.t) / 1000;
    if (dt <= 0) return;
    const step = metres(last, fix);
    if (step / dt > MAX_SPEED) {
      rejectedRef.current += 1;
      return;
    }
    // Ignore jitter smaller than the fixes' own uncertainty when barely moving.
    if (step < Math.min(fix.acc, last.acc) * 0.25 && step / dt < 0.8) return;
    const before = distanceRef.current;
    distanceRef.current += step;
    lastFixRef.current = fix;
    fixesRef.current.push(fix);
    setGps((g) => ({ ...g, distance: distanceRef.current }));
    if (distanceRef.current >= distanceM) {
      // Finish between the two fixes, assuming even speed over the last step.
      const f = (distanceM - before) / step;
      const finishAt = last.t + f * (fix.t - last.t);
      finish(finishAt, "gps");
    }
  }

  async function start() {
    await unlockAudio();
    finishedRef.current = false;
    lapsRef.current = [];
    setLaps([]);
    fixesRef.current = [];
    lastFixRef.current = null;
    distanceRef.current = 0;
    rejectedRef.current = 0;
    setGps((g) => ({ ...g, distance: 0 }));
    setPhaseBoth("countdown");
    const run = countdown(3, (left) => {
      setCountLeft(left);
      if (left === 0) {
        setPhaseBoth("running");
        vibrate(80);
      }
    });
    runRef.current = run;
    startRef.current = run.go;
  }

  function startNow() {
    void unlockAudio();
    finishedRef.current = false;
    lapsRef.current = [];
    setLaps([]);
    startRef.current = performance.now();
    beep(TONES.go);
    setPhaseBoth("running");
  }

  function lap() {
    if (phaseRef.current !== "running" || startRef.current == null) return;
    const at = performance.now();
    vibrate(30);
    beep(TONES.mark);
    const next = [...lapsRef.current, at];
    lapsRef.current = next;
    setLaps(next);
    if (next.length >= lapTarget) finish(at, "timer", next);
  }

  function undoLap() {
    const next = lapsRef.current.slice(0, -1);
    lapsRef.current = next;
    setLaps(next);
  }

  function finish(at: number, source: "timer" | "gps", lapTimes: number[] = lapsRef.current) {
    if (finishedRef.current || startRef.current == null) return;
    finishedRef.current = true;
    beep(TONES.stop);
    vibrate([60, 60, 60]);
    setPhaseBoth("done");
    const startAt = startRef.current;
    const totalMs = at - startAt;
    const events: AttemptEvent[] = [];
    if (source === "timer") {
      let prev = startAt;
      lapTimes.forEach((lapAt, i) => {
        events.push({ t: lapAt - startAt, kind: "lap", label: `Lap ${i + 1}: ${formatClock(lapAt - prev, 1)}`, ok: true, value: Math.round((lapAt - prev) / 100) / 10 });
        prev = lapAt;
      });
    } else {
      const fixes = fixesRef.current;
      let run = 0;
      let mark = 200;
      for (let i = 1; i < fixes.length; i++) {
        run += metres(fixes[i - 1], fixes[i]);
        while (run >= mark && mark < distanceM) {
          events.push({ t: fixes[i].t - startAt, kind: "split", label: `${mark} m`, ok: true, value: Math.round((fixes[i].t - startAt) / 100) / 10 });
          mark += 200;
        }
      }
    }
    const completeLaps = source === "timer" ? lapTimes.length >= lapTarget : distanceRef.current >= distanceM;
    const fixes = fixesRef.current;
    const meanAcc = fixes.length ? fixes.reduce((a, f) => a + f.acc, 0) / fixes.length : null;
    onResult({
      value: completeLaps ? Math.round(totalMs / 100) / 10 : null,
      validity: completeLaps ? "valid" : "invalid",
      invalidReason: completeLaps ? null : "Did not finish",
      feedback:
        source === "timer"
          ? completeLaps
            ? `Timed by the app clock from GO to the last lap tap (${lapTarget} × ${track} m).`
            : `Stopped after ${lapTimes.length} of ${lapTarget} laps.`
          : `GPS distance ${Math.round(distanceRef.current)} m from ${fixes.length} fixes (mean accuracy ${meanAcc == null ? "—" : Math.round(meanAcc)} m). GPS can be a few metres out; the coach timer is the reference.`,
      modelVersion: source === "timer" ? TIMER_MODEL : GPS_MODEL,
      durationMs: Math.round(totalMs),
      events,
      metrics:
        source === "timer"
          ? { laps: lapTimes.length, lapTarget, trackM: track }
          : { distanceM: Math.round(distanceRef.current), fixes: fixes.length, rejectedFixes: rejectedRef.current, meanAccuracyM: meanAcc == null ? null : Math.round(meanAcc) },
      source,
    });
  }

  function stopEarly() {
    if (phaseRef.current === "countdown") {
      runRef.current?.cancel();
      setPhaseBoth("setup");
      return;
    }
    finish(performance.now(), mode === "gps" ? "gps" : "timer");
  }

  if (!mounted) return null;
  const elapsed = phase === "running" && startRef.current != null ? Math.max(0, now - startRef.current) : 0;
  const gpsReady = gps.acc != null && gps.acc <= MAX_ACCURACY_M;

  return createPortal(
    <div className="capture timer" role="dialog" aria-modal="true" aria-label={title}>
      <header className="capture-top">
        <button className="cam-close" type="button" onClick={onClose} aria-label={t("Close timer")}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M7 7l10 10M17 7L7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <div className="capture-title">
          <p>{title}</p>
          <span>{mode === "laps" ? t("Coach timer · {n} × {m} m", { n: lapTarget, m: track }) : t("GPS · athlete carries the phone")}</span>
        </div>
      </header>

      <div className="timer-body">
        {phase === "setup" ? (
          <div className="timer-setup">
            {gpsOption ? (
              <div className="segment" role="radiogroup" aria-label={t("Timing method")}>
                <button type="button" className={mode === "laps" ? "is-on" : ""} onClick={() => setMode("laps")} aria-pressed={mode === "laps"}>
                  {t("Coach timer")}
                </button>
                <button type="button" className={mode === "gps" ? "is-on" : ""} onClick={() => setMode("gps")} aria-pressed={mode === "gps"}>
                  {t("GPS")}
                </button>
              </div>
            ) : null}
            {mode === "laps" ? (
              <>
                <p className="timer-help">{t("Start on the signal, tap LAP each time the athlete crosses the line. The clock stops on the last lap.")}</p>
                <div className="segment" role="radiogroup" aria-label={t("Track")}>
                  {[200, 400, distanceM].map((m) => (
                    <button key={m} type="button" className={track === m ? "is-on" : ""} onClick={() => setTrack(m)} aria-pressed={track === m}>
                      {m === distanceM ? t("Single loop") : `${m} m`}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p className="timer-help">{t("The athlete carries the phone with the screen on. Timing starts on GO and stops at {d} m.", { d: distanceM })}</p>
                <p className={gpsReady ? "timer-gps is-ok" : "timer-gps"}>
                  {gps.error || (gps.acc == null ? t("Waiting for GPS…") : t("GPS accuracy ±{m} m", { m: gps.acc }))}
                </p>
              </>
            )}
            <div className="capture-actions" style={{ justifyContent: "center" }}>
              <button className="cam-primary" type="button" onClick={() => void start()} disabled={mode === "gps" && !gpsReady}>
                {t("3-2-1 GO")}
              </button>
              {mode === "laps" ? (
                <button className="cam-text" type="button" onClick={startNow}>
                  {t("Start now")}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {phase === "countdown" && countLeft != null && countLeft > 0 ? <div className="capture-count" key={countLeft}>{countLeft}</div> : null}

        {phase === "running" || phase === "done" ? (
          <div className="timer-run">
            <b className="timer-clock">{formatClock(elapsed, 1)}</b>
            {mode === "laps" ? (
              <p className="timer-sub">
                {t("Lap {n} of {total}", { n: Math.min(laps.length + 1, lapTarget), total: lapTarget })}
                {laps.length ? ` · ${t("last")} ${formatClock(laps[laps.length - 1] - (laps[laps.length - 2] ?? startRef.current ?? 0), 1)}` : ""}
              </p>
            ) : (
              <p className="timer-sub">
                {Math.round(gps.distance)} / {distanceM} m · ±{gps.acc ?? "—"} m
              </p>
            )}
            {mode === "laps" && phase === "running" ? (
              <button className="timer-lap" type="button" onClick={lap}>
                {laps.length + 1 >= lapTarget ? t("FINISH") : t("LAP")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <footer className="capture-bottom">
        {phase === "running" || phase === "countdown" ? (
          <>
            {mode === "laps" && laps.length ? (
              <button className="cam-text" type="button" onClick={undoLap}>
                {t("Undo lap")}
              </button>
            ) : (
              <span className="capture-spacer" />
            )}
            <button className="cam-shutter is-on" type="button" onClick={stopEarly} aria-label={t("Stop")}>
              <span />
            </button>
            <span className="capture-under">{phase === "countdown" ? t("Cancel") : t("Stop (did not finish)")}</span>
          </>
        ) : null}
      </footer>
    </div>,
    document.body,
  );
}
