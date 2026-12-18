import UIKit
import React_RCTAppDelegate

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate,
          let moduleName = appDelegate.moduleName else {
      return
    }

    window = UIWindow(windowScene: windowScene)
    appDelegate.reactNativeFactory.startReactNative(
      withModuleName: moduleName,
      in: window,
      initialProperties: appDelegate.initialProps,
      connectionOptions: connectionOptions
    )
  }
}
