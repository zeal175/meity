# Native pose inference on Android: design note

**Status.** This is a prototype, for sit-ups, on Android only. It sits behind a switch on the
capture screen and is off by default. It is built only into debug APKs, and only with
`nativePose=true` in `android/gradle.properties`, so release APKs are unchanged.

- Done: the plugin, the switch, the closer look (`ZoomAssist`) and the attempt clip.
- Checked on the emulator (11 Nov): the native landmarks match the WASM ones on the same
  pictures. A full attempt gives a result, the evidence still and an MP4 with a sound track. The
  switch steps through all three paths, and a delegate that fails to load leaves the switch on the
  error card. The WebView's engines are freed when the native camera starts. Nothing reached the
  network. See "Measurements" and "Network".
- Measured on a phone (Galaxy A36, mid-range, 11 Nov): Native CPU is the fastest path and the
  screen stays smooth, but the lead is small during a recorded attempt. On a budget phone (Galaxy
  A17 5G, 11–12 Nov) the native path ran the model 2.7–3.7× faster than the WebView. See
  "Phones". Still to come: a live athlete in front of the camera rather than a video on a screen.
- **Reached from the session flow in debug builds.** Since commit 0e1d2bb (11 Nov) every filmed
  test, sit-ups included, opens `CaptureScreen`, so the switch shows on the sit-ups camera screen.
  `NATIVE_TESTS` in `lib/vision/nativePose.ts` is still sit-ups only. Between c0ac1eb (8 Nov) and
  then, sit-ups went through `components/Recorder.tsx` and only the unlinked test page
  `app/dev-capture/page.tsx` reached the native path.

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

## What the prototype does

```
CameraX 1.4.2 ─┬─ Preview ────────► TextureView, behind the transparent WebView
               ├─ ImageAnalysis ──► one analyzer thread
               │  640×480 RGBA, turned upright by CameraX, newest frame only
               │    │  Bitmap → PoseLandmarker (VIDEO mode, Lite, CPU or GPU delegate)
               │    │  + the closer look JS asked for: a square of the same frame at 384 px
               │    ▼
               │  "frame" event: capture time, frame size, keypoints in frame pixels, the crop's
               │  keypoints, timings, luma
               │    ▼
               │  JS: lib/vision/nativePose.ts → ZoomAssist (observe → apply → plan → setZoom)
               │      → the same AthletePipeline → the same analyzer (lib/tests unchanged)
               └─ VideoCapture ───► the attempt's MP4, bound only when the screen saves clips
```

- `android/app/src/nativePose/java/com/athletevision/app/NativePosePlugin.java` is the plugin
  (`NativePose`). `android/app/build.gradle` adds that folder and the CameraX and MediaPipe
  dependencies to debug builds when `nativePose=true`. `MainActivity` registers the plugin when
  the build includes it.
- `lib/vision/nativePose.ts` is the JS side. It holds the switch, starts and stops the plugin,
  maps the native clock onto `performance.now()`, and turns events into `Pose` frames.
- `components/capture/CaptureScreen.tsx`: with the switch on, the camera and the live model come
  from the plugin. The rest of the frame loop is unchanged.
- The switch is a chip in the capture screen's header, shown only in builds that have the plugin
  and only for sit-ups. It steps WebView → Native CPU → Native GPU and reopens the camera. The
  choice is saved per phone (`athletevision.poseBackend.v1` in localStorage). The header line
  shows the path, the delegate and the average model time.

### Choices

- **The same models on both paths.** The Maven artifact `com.google.mediapipe:tasks-vision:1.2.2`
  is the same release as the npm package, so both paths run the same graph and the same `.task`
  files. The native side reads the models from the web assets (`public/mediapipe/…`), so the APK
  does not carry them twice. Landmarks should agree up to the frame copy: CameraX converts YUV to
  RGB natively, where the WebView decodes through its own pipeline. The prototype's
  `detectImage` call runs one picture through the native model, so the two paths can be compared
  on the same frames.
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
- **No fallback between delegates.** If Native GPU fails to load, the camera does not quietly
  run Native CPU. The error card says why and keeps the switch, so a measurement never shows one
  delegate under another's name. The card's title still reads "Camera unavailable".

## Code that reads pixels in JS today

The camera belongs to the native side on this path, so the `<video>` has no frames. Each reader
moves to native or stays on the WebView path:

| Reader | Used by | Decision |
|---|---|---|
| Live model input (`liveSource`) | every pose test | **Native** (done) |
| `meanLuma` (light chip) | every test | **Native** (done): 32×24 samples of each analysis frame, sent with the frame |
| Last-frame evidence still (`renderKeyFrame` without a ring) | sit-ups | **Native** (done): `snapshot()` returns the newest frame as a JPEG |
| `ZoomAssist` crops (closer look for a lying athlete) | sit-ups | **Native** (done): JS plans the square, and the plugin runs it on the frame it is analysing (see "Choices") |
| MP4 clip (`startClip`, MediaRecorder) | every test with clip saving on | **Native** (done): CameraX `VideoCapture` (see "Choices"). Still to check: that Preview, ImageAnalysis and VideoCapture bind together on a LEGACY camera |
| `MotionSensor` (frame differencing) | sprint, medicine ball | **Native, written, not wired:** `NativeMotion.java` mirrors `motion.ts` and sends blobs with each frame. Not tested; sit-ups does not use it |
| Key-frame ring | tests with `keyFrames` | **Native, written, not wired:** the plugin keeps a ring of 640 px frames, and `keyFrame()` returns the one nearest a time. Sit-ups keeps no ring |
| Calibration loupe | every test with marks | **Native, written, not wired:** `snapshot()` with a view rectangle returns that part of the preview (`TextureView.getBitmap()`). Sit-ups has no marks |
| Precise looks (`preciseLook`, `greyPatch`) | height, sit & reach, broad jump | **Native, written, not wired:** `precise()` runs Full plus the person mask on a crop, and returns the pose, an 8-bit mask and the grey patch. Not tested |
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
  That is why the native path is off by default, sits behind the switch, covers one test, and is
  in debug builds only.
- **Build.** The native path adds about 39 MB of first-time downloads (23 artifacts from Google
  Maven and Maven Central) and about 30 MB to the APK once it ships in release builds.
- **Camera ownership.** Permission, background and resume, rotation and the front camera now run
  through CameraX. The prototype supports the rear camera only.
- **Budget-phone camera quirks.** LEGACY HALs, odd YUV strides and timestamp sources. CameraX's
  quirk database covers many of these, and the plugin reads the timestamp source from the frames.
- **Network.** MediaPipe's usage logging is blocked, not removed (see "Network"). A future
  MediaPipe version could log to another host. Check again on every upgrade.
- **Routing.** In the session flow, sit-ups still open `Recorder`, not `CaptureScreen` (see
  "Status").
- **Merge.** The CaptureScreen changes are kept small and grouped, because `new_reps_logic(yaseen)`
  also edits that file.
- **Recommendation.** Ship the WebView path as it is for the submission. On a mid-range phone
  native gives a smooth screen and 1.8× on the ready screen, but only 1.2× in a recorded attempt.
  Move native into release builds only if a budget phone shows at least 2×, and only after it
  survives a full test session on two or three phones. In that case, use Native CPU only, and
  filter ABIs to arm64-v8a and armeabi-v7a.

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
on the main thread. The WebView path sends no per-frame events. Release builds don't log, but the
native path exists only in debug builds for now. Before timing it, turn the echo off in DevTools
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
4. Step the chip: WebView, then Native CPU, then Native GPU. The WebView path picks its own
   delegate by timing, and the header names it.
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

On the emulator, Native GPU fails to load ("OpenGL ES 3.1 or above is required"), because its
GPU is SwiftShader. Its clips run at about 5 fps, with AMR-NB sound from its camcorder profile.
Phones' profiles normally give AAC.
