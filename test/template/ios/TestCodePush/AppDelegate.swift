import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import CodePush

@main
class AppDelegate: RCTAppDelegate {
  private var launchBundleURL: URL?

  override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey : Any]? = nil) -> Bool {
    self.moduleName = "TestCodePush"
    self.dependencyProvider = RCTAppDependencyProvider()
    self.initialProps = [:]
    self.automaticallyLoadReactNativeWindow = !AppDelegate.usesScenes

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  static var usesScenes: Bool {
    Bundle.main.object(forInfoDictionaryKey: "UIApplicationSceneManifest") != nil
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    if let launchBundleURL = launchBundleURL, claimFixedBundleURLHandOut() {
      return launchBundleURL
    }
    let resolvedBundleURL = CodePush.bundleURL()
    if launchBundleURL == nil {
      launchBundleURL = resolvedBundleURL
    }
    return resolvedBundleURL
#endif
  }

  private func claimFixedBundleURLHandOut() -> Bool {
    guard let testReload = NSClassFromString("TestReload") as AnyObject? else {
      return false
    }
    let claimed = testReload.perform(NSSelectorFromString("claimFixedBundleURLHandOut"))?.takeUnretainedValue() as? NSNumber
    return claimed?.boolValue ?? false
  }
}
