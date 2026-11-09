# Testing AthleteVision on an iPhone

This guide is for developers who want to install the current build on an iPhone from Xcode and
check it. The app runs entirely on the phone: profiles, consent, results and videos are stored
locally, and the pose models ship inside the app, so it also works in airplane mode.

## What you need

- A Mac with **Xcode 15 or later** (the iOS deployment target is 15.0).
- **Node 20 or later** and npm.
- The repository, on branch `main` (or `feature/capacitor-native-shell`).
- An iPhone running iOS 15 or later, connected by cable, or an iOS Simulator.
- For a physical iPhone: an Apple ID added in Xcode (*Xcode → Settings → Accounts*). A free
  Apple ID is enough for development installs. Each app install signed with a free account
  expires after 7 days; reinstall from Xcode to refresh it.

## 1. Get the code and install dependencies

```bash
git clone https://github.com/zeal175/meity.git
cd meity
git checkout main          # or feature/capacitor-native-shell
npm ci                     # also copies the MediaPipe files into public/mediapipe
```

## 2. Build the web app and sync it into the iOS project

```bash
npm run mobile:sync
```

This runs `next build` (static export to `out/`) and then `npx cap sync`, which copies the web
build into `ios/App/App/public` and updates the Capacitor plugins. Run it again after every code
change you want to test on the phone.

## 3. Open the project in Xcode

```bash
npm run mobile:ios
```

This runs the sync and then opens `ios/App/App.xcodeproj` in Xcode. You can also open that file
directly.

## 4. Choose a device and set signing

1. In Xcode's toolbar, pick the **App** scheme and your device (your iPhone's name) or a simulator.
2. Select the **App** project in the navigator, then the **App** target, then **Signing &
   Capabilities**.
3. Tick **Automatically manage signing** and choose your **Team**.
4. The bundle identifier is `com.athletevision.app`. If Xcode reports that it is already in use
   by another team, change it to something unique for your account (for example
   `com.<yourname>.athletevision`) and keep that change local.

On the iPhone the first time, trust the developer profile: *Settings → General → VPN & Device
Management → (your Apple ID) → Trust*.

## 5. Run it

Press **Run** (⌘R). The app installs and launches. When it first asks for camera access, allow it;
the tests film through the camera.

## 6. What to check

### First launch: language chooser
- On a fresh install (or after the app data is cleared), the first screen asks the user to choose
  **English, हिन्दी or தமிழ்** before anything else loads.
- The choice is saved. The next launch goes straight to the app.
- To see the chooser again, delete the app from the phone (or from the simulator) and run it
  from Xcode again.

### Language and Settings
- The language picker is **not** in the top bar any more. It lives in **Settings → Appearance**.
- Switch between English, Hindi and Tamil and check that Profile, Athletes, Queue, Settings and
  the test screens (Height, Weight, Sit-ups, Sprint, etc.) follow the language.
- Check that text does not overflow or get cut off, especially in Tamil.

### Light and dark, palettes
- Settings → Appearance has the **Charcoal** and **Aura** palettes and a dark/light switch.
  Check all four combinations for readable text, especially the profile header and the pills.

### Profile and athletes
- Create an athlete profile (**New profile**), then open it.
- Check the athlete row on the Profile hub shows only the name and ID, with the consent pill.
- Grant consent before starting a test. Without consent, the athlete page shows a consent prompt instead of the test list.

### Running a test
- Open a test from the athlete's profile. Check the instructions, setup diagram and checklist.
- Start the camera and record an attempt. Check the result saves to the athlete's history.
- Open **Settings → Saved videos** to see the stored clip count, size and the delete action.

### Navigation gestures
- **iPhone (swipe back):** from the left edge of the screen, swipe right on any detail page. It
  should go back one level.
- **Hub tabs:** on Profile, My activity and Settings, swipe left or right to move between them.
- **Keyboard:** tapping a text field should scroll it above the on-screen keyboard. The sign-in
  and new-athlete forms open with the first field focused.

### Offline
- Turn on airplane mode, reopen the app, run a test and open the report. Pose models load from the
  phone, not the network.

## Troubleshooting

| Problem | What to do |
|---|---|
| Xcode says the team is missing | Add your Apple ID in *Xcode → Settings → Accounts*, then select the team under Signing. |
| "Untrusted Developer" on the phone | *Settings → General → VPN & Device Management → Trust*. |
| The app shows an old version | Run `npm run mobile:sync` again, then Run in Xcode. |
| Blank screen after changing code | Make sure `npm run mobile:sync` ran after the change (`out/` must be rebuilt). |
| Camera is black or the test won't start | Check camera permission under *Settings → AthleteVision*, and that consent is granted. |
| Build fails in Xcode with a plugin error | Run `npx cap sync ios` and clean the build folder (⇧⌘K). |

## Reporting an issue

Include the iOS version, the iPhone model, the app language and palette, the steps to reproduce,
and a screenshot. For a crash, copy the message from the Xcode console.

See also [mobile-build.md](mobile-build.md) for the Android build and the full list of mobile
scripts.
