/**
 * Recorder walkthrough UX checks: which panels show together, and that every panel
 * exposes the actions a coach needs (close, continue, undo, skip, …).
 */
import { assertExclusiveGuide, walkthroughView, type CaptureUiStage, type WalkthroughInput } from "../lib/capture/walkthrough";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

function view(partial: Partial<WalkthroughInput> & Pick<WalkthroughInput, "stage">) {
  return walkthroughView({
    wrongWay: false,
    hasCalibrationSteps: true,
    calibrated: false,
    source: "camera",
    lowFps: false,
    hasNotice: false,
    orientation: "landscape",
    ...partial,
  });
}

function requireActions(stage: CaptureUiStage, panelId: string, actions: string[], input: Partial<WalkthroughInput> = {}) {
  const v = view({ stage, ...input });
  const panel = v.panels.find((p) => p.id === panelId);
  assert(panel, `${stage}: missing panel ${panelId}`);
  for (const action of actions) {
    assert(panel!.actions.includes(action), `${stage}/${panelId}: missing action "${action}" (have ${panel!.actions.join(", ")})`);
  }
}

let checks = 0;

// Orient block replaces setup / calibrate — no stacked popups like the Sit-and-reach screenshot.
{
  const blocked = view({ stage: "calibrate", wrongWay: true, orientation: "landscape" });
  assert(blocked.showOrientBlock, "wrong hold during calibrate shows orient card");
  assert(!blocked.showCalibrate, "calibrate card hidden while orient card is up");
  assert(blocked.blockMarking, "marking blocked while orient card is up");
  assert(assertExclusiveGuide(blocked) == null, "orient + calibrate must not stack");
  requireActions("calibrate", "orient", ["close", "turn-sideways"], { wrongWay: true, orientation: "landscape" });
  checks += 1;
}

{
  const blocked = view({ stage: "setup", wrongWay: true, orientation: "portrait" });
  assert(blocked.showOrientBlock && !blocked.showSetup, "setup yields to upright orient card");
  requireActions("setup", "orient", ["close", "hold-upright"], { wrongWay: true, orientation: "portrait" });
  checks += 1;
}

// Happy-path panels and required buttons.
requireActions("setup", "setup", ["close", "mark-setup"]);
requireActions("setup", "setup", ["close", "continue"], { calibrated: true });
requireActions("calibrate", "calibrate", ["back-to-setup", "undo", "move-card"]);
requireActions("error", "error", ["close", "try-again"]);
requireActions("error", "error", ["close"], { source: "file" });
requireActions("announce", "announce", ["skip"]);
requireActions("ready", "ready", ["re-mark", "start"]);
requireActions("ready", "ready", ["start"], { hasCalibrationSteps: false });
requireActions("running", "running", ["cancel", "stop"]);
checks += 1;

{
  const fps = view({ stage: "ready", lowFps: true });
  assert(fps.showFpsHint, "low fps shows dismissible hint");
  requireActions("ready", "fps", ["dismiss"], { lowFps: true });
  checks += 1;
}

{
  const notice = view({ stage: "calibrate", hasNotice: true });
  assert(notice.showNotice, "notice shows dismiss control");
  requireActions("calibrate", "notice", ["dismiss"], { hasNotice: true });
  checks += 1;
}

// No two guide cards at once across common transitions.
for (const stage of ["setup", "calibrate", "ready", "announce", "error"] as CaptureUiStage[]) {
  for (const wrongWay of [false, true]) {
    const v = view({ stage, wrongWay, orientation: "landscape" });
    const err = assertExclusiveGuide(v);
    assert(err == null, `${stage} wrongWay=${wrongWay}: ${err}`);
  }
}
checks += 1;

// After rotating to the right hold, calibrate is allowed again.
{
  const ok = view({ stage: "calibrate", wrongWay: false });
  assert(ok.showCalibrate && !ok.showOrientBlock && !ok.blockMarking, "correct hold unlocks marking");
  checks += 1;
}

console.log(`check-capture-ui: ${checks} groups passed`);
