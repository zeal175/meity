package com.athletevision.app;

import android.Manifest;
import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.hardware.display.DisplayManager;
import android.os.Build;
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
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.core.Delegate;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker;
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * Pose tracking in native code: a prototype behind the capture screen's engine switch
 * (docs/native-pose.md). Only debug builds with nativePose=true include it.
 *
 * The WebView runs MediaPipe as single-threaded WASM, so budget phones are CPU-bound. This plugin
 * runs the same MediaPipe release (tasks-vision 1.2.2, the npm package's version) on the same
 * .task models from the app's web assets, on XNNPACK threads or the GPU delegate.
 *
 * CameraX owns the camera. Its preview is a TextureView behind the transparent WebView. Each
 * analysis frame (640×480 RGBA, turned upright by CameraX) goes to PoseLandmarker in VIDEO mode
 * on one worker thread. "Keep only the latest" drops frames while the model is busy. Results
 * reach JS as "frame" events: keypoints in pixels of the upright frame with
 * min(visibility, presence), the same numbers lib/vision/runtime.ts makes, plus the capture time
 * and the time the model took. lib/vision/nativePose.ts turns them into the frames the analyzers
 * already read.
 */
@CapacitorPlugin(
    name = "NativePose",
    permissions = { @Permission(strings = { Manifest.permission.CAMERA }, alias = NativePosePlugin.CAMERA) }
)
public class NativePosePlugin extends Plugin {

    static final String CAMERA = "camera";
    private static final String TAG = "AVNativePose";
    /** Capacitor copies the web export, models included, to assets/public. */
    private static final String MODEL_DIR = "public/mediapipe/";
    /** What the live model reads. It looks at a 256 px crop of the person, so more only costs copying. */
    private static final Size ANALYSIS_SIZE = new Size(640, 480);
    /** The preview only has to look sharp under the overlay. */
    private static final Size PREVIEW_SIZE = new Size(1280, 960);
    private static final long STATS_EVERY_NS = 2_000_000_000L;
    /** Frames a little early still count as on time when the rate is capped. */
    private static final long PACE_SLACK_NS = 4_000_000L;

    private final Handler main = new Handler(Looper.getMainLooper());
    /** The model, frame copies and snapshots, one at a time and in order. */
    private ExecutorService worker;
    /** Bumped by every start and stop on the main thread; work from an older session drops out. */
    private volatile int session = 0;
    private volatile long minGapNs = 0;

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
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject out = new JSObject();
        out.put("available", true);
        out.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        out.put("cores", Runtime.getRuntime().availableProcessors());
        call.resolve(out);
    }

    /**
     * Opens the camera and the live model. Options: facing ("environment" | "user"), model
     * ("lite" | "full"), delegate ("CPU" | "GPU"), numPoses, minDetection, minPresence,
     * minTracking, maxFps (0 = every frame), rect ({ x, y, width, height, dpr } in CSS pixels).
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
        final String model = "full".equals(call.getString("model")) ? "full" : "lite";
        final boolean gpu = "GPU".equalsIgnoreCase(call.getString("delegate", "CPU"));
        final int numPoses = Math.max(1, Math.min(4, call.getInt("numPoses", 1)));
        final float minDetection = call.getFloat("minDetection", 0.45f);
        final float minPresence = call.getFloat("minPresence", 0.45f);
        final float minTracking = call.getFloat("minTracking", 0.45f);
        final boolean front = "user".equals(call.getString("facing"));
        final double fps = call.getDouble("maxFps", 0.0);
        final JSObject rect = call.getObject("rect", null);
        main.post(() -> {
            final int id = ++session;
            unbindCamera();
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
                        bindCamera(id, front, call, model, delegate);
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
            unbindCamera();
            teardownViews();
            worker.execute(() -> {
                closeLive();
                call.resolve();
            });
        });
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

    /** The newest analysed frame as a JPEG (base64), for the attempt's evidence still. */
    @PluginMethod
    public void snapshot(PluginCall call) {
        final int quality = Math.max(40, Math.min(95, call.getInt("quality", 85)));
        worker.execute(() -> {
            Bitmap still = frame;
            if (still == null || still.isRecycled()) {
                call.reject("No camera frame yet.", "NO_FRAME");
                return;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream(96 << 10);
            still.compress(Bitmap.CompressFormat.JPEG, quality, out);
            JSObject data = new JSObject();
            data.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            data.put("width", still.getWidth());
            data.put("height", still.getHeight());
            data.put("captureRt", frameCaptureNs / 1e6);
            call.resolve(data);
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
                    still = makeLandmarker(model, false, RunningMode.IMAGE, numPoses, 0.45f, 0.45f, 0.45f);
                    stills.put(key, still);
                }
                long began = SystemClock.elapsedRealtimeNanos();
                PoseLandmarkerResult result = still.detect(new BitmapImageBuilder(bitmap).build());
                double ms = (SystemClock.elapsedRealtimeNanos() - began) / 1e6;
                JSObject out = new JSObject();
                out.put("width", bitmap.getWidth());
                out.put("height", bitmap.getHeight());
                out.put("inferMs", round(ms, 10));
                out.put("poses", posesJson(result, bitmap.getWidth(), bitmap.getHeight()));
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
        unbindCamera();
        teardownViews();
        if (worker != null) {
            worker.execute(() -> {
                closeLive();
                for (PoseLandmarker still : stills.values()) closeQuietly(still);
                stills.clear();
                models.clear();
            });
            worker.shutdown();
        }
    }

    // ---------- model (worker thread) ----------

    private void openLive(String model, boolean gpu, int numPoses, float minDetection, float minPresence, float minTracking)
        throws IOException {
        closeLive();
        live = makeLandmarker(model, gpu, RunningMode.VIDEO, numPoses, minDetection, minPresence, minTracking);
        liveDelegate = gpu ? "GPU" : "CPU";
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
        float minTracking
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
            .setOutputSegmentationMasks(false)
            .build();
        return PoseLandmarker.createFromOptions(getContext(), options);
    }

    /**
     * The .task file from the web assets, read once into direct memory. Read through a stream
     * rather than a file descriptor, because the APK may store assets compressed.
     */
    private ByteBuffer modelBuffer(String model) throws IOException {
        ByteBuffer cached = models.get(model);
        if (cached != null) {
            cached.rewind();
            return cached;
        }
        try (InputStream in = getContext().getAssets().open(MODEL_DIR + "pose_landmarker_" + model + ".task", AssetManager.ACCESS_STREAMING)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(10 << 20);
            byte[] chunk = new byte[1 << 16];
            for (int n = in.read(chunk); n > 0; n = in.read(chunk)) out.write(chunk, 0, n);
            byte[] bytes = out.toByteArray();
            ByteBuffer buffer = ByteBuffer.allocateDirect(bytes.length).order(ByteOrder.nativeOrder());
            buffer.put(bytes);
            buffer.rewind();
            models.put(model, buffer);
            return buffer;
        }
    }

    private void closeLive() {
        closeQuietly(live);
        live = null;
        if (frame != null) {
            frame.recycle();
            frame = null;
        }
        packed = null;
    }

    private static void closeQuietly(PoseLandmarker landmarker) {
        if (landmarker == null) return;
        try {
            landmarker.close();
        } catch (Throwable ignored) {
            // Already closed, or its graph failed.
        }
    }

    // ---------- frames (worker thread) ----------

    private void analyze(int id, ImageProxy image) {
        boolean open = true;
        try {
            PoseLandmarker model = live;
            if (id != session || model == null) return;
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
            MPImage input = new BitmapImageBuilder(frame).build();
            long ran = SystemClock.elapsedRealtimeNanos();
            PoseLandmarkerResult result = model.detectForVideo(input, videoMs);
            long done = SystemClock.elapsedRealtimeNanos();
            frameCaptureNs = captureRtNs;
            double prepMs = (ran - began) / 1e6;
            double inferMs = (done - ran) / 1e6;
            emitFrame(id, result, w, h, captureRtNs, prepMs, inferMs, cameraMs, luma);
            stats(prepMs, inferMs, w, h, done);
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

    private void emitFrame(
        int id,
        PoseLandmarkerResult result,
        int w,
        int h,
        long captureRtNs,
        double prepMs,
        double inferMs,
        double cameraMs,
        float luma
    ) throws JSONException {
        final JSObject data = new JSObject();
        data.put("session", id);
        data.put("seq", ++seq);
        data.put("captureRt", captureRtNs / 1e6);
        data.put("width", w);
        data.put("height", h);
        data.put("prepMs", round(prepMs, 10));
        data.put("inferMs", round(inferMs, 10));
        data.put("camMs", round(cameraMs, 10));
        data.put("luma", round(luma, 10));
        data.put("delegate", liveDelegate);
        data.put("poses", posesJson(result, w, h));
        main.post(() -> {
            if (id != session) return;
            data.put("sentRt", SystemClock.elapsedRealtimeNanos() / 1e6);
            notifyListeners("frame", data);
        });
    }

    /** Per pose a flat list of 33 × [x, y, z, v]: pixels of this frame, z scaled like x, v = min(visibility, presence). */
    private static JSArray posesJson(PoseLandmarkerResult result, int w, int h) throws JSONException {
        JSArray poses = new JSArray();
        for (List<NormalizedLandmark> pose : result.landmarks()) {
            JSArray kp = new JSArray();
            for (NormalizedLandmark p : pose) {
                kp.put(round(p.x() * w, 100));
                kp.put(round(p.y() * h, 100));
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
                    ResolutionSelector analysisSize = new ResolutionSelector.Builder()
                        .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                        .setResolutionStrategy(new ResolutionStrategy(ANALYSIS_SIZE, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                        .build();
                    preview = new Preview.Builder().setResolutionSelector(previewSize).setTargetRotation(rotation).build();
                    preview.setSurfaceProvider(ContextCompat.getMainExecutor(getContext()), this::onSurfaceRequest);
                    analysis = new ImageAnalysis.Builder()
                        .setResolutionSelector(analysisSize)
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                        .setOutputImageRotationEnabled(true)
                        .setTargetRotation(rotation)
                        .build();
                    analysis.setAnalyzer(worker, (image) -> analyze(id, image));
                    CameraSelector selector = front ? CameraSelector.DEFAULT_FRONT_CAMERA : CameraSelector.DEFAULT_BACK_CAMERA;
                    provider.unbindAll();
                    frontCamera = front;
                    Camera camera = provider.bindToLifecycle(getActivity(), selector, preview, analysis);
                    sensorDegrees = camera.getCameraInfo().getSensorRotationDegrees();
                    applyTransform();
                    JSObject out = new JSObject();
                    out.put("session", id);
                    out.put("model", model);
                    out.put("delegate", delegate);
                    out.put("cores", Runtime.getRuntime().availableProcessors());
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
}
