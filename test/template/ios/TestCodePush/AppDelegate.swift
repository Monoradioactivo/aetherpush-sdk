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

    // You can add your custom initial props in the dictionary below.
    // They will be passed down to the ViewController used by React Native.
    self.initialProps = [:]

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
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
