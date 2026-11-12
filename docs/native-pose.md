# Native pose inference on Android: design note

**Status (12 Nov 2026).** On Android every filmed test runs natively by default: height, sit and
reach, vertical jump, broad jump, medicine ball, 30 m, 4×10 m and sit-ups. The plugin is in debug
and release APKs built with `nativePose=true` in `android/gradle.properties` (the default in this
repository). The live model starts on the CPU delegate, and each phone is timed once between
attempts: the GPU is used only where it is clearly faster and gives the same landmarks (see "The
delegate"). If the native path fails on a phone, the capture screen moves to the WebView path by
itself (see "Falling back"). The engine switch (Native auto → Native CPU → Native GPU → WebView)
shows only in debug builds. iPhones, the web and uploaded videos stay on the
WebView path.

- Done: the plugin, the closer look (`ZoomAssist`), the attempt clip, and since 12 Nov the rest of
  what the tests read from the camera: precise looks, the person mask and grey patches (height, sit
  and reach, broad jump), grey pictures for the marks that follow the phone, motion blobs (30 m,
  medicine ball), the evidence-still ring, the marking loupe and 1280 px frames for height.
- Checked on the emulator (11 Nov, sit-ups): the native landmarks match the WASM ones on the same
  pictures. A full attempt gives a result, the evidence still and an MP4 with a sound track.
  Nothing reached the network. See "Measurements" and "Network".
- Measured on phones (sit-ups, 11–12 Nov): on a mid-range Galaxy A36, Native CPU is the fastest
  path and the screen stays smooth, but the lead is small during a recorded attempt. On a budget
  Galaxy A17 5G the native path ran the model 2.7–3.7× faster than the WebView. See "Phones".
- Opened on an older OPPO CPH1823 (12 Nov): all eight filmed tests run natively there. On the
  seven that have marks, the marks were placed through the loupe and Start became available.
  Native GPU was about 3× faster than Native CPU on that phone. On the same pictures, the native and WebView landmarks differ by less
  than moving the picture by one pixel changes them. See "Phones".
- **Not yet checked: a whole attempt of the seven other tests on the native path, and a live
  athlete** in front of the camera rather than a video on a screen or an empty room.

## Why

The WebView runs `@mediapipe/tasks-vision` 1.2.2 as WebAssembly. That build has no threads, so
the CPU delegate uses one core. With the CPU slowed 4× to stand in for a budget phone, the Lite
model took about 112 ms a frame, which is 7 fps.

Native MediaPipe on Android differs in three ways:

- XNNPACK runs on several cores: half the cores, between 1 and 4 threads (MediaPipe's default
  on Android).
- It uses ARM NEON kernels, plus dot-product and fp16 kernels on the Cortex-A55/A75 cores common
  in budget chips. These replace WASM SIMD.
- Camera frames go from CameraX straight into the graph, with no canvas copy and no WebGL
  readback.

The WebView's main thread is left with the analyzer, the overlay and React.

## What the native path does

```
CameraX 1.4.2 ─┬─ Preview ────────► TextureView, behind the transparent WebView
               ├─ ImageAnalysis ──► one worker thread
               │  640×480 RGBA (1280×960 for height), turned upright by CameraX, newest only
               │    │  Bitmap → PoseLandmarker (VIDEO mode, Lite, CPU or GPU delegate);
               │    │           no model at all for the 30 m (motion only)
               │    │  + the closer look JS asked for: a square of the same frame at 384 px
               │    │  + the precise look JS asked for on the frame before: Full model and mask
               │    │  + a grey copy of the frame, when JS asked for one (the marks)
               │    │  + motion blobs, the light, and a copy into the evidence ring
               │    ▼
               │  "frame" event: capture time, frame size, keypoints in frame pixels, and
               │  whatever of the above this frame carries, with timings
               │    ▼
               │  JS: lib/vision/nativePose.ts → ZoomAssist (observe → apply → plan → setZoom)
               │      → the same AthletePipeline → the same analyzer (lib/tests unchanged)
               └─ VideoCapture ───► the attempt's MP4, bound only when the screen saves clips
```

- `android/app/src/nativePose/java/com/athletevision/app/NativePosePlugin.java` is the plugin
  (`NativePose`), with `NativeMotion.java` for the frame difference. `android/app/build.gradle`
  adds that folder, its manifest overlay and the CameraX and MediaPipe dependencies to debug and
  release builds when `nativePose=true`. `MainActivity` registers the plugin when the build
  includes it.
- `lib/vision/nativePose.ts` is the JS side. It starts and stops the plugin, maps the native
  clock onto `performance.now()`, turns events into the frames, poses, masks and grey pictures the
  WebView path makes, and sends the asks (precise looks, grey pictures, the ring).
- `components/capture/CaptureScreen.tsx`: on the native path the camera and the models come from
  the plugin. The analyzers, the overlay and the marks code are the same on both paths.
- The switch is a chip in the capture screen's header, shown only in debug builds that have the
  plugin. It steps Native auto (the delegate timed on this phone) → Native CPU → Native GPU →
  WebView and reopens the camera, with the marks placed again. The choice is saved per phone (`athletevision.poseBackend.v1` in localStorage). The
  header line shows the path, the delegate and the average model time, and the full model's time
  on tests with precise looks.

### Choices

- **The same models on both paths.** The Maven artifact `com.google.mediapipe:tasks-vision:1.2.2`
  is the same release as the npm package, so both paths run the same graph and the same `.task`
  files. The native side reads the models from the web assets (`public/mediapipe/…`), so the APK
  does not carry them twice. Landmarks should agree up to the frame copy: CameraX converts YUV to
  RGB natively, where the WebView decodes through its own pipeline. The prototype's
  `detectImage` call runs one picture through the native model, so the two paths can be compared
  on the same frames.
- **The delegate.** Which one is faster depends on the phone: on the Galaxy A36 Native GPU was
  slower and used about 400 MB more, while on the CPH1823 it was about 3× faster (see "Phones").
  So each phone is timed once (`lib/vision/nativeDelegate.ts`, plugin method `setDelegate`):
  - The camera opens on the CPU, or on the delegate already remembered for the phone.
  - Between attempts, on frames with somebody in view, `DelegateProbe` times the CPU. A CPU fast
    enough (25 ms) is kept without trying the GPU.
  - Otherwise the plugin builds the GPU model on a second thread while the CPU goes on, with the
    camera left as it is. It first needs 500 MB free above the phone's low-memory line, and 300 MB
    left once the model is built; low-RAM phones are refused.
  - Before the GPU is used, its landmarks are checked against the CPU's on three frames the CPU
    saw (kept 0.3 s apart): each frame goes through the CPU, the GPU, and the CPU again moved by
    one pixel. The GPU has to land as close to the CPU as the CPU lands to itself after that shift
    (or within 2 px at 640) on most of the frames. Otherwise it is refused as a mismatch.
  - The GPU is then timed the same way and kept only if it is at least 15% faster; a tie stays on
    the CPU, which costs less memory.
  - Nothing is timed and the model is not moved during an attempt; a GPU still being built is
    called off.
  - The answer is remembered (`athletevision.nativeDelegate.v1`) for the phone's system build and
    the app version, so a system update (new GPU driver) or an app update times it again. A GPU
    try that never ends cleanly (the app closed, or the camera stalled) counts, and after two the
    GPU is left alone. The full model for precise looks always runs on the CPU.
  - Debug builds say the answer and why ("Native GPU: GPU 48 ms, CPU 140 ms.").
- **VIDEO mode on the analyzer thread, not LIVE_STREAM.** Both run the same graph with tracking
  between frames, so accuracy is the same. VIDEO mode returns synchronously, which gives an exact
  time per frame. CameraX's "keep only the latest" setting drops frames while the model is busy,
  as LIVE_STREAM's flow limiter would.
- **Upright frames.** CameraX rotates the frame (libyuv, native code) before the model sees it.
  Keypoints come back in upright frame pixels, the same coordinates the analyzers get from
  `video.videoWidth × videoHeight` today. `fitCover` and every analyzer work unchanged.
- **Preview.** A plain TextureView, without CameraX's camera-view library. The camera writes
  straight into its texture, and the texture's own transform turns the picture upright for the
  phone's natural orientation. The plugin adds what a TextureView leaves out: the display's
  rotation, and a scale to cover the stage like the `<video>`'s `object-fit: cover`. The view sits
  in a black container at index 0 of the WebView's parent. While it runs, the WebView's background
  is transparent and `html.av-native-camera` hides the page under the capture screen. The preview
  and the analysis frames are both 4:3 from the same camera, so they show the same field of view.
- **Times.** Capture timestamps are mapped onto the WebView's `performance.now()` clock, which is
  the clock the countdown's GO time uses. The offset is the smallest (receipt − send) gap seen,
  so a busy main thread does not shift frame times.
- **Rate.** On the setup screens the native side paces itself to 10 fps, as the WebView path
  does, and runs at the camera rate from the ready screen on.
- **The closer look runs on the same frame.** `ZoomAssist.step()` does three things in one call
  on the WebView path. Natively they are split: `observe` reads the full-frame poses, `apply`
  folds in the crop the plugin ran on this frame, and `plan` picks the crop for the next frame,
  which JS sends with `setZoom`. The plugin draws that square of the frame it is analysing at
  384 px with bilinear filtering, as the canvas does. It runs Lite VIDEO to follow the athlete,
  or Lite IMAGE for one search square. While following, it runs the full frame on every third
  frame only, as the WebView path does. Each model sees the same pixels on both paths. The only
  difference is that a search starts one frame later.
- **Clip.** CameraX `VideoCapture` (camera-video 1.4.2) is bound only when the screen saves clips.
  It asks for 4:3 SD, then HD, with a 2.5 Mbps target, the WebView clip's settings. On a Galaxy
  A36 that gives a 640×480 H.264 clip with AAC sound, the same size as the WebView clip's. A
  31.6 s clip came to 13 MB (3.1 Mbps video), against 6–7 MB from the WebView path for an attempt
  of the same length. The default HD bitrate wrote about 50 MB. Audio is recorded once the
  microphone is allowed. If a LEGACY camera refuses three use cases at once, the session saves no
  clip rather than failing. The MP4 is written to the app cache and read into a `Blob` through
  Capacitor's file URL. Each new clip first deletes the ones earlier attempts left there.
- **Memory.** When the native camera starts, the WebView's cached WASM engines are freed
  (`releasePoseEngines`). The WebView path keeps them for the next test, and each is its own WASM
  heap. On the emulator's 3 GB, those idle engines plus the native models got the app killed
  before this was added. Numbers are under "Measurements".
- **Precise looks run on the next frame.** On the WebView path the analyzer's `needsPrecise()`
  is answered on the same frame, on the page's thread. Natively JS asks (`precise`), and the
  plugin runs the look on the next frame it analyses, with the same crop rule, the same 512 px
  model input, the person nearest the tracked athlete (the same hip-or-shoulder centre), that
  person's mask (8-bit, about 1/255 coarser than the WebView's floats) and the grey patch at full
  resolution. The result comes with that frame, so the analyzer reads it with that frame's poses
  and time. Only one look is on its way at a time, and looks keep to the plan's `preciseShare` of
  the time, as on the WebView path. A look that throws makes the plugin build the full model
  again.
- **Grey pictures on request.** The marks that follow the phone (`lib/vision/anchor.ts`) compare
  a grey copy of the frame at 640 px with the patches saved at each tap. Copying every frame
  across the bridge would cost the page time, so `MarkKeeper.wantsPicture()` says when a look is
  due, JS asks (`askGrey`), and the next frame carries the copy, drawn with the same bilinear
  filter and weights as the canvas. A tap waits for the next picture to save its patch, and the
  start of an attempt waits for a picture taken after the phone came to rest.
- **Evidence ring.** The plugin keeps the plan's number of frames at 640 px (16-bit colour, about
  25 MB for 40), only during an attempt (`setRing`), and encodes the one `keyFrame()` asks for.
- **Loupe.** Marking magnifies the analysis frame, which is what the marks are placed on: the
  plugin crops the newest frame around the finger (`snapshot` with a frame rectangle).
- **Height reads 1280 px frames**, as the WebView path asks for 1280 px (the plan's
  `cameraLongSide`). The precise look still gets the athlete at 512 px, and the head's grey patch
  comes at full resolution.
- **30 m has no pose model.** The frames still come, for the motion and the light.
- **Front camera.** The native path runs the rear camera only. Flipping to the front camera
  moves the screen to the WebView path.

### Falling back

The capture screen moves to the WebView path by itself when the native one fails: when the model
does not load (and then for the rest of the app's run), when the camera does not open, and when no
frame has arrived for 4 s while the app is in front (and then for the rest of the run). A
refused camera permission is shown, as on the WebView path. The marks are placed again after the
move, because the two cameras' frames need not cover the same view. Debug builds also say why.
If the GPU delegate does not load (Native GPU, chosen with the debug switch), the screen moves to
Native CPU instead and keeps that choice; debug builds say why. On Native auto, a GPU remembered
for the phone that no longer loads is replaced by the CPU, remembered from then on. The header always names the
delegate in use, so a measurement never shows one delegate under another's name.

## Code that reads pixels in JS

The camera belongs to the native side on this path, so the `<video>` has no frames. Each reader
has a native counterpart, or stays on the WebView path:

| Reader | Used by | Native path |
|---|---|---|
| Live model input (`liveSource`) | every pose test | The plugin's live model |
| `meanLuma` (light chip) | every test | 32×24 samples of each analysis frame, sent with the frame |
| Last-frame evidence still (`renderKeyFrame` without a ring) | every test | `snapshot()` returns the newest frame as a JPEG |
| `ZoomAssist` crops (closer look for a lying athlete) | sit-ups | JS plans the square, and the plugin runs it on the frame it is analysing (see "Choices") |
| MP4 clip (`startClip`, MediaRecorder) | every test with clip saving on | CameraX `VideoCapture` (see "Choices"). Still to check: that Preview, ImageAnalysis and VideoCapture bind together on a LEGACY camera |
| `MotionSensor` (frame differencing) | 30 m, medicine ball | `NativeMotion.java`: the same grid, threshold, majority pass and blobs, with the grid drawn bilinearly as the canvas draws it. Up to 64 blobs, largest first |
| Key-frame ring | tests with `keyFrames` | The plugin's ring (`setRing`, `keyFrame()`) |
| Calibration loupe | every test with marks | `snapshot()` with a frame rectangle |
| `greyFrame` (marks that follow the phone) | every test with marks | `askGrey()`: the next frame carries it |
| Precise looks (`preciseLook`, `greyPatch`) | height, sit & reach, broad jump | `precise()`: the next frame carries the pose, an 8-bit mask and the grey patch |
| Uploaded-video analysis | file mode | **Stays on the WebView path.** It needs the WASM build, so that ships either way |

## APK size per ABI

MediaPipe's native library, `libmediapipe_tasks_jni.so`, comes in tasks-core 1.2.2:

| ABI | Stored (AGP default) | Compressed (`useLegacyPackaging`) |
|---|---|---|
| arm64-v8a | 15.8 MB | 7.2 MB |
| armeabi-v7a | 11.3 MB | 6.1 MB |
| x86_64 | 19.6 MB | 8.2 MB |
| x86 | 22.5 MB | 8.9 MB |

Besides the library, the APK gains about 3 MB of Java code (MediaPipe, guava, protobuf-lite,
CameraX) and 0.03 MB of CameraX native code per ABI. The models are shared with the web assets.
Today's APK is 21.6 MB.

- With all four ABIs the APK gains about 72 MB, to about 94 MB. Too big to share.
- With **arm64-v8a and armeabi-v7a** it gains about 30 MB, to about **51 MB**. armeabi-v7a is
  needed because many 1–2 GB budget phones run 32-bit Android Go builds. With
  `useLegacyPackaging true` the gain is about 16 MB (about 37 MB to download), but the libraries
  are unpacked at install, which adds 27 MB on the phone.
- Per-ABI split APKs come to about 40 MB for arm64 and 36 MB for armv7. Judges would have to
  pick the right one.
- The debug build also keeps x86_64 for the emulator.

**As built (12 Nov):** release builds keep arm64-v8a and armeabi-v7a, with `useLegacyPackaging`
(set in `android/app/build.gradle` for both build types). The release APK is 41.2 MB, up from
25.5 MB without the plugin: the libraries take 13.3 MB compressed (27.1 MB unpacked), and most
of the other 2.4 MB is Java code. Stored uncompressed it would be about 55 MB. The debug build
with three ABIs is 53.5 MB.

## iOS parity

- The iOS app stays on the WebView path. The budget-phone problem is on Android: iPhones run the
  WASM model on the WebGL delegate fast enough.
- A native iOS path would need MediaPipeTasksVision, which is published for CocoaPods. The iOS
  shell builds through Swift Package Manager (Capacitor 8), so first check whether MediaPipe
  publishes an SPM package. It would also need AVFoundation capture and a Swift plugin with the
  same API. The JS side talks to the plugin interface, so iOS would slot in without JS changes.
- Both platforms run the same models, so results should match. Even so, each platform's path has
  to be checked against the same recordings.

## Network

The app says it works offline. MediaPipe Tasks 1.2.2 has usage logging built in, with no option
to turn it off, and it sends it two ways:

- **Java.** `TasksStatsProtoLogger` sends events through Google's datatransport library to its
  CCT (Clearcut) backend. **Fix:** `src/nativePose/AndroidManifest.xml` removes the CCT backend's
  registration (`tools:node="remove"`). datatransport then has no backend for these events, and
  drops each one before storing it. It logs `Transport backend 'cct' is not registered` each time
  a landmarker starts; seen on the emulator. The CCT classes have to stay in the APK: MediaPipe's
  `RemoteLoggingClient` refers to `CCTDestination` directly, so excluding the module makes every
  landmarker fail with `NoClassDefFoundError`.
- **Native.** `libmediapipe_tasks_jni.so` has its own Clearcut uploader. When a task closes, it
  posts to `https://play.googleapis.com/log` through `HttpsURLConnection`. **Fix:**
  `src/nativePose/res/xml/native_pose_network.xml` pins that host, plus `firebaselogging*` and
  `odml.pa.googleapis.com`, to a key no certificate has (32 zero bytes). The TLS handshake fails
  before any request is sent. Every other host keeps the platform defaults.

Checked on the emulator (11 Nov), over about 40 minutes with four native camera sessions, each
closed. Logcat, filtered to the app's process, shows the Java events dropped: a few every 30
seconds while the models run, and more as each model closes. The emulator's packet capture
(`-tcpdump`) shows no DNS lookup and no connection from the device after its boot-time
connectivity check. The native uploader never tried to connect, so the pin itself is still
untested. On a phone, filter logcat by the app's pid. The pcap can't tell the app's traffic from
Play services, which use the same host.

Checked on a phone (Galaxy A36, 11 Nov), over about an hour and 18 native camera sessions.
Logcat still held the last six sessions: the Java events are dropped as on the emulator, and
there is no line about an upload or a failed pin. The per-app counters
(`dumpsys netstats detail`) do show a little traffic: about 32 KB sent and 24 KB received, of
which 28 KB and 17 KB carry one socket tag (0x4001804), plus one DNS lookup. The counters do not
name the destination. MediaPipe's native library does tag a thread before its upload (it contains
`setThreadStatsTag` and `HttpsURLConnection`), and the size is small enough to be failed
handshakes, but that is an inference. Whether the pin held on the phone is still unconfirmed.

A stronger option for a release build is to drop the `INTERNET` permission, if nothing else in the
app needs the network. The WebView loads the app from Capacitor's local server, which is not a
socket. This is untested.

## Risk before the submission

- **Crashes.** A JS error fails one attempt, but a crash in native camera code closes the app.
  The fallback covers a model that does not load, a camera that does not open and a camera that
  stops sending frames, not a crash. Only a full test session on two or three phones shows
  whether the native path is safe to ship.
- **Build.** The native path adds about 39 MB of first-time downloads (23 artifacts from Google
  Maven and Maven Central, cached on the build machine) and 15.7 MB to the release APK.
- **Camera ownership.** Permission, background and resume, and rotation run through CameraX. The
  native path supports the rear camera only; the front camera opens on the WebView path.
- **Budget-phone camera quirks.** LEGACY HALs, odd YUV strides and timestamp sources. CameraX's
  quirk database covers many of these, and the plugin reads the timestamp source from the frames.
- **Network.** MediaPipe's usage logging is blocked, not removed (see "Network"). A future
  MediaPipe version could log to another host. Check again on every upgrade.
- **The bar set on 11 Nov.** Native was to move into release builds only if a budget phone
  showed at least 2×, and only after it survived a full test session on two or three phones, with
  Native CPU only and the two ARM ABIs. The budget Galaxy A17 5G showed 2.7–3.7× (sit-ups), and
  release builds now use Native CPU and those ABIs. The full test sessions are still to run.

## Measurements

### Same pictures, both paths (emulator, 11 Nov)

`window.__dev.parity()` on `app/dev-capture` runs one picture through the WASM Lite model and
through the native one, both on the CPU in IMAGE mode. The pictures are nine 640×360 frames from
three public sit-up clips, taken at 1.5, 4.5 and 7.5 s. Each picture ran twice, and the second
run is shown, so model warm-up is left out. The device was the Pixel_10_Pro_XL AVD (x86_64, 4
cores, 3 GB).

| Clip | Mean keypoint gap (px) | Largest gap (px) | Largest visibility gap | WASM ms | Native ms |
|---|---|---|---|---|---|
| 4259001 | 0.006–0.008 | 0.030 | 0.0006 | 54–57 | 24–27 |
| 5025762 | 0.008–0.013 | 0.042 | 0.0005 | 55–58 | 24–26 |
| 8402078 | 0.006–0.022 | 0.079 | 0.0019 | 52–57 | 25–34 |

- **Accuracy.** The same model gives the same landmarks on both paths. The gaps are rounding:
  under a tenth of a pixel on a 640×360 frame, and visibility within 0.002. Live frames will
  differ slightly more, because CameraX and the WebView each convert the camera's YUV to RGB
  their own way. The same pixels can't be fed to both paths live, so that part is covered by the
  attempt-level checks on the phone.
- **Speed.** Per picture, native CPU is about 2.1× faster than WASM CPU here (26 ms against 56 ms
  on average). That is x86 with 4 cores. On ARM phones the gap depends on the core count and the
  NEON kernels, so it has to be measured there.

### Memory (emulator, PSS)

`dumpsys meminfo` of the app and of the WebView renderer, on the sit-up setup screen:

| State | App | Renderer | Together |
|---|---|---|---|
| Test page, no camera | 113 MB | 73 MB | 186 MB |
| Native CPU, first camera of the run | 351 MB | 100 MB | 451 MB |
| WebView path (Lite CPU) | 205 MB | 330 MB | 535 MB |
| Native CPU after the WebView path, before `releasePoseEngines` was added | 494 MB | 447 MB | 941 MB (killed) |
| Native CPU after the WebView path, now (after a forced GC and a trim-memory signal) | 376 MB | 227 MB | 603 MB |

After a switch the renderer keeps about 130 MB that a GC does not free. It is not held by the
page: the JS heap is 5.5 MB and array buffers 6.7 MB. The native path adds about 170 MB to the
app process, for the models and the camera and encoder buffers. These are x86 numbers, as a
rough guide for 3 GB phones.

On the Galaxy A36, app and renderer together on the ready screen: WebView GPU 770–790 MB, WebView
CPU 790–800 MB, Native CPU 680–705 MB after other native runs and 760–950 MB right after a
WebView run, Native GPU 1100–1150 MB.

### Debug builds log every frame

Capacitor's `loggingBehavior` is not set in `capacitor.config.ts`, so it defaults to `"debug"`.
Debug builds then echo every plugin result into the WebView console, and from there into logcat
(`Capacitor/Console`). On the native path that is each frame's keypoint JSON, twice per frame,
on the main thread. The WebView path sends no per-frame events. Release builds don't log. Before
timing a debug build, turn the echo off in DevTools
with `Capacitor.isLoggingEnabled = false`. Or set `loggingBehavior: "none"` in the config, which
also silences console output in logcat for the whole app. On the Galaxy A36 the echo made no
measurable difference: 77.5 ms on the ready screen with it on, about 80 ms with it off, and the
page's frame rate did not change.

### Phones

How to measure:

1. Install the debug APK (`nativePose=true`) and open `chrome://inspect` on the PC.
2. In the app's DevTools run `location.href = "/dev-capture/"`. For the native rows, then run
   `Capacitor.isLoggingEnabled = false`, again after any reload.
3. Open the camera with an athlete lying in view. Read the header (path, delegate, average model
   ms) and the fps chip on the ready screen. From there on the model runs at the camera rate. On
   the native path, `adb logcat -s AVNativePose` also prints fps and ms every two seconds.
4. Step the chip: Native auto, Native CPU, Native GPU, then WebView. Native auto and the WebView
   path pick their delegate by timing, and the header names it. To time a phone again, clear
   `athletevision.nativeDelegate.v1` from localStorage; `adb logcat -s AVNativePose` prints the
   GPU check ("GPU check: 3 of 3 frames agree, …").
5. Run one full attempt on each path, and check the clip's sound and frame rate. The app cache
   holds the last native clip: find its name with `adb shell run-as com.athletevision.app ls cache`,
   then copy it off with `adb exec-out run-as com.athletevision.app cat cache/<name> > clip.mp4`.

**Galaxy A36 5G, 11 Nov.** Snapdragon 6 Gen 3 (4×2.4 + 4×1.8 GHz), 7.5 GB, Android 16, WebView
157, camera level LIMITED. A sit-up video played on a laptop screen in front of the phone. Both
paths saw 640×480 frames with the athlete filling the view, so the closer look stayed idle
(checked per frame on the native path). Capacitor's echo was off. Each path ran twice, in the
order A B C D D C B A, after one warm-up run that is left out, and the table gives the mean of the
two. "Attempt" is 25 s of a recorded attempt. "Page fps" is how often the page could draw.

| Phone | Path | Delegate | Ready ms | Ready fps | Attempt ms | Attempt fps | Page fps | Main thread blocked |
|---|---|---|---|---|---|---|---|---|
| Galaxy A36 | WebView | GPU | 145 | 6.5 | 146 | 6.5 | 6 | 98% |
| Galaxy A36 | WebView | CPU | 163 | 6 | 159 | 6 | 6 | 98% |
| Galaxy A36 | Native | CPU (XNNPACK) | 80 | 12 | 125 | 8 | 58–60 | 0% |
| Galaxy A36 | Native | GPU | 130 | 8 | 165 | 6.5 | 59–60 | 0% |

- **Speed.** Native CPU is 1.8× faster than the WebView's best path on the ready screen, and 1.2×
  faster in a recorded attempt (8 fps against 6.5). The phone warmed during the runs, from thermal
  status 0 to 3, and the big cores were capped at 1.65–1.9 GHz by the end. A first round the same
  morning, before the clip change, agreed, except that its first two WebView runs were slower
  (199–434 ms) for reasons not found. Those two are left out.
- **Screen.** On the WebView path the model runs on the page's main thread and blocks it 98% of
  the time, so the page draws at about 6 fps. On the native path it holds 58–60 fps.
- **Native GPU** is slower than Native CPU here and uses about 400 MB more.
- **Opening the camera,** to a usable shutter: Native CPU about 1.0 s, WebView CPU 1.5–2.0 s,
  Native GPU 2.2 s, WebView GPU 2.6 s.
- **Not measured: counting accuracy.** The athlete in the video has the arms forward rather than
  the hands behind the neck, so these attempts say nothing about the counter.

What slows an attempt (Native CPU, two runs each, in the order nothing, video and sound, video,
video, video and sound, nothing):

| During the attempt | Attempt ms | fps | Clip |
|---|---|---|---|
| Nothing recording | 111 | 8.7 | none |
| Video only | 111 | 8.7 | 12.3 MB |
| Video and sound | 130 | 7.5 | 13.4 MB |

- Recording video costs nothing measurable, and recording sound costs about 20 ms a frame.
  CameraX's defaults gave AAC at 48 kHz stereo, 256 kbps. Its `Recorder` has no setting for the
  sound's bitrate or channels.
- An attempt costs about 30 ms a frame more than the ready screen (about 80 ms) even with nothing
  recording. The model does the same work in both, one full-frame run per frame and no closer
  look. The cause was not found.
- The WebView path does not slow down in an attempt.
- The clip itself: 640×480 H.264 plus AAC, about 27 fps on average. About 12% of the frame gaps
  are one dropped frame, and two of 846 gaps were over 100 ms. CameraX shares one stream between
  the preview and the recorder on this phone (`StreamSharing` in logcat).

**Galaxy A17 5G (SM-A176W), 11–12 Nov.** A budget phone: Exynos 1330 (2×2.4 + 6×2.0 GHz),
Mali-G68 with two cores at 949 MHz, 4 GB, Android 16, WebView 138. Timings are the median model
call on live camera frames, read from DevTools over adb.

| Where | Path | Delegate | Model ms |
|---|---|---|---|
| Sit-ups camera screen | WebView | best of both | 140–174 |
| Sit-ups camera screen | Native | CPU (XNNPACK) | 47–64 |
| Height setup screen | WebView | GPU | 187–233 |
| Height setup screen | WebView | CPU | 154–171 |
| No camera, same frames | WebView | GPU | 50 |
| No camera, same frames | WebView | CPU | 94 |

Why the WebView is slow here, from experiments on the same phone:

- **The GPU is shared with the camera preview.** MediaPipe's GPU path takes each frame as a
  WebGL texture and ends with a blocking `glReadPixels`. Drawing the live `<video>` kept the GPU
  98–100% busy (`/sys/kernel/gpu/gpu_busy`); hiding only the video dropped it to 0–19%. The same
  model took 50 ms with no camera open and 187–233 ms behind the preview.
- **The CPU path uses one core.** WebAssembly without threads: about 94 ms for Lite, plus about
  40 ms waiting on the busy GPU to copy the frame in.
- **Two-person tests run the detector on every frame.** The pose graph runs its person detector
  whenever fewer people are tracked than `numPoses`. With `numPoses: 2` and one person in view
  (sit-ups, 4×10 m), each frame costs both: GPU 53 → 84 ms, CPU 94 → 183 ms with no camera. With
  nobody in view the detector alone costs about what tracking does, so the delegate probe in
  `lib/vision/speed.ts` compares like with like.
- **Page effects drawn over the camera.** The film grain (`body::before`, blended over the whole
  page) and the backdrop blurs were redrawn on every camera frame. Turning them off took the CPU
  delegate from 145 to 134 ms on the height setup screen.
- **iPhones** have a much faster GPU and CPU, so the same GPU path reaches 20–30 fps there (the
  rate seen in testing; not measured with these tools).

The same pictures through both paths on the phone (`window.__dev.parity()`, the nine frames
above, second of two passes):

| Clip | Mean keypoint gap (px) | Largest gap (px) | Largest visibility gap | WASM ms | Native ms |
|---|---|---|---|---|---|
| 4259001 | 0.008–0.016 | 0.055 | 0.0006 | 110–116 | 70–111 |
| 5025762 | 0.006 | 0.017 | 0.0005 | 125–127 | 95–148 |
| 8402078 | 0.007–0.112 | 3.498 | 0.0006 | 129–157 | 97–105 |

Eight of the nine frames agree to under 0.06 px. On the ninth (8402078 at 7.5 s) only the right
ankle differs, by 3.5 px, with visibility 0.94 on both paths. Each path repeats itself exactly from
pass to pass, so the difference is stable rather than noise. It did not occur on the emulator, and
its cause was not found. In sit-ups the ankle feeds only the "Knees bent" check, not the rep count.

**OPPO CPH1823, 12 Nov.** An older phone: MediaTek Helio P60 (4× Cortex-A73 + 4× Cortex-A53,
2.0 GHz), Mali-G72 MP3, 6 GB, Android 10, WebView 157. Battery Saver was on, as a coach's phone
may well be. It capped the cores' top speed, at times the fast ones to 910 MHz of 1989. The user
chose to measure it that way. Nobody was being tested; at times a person was in view. Times are
the model's, per frame, on the setup and ready screens (10 runs a second at most while setting
up), read from the plugin's frame events and the header.

| Test | Path | Delegate | Frame | Model ms | fps |
|---|---|---|---|---|---|
| Height | Native | CPU | 960×1280 | 141–154 | 5–7 |
| Height | WebView | GPU | 1280×960 | 258–286 | |
| Vertical jump | Native | CPU | 480×640 | 149–160 | 6 |
| Vertical jump | Native | GPU | 480×640 | 39–52 | 10 (the cap) |
| Vertical jump | WebView | GPU | 480×640 | 141–156 | |
| Sit and reach | Native | CPU | 640×480 | 135–157 | 6–7 |
| Broad jump | Native | CPU | 640×480 | 141–161 | 6–7 |
| Medicine ball | Native | CPU | 640×480 | 143–149 | 6–7 |
| 30 m | Native | no model | 640×480 | none (8–9 ms of frame work) | 10 (the cap), 17–28 once ready |
| 4×10 m | Native | CPU | 640×480 | 144–185 | 5–7 |
| Sit-ups | Native | CPU | 640×480 | 239 | 4 |

- **Native GPU is the fast path on this phone,** about 3× Native CPU. On the Galaxy A36 it was
  the other way round. Both paths now time their delegates on each phone and keep the faster (see
  "The delegate" under "Choices"). On the SM-A176W (3.4 GB, about 285 MB free with the app
  open, the app itself about 490 MB) the native timing asked for the GPU and the plugin refused it
  for memory before building anything; the CPU went on at 66–120 ms. The GPU branch (build, check,
  swap, timing) still has to be seen on a phone with more room, such as this one.
- **Sit-ups was the slowest,** at about 4 fps on Native CPU. With nobody on the mat, the closer
  look searched a square of the frame on every other frame, on top of the full frame (142 ms).
  With an athlete it follows a crop instead and runs the full frame on every third frame only;
  that was not measured here.
- **The camera service takes two cores.** `camerahalserver` used 197–212% CPU with the camera
  open, on both paths: a 1600×1200 preview and the 640×480 analysis stream at 30 fps on the native
  path. The app's model threads used about 190% next to it.
- **No camera open, one picture at a time** (IMAGE mode, CPU): Lite 362–416 ms native against
  730–950 ms in WASM, Full 479–831 ms against 933–1805 ms. Native CPU is about twice as fast per
  picture, but on live frames that lead was gone.
- **Height on the WebView path** ended with 1280×960 frames on an upright phone here: the picture
  is upright but a wide band of it, about 56% of the upright view's height. `raiseResolution` in
  `lib/vision/frames.ts` is meant to keep the frame turned as it was and to fall back to the old
  size otherwise; on this WebView it did neither. That is the case its comment describes on the
  SM-A176W, where the heels could drop out of view. The native path gives the whole upright
  picture at 960×1280, so this matters only after a fallback.

Same pictures through both paths, on lossless PNGs so that both decode identical pixels (seven
frames from the public height, sit and reach, vertical jump and shuttle clips, 640×360 except one
at 1280×720; mean and largest gap in px, the largest over points both sides see with
visibility above 0.5):

| Comparison | Lite mean | Lite largest | Full mean | Full largest |
|---|---|---|---|---|
| Phone WebView against desktop Chromium (same WASM) | 0.00–0.03 | 0.10 | 0.00–0.01 | 0.03 |
| Phone native against phone WebView | 0.03–5.9 | 0.11–12.2 | 0.01–4.6 | 0.04–18.4 |
| WebView against itself, picture moved 1 px | 0.75–12.1 | 3.1–26.3 | 0.75–6.9 | 3.2–19.3 |

- The WebView's WASM gives the same landmarks on this phone as on a desktop, so the phone's
  Mali GPU (which prepares the picture on the WebView path) changes nothing.
- Native and WebView differ by more here than on the sit-up frames above: up to a few pixels on
  average, mostly at knees, heels and feet. But moving the same picture by one pixel moves the
  WebView's own landmarks by as much or more. The gap is the model's own frame-to-frame noise
  meeting two slightly different picture preparations, not a less accurate path. Live video
  changes far more than one pixel between frames, which the analyzers' filters and the precise
  looks already deal with.
- With JPEG pictures the gaps were similar (the two decoders differ slightly as well).

Also checked on this phone: the native camera opens on all eight filmed tests; the marks are
placed with the loupe showing the native frame; grey pictures for the marks come back (480×640
upright, 640×480 sideways); Start becomes available on each test with marks. The sideways tests
needed the phone's auto-rotate on: with rotation locked the screen stayed upright, so those tests
kept asking for the phone to be turned even when it was. Since then the app turns its screen
with the phone while a filmed test is open, whatever the rotation lock says (`followPhone` in
the `Station` plugin, see `TECHNICAL_DOCUMENTATION.md`). Stopping the native camera behind the
screen's back moved the screen to the WebView path in 4.5 s, and setup carried on there. Over the
whole session the app opened no
network socket at all (`/proc/net/tcp*` and `udp*` by the app's uid, read every second), and
logcat showed MediaPipe's usage events dropped ("Transport backend 'cct' is not registered").

On the emulator, Native GPU fails to load ("OpenGL ES 3.1 or above is required"), because its
GPU is SwiftShader. Its clips run at about 5 fps, with AMR-NB sound from its camcorder profile.
Phones' profiles normally give AAC.
