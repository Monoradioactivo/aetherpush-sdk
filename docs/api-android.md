### Resource Configuration

Since `autolinking` uses `react-native.config.js` to link plugins, constructors are specified in that file. But you can override custom variables to manage the CodePush plugin by placing these values in string resources.

- **Public Key** - used for bundle verification in the Code Signing Feature. Please refer to [Code Signing](setup-android.md#code-signing-setup) section for more details about the Code Signing Feature.
  To set the public key, you should add the content of the public key to `strings.xml` with name `CodePushPublicKey`. CodePush automatically gets this property and enables the Code Signing feature. For example:

  ```xml
  <string moduleConfig="true" name="CodePushPublicKey">your-public-key</string>
  ```

- **Server Url** - used for specifying CodePush Server Url.
  The Default value: "https://api.aetherpush.com" is overridden by adding your path to `strings.xml` with name `CodePushServerUrl`. CodePush automatically gets this property and will use this path to send requests. For example:
  ```xml
  <string moduleConfig="true" name="CodePushServerUrl">https://api.aetherpush.com</string>
  ```

The Java API is a single public class, `com.microsoft.codepush.react.CodePush`. Autolinking adds it to your app, and your `MainApplication` imports it to return `CodePush.getJSBundleFile()` (see [Android setup](setup-android.md)).

### Java API Reference (Android)

#### CodePush

Constructs the CodePush client runtime and represents the `ReactPackage` instance that you add to you app's list of packages.

##### Constructors

- **CodePush()** - Does no work until the module is first requested. With only this constructor, `getJSBundleFile()` throws at app startup, because no initialized instance exists yet.

- **CodePush(Context context)** - The constructor autolinking uses (`react-native.config.js`). It initializes at once, reading the deployment key from `strings.xml`, so that `getJSBundleFile()` finds an initialized instance at app startup.

- **CodePush(String deploymentKey, Context context)** - Initializes with the given deployment key, in release mode.

With the first two, debug mode follows the app's debuggable flag. All three read the public key and the server URL from `strings.xml`, as described under Resource Configuration above. No public constructor takes a public key or a server URL.

##### Public Methods

- **setDeploymentKey(String deploymentKey)** - Sets the deployment key that the app should use when querying for updates. This is a dynamic alternative to setting the deployment key in `strings.xml` and/or specifying a deployment key in JS when calling `checkForUpdate` or `sync`.

- **getPackageFolder()** - Returns the path to the current update folder, or `null` when no update is installed.

##### Static Methods

- **getJSBundleFile()** - Returns the path to the most recent version of your app's JS bundle file, assuming that the resource name is `index.android.bundle`. Your `MainApplication` returns it so React Native loads the current update. It throws `CodePushNotInitializedException` if no initialized CodePush instance exists yet.

- **getJSBundleFile(String bundleName)** - The same, using the specified resource name.

- **getBundleUrl()** and **getBundleUrl(String bundleName)** - Deprecated. They return the same paths as `getJSBundleFile()` and `getJSBundleFile(bundleName)`.

- **getInstance(String deploymentKey, Context context, boolean isDebugMode)** - Returns the shared CodePush instance, creating it with the given deployment key and debug mode if none exists yet.

- **overrideAppVersion(String appVersionOverride)** - Sets the version of the application's binary interface, which would otherwise default to the Play Store version specified as the `versionName` in the `build.gradle`. This should be called a single time, before the CodePush instance is constructed.
