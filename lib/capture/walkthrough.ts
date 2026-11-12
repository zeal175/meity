/**
 * Pure rules for which CaptureScreen panels are on screen together.
 * Keeps the recorder walkthrough testable without mounting the camera.
 */

export type CaptureUiStage =
  | "opening"
  | "setup"
  | "calibrate"
  | "ready"
  | "announce"
  | "countdown"
  | "running"
  | "finishing"
  | "error";

export interface WalkthroughInput {
  stage: CaptureUiStage;
  wrongWay: boolean;
  hasCalibrationSteps: boolean;
  calibrated: boolean;
  source: "camera" | "file";
  lowFps: boolean;
  hasNotice: boolean;
  orientation: "portrait" | "landscape";
}

export interface WalkthroughPanel {
  id: "orient" | "setup" | "calibrate" | "error" | "announce" | "fps" | "notice" | "ready" | "running";
  /** Primary / secondary actions the panel must expose for a usable walkthrough. */
  actions: string[];
}

export interface WalkthroughView {
  /** Full-screen instructional card that blocks setup / marking until the phone is held correctly. */
  showOrientBlock: boolean;
  showSetup: boolean;
  showCalibrate: boolean;
  showError: boolean;
  showAnnounce: boolean;
  showReadyChrome: boolean;
  showRunningChrome: boolean;
  showChips: boolean;
  showFpsHint: boolean;
  showNotice: boolean;
  /** Taps on the video must not place marks while the orient card is up. */
  blockMarking: boolean;
  panels: WalkthroughPanel[];
}

const ACTIVE: ReadonlySet<CaptureUiStage> = new Set(["announce", "countdown", "running"]);

/** Which panels the coach should see for this capture state. */
export function walkthroughView(input: WalkthroughInput): WalkthroughView {
  const { stage, wrongWay, hasCalibrationSteps, calibrated, source, lowFps, hasNotice, orientation } = input;
  const guiding = stage === "setup" || stage === "calibrate" || stage === "ready";
  const showOrientBlock = wrongWay && guiding;
  const showSetup = !showOrientBlock && stage === "setup";
  const showCalibrate = !showOrientBlock && stage === "calibrate" && hasCalibrationSteps;
  const showError = stage === "error";
  const showAnnounce = stage === "announce";
  const showReadyChrome = !showOrientBlock && stage === "ready";
  const showRunningChrome = stage === "countdown" || stage === "running";
  const showChips = stage !== "setup" && stage !== "opening" && stage !== "error" && stage !== "finishing" && !showOrientBlock;
  const showFpsHint = !wrongWay && lowFps && (stage === "ready" || ACTIVE.has(stage));
  const showNotice = hasNotice && (stage === "ready" || stage === "calibrate") && !showOrientBlock;

  const panels: WalkthroughPanel[] = [];
  if (showOrientBlock) {
    panels.push({
      id: "orient",
      actions: ["close", orientation === "portrait" ? "hold-upright" : "turn-sideways"],
    });
  }
  if (showSetup) {
    panels.push({
      id: "setup",
      actions: ["close", hasCalibrationSteps && !calibrated ? "mark-setup" : "continue"],
    });
  }
  if (showCalibrate) {
    panels.push({
      id: "calibrate",
      actions: ["back-to-setup", "undo", "move-card"],
    });
  }
  if (showError) panels.push({ id: "error", actions: source === "camera" ? ["close", "try-again"] : ["close"] });
  if (showAnnounce) panels.push({ id: "announce", actions: ["skip"] });
  if (showFpsHint) panels.push({ id: "fps", actions: ["dismiss"] });
  if (showNotice) panels.push({ id: "notice", actions: ["dismiss"] });
  if (showReadyChrome) {
    panels.push({
      id: "ready",
      actions: source === "file" ? ["start"] : hasCalibrationSteps ? ["re-mark", "start"] : ["start"],
    });
  }
  if (showRunningChrome) panels.push({ id: "running", actions: ["cancel", "stop"] });

  return {
    showOrientBlock,
    showSetup,
    showCalibrate,
    showError,
    showAnnounce,
    showReadyChrome,
    showRunningChrome,
    showChips,
    showFpsHint,
    showNotice,
    blockMarking: showOrientBlock || stage !== "calibrate",
    panels,
  };
}

/** Instructional cards must not stack on top of each other. */
export function assertExclusiveGuide(view: WalkthroughView): string | null {
  const guides = [view.showOrientBlock, view.showSetup, view.showCalibrate, view.showError, view.showAnnounce].filter(Boolean);
  if (guides.length > 1) return "guide-card-overlap";
  return null;
}
