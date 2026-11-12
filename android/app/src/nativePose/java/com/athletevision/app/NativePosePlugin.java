package com.athletevision.app;

import android.Manifest;
import android.app.ActivityManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.SurfaceTexture;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.util.Size;
import android.view.Display;
import android.view.Surface;
import android.view.TextureView;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.camera.core.AspectRatio;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.SurfaceRequest;
import androidx.camera.core.resolutionselector.AspectRatioStrategy;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.video.FallbackStrategy;
import androidx.camera.video.FileOutputOptions;
import androidx.camera.video.PendingRecording;
import androidx.camera.video.Quality;
import androidx.camera.video.QualitySelector;
import androidx.camera.video.Recorder;
import androidx.camera.video.Recording;
import androidx.camera.video.VideoCapture;
import androidx.camera.video.VideoRecordEvent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.ByteBufferExtractor;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.core.Delegate;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker;
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONException;

/**
 * Pose tracking in native code for the camera tests on Android (docs/native-pose.md). Builds
 * with nativePose=true include it, release builds too.
 *
 * The WebView runs MediaPipe as single-threaded WASM, so budget phones are CPU-bound. This plugin
 * runs the same MediaPipe release (tasks-vision 1.2.2, the npm package's version) on the same
 * .task models from the app's web assets, on XNNPACK threads or the GPU delegate.
 *
 * CameraX owns the camera. Its preview is a TextureView behind the transparent WebView. Each
 * analysis frame (640×480 RGBA, 1280×960 for height, turned upright by CameraX) goes to
 * PoseLandmarker in VIDEO mode on one worker thread. "Keep only the latest" drops frames while
 * the model is busy. Results reach JS as "frame" events: keypoints in pixels of the upright frame
 * with min(visibility, presence), the same numbers lib/vision/runtime.ts makes, plus the capture
 * time and the time the model took. lib/vision/nativePose.ts turns them into the frames the
 * analyzers already read.
 *
 * What else JS reads from the camera comes from the same frames, so it matches the poses:
 * - the closer look for sit-ups (lib/vision/zoom.ts): JS plans a square, and this plugin runs it
 *   on the frame the full-frame model reads;
 * - precise looks (Full model plus the person mask, height, sit and reach, broad jump), run on
 *   the next frame after JS asks and sent with that frame;
 * - grey copies for the marks that follow the phone (lib/vision/anchor.ts), on request;
 * - motion blobs (sprint, medicine ball), the light reading, and the evidence-still ring.
 *
 * The live and closer-look models run on the CPU or the GPU delegate, whichever JS picked for
 * this phone (lib/vision/nativeDelegate.ts). setDelegate moves them without touching the camera,
 * and checks a GPU model against the CPU on this phone's own frames before it is used. The full
 * model for precise looks always runs on the CPU.
 */
@CapacitorPlugin(
    name = "NativePose",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = NativePosePlugin.CAMERA),
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = NativePosePlugin.MICROPHONE)
    }
)
public class NativePosePlugin extends Plugin {

    static final String CAMERA = "camera";
    static final String MICROPHONE = "microphone";
    private static final String TAG = "AVNativePose";
    /** Capacitor copies the web export, models included, to assets/public. */
    private static final String MODEL_DIR = "public/mediapipe/";
    private static final String CLIP_PREFIX = "av-native-clip-";
    /** Same target as the WebView clip (lib/media.ts), so a clip costs the same to keep and upload. */
    private static final int CLIP_VIDEO_BPS = 2_500_000;
    /** What the live model reads. It looks at a 256 px crop of the person, so more only costs copying. */
    private static final Size ANALYSIS_SIZE = new Size(640, 480);
    /**
     * Height reads the top of the head against the wall marks at full resolution, and the WebView
     * path asks for a 1280 px mode for it too (lib/vision/frames.ts raiseResolution).
     */
    private static final Size SHARP_ANALYSIS_SIZE = new Size(1280, 960);
    /** Grey copies for the marks: lib/vision/anchor.ts works on 640 px (ANCHOR.workLongSide). */
    private static final int GREY_LONG_SIDE = 640;
    /** Evidence-still ring frames, as on the WebView path (RING_LONG_SIDE in CaptureScreen). */
    private static final int RING_LONG_SIDE = 640;
    /** What the full model gets in a precise look (PRECISE_SIDE in components/capture/precise.ts). */
    private static final int PRECISE_SIDE = 512;
    /** Most blobs sent per frame; more only happens with a shaking phone. */
    private static final int MOTION_BLOBS = 64;
    /** The preview only has to look sharp under the overlay. */
    private static final Size PREVIEW_SIZE = new Size(1280, 960);
    private static final long STATS_EVERY_NS = 2_000_000_000L;
    /** Frames a little early still count as on time when the rate is capped. */
    private static final long PACE_SLACK_NS = 4_000_000L;
    /** Pixel size a closer look is drawn at, the same as ZoomAssist's on the WebView path. */
    private static final int CROP_SIDE = 384;
    /** Frames with somebody in view kept for checking a GPU model against the CPU, and how far apart. */
    private static final int CHECK_FRAMES = 3;
    private static final long CHECK_GAP_NS = 300_000_000L;
    /**
     * A GPU landmark within this of the CPU's (pixels at 640 long side) agrees even where the CPU
     * barely moves after a one-pixel shift: the GPU computes in float16.
     */
    private static final double CHECK_FLOOR_PX = 2.0;
    /** Landmarks the CPU sees at least this well are compared; with fewer than CHECK_POINTS, a frame says nothing. */
    private static final float CHECK_SEEN = 0.5f;
    private static final int CHECK_POINTS = 8;
    /** Free memory above the phone's low-memory line (MB) needed before a GPU model is built, and left after. */
    private static final long GPU_ROOM_BEFORE_MB = 500;
    private static final long GPU_ROOM_AFTER_MB = 300;

    private final Handler main = new Handler(Looper.getMainLooper());
    /** The model, frame copies and snapshots, one at a time and in order. */
    private ExecutorService worker;
    /** Builds and checks the models setDelegate asks for, so frames go on while a GPU graph compiles. */
    private ExecutorService builder;
    /** Bumped by every setDelegate call: models an older call built are not swapped in. */
    private final AtomicInteger delegateAsk = new AtomicInteger();
    /** Keep frames with somebody in view while the CPU runs, for a GPU check (checkFrames). */
    private volatile boolean keepChecks = false;
    /** Bumped by every start and stop on the main thread; work from an older session drops out. */
    private volatile int session = 0;
    private volatile long minGapNs = 0;
    private volatile boolean motionOn = false;
    private volatile int ringLimit = 0;
    private volatile long ringGapNs = 30_000_000L;
    /** Evidence frames are kept only during an attempt (setRing), as on the WebView path. */
    private volatile boolean ringOn = false;
    private volatile Size analysisSize = ANALYSIS_SIZE;
    /** No pose model this session: sprint reads motion only. */
    private volatile boolean noModel = false;
    /** Load the full model with the live one, so the first precise look does not stall an attempt. */
    private volatile boolean preciseWanted = false;
    /** The next analysed frame carries a grey copy (askGrey). */
    private final AtomicBoolean greyAsked = new AtomicBoolean(false);
    /** The precise look to run on the next analysed frame (precise). */
    private final AtomicReference<PreciseAsk> preciseAsk = new AtomicReference<>(null);

    /** Grey difference for sprint and medicine-ball tests. Sit-ups leaves it off. */
    private final NativeMotion motionSensor = new NativeMotion(224, 20, MOTION_BLOBS);
    private final ArrayDeque<RingShot> ring = new ArrayDeque<>();
    private long lastRingNs = 0;
    private final Rect ringTo = new Rect();

    // Worker thread: grey copies and precise-look input, reused between frames.
    private Bitmap greySmall;
    private Canvas greyCanvas;
    private int[] greyPixels;
    private byte[] greyBytes;
    private final Rect greyTo = new Rect();
    private Bitmap preciseInput;
    private Canvas preciseCanvas;
    private final Rect preciseFrom = new Rect();
    private final Rect preciseTo = new Rect();

    /** The square JS wants looked at closer (setZoom), read by the worker on every frame. */
    private final AtomicReference<ZoomAsk> zoomAsk = new AtomicReference<>(null);
    private volatile boolean zoomWanted = false;

    // Worker thread: the closer look and the precise look.
    private PoseLandmarker cropFollow;
    private PoseLandmarker cropSearch;
    private Bitmap cropFrame;
    private Canvas cropCanvas;
    private final Rect cropFrom = new Rect();
    private final Rect cropTo = new Rect(0, 0, CROP_SIDE, CROP_SIDE);
    private final Paint cropPaint = new Paint(Paint.FILTER_BITMAP_FLAG);
    /** Frames since the follower started. The full frame runs on every third, as on the WebView path. */
    private int followTurn = 0;
    private PoseLandmarker preciseStill;

    // Main thread: the attempt clip.
    private boolean clipWanted = false;
    private VideoCapture<Recorder> videoCapture;
    private Recording activeRecording;
    private PluginCall clipStopCall;
    private File clipFile;
    /** A clip that ended before stopClip asked for it, for example when the encoder failed. */
    private String finishedClip = null;

    // Main thread.
    private ProcessCameraProvider provider;
    private Preview preview;
    private ImageAnalysis analysis;
    private FrameLayout container;
    private TextureView textureView;
    private DisplayManager.DisplayListener rotationListener;
    /** CameraX's request for a preview surface, waiting for the TextureView's texture. */
    private SurfaceRequest pendingRequest;
    private SurfaceRequest.TransformationInfo transformInfo;
    private Size bufferSize;
    private boolean frontCamera = false;
    /** The camera sensor's turn from the phone's natural orientation. */
    private int sensorDegrees = 90;
    /** Surfaces the camera still writes into, per texture. */
    private final Map<SurfaceTexture, Integer> texturesInUse = new HashMap<>();
    /** Textures the TextureView let go of while the camera still had them; released once it is done. */
    private final Set<SurfaceTexture> orphanTextures = new HashSet<>();

    // Worker thread.
    private PoseLandmarker live;
    private String liveDelegate = "CPU";
    /** How the live model was made, so setDelegate can make it again on the other delegate. */
    private LiveSettings liveSettings;
    private final ArrayDeque<Bitmap> checkFrames = new ArrayDeque<>();
    private long lastCheckNs = 0;
    private final Map<String, PoseLandmarker> stills = new HashMap<>();
    private final Map<String, ByteBuffer> models = new HashMap<>();
    private Bitmap frame;
    private ByteBuffer packed;
    private long frameCaptureNs = 0;
    private long lastCaptureNs = 0;
    private long lastVideoMs = -1;
    /** Which clock the camera stamps frames with: 0 not known yet, 1 elapsedRealtime, 2 nanoTime. */
    private int timebase = 0;
    private int seq = 0;
    private long errorAt = 0;
    private long statsSince = 0;
    private int statsFrames = 0;
    private double statsPrep = 0;
    private double statsInfer = 0;

    @Override
    public void load() {
        worker = Executors.newSingleThreadExecutor((runnable) -> new Thread(runnable, "av-native-pose"));
        builder = Executors.newSingleThreadExecutor((runnable) -> new Thread(runnable, "av-native-pose-build"));
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject out = new JSObject();
        out.put("available", true);
        out.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        out.put("cores", Runtime.getRuntime().availableProcessors());
        // Debug builds show the capture screen's engine switch; release builds do not.
        out.put("debug", (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        // The delegate timed on this phone holds until the system (and its GPU driver) or the app changes.
        out.put("build", Build.FINGERPRINT);
        out.put("version", appVersion());
        call.resolve(out);
    }

    private String appVersion() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
            return info.versionName + " (" + code + ")";
        } catch (Throwable error) {
            return "";
        }
    }

    /**
     * Opens the camera and the live model. Options: facing ("environment" | "user"), model
     * ("lite" | "full" | "none"), delegate ("CPU" | "GPU"), numPoses, minDetection, minPresence,
     * minTracking, maxFps (0 = every frame), rect ({ x, y, width, height, dpr } in CSS pixels),
     * analysisLong (1280 for a sharper analysis frame, else 640), zoom (load the closer-look models
     * now), precise (load the full model now), clip (bind VideoCapture so startClip can record),
     * motion, keyFrames, keyFrameGapMs, checkFrames (keep frames for a GPU check, setDelegate).
     */
    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState(CAMERA) != PermissionState.GRANTED) {
            requestPermissionForAlias(CAMERA, call, "cameraPermission");
            return;
        }
        startNow(call);
    }

    @PermissionCallback
    private void cameraPermission(PluginCall call) {
        if (getPermissionState(CAMERA) == PermissionState.GRANTED) {
            startNow(call);
        } else {
            call.reject("Camera permission is off. Allow the camera for AthleteVision, then try again.", "PERMISSION");
        }
    }

    private void startNow(PluginCall call) {
        final String asked = call.getString("model");
        final boolean none = "none".equals(asked);
        final String model = "full".equals(asked) ? "full" : "lite";
        final Size analysisWanted = call.getInt("analysisLong", 640) >= 1000 ? SHARP_ANALYSIS_SIZE : ANALYSIS_SIZE;
        final boolean precise = flag(call, "precise");
        final boolean gpu = "GPU".equalsIgnoreCase(call.getString("delegate", "CPU"));
        final int numPoses = Math.max(1, Math.min(4, call.getInt("numPoses", 1)));
        final float minDetection = call.getFloat("minDetection", 0.45f);
        final float minPresence = call.getFloat("minPresence", 0.45f);
        final float minTracking = call.getFloat("minTracking", 0.45f);
        final boolean front = "user".equals(call.getString("facing"));
        final double fps = call.getDouble("maxFps", 0.0);
        final boolean motion = flag(call, "motion");
        final int keyFrames = Math.max(0, call.getInt("keyFrames", 0));
        final double gapMs = call.getDouble("keyFrameGapMs", 30.0);
        final boolean zoom = flag(call, "zoom");
        final boolean clip = flag(call, "clip");
        final boolean checks = flag(call, "checkFrames");
        final JSObject rect = call.getObject("rect", null);
        main.post(() -> {
            final int id = ++session;
            delegateAsk.incrementAndGet();
            keepChecks = checks && !none;
            motionOn = motion;
            ringLimit = keyFrames;
            ringGapNs = (long) (Math.max(1, gapMs) * 1_000_000L);
            ringOn = false;
            unbindCamera();
            zoomWanted = zoom && !none;
            zoomAsk.set(null);
            noModel = none;
            preciseWanted = precise && !none;
            preciseAsk.set(null);
            greyAsked.set(false);
            analysisSize = analysisWanted;
            clipWanted = clip;
            minGapNs = fps > 0 ? (long) (1e9 / fps) : 0;
            worker.execute(() -> {
                try {
                    openLive(model, gpu, numPoses, minDetection, minPresence, minTracking);
                } catch (Throwable error) {
                    Log.e(TAG, "pose model", error);
                    call.reject("The pose model could not be loaded natively: " + error.getMessage(), "MODEL");
                    return;
                }
                final String delegate = liveDelegate;
                main.post(() -> {
                    if (id != session) {
                        call.reject("Stopped before the camera opened.", "STOPPED");
                        return;
                    }
                    try {
                        showPreview(rect);
                        bindCamera(id, front, call, none ? "none" : model, delegate);
                    } catch (Throwable error) {
                        Log.e(TAG, "camera", error);
                        teardownViews();
                        call.reject("The camera could not be opened: " + error.getMessage(), "CAMERA");
                    }
                });
            });
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            ++session;
            delegateAsk.incrementAndGet();
            keepChecks = false;
            zoomAsk.set(null);
            preciseAsk.set(null);
            greyAsked.set(false);
            ringOn = false;
            unbindCamera();
            teardownViews();
            worker.execute(() -> {
                closeLive();
                closeStillModels();
                clearRing();
                clearCheckFrames();
                call.resolve();
            });
        });
    }

    /**
     * Moves the live model, and the closer-look models, to { delegate: "CPU" | "GPU" } without
     * touching the camera, so the marks and the screen stay as they are. The new models are built
     * on the builder thread while frames go on, and swapped in between two frames. A newer call
     * replaces one still building. { checkFrames }: keep frames for a GPU check from now on.
     *
     * A GPU model is used only after a check against the CPU on frames kept while the CPU ran: each
     * frame goes through the CPU, through the GPU, and through the CPU again moved by one pixel.
     * The GPU has to land as close to the CPU as the CPU lands to itself after that shift (or
     * within CHECK_FLOOR_PX) on most of the frames. It is also refused on a low-RAM phone or
     * without enough free memory before and after it is built.
     *
     * Answers { delegate (what runs now), ok, reason?, message?, gapPx?, noisePx?, frames?,
     * passed?, availMb?, pssMb? }, ok false with reason MEMORY, MODEL, MISMATCH, NOBODY (no kept
     * frame showed anybody), CANCELLED (a newer call) or STOPPED.
     */
    @PluginMethod
    public void setDelegate(PluginCall call) {
        final boolean gpu = "GPU".equalsIgnoreCase(call.getString("delegate", "CPU"));
        final boolean keep = flag(call, "checkFrames");
        final int ask = delegateAsk.incrementAndGet();
        final int id = session;
        worker.execute(() -> {
            keepChecks = keep;
            if (!keep) clearCheckFrames();
            String now = liveDelegate;
            if (id != session || live == null || liveSettings == null) {
                answer(call, now, false, "STOPPED", "No live model is running.", null);
                return;
            }
            if (now.equals(gpu ? "GPU" : "CPU")) {
                answer(call, now, true, null, null, null);
                return;
            }
            final List<Bitmap> frames = gpu ? takeCheckFrames() : new ArrayList<>();
            if (gpu && frames.isEmpty()) {
                // Nothing to check a GPU model with, so none is built.
                answer(call, now, false, "NOBODY", "No kept frame showed anybody to compare the GPU with.", null);
                return;
            }
            final LiveSettings settings = liveSettings;
            final boolean zoom = zoomWanted || cropFollow != null || cropSearch != null;
            try {
                builder.execute(() -> buildFor(call, id, ask, gpu, settings, zoom, now, frames));
            } catch (Throwable error) {
                recycleAll(frames);
                answer(call, now, false, "STOPPED", "The plugin is closing.", null);
            }
        });
    }

    /** The next analysed frame carries a grey copy at 640 px, for finding the marks again. */
    @PluginMethod
    public void askGrey(PluginCall call) {
        greyAsked.set(true);
        call.resolve();
    }

    /**
     * { on }: keep evidence frames from now on (an attempt began; the ring starts empty), or stop
     * keeping them. Run in order with the frames, so no frame from before the attempt is kept.
     */
    @PluginMethod
    public void setRing(PluginCall call) {
        final boolean on = flag(call, "on");
        worker.execute(() -> {
            if (on && !ringOn) clearRing();
            ringOn = on;
            call.resolve();
        });
    }

    /**
     * The closer look for the coming frames, planned in JS by ZoomAssist: { mode, x, y, s } in
     * analysis-frame pixels. "follow" runs a VIDEO model on that square of every frame until the
     * next call, with the full frame on every third; "search" runs an IMAGE model on it once;
     * "none" stops. The poses ride on the frame event, in frame pixels.
     */
    @PluginMethod
    public void setZoom(PluginCall call) {
        String mode = call.getString("mode", "none");
        int x = (int) Math.round(call.getDouble("x", 0.0));
        int y = (int) Math.round(call.getDouble("y", 0.0));
        int s = (int) Math.round(call.getDouble("s", 0.0));
        boolean follow = "follow".equals(mode);
        zoomAsk.set((follow || "search".equals(mode)) && s >= 16 ? new ZoomAsk(follow, x, y, s) : null);
        call.resolve();
    }

    /** Caps how often the model runs: { fps } (0 = every frame). The setup screens ask for 10. */
    @PluginMethod
    public void setRate(PluginCall call) {
        double fps = call.getDouble("fps", 0.0);
        minGapNs = fps > 0 ? (long) (1e9 / fps) : 0;
        call.resolve();
    }

    /** Moves the preview to the capture stage: { x, y, width, height, dpr } in CSS pixels. */
    @PluginMethod
    public void layout(PluginCall call) {
        final JSObject rect = call.getData();
        main.post(() -> {
            place(rect);
            updateRotation();
            call.resolve();
        });
    }

    /**
     * A JPEG (base64). With no rectangle, the newest analysed frame (the evidence still). With
     * frameX/frameY/frameW/frameH in analysis-frame pixels, that part of the newest frame, and
     * where it starts ({ x, y }): the marking loupe, which on the WebView path magnifies the
     * <video>'s own frame.
     */
    @PluginMethod
    public void snapshot(PluginCall call) {
        final int quality = Math.max(40, Math.min(95, call.getInt("quality", 85)));
        final JSObject asked = call.getData();
        final double frameW = asked.optDouble("frameW", 0.0);
        if (frameW > 0) {
            final double frameX = asked.optDouble("frameX", 0.0);
            final double frameY = asked.optDouble("frameY", 0.0);
            final double frameH = asked.optDouble("frameH", frameW);
            worker.execute(() -> {
                Bitmap src = frame;
                if (src == null || src.isRecycled()) {
                    call.reject("No camera frame yet.", "NO_FRAME");
                    return;
                }
                int x = clampInt((int) Math.floor(frameX), 0, src.getWidth() - 1);
                int y = clampInt((int) Math.floor(frameY), 0, src.getHeight() - 1);
                int w = clampInt((int) Math.ceil(frameX + frameW) - x, 1, src.getWidth() - x);
                int h = clampInt((int) Math.ceil(frameY + frameH) - y, 1, src.getHeight() - y);
                Bitmap crop = Bitmap.createBitmap(src, x, y, w, h);
                JSObject out = jpegOf(crop, quality, frameCaptureNs / 1e6);
                crop.recycle();
                out.put("x", x);
                out.put("y", y);
                call.resolve(out);
            });
            return;
        }
        worker.execute(() -> {
            Bitmap still = frame;
            if (still == null || still.isRecycled()) {
                call.reject("No camera frame yet.", "NO_FRAME");
                return;
            }
            resolveJpeg(call, still, quality, frameCaptureNs / 1e6);
        });
    }

    /**
     * A precise look on the next analysed frame: the full model plus the person mask on a crop,
     * and 8-bit grey pixels of a second rectangle. { x, y, w, h, greyX, greyY, greyW, greyH } in
     * analysis-frame pixels (greyW 0 skips the grey), and { cx, cy }, the tracked athlete's centre,
     * to pick that person when the model finds two. The result rides on that frame's event as
     * "precise", so the analyzer reads it with the same frame's poses, as on the WebView path. A
     * newer ask replaces one that has not run yet.
     */
    @PluginMethod
    public void precise(PluginCall call) {
        PreciseAsk ask = new PreciseAsk(
            call.getInt("x", 0),
            call.getInt("y", 0),
            call.getInt("w", 0),
            call.getInt("h", 0),
            call.getInt("greyX", 0),
            call.getInt("greyY", 0),
            call.getInt("greyW", 0),
            call.getInt("greyH", 0),
            call.getDouble("cx", Double.NaN),
            call.getDouble("cy", Double.NaN)
        );
        preciseAsk.set(ask);
        call.resolve();
    }

    /** The ring frame nearest this capture time (elapsedRealtime ms), or a reject when none is close. */
    @PluginMethod
    public void keyFrame(PluginCall call) {
        // optDouble takes any number: after 25 days of uptime a whole millisecond count is a Long,
        // which getDouble would not read.
        final double target = call.getData().optDouble("captureRt", -1.0);
        worker.execute(() -> {
            RingShot best = null;
            double bestGap = 400;
            for (RingShot shot : ring) {
                double gap = Math.abs(shot.captureRtMs - target);
                if (gap < bestGap) {
                    bestGap = gap;
                    best = shot;
                }
            }
            if (best == null || best.bitmap == null || best.bitmap.isRecycled()) {
                call.reject("No key frame near that time.", "NO_FRAME");
                return;
            }
            call.resolve(jpegOf(best.bitmap, 85, best.captureRtMs));
        });
    }

    /**
     * Starts the attempt's MP4 in the app cache: { audio }. Resolves started:false when this
     * session has no VideoCapture (start without clip, or a camera that refused three use cases).
     */
    @PluginMethod
    public void startClip(PluginCall call) {
        if (flag(call, "audio") && getPermissionState(MICROPHONE) != PermissionState.GRANTED) {
            requestPermissionForAlias(MICROPHONE, call, "microphonePermission");
            return;
        }
        startClipNow(call);
    }

    /** Without the microphone the clip is still recorded, without sound. */
    @PermissionCallback
    private void microphonePermission(PluginCall call) {
        startClipNow(call);
    }

    private void startClipNow(PluginCall call) {
        final boolean audio = flag(call, "audio") && getPermissionState(MICROPHONE) == PermissionState.GRANTED;
        main.post(() -> {
            JSObject out = new JSObject();
            if (videoCapture == null) {
                out.put("started", false);
                call.resolve(out);
                return;
            }
            try {
                stopRecordingNow();
                deleteOldClips();
                finishedClip = null;
                // A new name each time, so the WebView never serves a cached copy of an older clip.
                clipFile = new File(getContext().getCacheDir(), CLIP_PREFIX + SystemClock.elapsedRealtime() + ".mp4");
                FileOutputOptions options = new FileOutputOptions.Builder(clipFile).build();
                PendingRecording pending = videoCapture.getOutput().prepareRecording(getContext(), options);
                if (audio) pending = pending.withAudioEnabled();
                activeRecording = pending.start(ContextCompat.getMainExecutor(getContext()), this::onVideoEvent);
                out.put("started", true);
                call.resolve(out);
            } catch (Throwable error) {
                Log.e(TAG, "startClip", error);
                out.put("started", false);
                call.resolve(out);
            }
        });
    }

    /**
     * Deletes the clips earlier attempts left in the cache, this run's and those of a run that ended
     * before its next attempt. Each was read into the page when its attempt ended.
     */
    private void deleteOldClips() {
        File[] old = getContext().getCacheDir().listFiles((dir, name) -> name.startsWith(CLIP_PREFIX) && name.endsWith(".mp4"));
        if (old == null) return;
        for (File file : old) {
            if (!file.delete()) Log.w(TAG, "an earlier clip was kept: " + file.getName());
        }
    }

    /** Stops the MP4 and returns { path }. No path means this attempt saved no clip. */
    @PluginMethod
    public void stopClip(PluginCall call) {
        main.post(() -> {
            if (activeRecording == null) {
                JSObject out = new JSObject();
                if (finishedClip != null) out.put("path", finishedClip);
                finishedClip = null;
                call.resolve(out);
                return;
            }
            if (clipStopCall != null) clipStopCall.resolve(new JSObject());
            clipStopCall = call;
            try {
                activeRecording.stop();
            } catch (Throwable error) {
                Log.w(TAG, "stopClip", error);
                clipStopCall = null;
                call.resolve(new JSObject());
            }
        });
    }

    /**
     * One picture through the native model in IMAGE mode on the CPU: { data (base64 or data URL),
     * model, numPoses }. For checking that both paths give the same landmarks on the same frames.
     */
    @PluginMethod
    public void detectImage(PluginCall call) {
        final String data = call.getString("data", "");
        final String model = "full".equals(call.getString("model")) ? "full" : "lite";
        final int numPoses = Math.max(1, Math.min(4, call.getInt("numPoses", 1)));
        worker.execute(() -> {
            try {
                byte[] bytes = Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT);
                Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bitmap == null) {
                    call.reject("The picture could not be decoded.", "DECODE");
                    return;
                }
                if (bitmap.getConfig() != Bitmap.Config.ARGB_8888) bitmap = bitmap.copy(Bitmap.Config.ARGB_8888, false);
                String key = model + "|" + numPoses;
                PoseLandmarker still = stills.get(key);
                if (still == null) {
                    still = makeLandmarker(model, false, RunningMode.IMAGE, numPoses, 0.45f, 0.45f, 0.45f, false);
                    stills.put(key, still);
                }
                long began = SystemClock.elapsedRealtimeNanos();
                PoseLandmarkerResult result = still.detect(new BitmapImageBuilder(bitmap).build());
                double ms = (SystemClock.elapsedRealtimeNanos() - began) / 1e6;
                JSObject out = new JSObject();
                out.put("width", bitmap.getWidth());
                out.put("height", bitmap.getHeight());
                out.put("inferMs", round(ms, 10));
                out.put("poses", posesJson(result, bitmap.getWidth(), bitmap.getHeight(), 0, 0));
                call.resolve(out);
            } catch (Throwable error) {
                Log.e(TAG, "detectImage", error);
                call.reject("Native detection failed: " + error.getMessage(), "DETECT");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        ++session;
        delegateAsk.incrementAndGet();
        keepChecks = false;
        zoomAsk.set(null);
        unbindCamera();
        teardownViews();
        if (worker != null) {
            worker.execute(() -> {
                closeLive();
                closeStillModels();
                clearRing();
                clearCheckFrames();
                for (PoseLandmarker still : stills.values()) closeQuietly(still);
                stills.clear();
                synchronized (this) {
                    models.clear();
                }
            });
            worker.shutdown();
        }
        // Models still building are closed by the builder when it sees the session has ended.
        if (builder != null) builder.shutdown();
    }

    // ---------- model (worker thread) ----------

    private void openLive(String model, boolean gpu, int numPoses, float minDetection, float minPresence, float minTracking)
        throws IOException {
        closeLive();
        closeStillModels();
        motionSensor.reset();
        clearRing();
        clearCheckFrames();
        followTurn = 0;
        liveDelegate = gpu ? "GPU" : "CPU";
        liveSettings = new LiveSettings(model, numPoses, minDetection, minPresence, minTracking);
        // Sprint reads motion only: no model, and frames still come for the motion and the light.
        live = noModel ? null : makeLandmarker(model, gpu, RunningMode.VIDEO, numPoses, minDetection, minPresence, minTracking, false);
        if (zoomWanted) {
            // Loaded now, as the WebView path does, so the first closer look does not stall a frame.
            // Two poses and 0.45 everywhere: lib/vision/runtime.ts's settings for the zoom engines.
            cropFollow = makeLandmarker("lite", gpu, RunningMode.VIDEO, 2, 0.45f, 0.45f, 0.45f, false);
            cropSearch = makeLandmarker("lite", gpu, RunningMode.IMAGE, 2, 0.45f, 0.45f, 0.45f, false);
        }
        if (preciseWanted) {
            // Loading the full model takes about a second on a budget phone: done now, not in the
            // middle of an attempt. The WebView path's settings (CaptureScreen ensurePrecise). On the
            // CPU whatever the live model runs on: precise looks give the measurements, and the GPU
            // is only checked for the live model.
            preciseStill = makeLandmarker("full", false, RunningMode.IMAGE, 2, 0.45f, 0.45f, 0.45f, true);
        }
        lastCaptureNs = 0;
        lastVideoMs = -1;
        timebase = 0;
        seq = 0;
        statsSince = 0;
        statsFrames = 0;
        statsPrep = 0;
        statsInfer = 0;
    }

    /** The same settings as lib/vision/runtime.ts: 0.45 for detection, presence and tracking, no masks. */
    private PoseLandmarker makeLandmarker(
        String model,
        boolean gpu,
        RunningMode mode,
        int numPoses,
        float minDetection,
        float minPresence,
        float minTracking,
        boolean masks
    ) throws IOException {
        BaseOptions base = BaseOptions.builder()
            .setModelAssetBuffer(modelBuffer(model))
            .setDelegate(gpu ? Delegate.GPU : Delegate.CPU)
            .build();
        PoseLandmarker.PoseLandmarkerOptions options = PoseLandmarker.PoseLandmarkerOptions.builder()
            .setBaseOptions(base)
            .setRunningMode(mode)
            .setNumPoses(numPoses)
            .setMinPoseDetectionConfidence(minDetection)
            .setMinPosePresenceConfidence(minPresence)
            .setMinTrackingConfidence(minTracking)
            .setOutputSegmentationMasks(masks)
            .build();
        return PoseLandmarker.createFromOptions(getContext(), options);
    }

    /**
     * The .task file from the web assets, read once into direct memory. Read through a stream
     * rather than a file descriptor, because the APK may store assets compressed. Each caller gets
     * its own view of the bytes, since the worker and the builder thread (setDelegate) both make
     * models.
     */
    private synchronized ByteBuffer modelBuffer(String model) throws IOException {
        ByteBuffer cached = models.get(model);
        if (cached == null) {
            try (InputStream in = getContext().getAssets().open(MODEL_DIR + "pose_landmarker_" + model + ".task", AssetManager.ACCESS_STREAMING)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream(10 << 20);
                byte[] chunk = new byte[1 << 16];
                for (int n = in.read(chunk); n > 0; n = in.read(chunk)) out.write(chunk, 0, n);
                byte[] bytes = out.toByteArray();
                cached = ByteBuffer.allocateDirect(bytes.length).order(ByteOrder.nativeOrder());
                cached.put(bytes);
                cached.rewind();
                models.put(model, cached);
            }
        }
        return cached.duplicate().order(ByteOrder.nativeOrder());
    }

    private void closeLive() {
        closeQuietly(live);
        live = null;
        if (frame != null) {
            frame.recycle();
            frame = null;
        }
        packed = null;
        if (greySmall != null) {
            greySmall.recycle();
            greySmall = null;
            greyCanvas = null;
        }
        greyPixels = null;
        greyBytes = null;
        if (preciseInput != null) {
            preciseInput.recycle();
            preciseInput = null;
            preciseCanvas = null;
        }
    }

    private static void closeQuietly(PoseLandmarker landmarker) {
        if (landmarker == null) return;
        try {
            landmarker.close();
        } catch (Throwable ignored) {
            // Already closed, or its graph failed.
        }
    }

    private static void closeAll(PoseLandmarker[] landmarkers) {
        for (int i = 0; i < landmarkers.length; i++) {
            closeQuietly(landmarkers[i]);
            landmarkers[i] = null;
        }
    }

    // ---------- moving the live model to the other delegate (setDelegate) ----------

    /**
     * Builder thread: the live model (and the closer-look ones, when this test uses them) for the
     * delegate asked, checked first when it is the GPU, then handed to the worker to swap in.
     * `before` is the delegate running when the call came.
     */
    private void buildFor(PluginCall call, int id, int ask, boolean gpu, LiveSettings s, boolean zoom, String before, List<Bitmap> frames) {
        final String to = gpu ? "GPU" : "CPU";
        final PoseLandmarker[] made = new PoseLandmarker[3];
        final JSObject info = new JSObject();
        try {
            if (stale(call, id, ask, before, info)) return;
            Memory start = null;
            if (gpu) {
                start = Memory.now(getContext());
                start.into(info, null);
                if (start.lowRam || start.low || start.roomMb < GPU_ROOM_BEFORE_MB) {
                    String why = start.lowRam
                        ? "a low-RAM phone"
                        : String.format(Locale.US, "%d MB free above the low-memory line, %d needed", start.roomMb, GPU_ROOM_BEFORE_MB);
                    answer(call, before, false, "MEMORY", "No GPU model: " + why + ".", info);
                    return;
                }
            }
            made[0] = makeLandmarker(s.model, gpu, RunningMode.VIDEO, s.numPoses, s.minDetection, s.minPresence, s.minTracking, false);
            if (zoom) {
                // Two poses and 0.45 everywhere, as openLive makes them.
                made[1] = makeLandmarker("lite", gpu, RunningMode.VIDEO, 2, 0.45f, 0.45f, 0.45f, false);
                made[2] = makeLandmarker("lite", gpu, RunningMode.IMAGE, 2, 0.45f, 0.45f, 0.45f, false);
            }
            if (gpu) {
                Memory built = Memory.now(getContext());
                built.into(info, start);
                if (built.low || built.roomMb < GPU_ROOM_AFTER_MB) {
                    closeAll(made);
                    String why = String.format(Locale.US, "%d MB free above the low-memory line once built, %d needed", built.roomMb, GPU_ROOM_AFTER_MB);
                    answer(call, before, false, "MEMORY", "No GPU model: " + why + ".", info);
                    return;
                }
                if (stale(call, id, ask, before, info)) {
                    closeAll(made);
                    return;
                }
                GpuCheck check = checkGpu(s, frames);
                check.into(info);
                Log.i(
                    TAG,
                    String.format(
                        Locale.US,
                        "GPU check: %d of %d frames agree, gap %.2f px, CPU one-pixel noise %.2f px; free %d -> %d MB, app %d -> %d MB",
                        check.passed,
                        check.frames(),
                        check.frames() > 0 ? median(check.gaps) : Double.NaN,
                        check.frames() > 0 ? median(check.noises) : Double.NaN,
                        start.availMb,
                        built.availMb,
                        start.pssMb,
                        built.pssMb
                    )
                );
                if (check.frames() == 0) {
                    closeAll(made);
                    answer(call, before, false, "NOBODY", "No kept frame showed anybody to compare the GPU with.", info);
                    return;
                }
                if (!check.agrees()) {
                    closeAll(made);
                    String why = String.format(
                        Locale.US,
                        "%d of %d frames agree with the CPU (gap %.1f px, CPU noise %.1f px)",
                        check.passed,
                        check.frames(),
                        median(check.gaps),
                        median(check.noises)
                    );
                    answer(call, before, false, "MISMATCH", "GPU landmarks differ: " + why + ".", info);
                    return;
                }
            }
        } catch (Throwable error) {
            Log.e(TAG, "setDelegate " + to, error);
            closeAll(made);
            answer(call, before, false, "MODEL", "The " + to + " model could not be made: " + error.getMessage(), info);
            return;
        } finally {
            recycleAll(frames);
        }
        try {
            worker.execute(() -> swapIn(call, id, ask, to, made, info));
        } catch (Throwable error) {
            closeAll(made);
            answer(call, before, false, "STOPPED", "The plugin is closing.", info);
        }
    }

    /** True (and answered) when the camera stopped or a newer setDelegate came since this one. */
    private boolean stale(PluginCall call, int id, int ask, String before, JSObject info) {
        if (id == session && ask == delegateAsk.get()) return false;
        answer(call, before, false, id != session ? "STOPPED" : "CANCELLED", null, info);
        return true;
    }

    /** Worker thread, between two frames: the models buildFor made take over, unless a newer call or a stop came first. */
    private void swapIn(PluginCall call, int id, int ask, String to, PoseLandmarker[] made, JSObject info) {
        if (id != session || live == null || ask != delegateAsk.get()) {
            closeAll(made);
            answer(call, liveDelegate, false, id != session || live == null ? "STOPPED" : "CANCELLED", null, info);
            return;
        }
        closeQuietly(live);
        closeQuietly(cropFollow);
        closeQuietly(cropSearch);
        live = made[0];
        cropFollow = made[1];
        cropSearch = made[2];
        liveDelegate = to;
        // The next frame runs the full frame, and the new VIDEO models start from it.
        followTurn = 0;
        Log.i(TAG, "live model now on the " + to);
        answer(call, to, true, null, null, info);
    }

    private static void answer(PluginCall call, String delegate, boolean ok, String reason, String message, JSObject info) {
        JSObject out = info != null ? info : new JSObject();
        out.put("delegate", delegate);
        out.put("ok", ok);
        if (reason != null) out.put("reason", reason);
        if (message != null) out.put("message", message);
        call.resolve(out);
    }

    /**
     * The GPU against the CPU on the kept frames, both in IMAGE mode so tracking plays no part:
     * per frame, how far the GPU's landmarks are from the CPU's, and how far the CPU's own move
     * when the picture moves by one pixel (the model's noise on that picture). Both models are
     * closed afterwards.
     */
    private GpuCheck checkGpu(LiveSettings s, List<Bitmap> frames) throws IOException {
        GpuCheck check = new GpuCheck();
        if (frames.isEmpty()) return check;
        PoseLandmarker cpu = null;
        PoseLandmarker gpu = null;
        try {
            cpu = makeLandmarker(s.model, false, RunningMode.IMAGE, s.numPoses, s.minDetection, s.minPresence, s.minTracking, false);
            gpu = makeLandmarker(s.model, true, RunningMode.IMAGE, s.numPoses, s.minDetection, s.minPresence, s.minTracking, false);
            for (Bitmap picture : frames) {
                int w = picture.getWidth();
                int h = picture.getHeight();
                if (w < 16 || h < 16) continue;
                List<NormalizedLandmark> ref = largestPose(cpu.detect(new BitmapImageBuilder(picture).build()), w, h);
                if (ref == null) continue;
                Bitmap moved = Bitmap.createBitmap(picture, 1, 1, w - 1, h - 1);
                PoseLandmarkerResult shifted;
                try {
                    shifted = cpu.detect(new BitmapImageBuilder(moved).build());
                } finally {
                    if (moved != picture) moved.recycle();
                }
                PoseLandmarkerResult onGpu = gpu.detect(new BitmapImageBuilder(picture).build());
                double scale = 640.0 / Math.max(w, h);
                double noise = gapFrom(ref, w, h, shifted, w - 1, h - 1, 1, scale);
                double gap = gapFrom(ref, w, h, onGpu, w, h, 0, scale);
                // Too few landmarks seen well, or a picture the CPU loses after a one-pixel move:
                // it says nothing about the GPU.
                if (Double.isNaN(gap) || Double.isNaN(noise) || Double.isInfinite(noise)) continue;
                check.add(gap, noise);
            }
        } finally {
            closeQuietly(cpu);
            closeQuietly(gpu);
        }
        return check;
    }

    /** The pose that covers the most of the picture (the person nearest the phone), or null. */
    private static List<NormalizedLandmark> largestPose(PoseLandmarkerResult result, int w, int h) {
        if (result == null) return null;
        List<NormalizedLandmark> best = null;
        double bestArea = -1;
        for (List<NormalizedLandmark> pose : result.landmarks()) {
            double minX = Double.MAX_VALUE;
            double minY = Double.MAX_VALUE;
            double maxX = -Double.MAX_VALUE;
            double maxY = -Double.MAX_VALUE;
            for (NormalizedLandmark p : pose) {
                if (seen(p) < CHECK_SEEN) continue;
                minX = Math.min(minX, p.x() * w);
                maxX = Math.max(maxX, p.x() * w);
                minY = Math.min(minY, p.y() * h);
                maxY = Math.max(maxY, p.y() * h);
            }
            double area = maxX < minX ? 0 : (maxX - minX) * (maxY - minY);
            if (area > bestArea) {
                bestArea = area;
                best = pose;
            }
        }
        return best;
    }

    /**
     * Mean distance, in pixels at 640 long side, from the landmarks `ref` sees well (on its rw × rh
     * picture) to the same landmarks of the matching pose in `result`, whose picture was w × h and
     * started `offset` pixels into ref's. The matching pose is the one whose same landmarks are
     * centred nearest. NaN when ref sees too few; infinity when `result` found nobody.
     */
    private static double gapFrom(List<NormalizedLandmark> ref, int rw, int rh, PoseLandmarkerResult result, int w, int h, int offset, double scale) {
        int n = 0;
        double rx = 0;
        double ry = 0;
        for (NormalizedLandmark p : ref) {
            if (seen(p) < CHECK_SEEN) continue;
            rx += p.x() * rw;
            ry += p.y() * rh;
            n++;
        }
        if (n < CHECK_POINTS) return Double.NaN;
        rx /= n;
        ry /= n;
        if (result == null) return Double.POSITIVE_INFINITY;
        List<NormalizedLandmark> match = null;
        double nearest = Double.POSITIVE_INFINITY;
        for (List<NormalizedLandmark> pose : result.landmarks()) {
            if (pose.size() != ref.size()) continue;
            double cx = 0;
            double cy = 0;
            for (int i = 0; i < ref.size(); i++) {
                if (seen(ref.get(i)) < CHECK_SEEN) continue;
                cx += offset + pose.get(i).x() * w;
                cy += offset + pose.get(i).y() * h;
            }
            double d = Math.hypot(cx / n - rx, cy / n - ry);
            if (d < nearest) {
                nearest = d;
                match = pose;
            }
        }
        if (match == null) return Double.POSITIVE_INFINITY;
        double sum = 0;
        for (int i = 0; i < ref.size(); i++) {
            NormalizedLandmark a = ref.get(i);
            if (seen(a) < CHECK_SEEN) continue;
            NormalizedLandmark b = match.get(i);
            sum += Math.hypot(offset + b.x() * w - a.x() * rw, offset + b.y() * h - a.y() * rh);
        }
        return (sum / n) * scale;
    }

    private static double median(List<Double> values) {
        if (values.isEmpty()) return Double.NaN;
        List<Double> sorted = new ArrayList<>(values);
        Collections.sort(sorted);
        int mid = sorted.size() / 2;
        return sorted.size() % 2 == 1 ? sorted.get(mid) : (sorted.get(mid - 1) + sorted.get(mid)) / 2;
    }

    /** Worker thread: a copy of this frame for a later GPU check; the oldest goes beyond CHECK_FRAMES. */
    private void keepCheckFrame(Bitmap src) {
        if (src == null || src.isRecycled()) return;
        Bitmap copy = src.copy(Bitmap.Config.ARGB_8888, false);
        if (copy == null) return;
        checkFrames.addLast(copy);
        while (checkFrames.size() > CHECK_FRAMES) checkFrames.removeFirst().recycle();
    }

    /** Worker thread: the kept frames, now the builder's to recycle. */
    private List<Bitmap> takeCheckFrames() {
        List<Bitmap> out = new ArrayList<>(checkFrames);
        checkFrames.clear();
        lastCheckNs = 0;
        return out;
    }

    private void clearCheckFrames() {
        recycleAll(new ArrayList<>(checkFrames));
        checkFrames.clear();
        lastCheckNs = 0;
    }

    private static void recycleAll(List<Bitmap> bitmaps) {
        for (Bitmap bitmap : bitmaps) {
            if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
        }
        bitmaps.clear();
    }

    // ---------- frames (worker thread) ----------

    private void analyze(int id, ImageProxy image) {
        boolean open = true;
        try {
            PoseLandmarker model = live;
            if (id != session || (model == null && !noModel)) return;
            long captureNs = image.getImageInfo().getTimestamp();
            long gap = minGapNs;
            if (gap > 0 && lastCaptureNs != 0 && captureNs > lastCaptureNs && captureNs - lastCaptureNs < gap - PACE_SLACK_NS) return;
            long began = SystemClock.elapsedRealtimeNanos();
            int w = image.getWidth();
            int h = image.getHeight();
            ImageProxy.PlaneProxy plane = image.getPlanes()[0];
            float luma = copyFrame(plane.getBuffer(), plane.getRowStride(), w, h);
            // Hand the camera buffer back now, so the next frame is waiting when the model is done.
            image.close();
            open = false;
            double cameraMs = lastCaptureNs == 0 ? 0 : (captureNs - lastCaptureNs) / 1e6;
            lastCaptureNs = captureNs;
            long captureRtNs = toRealtime(captureNs);
            // VIDEO mode needs strictly increasing milliseconds.
            long videoMs = Math.max(lastVideoMs + 1, captureRtNs / 1_000_000L);
            lastVideoMs = videoMs;
            // A search square is looked at once; a followed square on every frame until JS moves it.
            ZoomAsk ask = zoomAsk.get();
            if (ask != null && !ask.follow) zoomAsk.compareAndSet(ask, null);
            boolean following = ask != null && ask.follow;
            if (!following) followTurn = 0;
            // While following, the full frame (the partner, a second athlete) runs on every third
            // frame, as on the WebView path, to keep the cost near one inference a frame.
            boolean full = model != null && (!following || followTurn++ % 3 == 0);
            long ran = SystemClock.elapsedRealtimeNanos();
            PoseLandmarkerResult result = full ? model.detectForVideo(new BitmapImageBuilder(frame).build(), videoMs) : null;
            long done = SystemClock.elapsedRealtimeNanos();
            JSObject zoom = ask != null && model != null ? lookCloser(ask, w, h, videoMs) : null;
            long looked = SystemClock.elapsedRealtimeNanos();
            frameCaptureNs = captureRtNs;
            // The precise look JS asked for, on this frame: read with these poses, as on the WebView path.
            PreciseAsk preciseNow = model != null ? preciseAsk.getAndSet(null) : null;
            JSObject precise = preciseNow != null ? preciseOn(frame, preciseNow) : null;
            JSObject grey = greyAsked.getAndSet(false) ? greyOf(frame) : null;
            JSObject motion = null;
            if (motionOn && frame != null) motion = motionSensor.sample(frame, 6);
            if (ringOn && ringLimit > 0 && frame != null && (lastRingNs == 0 || captureNs - lastRingNs >= ringGapNs)) {
                lastRingNs = captureNs;
                pushRing(frame, captureRtNs);
            }
            // Frames the CPU found somebody on, for checking a GPU model against it (setDelegate).
            if (
                keepChecks &&
                result != null &&
                !result.landmarks().isEmpty() &&
                "CPU".equals(liveDelegate) &&
                (lastCheckNs == 0 || captureNs - lastCheckNs >= CHECK_GAP_NS)
            ) {
                lastCheckNs = captureNs;
                keepCheckFrame(frame);
            }
            double prepMs = (ran - began) / 1e6;
            double fullMs = (done - ran) / 1e6;
            double zoomMs = (looked - done) / 1e6;
            double workMs = (SystemClock.elapsedRealtimeNanos() - began) / 1e6;
            emitFrame(id, result, w, h, captureRtNs, prepMs, fullMs, zoomMs, workMs, cameraMs, luma, motion, zoom, precise, grey);
            stats(prepMs, fullMs + zoomMs, w, h, looked);
        } catch (Throwable error) {
            reportError(id, error);
        } finally {
            if (open) image.close();
        }
    }

    /**
     * Copies the RGBA frame into the reused bitmap (ARGB_8888 is RGBA in memory) and returns its
     * mean brightness, 0..255, from 32×24 samples, the same weights as the WebView's meanLuma.
     */
    private float copyFrame(ByteBuffer src, int rowStride, int w, int h) {
        if (frame == null || frame.getWidth() != w || frame.getHeight() != h) {
            if (frame != null) frame.recycle();
            frame = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            packed = null;
        }
        int row = w * 4;
        src.rewind();
        if (rowStride == row) {
            frame.copyPixelsFromBuffer(src);
        } else {
            if (packed == null || packed.capacity() < row * h) packed = ByteBuffer.allocateDirect(row * h);
            packed.clear();
            ByteBuffer line = src.duplicate();
            for (int y = 0; y < h; y++) {
                line.limit(y * rowStride + row);
                line.position(y * rowStride);
                packed.put(line);
            }
            packed.flip();
            frame.copyPixelsFromBuffer(packed);
        }
        long sum = 0;
        int n = 0;
        for (int gy = 0; gy < 24; gy++) {
            int y = (int) ((gy + 0.5f) * h / 24f);
            for (int gx = 0; gx < 32; gx++) {
                int i = y * rowStride + (int) ((gx + 0.5f) * w / 32f) * 4;
                sum += ((src.get(i) & 0xff) * 77 + (src.get(i + 1) & 0xff) * 150 + (src.get(i + 2) & 0xff) * 29) >> 8;
                n++;
            }
        }
        return n == 0 ? 0 : (float) sum / n;
    }

    /**
     * Camera timestamps use elapsedRealtime on most phones and nanoTime on some
     * (SENSOR_INFO_TIMESTAMP_SOURCE). Take whichever is closer to the first frame and report
     * elapsedRealtime, which JS maps onto performance.now().
     */
    private long toRealtime(long captureNs) {
        long rt = SystemClock.elapsedRealtimeNanos();
        long mono = System.nanoTime();
        if (timebase == 0) timebase = Math.abs(rt - captureNs) <= Math.abs(mono - captureNs) ? 1 : 2;
        return timebase == 1 ? captureNs : captureNs + (rt - mono);
    }

    /**
     * One square of this frame at CROP_SIDE px, the way ZoomAssist's canvas draws it (bilinear),
     * through the follower (VIDEO) or the searcher (IMAGE). Keypoints in frame pixels. Null when
     * the look failed: the full-frame poses then stand alone, as on the WebView path.
     */
    private JSObject lookCloser(ZoomAsk ask, int w, int h, long videoMs) {
        try {
            int s = Math.min(ask.s, Math.min(w, h));
            int x = clampInt(ask.x, 0, w - s);
            int y = clampInt(ask.y, 0, h - s);
            boolean gpu = "GPU".equals(liveDelegate);
            if (ask.follow && cropFollow == null) cropFollow = makeLandmarker("lite", gpu, RunningMode.VIDEO, 2, 0.45f, 0.45f, 0.45f, false);
            if (!ask.follow && cropSearch == null) cropSearch = makeLandmarker("lite", gpu, RunningMode.IMAGE, 2, 0.45f, 0.45f, 0.45f, false);
            if (cropFrame == null) {
                cropFrame = Bitmap.createBitmap(CROP_SIDE, CROP_SIDE, Bitmap.Config.ARGB_8888);
                cropCanvas = new Canvas(cropFrame);
            }
            cropFrom.set(x, y, x + s, y + s);
            cropCanvas.drawBitmap(frame, cropFrom, cropTo, cropPaint);
            MPImage input = new BitmapImageBuilder(cropFrame).build();
            long began = SystemClock.elapsedRealtimeNanos();
            PoseLandmarkerResult result = ask.follow ? cropFollow.detectForVideo(input, videoMs) : cropSearch.detect(input);
            double ms = (SystemClock.elapsedRealtimeNanos() - began) / 1e6;
            JSObject out = new JSObject();
            out.put("follow", ask.follow);
            out.put("x", x);
            out.put("y", y);
            out.put("s", s);
            out.put("inferMs", round(ms, 10));
            out.put("poses", posesJson(result, s, s, x, y));
            return out;
        } catch (Throwable error) {
            Log.w(TAG, "closer look", error);
            return null;
        }
    }

    /**
     * The precise look on this frame, as components/capture/precise.ts preciseLook does it: the
     * crop drawn at PRECISE_SIDE px at most (bilinear), the full model with masks, the person
     * nearest the tracked athlete and that person's mask, and full-resolution grey pixels of the
     * asked rectangle. Every ask gets an answer, so JS knows it can ask again: { failed: true } when
     * there was nothing to look at or the model threw.
     */
    private JSObject preciseOn(Bitmap src, PreciseAsk ask) {
        JSObject out = new JSObject();
        try {
            int fw = src == null || src.isRecycled() ? 0 : src.getWidth();
            int fh = fw == 0 ? 0 : src.getHeight();
            int left = clampInt(ask.x, 0, fw - 1);
            int top = clampInt(ask.y, 0, fh - 1);
            int cw = Math.min(ask.w, fw - left);
            int ch = Math.min(ask.h, fh - top);
            if (fw == 0 || cw < 8 || ch < 8) {
                out.put("failed", true);
                return out;
            }
            if (preciseStill == null) {
                preciseStill = makeLandmarker("full", false, RunningMode.IMAGE, 2, 0.45f, 0.45f, 0.45f, true);
            }
            double k = Math.min(1.0, PRECISE_SIDE / (double) Math.max(cw, ch));
            int sw = Math.max(1, (int) Math.round(cw * k));
            int sh = Math.max(1, (int) Math.round(ch * k));
            if (preciseInput == null || preciseInput.getWidth() != sw || preciseInput.getHeight() != sh) {
                if (preciseInput != null) preciseInput.recycle();
                preciseInput = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888);
                preciseCanvas = new Canvas(preciseInput);
            }
            preciseFrom.set(left, top, left + cw, top + ch);
            preciseTo.set(0, 0, sw, sh);
            preciseCanvas.drawBitmap(src, preciseFrom, preciseTo, cropPaint);
            long began = SystemClock.elapsedRealtimeNanos();
            PoseLandmarkerResult result = preciseStill.detect(new BitmapImageBuilder(preciseInput).build());
            double ms = (SystemClock.elapsedRealtimeNanos() - began) / 1e6;
            out.put("inferMs", round(ms, 10));
            JSArray poses = posesJson(result, cw, ch, left, top);
            int index = nearestPose(result, cw, ch, left, top, ask.cx, ask.cy);
            if (index >= 0) out.put("pose", poses.get(index));
            JSObject mask = maskOf(result, index);
            if (mask != null) {
                mask.put("x", left);
                mask.put("y", top);
                mask.put("w", cw);
                mask.put("h", ch);
                out.put("mask", mask);
            }
            if (ask.greyW > 0 && ask.greyH > 0) {
                int gx = clampInt(ask.greyX, 0, fw - 1);
                int gy = clampInt(ask.greyY, 0, fh - 1);
                int gw = Math.min(ask.greyW, fw - gx);
                int gh = Math.min(ask.greyH, fh - gy);
                JSObject grey = new JSObject();
                grey.put("x", gx);
                grey.put("y", gy);
                grey.put("width", gw);
                grey.put("height", gh);
                grey.put("data", greyPatch(src, gx, gy, gw, gh));
                out.put("grey", grey);
            }
            return out;
        } catch (Throwable error) {
            Log.w(TAG, "precise look", error);
            // A graph that threw (a lost GPU context) is made again on the next ask.
            closeQuietly(preciseStill);
            preciseStill = null;
            JSObject failed = new JSObject();
            failed.put("failed", true);
            return failed;
        }
    }

    /** The person nearest (cx, cy) by lib/vision/filters.ts poseCentre: the hips when either is seen, else the shoulders. */
    private static int nearestPose(PoseLandmarkerResult result, int cw, int ch, int left, int top, double cx, double cy) {
        if (result == null || result.landmarks().isEmpty()) return -1;
        if (Double.isNaN(cx) || Double.isNaN(cy) || result.landmarks().size() == 1) return 0;
        int best = 0;
        double bestGap = Double.MAX_VALUE;
        for (int i = 0; i < result.landmarks().size(); i++) {
            List<NormalizedLandmark> k = result.landmarks().get(i);
            if (k.size() < 25) continue;
            boolean hips = seen(k.get(23)) > 0.3f || seen(k.get(24)) > 0.3f;
            NormalizedLandmark a = k.get(hips ? 23 : 11);
            NormalizedLandmark b = k.get(hips ? 24 : 12);
            double x = left + (a.x() + b.x()) / 2.0 * cw;
            double y = top + (a.y() + b.y()) / 2.0 * ch;
            double gap = Math.hypot(x - cx, y - cy);
            if (gap < bestGap) {
                bestGap = gap;
                best = i;
            }
        }
        return best;
    }

    private static float seen(NormalizedLandmark p) {
        return Math.min(p.visibility().orElse(0f), p.presence().orElse(1f));
    }

    /**
     * The frame in grey at 640 px long side, drawn with bilinear filtering like the canvas copy in
     * components/capture/precise.ts greyFrame, with the same weights.
     */
    private JSObject greyOf(Bitmap src) {
        if (src == null || src.isRecycled()) return null;
        int w = src.getWidth();
        int h = src.getHeight();
        double k = Math.min(1.0, GREY_LONG_SIDE / (double) Math.max(w, h));
        int gw = (int) Math.round(w * k);
        int gh = (int) Math.round(h * k);
        if (gw < 1 || gh < 1) return null;
        Bitmap from = src;
        if (gw != w || gh != h) {
            if (greySmall == null || greySmall.getWidth() != gw || greySmall.getHeight() != gh) {
                if (greySmall != null) greySmall.recycle();
                greySmall = Bitmap.createBitmap(gw, gh, Bitmap.Config.ARGB_8888);
                greyCanvas = new Canvas(greySmall);
            }
            greyTo.set(0, 0, gw, gh);
            greyCanvas.drawBitmap(src, null, greyTo, cropPaint);
            from = greySmall;
        }
        int n = gw * gh;
        if (greyPixels == null || greyPixels.length != n) {
            greyPixels = new int[n];
            greyBytes = new byte[n];
        }
        from.getPixels(greyPixels, 0, gw, 0, 0, gw, gh);
        for (int i = 0; i < n; i++) {
            int p = greyPixels[i];
            greyBytes[i] = (byte) ((((p >> 16) & 0xff) * 77 + ((p >> 8) & 0xff) * 150 + (p & 0xff) * 29) >> 8);
        }
        JSObject out = new JSObject();
        out.put("width", gw);
        out.put("height", gh);
        out.put("scale", gw / (double) w);
        out.put("data", Base64.encodeToString(greyBytes, Base64.NO_WRAP));
        return out;
    }

    private void emitFrame(
        int id,
        PoseLandmarkerResult result,
        int w,
        int h,
        long captureRtNs,
        double prepMs,
        double fullMs,
        double zoomMs,
        double workMs,
        double cameraMs,
        float luma,
        JSObject motion,
        JSObject zoom,
        JSObject precise,
        JSObject grey
    ) throws JSONException {
        final JSObject data = new JSObject();
        data.put("session", id);
        data.put("seq", ++seq);
        data.put("captureRt", captureRtNs / 1e6);
        data.put("width", w);
        data.put("height", h);
        data.put("prepMs", round(prepMs, 10));
        // Full frame plus the closer look: what the WebView path's header adds up too.
        data.put("inferMs", round(fullMs + zoomMs, 10));
        data.put("fullMs", round(fullMs, 10));
        data.put("full", result != null);
        // Everything this frame cost on the worker: copy, models, precise look, grey copy, ring.
        data.put("workMs", round(workMs, 10));
        data.put("camMs", round(cameraMs, 10));
        data.put("luma", round(luma, 10));
        data.put("delegate", liveDelegate);
        data.put("poses", posesJson(result, w, h, 0, 0));
        if (motion != null) data.put("motion", motion);
        if (zoom != null) data.put("zoom", zoom);
        if (precise != null) data.put("precise", precise);
        if (grey != null) data.put("grey", grey);
        main.post(() -> {
            if (id != session) return;
            data.put("sentRt", SystemClock.elapsedRealtimeNanos() / 1e6);
            notifyListeners("frame", data);
        });
    }

    /** Per pose a flat list of 33 × [x, y, z, v]: pixels of this frame, z scaled like x, v = min(visibility, presence). */
    private static JSArray posesJson(PoseLandmarkerResult result, int w, int h, int originX, int originY) throws JSONException {
        JSArray poses = new JSArray();
        if (result == null) return poses;
        for (List<NormalizedLandmark> pose : result.landmarks()) {
            JSArray kp = new JSArray();
            for (NormalizedLandmark p : pose) {
                kp.put(round(originX + p.x() * w, 100));
                kp.put(round(originY + p.y() * h, 100));
                kp.put(round(p.z() * w, 100));
                float visibility = p.visibility().orElse(0f);
                float presence = p.presence().orElse(1f);
                kp.put(round(Math.min(visibility, presence), 1000));
            }
            poses.put(kp);
        }
        return poses;
    }

    private void stats(double prepMs, double inferMs, int w, int h, long now) {
        if (statsSince == 0) statsSince = now;
        statsFrames++;
        statsPrep += prepMs;
        statsInfer += inferMs;
        if (now - statsSince < STATS_EVERY_NS) return;
        double seconds = (now - statsSince) / 1e9;
        Log.i(
            TAG,
            String.format(
                Locale.US,
                "%s %dx%d: %.1f fps, model %.1f ms, copy %.1f ms, %d cores",
                liveDelegate,
                w,
                h,
                statsFrames / seconds,
                statsInfer / statsFrames,
                statsPrep / statsFrames,
                Runtime.getRuntime().availableProcessors()
            )
        );
        statsSince = now;
        statsFrames = 0;
        statsPrep = 0;
        statsInfer = 0;
    }

    /** At most one error event a second, so a broken graph does not flood the bridge. */
    private void reportError(int id, Throwable error) {
        long now = SystemClock.elapsedRealtime();
        if (now - errorAt < 1000) return;
        errorAt = now;
        Log.e(TAG, "frame", error);
        final JSObject data = new JSObject();
        data.put("message", String.valueOf(error.getMessage()));
        main.post(() -> {
            if (id == session) notifyListeners("error", data);
        });
    }

    private static double round(double value, double k) {
        return Math.round(value * k) / k;
    }

    // ---------- camera and preview (main thread) ----------

    private void bindCamera(int id, boolean front, PluginCall call, String model, String delegate) {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(getContext());
        future.addListener(
            () -> {
                if (id != session) {
                    call.reject("Stopped before the camera opened.", "STOPPED");
                    return;
                }
                try {
                    provider = future.get();
                    int rotation = displayRotation();
                    // Both 4:3 from the same camera: the preview shows the field of view the model reads.
                    ResolutionSelector previewSize = new ResolutionSelector.Builder()
                        .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                        .setResolutionStrategy(new ResolutionStrategy(PREVIEW_SIZE, ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
                        .build();
                    ResolutionSelector analysisSelector = new ResolutionSelector.Builder()
                        .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                        .setResolutionStrategy(new ResolutionStrategy(analysisSize, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                        .build();
                    preview = new Preview.Builder().setResolutionSelector(previewSize).setTargetRotation(rotation).build();
                    preview.setSurfaceProvider(ContextCompat.getMainExecutor(getContext()), this::onSurfaceRequest);
                    analysis = new ImageAnalysis.Builder()
                        .setResolutionSelector(analysisSelector)
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                        .setOutputImageRotationEnabled(true)
                        .setTargetRotation(rotation)
                        .build();
                    analysis.setAnalyzer(worker, (image) -> analyze(id, image));
                    CameraSelector selector = front ? CameraSelector.DEFAULT_FRONT_CAMERA : CameraSelector.DEFAULT_BACK_CAMERA;
                    provider.unbindAll();
                    frontCamera = front;
                    videoCapture = null;
                    Camera camera = null;
                    if (clipWanted) {
                        // Only when the attempt saves a clip: a third use case can cost analysis frames.
                        try {
                            // SD 4:3 at the WebView clip's bitrate: HD with the default bitrate wrote
                            // 50 MB per attempt on a Galaxy A36, against about 5 MB for the WebView.
                            QualitySelector quality = QualitySelector.fromOrderedList(
                                Arrays.asList(Quality.SD, Quality.HD),
                                FallbackStrategy.lowerQualityOrHigherThan(Quality.SD)
                            );
                            Recorder recorder = new Recorder.Builder()
                                .setQualitySelector(quality)
                                .setAspectRatio(AspectRatio.RATIO_4_3)
                                .setTargetVideoEncodingBitRate(CLIP_VIDEO_BPS)
                                .build();
                            VideoCapture<Recorder> capture = VideoCapture.withOutput(recorder);
                            capture.setTargetRotation(rotation);
                            camera = provider.bindToLifecycle(getActivity(), selector, preview, analysis, capture);
                            videoCapture = capture;
                        } catch (Throwable videoError) {
                            // Some LEGACY cameras refuse preview, analysis and video together.
                            Log.w(TAG, "VideoCapture did not bind; this session saves no clip", videoError);
                            provider.unbindAll();
                        }
                    }
                    if (camera == null) camera = provider.bindToLifecycle(getActivity(), selector, preview, analysis);
                    sensorDegrees = camera.getCameraInfo().getSensorRotationDegrees();
                    applyTransform();
                    JSObject out = new JSObject();
                    out.put("session", id);
                    out.put("model", model);
                    out.put("delegate", delegate);
                    out.put("cores", Runtime.getRuntime().availableProcessors());
                    out.put("clip", videoCapture != null);
                    call.resolve(out);
                } catch (Throwable error) {
                    Log.e(TAG, "bind", error);
                    unbindCamera();
                    teardownViews();
                    call.reject("The camera could not be opened: " + error.getMessage(), "CAMERA");
                }
            },
            ContextCompat.getMainExecutor(getContext())
        );
    }

    private void unbindCamera() {
        stopRecordingNow();
        videoCapture = null;
        if (analysis != null) analysis.clearAnalyzer();
        if (provider != null) {
            try {
                provider.unbindAll();
            } catch (Throwable error) {
                Log.w(TAG, "unbind", error);
            }
        }
        preview = null;
        analysis = null;
        if (pendingRequest != null) {
            pendingRequest.willNotProvideSurface();
            pendingRequest = null;
        }
    }

    /**
     * The preview goes under the WebView, which turns transparent while the camera runs. A plain
     * TextureView, composited like any other view, so it shows through the WebView on every phone.
     * The black container stands in for the capture screen's black background around the stage.
     */
    private void showPreview(JSObject rect) {
        WebView webView = getBridge().getWebView();
        ViewGroup parent = (ViewGroup) webView.getParent();
        if (container == null) {
            container = new FrameLayout(getContext());
            container.setBackgroundColor(Color.BLACK);
            textureView = new TextureView(getContext());
            textureView.setSurfaceTextureListener(textureListener);
            textureView.addOnLayoutChangeListener((view, l, t, r, b, oldL, oldT, oldR, oldB) -> applyTransform());
            container.addView(textureView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        if (container.getParent() == null) {
            parent.addView(container, 0, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        place(rect);
        webView.setBackgroundColor(Color.TRANSPARENT);
        watchRotation();
    }

    /** CameraX asks for somewhere to draw the preview: the TextureView's texture, once it exists. */
    private void onSurfaceRequest(SurfaceRequest request) {
        if (pendingRequest != null) pendingRequest.willNotProvideSurface();
        pendingRequest = request;
        bufferSize = request.getResolution();
        request.setTransformationInfoListener(
            ContextCompat.getMainExecutor(getContext()),
            (info) -> {
                transformInfo = info;
                applyTransform();
            }
        );
        provideSurface();
    }

    private void provideSurface() {
        final SurfaceRequest request = pendingRequest;
        final SurfaceTexture texture = textureView != null ? textureView.getSurfaceTexture() : null;
        if (request == null || texture == null) return;
        pendingRequest = null;
        Size size = request.getResolution();
        texture.setDefaultBufferSize(size.getWidth(), size.getHeight());
        final Surface surface = new Surface(texture);
        Integer users = texturesInUse.get(texture);
        texturesInUse.put(texture, users == null ? 1 : users + 1);
        request.provideSurface(
            surface,
            ContextCompat.getMainExecutor(getContext()),
            (result) -> {
                // The camera is done with this surface.
                surface.release();
                Integer left = texturesInUse.get(texture);
                if (left != null && left > 1) {
                    texturesInUse.put(texture, left - 1);
                } else {
                    texturesInUse.remove(texture);
                    if (orphanTextures.remove(texture)) texture.release();
                }
            }
        );
        applyTransform();
    }

    private final TextureView.SurfaceTextureListener textureListener = new TextureView.SurfaceTextureListener() {
        @Override
        public void onSurfaceTextureAvailable(SurfaceTexture texture, int width, int height) {
            provideSurface();
            applyTransform();
        }

        @Override
        public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) {
            // TextureView resets the buffer size to its own on a resize; the camera's size stays.
            if (bufferSize != null && texturesInUse.containsKey(texture)) {
                texture.setDefaultBufferSize(bufferSize.getWidth(), bufferSize.getHeight());
            }
            applyTransform();
        }

        @Override
        public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
            // Releasing a texture the camera still writes into breaks its session: wait for it.
            if (texturesInUse.containsKey(texture)) {
                orphanTextures.add(texture);
                return false;
            }
            return true;
        }

        @Override
        public void onSurfaceTextureUpdated(SurfaceTexture texture) {}
    };

    /**
     * Fits the camera picture to the stage like the <video>'s object-fit: cover, so JS maps
     * keypoints with the same fitCover. When the camera writes straight into the texture (the usual
     * case), the texture's own transform has already turned the picture upright for the phone's
     * natural orientation; the display's rotation is left, which a TextureView does not apply.
     */
    private void applyTransform() {
        TextureView view = textureView;
        SurfaceRequest.TransformationInfo info = transformInfo;
        Size size = bufferSize;
        if (view == null || info == null || size == null) return;
        float vw = view.getWidth();
        float vh = view.getHeight();
        if (vw <= 0 || vh <= 0) return;
        float cw = size.getWidth();
        float ch = size.getHeight();
        int turn;
        if (info.hasCameraTransform()) {
            if (sensorDegrees % 180 != 0) {
                float swap = cw;
                cw = ch;
                ch = swap;
            }
            int display = surfaceDegrees(displayRotation());
            // The front camera's picture comes mirrored, which turns the correction the other way.
            turn = frontCamera ? display : -display;
        } else {
            turn = info.getRotationDegrees();
        }
        boolean sideways = Math.abs(turn) % 180 == 90;
        float shownW = sideways ? ch : cw;
        float shownH = sideways ? cw : ch;
        float scale = Math.max(vw / shownW, vh / shownH);
        Matrix matrix = new Matrix();
        // The texture arrives stretched to the view: back to its own size, centred on the origin,
        // turned upright, scaled to cover the view, centred in it.
        matrix.setScale(cw / vw, ch / vh);
        matrix.postTranslate(-cw / 2f, -ch / 2f);
        matrix.postRotate(turn);
        matrix.postScale(scale, scale);
        matrix.postTranslate(vw / 2f, vh / 2f);
        view.setTransform(matrix);
    }

    private static int surfaceDegrees(int rotation) {
        switch (rotation) {
            case Surface.ROTATION_90:
                return 90;
            case Surface.ROTATION_180:
                return 180;
            case Surface.ROTATION_270:
                return 270;
            default:
                return 0;
        }
    }

    private void place(JSObject rect) {
        if (textureView == null) return;
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        if (rect != null) {
            double dpr = rect.optDouble("dpr", getContext().getResources().getDisplayMetrics().density);
            int w = (int) Math.round(rect.optDouble("width", 0) * dpr);
            int h = (int) Math.round(rect.optDouble("height", 0) * dpr);
            if (w > 0 && h > 0) {
                WebView webView = getBridge().getWebView();
                params = new FrameLayout.LayoutParams(w, h);
                params.leftMargin = webView.getLeft() + (int) Math.round(rect.optDouble("x", 0) * dpr);
                params.topMargin = webView.getTop() + (int) Math.round(rect.optDouble("y", 0) * dpr);
            }
        }
        textureView.setLayoutParams(params);
    }

    private void teardownViews() {
        stopWatchingRotation();
        if (container != null && container.getParent() instanceof ViewGroup) {
            ((ViewGroup) container.getParent()).removeView(container);
        }
        WebView webView = getBridge().getWebView();
        // The WebView's own default; the page paints its background over it.
        if (webView != null) webView.setBackgroundColor(Color.WHITE);
    }

    private int displayRotation() {
        Display display = textureView != null ? textureView.getDisplay() : null;
        if (display == null) {
            DisplayManager displays = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
            display = displays != null ? displays.getDisplay(Display.DEFAULT_DISPLAY) : null;
        }
        return display != null ? display.getRotation() : Surface.ROTATION_0;
    }

    /** The activity handles rotation itself (configChanges), so the use cases are told the new rotation. */
    private void updateRotation() {
        int rotation = displayRotation();
        if (preview != null) preview.setTargetRotation(rotation);
        if (analysis != null) analysis.setTargetRotation(rotation);
        if (videoCapture != null) videoCapture.setTargetRotation(rotation);
        // A half turn (one landscape to the other) changes no size, so no layout pass redraws it.
        applyTransform();
    }

    private void watchRotation() {
        if (rotationListener != null) return;
        DisplayManager displays = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        if (displays == null) return;
        rotationListener = new DisplayManager.DisplayListener() {
            @Override
            public void onDisplayAdded(int displayId) {}

            @Override
            public void onDisplayRemoved(int displayId) {}

            @Override
            public void onDisplayChanged(int displayId) {
                updateRotation();
            }
        };
        displays.registerDisplayListener(rotationListener, main);
    }

    private void stopWatchingRotation() {
        if (rotationListener == null) return;
        DisplayManager displays = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) displays.unregisterDisplayListener(rotationListener);
        rotationListener = null;
    }

    /** Worker thread: the closer-look and precise models, and the crop bitmap. */
    private void closeStillModels() {
        closeQuietly(cropFollow);
        closeQuietly(cropSearch);
        closeQuietly(preciseStill);
        cropFollow = null;
        cropSearch = null;
        preciseStill = null;
        if (cropFrame != null) {
            cropFrame.recycle();
            cropFrame = null;
            cropCanvas = null;
        }
    }

    /** Main thread. Ends a recording; its Finalize event hands the file to a waiting stopClip. */
    private void stopRecordingNow() {
        Recording recording = activeRecording;
        if (recording == null) return;
        try {
            recording.stop();
        } catch (Throwable ignored) {
            // Already stopped.
        }
    }

    /** Main thread. A finished recording: to the stopClip that asked, or kept for the next one. */
    private void onVideoEvent(VideoRecordEvent event) {
        if (!(event instanceof VideoRecordEvent.Finalize)) return;
        VideoRecordEvent.Finalize done = (VideoRecordEvent.Finalize) event;
        activeRecording = null;
        // The camera closing under the recording (SOURCE_INACTIVE) still leaves a playable file.
        boolean usable = !done.hasError() || done.getError() == VideoRecordEvent.Finalize.ERROR_SOURCE_INACTIVE;
        String path = usable && clipFile != null && clipFile.length() > 0 ? clipFile.getAbsolutePath() : null;
        if (done.hasError()) Log.w(TAG, "clip ended with error " + done.getError(), done.getCause());
        PluginCall call = clipStopCall;
        clipStopCall = null;
        if (call == null) {
            finishedClip = path;
            return;
        }
        JSObject out = new JSObject();
        if (path != null) out.put("path", path);
        call.resolve(out);
    }

    /**
     * Copies the frame into the ring at 640 px, reusing the oldest slot's bitmap. A copy is a draw,
     * not a JPEG: the one still the attempt needs is encoded when keyFrame asks for it. 16-bit
     * colour halves the ring, so 40 frames at 640 px take about 25 MB.
     */
    private void pushRing(Bitmap src, long captureRtNs) {
        int longSide = Math.max(src.getWidth(), src.getHeight());
        double scale = Math.min(1.0, RING_LONG_SIDE / (double) longSide);
        int w = Math.max(1, (int) Math.round(src.getWidth() * scale));
        int h = Math.max(1, (int) Math.round(src.getHeight() * scale));
        RingShot shot = ring.size() >= Math.max(1, ringLimit) ? ring.removeFirst() : new RingShot();
        if (shot.bitmap == null || shot.bitmap.isRecycled() || shot.bitmap.getWidth() != w || shot.bitmap.getHeight() != h) {
            if (shot.bitmap != null) shot.bitmap.recycle();
            shot.bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.RGB_565);
            shot.canvas = new Canvas(shot.bitmap);
        }
        ringTo.set(0, 0, w, h);
        shot.canvas.drawBitmap(src, null, ringTo, cropPaint);
        shot.captureRtMs = captureRtNs / 1_000_000d;
        ring.addLast(shot);
    }

    /** Worker thread. */
    private void clearRing() {
        for (RingShot shot : ring) {
            if (shot.bitmap != null) shot.bitmap.recycle();
        }
        ring.clear();
        lastRingNs = 0;
    }

    private static JSObject jpegOf(Bitmap still, int quality, double captureRt) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(96 << 10);
        still.compress(Bitmap.CompressFormat.JPEG, quality, out);
        JSObject data = new JSObject();
        data.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
        data.put("width", still.getWidth());
        data.put("height", still.getHeight());
        data.put("captureRt", captureRt);
        return data;
    }

    private static void resolveJpeg(PluginCall call, Bitmap still, int quality, double captureRt) {
        call.resolve(jpegOf(still, quality, captureRt));
    }

    /** One person's mask: { data (8-bit probabilities, row-major, base64), width, height }, or null. */
    private static JSObject maskOf(PoseLandmarkerResult result, int index) {
        if (result == null || index < 0 || !result.segmentationMasks().isPresent()) return null;
        List<MPImage> masks = result.segmentationMasks().get();
        if (index >= masks.size()) return null;
        MPImage mask = masks.get(index);
        ByteBuffer buffer = ByteBufferExtractor.extract(mask).order(ByteOrder.nativeOrder());
        buffer.rewind();
        int n = mask.getWidth() * mask.getHeight();
        byte[] bytes = new byte[n];
        List<com.google.mediapipe.framework.image.MPImageProperties> kinds = mask.getContainedImageProperties();
        int format = kinds.isEmpty() ? MPImage.IMAGE_FORMAT_UNKNOWN : kinds.get(0).getImageFormat();
        if (format == MPImage.IMAGE_FORMAT_VEC32F1) {
            FloatBuffer floats = buffer.asFloatBuffer();
            int count = Math.min(n, floats.remaining());
            for (int i = 0; i < count; i++) {
                float v = floats.get(i);
                if (v < 0f) v = 0f;
                if (v > 1f) v = 1f;
                bytes[i] = (byte) Math.round(v * 255f);
            }
        } else {
            int count = Math.min(n, buffer.remaining());
            buffer.get(bytes, 0, count);
        }
        JSObject out = new JSObject();
        out.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
        out.put("width", mask.getWidth());
        out.put("height", mask.getHeight());
        return out;
    }

    /** Full-resolution grey pixels of one rectangle (components/capture/precise.ts greyPatch), base64. */
    private static String greyPatch(Bitmap src, int x, int y, int w, int h) {
        int[] pixels = new int[w * h];
        src.getPixels(pixels, 0, w, x, y, w, h);
        byte[] grey = new byte[w * h];
        for (int i = 0; i < pixels.length; i++) {
            int p = pixels[i];
            int r = (p >> 16) & 0xff;
            int g = (p >> 8) & 0xff;
            int b = p & 0xff;
            grey[i] = (byte) ((r * 77 + g * 150 + b * 29) >> 8);
        }
        return Base64.encodeToString(grey, Base64.NO_WRAP);
    }

    private static boolean flag(PluginCall call, String name) {
        Boolean value = call.getBoolean(name, Boolean.FALSE);
        return value != null && value;
    }

    private static int clampInt(int value, int lo, int hi) {
        if (hi < lo) return lo;
        return Math.max(lo, Math.min(hi, value));
    }

    /** One evidence frame: worker thread only. */
    private static final class RingShot {
        double captureRtMs;
        Bitmap bitmap;
        Canvas canvas;
    }

    /** A precise look JS asked for, in analysis-frame pixels. Immutable: the worker reads it lock-free. */
    private static final class PreciseAsk {
        final int x;
        final int y;
        final int w;
        final int h;
        final int greyX;
        final int greyY;
        final int greyW;
        final int greyH;
        /** The tracked athlete's centre, NaN when there is none. */
        final double cx;
        final double cy;

        PreciseAsk(int x, int y, int w, int h, int greyX, int greyY, int greyW, int greyH, double cx, double cy) {
            this.x = x;
            this.y = y;
            this.w = w;
            this.h = h;
            this.greyX = greyX;
            this.greyY = greyY;
            this.greyW = greyW;
            this.greyH = greyH;
            this.cx = cx;
            this.cy = cy;
        }
    }

    /** A square to look at closer, in analysis-frame pixels. Immutable: the worker reads it lock-free. */
    private static final class ZoomAsk {
        final boolean follow;
        final int x;
        final int y;
        final int s;

        ZoomAsk(boolean follow, int x, int y, int s) {
            this.follow = follow;
            this.x = x;
            this.y = y;
            this.s = s;
        }
    }

    /** How the live model was made (start), so setDelegate makes the same one on the other delegate. */
    private static final class LiveSettings {
        final String model;
        final int numPoses;
        final float minDetection;
        final float minPresence;
        final float minTracking;

        LiveSettings(String model, int numPoses, float minDetection, float minPresence, float minTracking) {
            this.model = model;
            this.numPoses = numPoses;
            this.minDetection = minDetection;
            this.minPresence = minPresence;
            this.minTracking = minTracking;
        }
    }

    /** Per checked frame: how far the GPU landed from the CPU, and the CPU's own one-pixel noise. */
    private static final class GpuCheck {
        final List<Double> gaps = new ArrayList<>();
        final List<Double> noises = new ArrayList<>();
        int passed = 0;

        void add(double gap, double noise) {
            gaps.add(gap);
            noises.add(noise);
            if (gap <= Math.max(CHECK_FLOOR_PX, noise)) passed++;
        }

        int frames() {
            return gaps.size();
        }

        /** Most of the checked frames agree. */
        boolean agrees() {
            return frames() > 0 && passed * 2 > frames();
        }

        void into(JSObject out) {
            out.put("frames", frames());
            out.put("passed", passed);
            if (frames() == 0) return;
            // A GPU that found nobody is infinitely far; JSON has no infinity.
            out.put("gapPx", round(Math.min(999, median(gaps)), 100));
            out.put("noisePx", round(Math.min(999, median(noises)), 100));
        }
    }

    /** Memory as the system sees it, and this app's own share (PSS, which counts GPU buffers on most phones). */
    private static final class Memory {
        final long availMb;
        /** Free memory above the line where Android starts closing background apps. */
        final long roomMb;
        final long pssMb;
        final boolean low;
        final boolean lowRam;

        private Memory(long availMb, long roomMb, long pssMb, boolean low, boolean lowRam) {
            this.availMb = availMb;
            this.roomMb = roomMb;
            this.pssMb = pssMb;
            this.low = low;
            this.lowRam = lowRam;
        }

        static Memory now(Context context) {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
            if (am != null) am.getMemoryInfo(info);
            Debug.MemoryInfo own = new Debug.MemoryInfo();
            Debug.getMemoryInfo(own);
            return new Memory(
                info.availMem >> 20,
                (info.availMem - info.threshold) >> 20,
                own.getTotalPss() >> 10,
                info.lowMemory,
                am != null && am.isLowRamDevice()
            );
        }

        /** availMb and pssMb into `out`: [before, now], or [now] alone. */
        void into(JSObject out, Memory before) {
            JSArray avail = new JSArray();
            JSArray pss = new JSArray();
            if (before != null) {
                avail.put(before.availMb);
                pss.put(before.pssMb);
            }
            avail.put(availMb);
            pss.put(pssMb);
            out.put("availMb", avail);
            out.put("pssMb", pss);
        }
    }
}
