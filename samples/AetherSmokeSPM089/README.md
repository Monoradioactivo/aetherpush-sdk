# AetherSmokeSPM089

An iOS app on React Native 0.89.1 that installs the SDK through Swift Package Manager. `npx @react-native-community/cli init` created it with the default options; the Android project and the CocoaPods files were removed. `AetherSmoke089` covers Android and CocoaPods.

## Run it

CI builds this app with the packed SDK, the way an app installs it from npm. To do the same, run from the repository root:

```sh
(cd samples/AetherSmokeSPM089 && npm ci)
PACKED_SDK="$(mktemp -d)"
npm pack --ignore-scripts --pack-destination "$PACKED_SDK"
cd samples/AetherSmokeSPM089
npm install --no-save --ignore-scripts "$PACKED_SDK"/*.tgz
npx react-native spm update --yes
npm run ios
```

`package.json` links the SDK from the repository root. The app also builds with that link, but Xcode then finds this sample inside the SDK folder and prints warnings about it.

Run `npx react-native spm update --yes` again after you change `Package.swift` or the SDK's native files.

## Update React Native

Change the version in `package.json`, run `npm install`, then `npx react-native spm update --yes`, and commit what it changes under `ios/`.
