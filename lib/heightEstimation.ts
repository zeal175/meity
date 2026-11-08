import type { PoseLandmarker, PoseLandmarkerResult } from "@mediapipe/tasks-vision";
import type { HeightCalibration } from "./types";

export interface HeightEstimationResult {
  success: boolean;
  heightCm?: number;
  pixelHeight?: number;
  headTopY?: number;
  feetLineY?: number;
  qualityScore?: number;
  annotatedImageUrl?: string;
  cleanImageUrl?: string;
  errorMessage?: string;
  validationDetails?: {
    fullBodyVisible: boolean;
    feetAligned: boolean;
    multiplePeople: boolean;
    landmarkVisibilityAvg: number;
    headTopY: number;
    feetLineY: number;
  };
}

interface ComponentStats {
  id: number;
  minY: number;
  area: number;
}

interface PersonSilhouette {
  headTopY: number;
  landmarkVisibilityAvg: number;
  anklePixelY: number;
  multiplePeople: boolean;
}

type DetectionResult =
  | { success: true; person: PersonSilhouette }
  | { success: false; errorMessage: string };

let landmarkerPromise: Promise<PoseLandmarker> | null = null;

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.0/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

export async function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (typeof window === "undefined") {
    throw new Error("Height estimation requires a browser.");
  }
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { FilesetResolver, PoseLandmarker: PoseLandmarkerFactory } =
        await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
      const options = {
        baseOptions: { modelAssetPath: MODEL_URL },
        runningMode: "IMAGE" as const,
        numPoses: 2,
        outputSegmentationMasks: true,
      };

      try {
        return await PoseLandmarkerFactory.createFromOptions(fileset, {
          ...options,
          baseOptions: { ...options.baseOptions, delegate: "GPU" },
        });
      } catch (gpuError) {
        console.warn("Height estimation GPU initialization failed; retrying on CPU.", gpuError);
        try {
          return await PoseLandmarkerFactory.createFromOptions(fileset, {
            ...options,
            baseOptions: { ...options.baseOptions, delegate: "CPU" },
          });
        } catch (cpuError) {
          throw new Error(
            `MediaPipe could not initialize on GPU or CPU. ${
              cpuError instanceof Error ? cpuError.message : String(cpuError)
            }`,
          );
        }
      }
    })().catch((error: unknown) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
}

function morphologicalOpen(binary: Uint8Array, width: number, height: number): Uint8Array {
  const eroded = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const index = row + x;
      if (
        binary[index] === 1 &&
        binary[index - 1] === 1 &&
        binary[index + 1] === 1 &&
        binary[index - width] === 1 &&
        binary[index + width] === 1
      ) {
        eroded[index] = 1;
      }
    }
  }

  const opened = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      if (eroded[row + x] === 1) {
        opened[row + x] = 1;
        opened[row + x - 1] = 1;
        opened[row + x + 1] = 1;
        opened[row - width + x] = 1;
        opened[row + width + x] = 1;
      }
    }
  }
  return opened;
}

function findConnectedComponents(
  binary: Uint8Array,
  width: number,
  height: number,
): { labels: Int32Array; stats: ComponentStats[] } {
  const labels = new Int32Array(width * height);
  const stats: ComponentStats[] = [];
  const queue = new Int32Array(width * height);
  let nextLabel = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = y * width + x;
      if (binary[start] !== 1 || labels[start] !== 0) continue;

      nextLabel += 1;
      labels[start] = nextLabel;
      let head = 0;
      let tail = 0;
      let minY = y;
      let area = 0;
      queue[tail++] = start;

      while (head < tail) {
        const index = queue[head++];
        const cy = Math.floor(index / width);
        const cx = index % width;
        minY = Math.min(minY, cy);
        area += 1;

        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const neighbor = ny * width + nx;
            if (binary[neighbor] === 1 && labels[neighbor] === 0) {
              labels[neighbor] = nextLabel;
              queue[tail++] = neighbor;
            }
          }
        }
      }
      stats.push({ id: nextLabel, minY, area });
    }
  }
  return { labels, stats };
}

async function detectPerson(canvas: HTMLCanvasElement): Promise<DetectionResult> {
  let landmarker: PoseLandmarker;
  try {
    landmarker = await getPoseLandmarker();
  } catch (error) {
    return {
      success: false,
      errorMessage: `MediaPipe could not start: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  let result: PoseLandmarkerResult | undefined;
  try {
    result = landmarker.detect(canvas);
    if (!result.landmarks.length || !result.segmentationMasks?.length) {
      return {
        success: false,
        errorMessage: "No full-body pose and silhouette were detected. Improve lighting and include the whole body.",
      };
    }

    const landmarks = result.landmarks[0];
    if (result.landmarks.length > 1 && (result.landmarks[1]?.[0]?.visibility ?? 0) > 0.6) {
      return {
        success: false,
        errorMessage: "More than one person was detected. Keep only the athlete in the frame.",
      };
    }

    const requiredIndices = [0, 11, 12, 27, 28];
    let visibilitySum = 0;
    for (const index of requiredIndices) {
      const visibility = landmarks[index]?.visibility ?? 0;
      if (visibility < 0.5) {
        return {
          success: false,
          errorMessage: "The head, shoulders, and both ankles must be clearly visible. Reframe and try again.",
        };
      }
      visibilitySum += visibility;
    }

    const mask = result.segmentationMasks[0];
    const width = mask.width;
    const height = mask.height;
    const values = mask.getAsFloat32Array();
    if (!width || !height || values.length !== width * height) {
      return { success: false, errorMessage: "MediaPipe returned an invalid body silhouette. Please retry." };
    }
    const binary = new Uint8Array(values.length);
    for (let index = 0; index < values.length; index += 1) {
      binary[index] = values[index] > 0.5 ? 1 : 0;
    }

    const { labels, stats } = findConnectedComponents(morphologicalOpen(binary, width, height), width, height);
    if (!stats.length) {
      return {
        success: false,
        errorMessage: "The athlete silhouette could not be isolated. Improve lighting and background contrast.",
      };
    }

    const hits = new Array<number>(stats.length + 1).fill(0);
    for (const landmark of landmarks) {
      const x = Math.floor(landmark.x * width);
      const y = Math.floor(landmark.y * height);
      if (x >= 0 && x < width && y >= 0 && y < height) {
        const component = labels[y * width + x];
        if (component > 0) hits[component] += 1;
      }
    }

    let selectedId = 0;
    let selectedHits = 0;
    for (let index = 1; index < hits.length; index += 1) {
      if (hits[index] > selectedHits) {
        selectedHits = hits[index];
        selectedId = index;
      }
    }
    const selected =
      selectedId > 0
        ? stats.find((component) => component.id === selectedId)
        : [...stats].sort((a, b) => b.area - a.area)[0];
    if (!selected) {
      return { success: false, errorMessage: "The athlete silhouette could not be isolated. Please retry." };
    }

    const headTopY = Math.round((selected.minY / height) * canvas.height);
    if (headTopY <= 2 || selected.minY <= 2) {
      return {
        success: false,
        errorMessage: "The top of the head is cut off. Move farther from the camera and capture again.",
      };
    }

    const anklePixelY =
      (((landmarks[27]?.y ?? 0) + (landmarks[28]?.y ?? 0)) / 2) * canvas.height;
    return {
      success: true,
      person: {
        headTopY,
        landmarkVisibilityAvg: Math.round((visibilitySum / requiredIndices.length) * 100),
        anklePixelY,
        multiplePeople: result.landmarks.length > 1,
      },
    };
  } catch (error) {
    return {
      success: false,
      errorMessage: `Height inference failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    result?.close();
  }
}

function drawMeasurementOverlay(
  canvas: HTMLCanvasElement,
  headTopY: number,
  feetLineY: number,
  heightCm: number,
  feetLineFrac: number,
): string {
  const overlay = document.createElement("canvas");
  overlay.width = canvas.width;
  overlay.height = canvas.height;
  const context = overlay.getContext("2d");
  if (!context) return canvas.toDataURL("image/jpeg", 0.95);

  context.drawImage(canvas, 0, 0);
  context.save();
  context.strokeStyle = "#00e676";
  context.lineWidth = Math.max(3, Math.round(overlay.width / 240));
  context.setLineDash([12, 6]);
  context.beginPath();
  context.moveTo(0, feetLineY);
  context.lineTo(overlay.width, feetLineY);
  context.stroke();
  context.restore();

  context.save();
  context.strokeStyle = "#ffd600";
  context.lineWidth = Math.max(3, Math.round(overlay.width / 240));
  context.beginPath();
  context.moveTo(0, headTopY);
  context.lineTo(overlay.width, headTopY);
  context.stroke();
  context.font = `bold ${Math.max(14, Math.round(overlay.width / 36))}px sans-serif`;
  context.textBaseline = "bottom";
  context.fillStyle = "rgba(0, 0, 0, 0.75)";
  context.fillRect(8, Math.max(4, headTopY - 26), 130, 24);
  context.fillStyle = "#ffd600";
  context.fillText("Head vertex", 14, Math.max(22, headTopY - 7));
  context.fillStyle = "rgba(0, 0, 0, 0.75)";
  context.fillRect(8, Math.min(overlay.height - 26, feetLineY + 4), 170, 24);
  context.fillStyle = "#00e676";
  context.fillText(`Feet baseline (${(feetLineFrac * 100).toFixed(0)}%)`, 14, Math.min(overlay.height - 7, feetLineY + 22));
  const label = `${heightCm.toFixed(1)} cm`;
  context.font = `bold ${Math.max(20, Math.round(overlay.width / 24))}px sans-serif`;
  context.fillStyle = "rgba(20, 24, 20, 0.85)";
  const labelWidth = context.measureText(label).width;
  context.fillRect(overlay.width - labelWidth - 24, 12, labelWidth + 16, 36);
  context.fillStyle = "#00e676";
  context.fillText(label, overlay.width - labelWidth - 16, 40);
  context.restore();
  return overlay.toDataURL("image/jpeg", 0.95);
}

function baselineAligned(anklePixelY: number, feetLineY: number, height: number): boolean {
  return Math.abs(anklePixelY - feetLineY) <= height * 0.1;
}

export function convertCalibratedPixelHeight(
  pixelHeight: number,
  imageHeight: number,
  calibration: HeightCalibration,
): number | null {
  if (
    !Number.isFinite(pixelHeight) ||
    pixelHeight <= 0 ||
    !Number.isFinite(imageHeight) ||
    imageHeight <= 0 ||
    !Number.isFinite(calibration.referenceHeightCm) ||
    calibration.referenceHeightCm <= 0 ||
    !Number.isFinite(calibration.referencePixelHeight) ||
    calibration.referencePixelHeight <= 0 ||
    !Number.isFinite(calibration.referenceImageHeight) ||
    calibration.referenceImageHeight <= 0
  ) {
    return null;
  }
  const scaledReferencePixels =
    (calibration.referencePixelHeight * imageHeight) / calibration.referenceImageHeight;
  return Math.round((calibration.referenceHeightCm * pixelHeight / scaledReferencePixels) * 10) / 10;
}

export async function estimateHeightFromCanvas(
  canvas: HTMLCanvasElement,
  calibration: HeightCalibration,
): Promise<HeightEstimationResult> {
  const cleanImageUrl = canvas.toDataURL("image/jpeg", 0.95);
  const detection = await detectPerson(canvas);
  if (!detection.success) {
    return { success: false, errorMessage: detection.errorMessage, cleanImageUrl };
  }
  if (
    Math.abs(
      canvas.width / canvas.height -
        calibration.referenceImageWidth / calibration.referenceImageHeight,
    ) > 0.02
  ) {
    return {
      success: false,
      errorMessage: "Camera aspect ratio differs from calibration. Recalibrate with this camera setup.",
      cleanImageUrl,
    };
  }

  const feetLineY = Math.round(calibration.feetLineFrac * canvas.height);
  if (!baselineAligned(detection.person.anklePixelY, feetLineY, canvas.height)) {
    return {
      success: false,
      errorMessage: "Place both bare feet on the green baseline, keep the camera fixed, and capture again.",
      cleanImageUrl,
    };
  }

  const pixelHeight = feetLineY - detection.person.headTopY;
  if (pixelHeight <= 20) {
    return {
      success: false,
      errorMessage: "The athlete is too far away or framing is invalid. Reposition and capture again.",
      cleanImageUrl,
    };
  }

  const heightCm = convertCalibratedPixelHeight(pixelHeight, canvas.height, calibration);
  if (heightCm == null || heightCm < 50 || heightCm > 250) {
    return {
      success: false,
      errorMessage:
        heightCm == null
          ? "Calibration values are invalid. Recalibrate before estimating."
          : `The estimate (${heightCm.toFixed(1)} cm) is outside the supported range. Check calibration and camera position.`,
      cleanImageUrl,
    };
  }

  const baselineRatio = Math.max(
    0,
    1 - Math.abs(detection.person.anklePixelY - feetLineY) / (canvas.height * 0.15),
  );
  const qualityScore = Math.round(
    detection.person.landmarkVisibilityAvg * 0.6 + baselineRatio * 40,
  );
  return {
    success: true,
    heightCm,
    pixelHeight,
    headTopY: detection.person.headTopY,
    feetLineY,
    qualityScore,
    annotatedImageUrl: drawMeasurementOverlay(
      canvas,
      detection.person.headTopY,
      feetLineY,
      heightCm,
      calibration.feetLineFrac,
    ),
    cleanImageUrl,
    validationDetails: {
      fullBodyVisible: true,
      feetAligned: true,
      multiplePeople: detection.person.multiplePeople,
      landmarkVisibilityAvg: detection.person.landmarkVisibilityAvg,
      headTopY: detection.person.headTopY,
      feetLineY,
    },
  };
}

export async function calibrateFromCanvas(
  canvas: HTMLCanvasElement,
  knownHeightCm: number,
  feetLineFrac = 0.92,
): Promise<{ success: boolean; calibration?: HeightCalibration; errorMessage?: string }> {
  if (!Number.isFinite(knownHeightCm) || knownHeightCm < 50 || knownHeightCm > 250) {
    return { success: false, errorMessage: "Enter the reference person's measured height from 50 to 250 cm." };
  }
  if (!Number.isFinite(feetLineFrac) || feetLineFrac <= 0.5 || feetLineFrac >= 1) {
    return { success: false, errorMessage: "The feet baseline position is invalid." };
  }
  const detection = await detectPerson(canvas);
  if (!detection.success) return detection;

  const feetLineY = Math.round(feetLineFrac * canvas.height);
  if (!baselineAligned(detection.person.anklePixelY, feetLineY, canvas.height)) {
    return {
      success: false,
      errorMessage: "Place the reference person's bare feet on the green baseline before calibrating.",
    };
  }
  const referencePixelHeight = feetLineY - detection.person.headTopY;
  if (referencePixelHeight <= 50) {
    return { success: false, errorMessage: "The reference person is too far away or framing is invalid." };
  }
  return {
    success: true,
    calibration: {
      referenceHeightCm: knownHeightCm,
      referencePixelHeight,
      referenceImageWidth: canvas.width,
      referenceImageHeight: canvas.height,
      feetLineFrac,
      calibratedAt: new Date().toISOString(),
    },
  };
}
