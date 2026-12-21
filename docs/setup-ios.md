## iOS Setup

Once you've acquired the CodePush plugin, you need to integrate it into the Xcode project of your React Native app and configure it correctly. To do this, take the following steps:

### Plugin Installation and Configuration for React Native 0.76 version and above (iOS)

1. Install the native part of the SDK with the package manager your app uses. On macOS, `@react-native-community/cli init` sets up Swift Package Manager for React Native 0.87 and later, unless you pass `--skip-spm`.

   **Swift Package Manager (React Native 0.87 or later):**

   Run `npx react-native spm update` in the app directory. On React Native 0.89 the app needs no Podfile. On 0.87 and 0.88, keep `ios/Podfile`: `spm update` and the sync step of the Xcode build use it to find the iOS project.

   - If you generated a `Package.swift` for an earlier version of the SDK with `npx react-native spm scaffold` and kept it as a patch, delete that patch first. The SDK now ships its own.
   - The SDK compiles its own copy of [ZipArchive](https://github.com/ZipArchive/ZipArchive). If your app or another library links ZipArchive too, the build fails with duplicate symbols. Use CocoaPods in that app.
   - Since CLI 0.17.3, `aether release-react` detects Hermes from the Xcode project React Native set up for Swift Package Manager. Commit `ios/<App>.xcodeproj/.spm-injected.json` so CI sees it. With CLI 0.17.2 or older, pass `--useHermes` when you release an update for iOS. `aetherpush-deploy-action` v0.8.1 and older pin CLI 0.17.2; set its `use-hermes` input to `true`.

   **CocoaPods:**

   Set `platform :ios, '15.5'` in `ios/Podfile`, then run `cd ios && pod install && cd ..`.

   If the app is on Swift Package Manager and you want CocoaPods, run `npx react-native spm deinit` in the app directory first. On React Native 0.89, `pod install` refuses to run until you do. On 0.87 and 0.88, the Swift Package Manager setup also deleted three lines from `ios/Podfile`, and `spm deinit` does not put them back. Add them again where they were: `prepare_react_native_project!` after the `platform :ios` line, `config = use_native_modules!` as the first line inside your app's `target` block, and `use_react_native!(` on the line before `:path => config[:reactNativePath],`. Or create the app again with `--skip-spm`.

2. Change bundleUrl on AppDelegate file.

   **If you're using objective-c:**
   1. Open up the `AppDelegate.m` file, and add an import statement for the CodePush headers:

            ```objective-c
            #import <CodePush/CodePush.h>
            ```

   2. Find the following line of code, which sets the source URL for bridge for production releases:

      ```objective-c
      return [[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];
      ```

   3. Replace it with this line:

      ```objective-c
      return [CodePush bundleURL];
      ```
      This change configures your app to always load the most recent version of your app's JS bundle. On the first launch, this will correspond to the file that was compiled with the app. However, after an update has been pushed via CodePush, this will return the location of the most recently installed update.

      *NOTE: The `bundleURL` method assumes your app's JS bundle is named `main.jsbundle`. If you have configured your app to use a different file name, simply call the `bundleURLForResource:` method (which assumes you're using the `.jsbundle` extension) or `bundleURLForResource:withExtension:` method instead, in order to overwrite that default behavior*

      Typically, you're only going to want to use CodePush to resolve your JS bundle location within release builds, and therefore, we recommend using the `DEBUG` pre-processor macro to dynamically switch between using the packager server and CodePush, depending on whether you are debugging or not. This will make it much simpler to ensure you get the right behavior you want in production, while still being able to use the Chrome Dev Tools, live reload, etc. at debug-time.

      Your `sourceURLForBridge` method should look like this:

      ```objective-c
      - (NSURL *)sourceURLForBridge:(RCTBridge *)bridge
      {
        #if DEBUG
          return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
        #else
          return [CodePush bundleURL];
        #endif
      }
      ```

   **If you're using Swift:**
   1. Open up the `AppDelegate.swift` file, and add an import statement for the CodePush headers:
      ```swift
      import CodePush
      ```

   2. Find the following line of code, which sets the source URL for bridge for production release:
      ```swift
      Bundle.main.url(forResource: "main", withExtension: "jsbundle")
      ```
   3. Replace it with this line:
      ```swift
      CodePush.bundleURL()
      ```

      Your `bundleUrl` method should look like this:
      ```swift
      override func bundleURL() -> URL? {
      #if DEBUG
         RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
      #else
         CodePush.bundleURL()
      #endif
      }
      ```

   **If your app uses a `SceneDelegate`:**

   Apps created from the React Native 0.88 template or later start React Native from `SceneDelegate.swift`, and that class holds `bundleURL()`. Make the same change there: add `import CodePush` to `SceneDelegate.swift` and return `CodePush.bundleURL()` in the release branch of its `bundleURL()`. `AppDelegate.swift` needs no change.

4. Add the Deployment key to `Info.plist`:

   To let the CodePush runtime know which deployment it should query for updates against, open your app's `Info.plist` 
file and add a new entry named `CodePushDeploymentKey`, whose value is the key of the deployment you want to configure 
this app against (like the key for the `Staging` deployment for the `FooBar` app). You can retrieve this value by running `aether deployment ls <appName> -k` in the Aether CLI (the `-k` or `--displayKeys` flag is necessary since keys aren't displayed by default) or take in the Aether dashboard and copying the value of the `Key` column which corresponds to the deployment you want to use (see below). Note that using the deployment's name (like Staging) will not work. 
That "friendly name" is intended only for authenticated management usage from the CLI, and not for public consumption within your app.

   ![Deployment list](https://cloud.githubusercontent.com/assets/116461/11601733/13011d5e-9a8a-11e5-9ce2-b100498ffb34.png)

   In order to effectively make use of the `Staging` and `Production` deployments that were created along with your CodePush app, refer to the [multi-deployment testing](../README.md#multi-deployment-testing) docs below before actually moving your app's usage of CodePush into production.

   *Note: If you need to dynamically use a different deployment, you can also override your deployment key in JS code using [Code-Push options](./api-js.md#CodePushOptions)*


### HTTP exception domains configuration (iOS)

CodePush plugin makes HTTPS requests to the following domains:

- api.aetherpush.com
- the storage host serving your update packages

If you want to change the default HTTP security configuration for any of these domains, you have to define the [`NSAppTransportSecurity` (ATS)][ats] configuration inside your __Info.plist__ file:

```xml
<plist version="1.0">
  <dict>
    <!-- ...other configs... -->

    <key>NSAppTransportSecurity</key>
    <dict>
      <key>NSExceptionDomains</key>
      <dict>
        <key>api.aetherpush.com</key>
        <dict><!-- read the ATS Apple Docs for available options --></dict>
      </dict>
    </dict>

    <!-- ...other configs... -->
  </dict>
</plist>
```

Before doing anything, please [read the docs][ats] first.

[ats]: https://developer.apple.com/library/content/documentation/General/Reference/InfoPlistKeyReference/Articles/CocoaKeys.html#//apple_ref/doc/uid/TP40009251-SW33

### Code Signing setup

You can self sign bundles during release and verify its signature before installation of update. For more info about Code Signing please refer to [relevant code-push documentation section](https://github.com/microsoft/code-push/tree/v3.0.1/cli#code-signing).

In order to configure Public Key for bundle verification you need to add record in `Info.plist` with name `CodePushPublicKey` and string value of public key content. Use an RSA key of at least 2048 bits. Example:

```xml
<plist version="1.0">
   <dict>
      <!-- ...other configs... -->

      <key>CodePushPublicKey</key>
      <string>-----BEGIN PUBLIC KEY-----
...
-----END PUBLIC KEY-----</string>

      <!-- ...other configs... -->
   </dict>
</plist>
```

