# Runtime smoke runbook

How to exercise `@aetherpush/react-native-code-push` end-to-end on a real iOS
simulator and Android emulator against a live Aether server. This is the manual
runtime check that CI cannot cover: CI compiles the sample apps and never runs
them, so JS resolution at runtime and the native update flow are not executed
there. Only `AetherSmokeSPM089` also builds in **Release**, which bundles JS.

The `samples/AetherSmoke076` (RN 0.76.9) and `samples/AetherSmoke086` (RN 0.86.0)
apps expose buttons for `sync`, `sync` with `serverPathMode: 'codepush-legacy'`,
`checkForUpdate`, `getUpdateMetadata`, and `restartApp`, and print each result to
an on-screen log.

## 1. Prerequisites

| Tool | Notes |
| --- | --- |
| Xcode + iOS simulators | `xcode-select -p` must point at `Xcode.app`, not CommandLineTools |
| CocoaPods | `pod --version` |
| Android SDK + `cmdline-tools` | `sdkmanager`, `avdmanager` on PATH; an AVD created |
| JDK 17 | Gradle for RN 0.76/0.86 needs 17 — **not** 21/25/26. `JAVA_HOME` must point at a 17 JDK |
| Node + the `aether` CLI | `aether --version` |

The machine building these does **not** need to be the same one that ships M1 —
CI still builds the release matrix. This runbook is for local verification.

## 2. Create a staging app and deployment key

```bash
aether register --serverUrl https://api-staging.aetherpush.com   # first time only
aether login    --serverUrl https://api-staging.aetherpush.com
aether app add AetherSmoke
aether deployment list AetherSmoke --displayKeys
```

Use the **Staging** key below. Inject it locally and **do not commit it** — the
samples ship placeholders (`SmokePlaceholderKey`) on purpose:

- iOS: `samples/AetherSmoke076/ios/AetherSmoke076/Info.plist` → `CodePushDeploymentKey`
- Android: `samples/AetherSmoke076/android/app/src/main/res/values/strings.xml` → `CodePushDeploymentKey`

Both point at `https://api-staging.aetherpush.com` already.

## 3. Build and run the sample

The sample depends on the SDK via `file:../..`. Install first so the link and its
runtime deps exist, then run:

```bash
cd samples/AetherSmoke076
npm install

# iOS
bundle install
(cd ios && bundle exec pod install)
npx react-native run-ios --simulator "iPhone 17 Pro"

# Android (JDK 17 + ANDROID_HOME exported)
npx react-native run-android
```

Each CocoaPods sample tracks `ios/Podfile.lock`. Use `bundle exec pod install` so CocoaPods
matches the version in that sample's `Gemfile.lock`. A system `pod` rewrites the
lock's `COCOAPODS:` stamp and the checksums.

Regenerate and commit the lock when the sample's React Native version changes,
when `CodePush.podspec` changes a CDN pin, or when the SDK `package.json`
version changes (that number is the CodePush pod version). Do not commit the
generated `.xcworkspace`. Renovate does not update these locks, so a yanked or
vulnerable locked trunk pod stays until someone regenerates.

> Metro must be able to follow the `file:../..` symlink, which points outside the
> project root. The committed `metro.config.js` watches the SDK root and pins
> `nodeModulesPaths`; `hoist-non-react-statics` (an SDK runtime dep npm does not
> materialize for a `file:` link) is added to the sample. Without these the app
> red-screens with "Unable to resolve module @aetherpush/react-native-code-push".

## 4. Basic smoke (no release needed)

Tap in the app and confirm the on-screen log:

| Button | Expected |
| --- | --- |
| Running package | `running: binary` |
| Check for update | `up to date` (no release yet) |
| Sync | `CHECKING_FOR_UPDATE` → `UP_TO_DATE` → `sync done: UP_TO_DATE` |
| Sync (legacy paths) | same flow, hitting `/v0.1/public/codepush/*` |
| Restart | app reloads, log clears |

To confirm the `serverPathMode` routing at the wire level:

- iOS: `xcrun simctl spawn booted log stream --predicate 'processImagePath CONTAINS "AetherSmoke076"'` and look for `.../v1/public/aether/update_check` (default) vs `.../v0.1/public/codepush/update_check` (legacy).
- Android: OkHttp does not log the URL; rely on the on-screen `UP_TO_DATE` (a wrong path would error).

## 5. Full OTA update (download → install → restart)

Release a bundle, then sync it in the app. The visible bundle swap only happens
in a **Release** build (Debug serves JS from Metro, which overrides CodePush):

```bash
# Optional: make a visible change first, e.g. edit the App.tsx title, so you can
# see the swap. Revert it after releasing so the binary keeps the old content.
aether release-react AetherSmoke android -d Staging -t 1.0 -h   # -h = Hermes bytecode
```

Then in the running app:

1. **Check for update** → `update available: <label>`
2. **Sync** → `DOWNLOADING_PACKAGE` (byte progress) → `INSTALLING_UPDATE` → `UPDATE_INSTALLED`
3. **Restart** (or cold restart) → the new bundle renders
4. **Running package** → `running: <label> (<hash>)`, no longer `binary`

## 6. Rollback

Prove the client auto-reverts a bad update:

1. Make `index.js` throw before `AppRegistry.registerComponent` (never calls
   `notifyApplicationReady`), release it as a new label, revert `index.js`.
2. In the app: **Sync** → `UPDATE_INSTALLED`, then cold restart. The app is stuck
   (the bundle throws on load).
3. Cold restart again. logcat shows
   `[CodePush] Update did not finish loading the last time, rolling back to a
   previous version` and loads the previous good bundle.

## 7. Expo reload cycle (Android)

`test/expo/reload-cycle.mjs` checks that a CodePush reload runs the new bundle in
an Expo app. It needs no Aether account. The script creates an Expo app, installs
this SDK and `@aetherpush/expo-code-push-plugin`, builds the Android **Release**
APK, and serves three updates from your machine: two that run, and one that
throws before it calls `notifyAppReady()`. The script reads the app's
`CodePush.xml` through `adb root`, so the emulator image must allow it (a Google
APIs image does; a Google Play image does not).

Boot an emulator first, and point `JAVA_HOME` at a 17 JDK. Run one Expo SDK at a
time (`55`, `56` or `57`):

```bash
node test/expo/reload-cycle.mjs --expo 57 --work-dir /tmp/reload-cycle-57
```

The first three checks reload into an update. `restart reload` installs two
updates in a row and reloads each one through `restartApp()`. `resume reload`
and `suspend reload` install one update each and reload through that event. Each
passes only when all of these hold:

- The update's JavaScript reports itself as running, with the update's label.
- logcat shows `Loading JS bundle from` with the update's path.
- The process ID did not change, so the update came from a reload and not from a
  new process.
- For a resume or a suspend, logcat names that event as the one that reloaded.

The other five cover an update that waits while a bundle other than its own
calls `notifyAppReady()`. The pending record must survive that call.

- `reload rollback`: the app installs the throwing update with `ON_NEXT_RESTART`
  and reloads through Expo's `reloadAppAsync()`. The binary bundle runs again in
  the same process. The update crashes on the next cold start, and the launch
  after it rolls back.
- `reload on installed`: the app calls `reloadAppAsync()` whenever `sync()`
  reports `UPDATE_INSTALLED`. The binary bundle starts exactly twice in one
  process. The update runs on the next cold start, its own confirmation removes
  the record, it is reported once, and a further cold start does not roll it
  back.
- `reload after update`: a process that restarted into one update installs a
  second and reloads. The second update is not reported until it runs.
- `restart before notify`: the binary installs the throwing update, calls
  `restartApp(true)`, then `notifyAppReady()`. That call must leave the record to
  the restart, and the launch after the crash rolls back.
- `missing package folder`: the folder of a waiting update is deleted. The next
  cold start removes the record and runs the binary.

`--work-dir` must be new, empty, or a folder from an earlier run. Each build
deletes and recreates the app in it.

| Option | Use |
| --- | --- |
| `--without-loader-field` | Renames the field the SDK replaces in Expo's host and runs two checks in place of the others. `refused reload`: the app refuses the reload, keeps the update pending, and runs it on the next cold start. `refused restart before notify`: after the refused restart, the binary's `notifyAppReady()` keeps the record, and the throwing update rolls back after its crash |
| `--checks <names>` | Runs only the named checks, separated by commas |
| `--minify` | Builds the APK with R8, which checks the SDK's ProGuard rules |
| `--sdk-package <file.tgz>` | Tests a packed SDK other than this checkout |
| `--skip-build` | Runs the checks again on the app already in `--work-dir`. It takes no other build option |

Before the checks, the script prints the versions and options of the app under
test. It exits with code 1 when a check fails, leaves each check's logcat in
`--work-dir`, and uninstalls the app at the end.

## 8. Automation and gotchas

- **Android taps** can be scripted: `adb shell input tap <x> <y>`. On a Pixel
  (1280×2856) the buttons sit at x≈640, y≈362 (Sync), 479 (legacy), 596 (check),
  714 (running), 831 (restart), 948 (clear).
- **iOS** has no built-in tap automation — drive the buttons by hand or use `idb`.
- **Never** `kill -9` a PID from `lsof -i:8081`: the Android emulator proxies 8081
  via `adb reverse`, so that kills the emulator (and loses un-flushed installs).
  Match the Metro process by name instead.
- A 16 KB page-size AVD (e.g. `android-37.1`) shows a per-launch "Android App
  Compatibility" dialog for unaligned RN Release libs and can trigger
  `system_server` ANRs — tap "Don't Show Again" and reboot the emulator if it
  degrades.

## Known issues surfaced by this runbook

- `restartApp()` on the New Architecture did not apply a pending update until a
  full process restart (`ReactHostImpl` field name mismatch). Fixed in the SDK.
- Deploy/rollback status reports failed with HTTP 400 when the app's binary
  version omitted the patch segment (e.g. `1.0`); the server rejected what
  `update_check` accepts. Fixed server-side (`aether-server`).
- Building the sample in **Release for the iOS simulator** currently fails on the
  x86_64 slice (classic RN Apple-Silicon simulator-Release issue) — the iOS
  visual OTA swap is therefore verified on device/Debug paths but not yet on a
  simulator Release build.
