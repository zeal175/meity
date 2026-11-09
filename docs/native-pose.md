# Native pose inference on Android: design note

**Status.** This is a prototype, for sit-ups, on Android only. It sits behind a switch on the
capture screen and is off by default. It is built only into debug APKs, and only with
`nativePose=true` in `android/gradle.properties`, so release APKs are unchanged. The measurements
are still to come (see the last section).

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
               └─ ImageAnalysis ──► one analyzer thread
                  640×480 RGBA, turned upright by CameraX, newest frame only
                    │  Bitmap → PoseLandmarker (VIDEO mode, Lite, CPU or GPU delegate)
                    ▼
               "frame" event: capture time, frame size, keypoints in frame pixels, timings, luma
                    ▼
JS: lib/vision/nativePose.ts → the same AthletePipeline → the same analyzer (lib/tests unchanged)
```

- `android/app/src/nativePose/java/com/athletevision/app/NativePosePlugin.java` is the plugin
  (`NativePose`). `android/app/build.gradle` adds that folder and the CameraX and MediaPipe
  dependencies to debug builds when `nativePose=true`. `MainActivity` registers the plugin when
  the build includes it.
- `lib/vision/nativePose.ts` is the JS side. It holds the switch, starts and stops the plugin,
  maps the native clock onto `performance.now()`, and turns events into `Pose` frames.
- `components/capture/CaptureScreen.tsx`: with the switch on, the camera and the live model come
  from the plugin. The rest of the frame loop is unchanged.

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
  does, and runs at the camera rate during the attempt.

## Code that reads pixels in JS today

The camera belongs to the native side on this path, so the `<video>` has no frames. Each reader
moves to native or stays on the WebView path:

| Reader | Used by | Decision |
|---|---|---|
| Live model input (`liveSource`) | every pose test | **Native** (done) |
| `meanLuma` (light chip) | every test | **Native** (done): 32×24 samples of each analysis frame, sent with the frame |
| Last-frame evidence still (`renderKeyFrame` without a ring) | sit-ups | **Native** (done): `snapshot()` returns the newest frame as a JPEG |
| `ZoomAssist` crops (closer look for a lying athlete) | sit-ups | **Native, next step.** The plugin runs Lite on a square the JS asks for, one frame later. `ZoomAssist` needs a split into "plan the crop" and "use the result" for that. Until then the native path tracks the full frame only. |
| `MotionSensor` (frame differencing) | sprint, medicine ball | **Native.** A small grey copy and the difference are cheap in Java. Blobs go with each frame. |
| Key-frame ring | tests with `keyFrames` | **Native.** Keep the last N frames as 640 px JPEGs, and fetch the one nearest the decisive time at the end. |
| Calibration loupe | every test with marks | **Native.** `snapshot({ rect })` returns the region under the finger at full resolution. A round trip of about 30 ms is fine while the finger slides. |
| Precise looks (`preciseLook`, `greyPatch`) | height, sit & reach, broad jump | **Native.** On request, run Full plus the person mask on the athlete crop, and return the pose, an 8-bit mask and the grey head patch. |
| MP4 clip (`startClip`, MediaRecorder) | every test with clip saving on | **Native.** CameraX `VideoCapture` records to an MP4 in the app cache, handed to JS as a file URL. It needs camera-video 1.4.2 (about 0.7 MB), which is not downloaded yet. Check first that Preview, ImageAnalysis and VideoCapture bind together on LEGACY cameras. Until then the native path saves no clip. |
| Uploaded-video analysis | file mode | **Stays on the WebView path.** It needs the WASM build, so that ships either way. |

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
- **Network.** tasks-core 1.2.2 depends on Google's datatransport (Clearcut) libraries. Check
  whether MediaPipe sends usage logs when the phone is online, because the app says it works
  offline. The app's CSP does not cover native code.
- **Merge.** The CaptureScreen changes are kept small and grouped, because `new_reps_logic(yaseen)`
  also edits that file.
- **Recommendation.** Ship the WebView path as it is. Move native into release builds only if
  the measurements show at least 2× on a budget phone, and only after it survives a full test
  session on two or three phones. In that case, filter ABIs to arm64-v8a and armeabi-v7a.

## Measurements

The capture header shows the path, the model, the delegate and the average model time per frame.
The fps chip shows frames analysed per second. On the native path, `adb logcat -s AVNativePose`
also prints fps and ms every two seconds.

| Phone (SoC, RAM, Android) | Path | Delegate | ms per frame | fps |
|---|---|---|---|---|
| | WebView | GPU | | |
| | WebView | CPU | | |
| | Native | CPU (XNNPACK) | | |
| | Native | GPU | | |
