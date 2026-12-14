package com.testcodepush

import com.facebook.react.ReactApplication
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.uimanager.ViewManager

class TestReloadModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "TestReload"

    @ReactMethod
    fun getReloadCount(promise: Promise) {
        promise.resolve(reloadCount)
    }

    @ReactMethod
    fun reload() {
        reloadCount += 1
        val application = reactApplicationContext.applicationContext as ReactApplication
        UiThreadUtil.runOnUiThread {
            if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
                application.reactHost?.reload("TestReload")
            } else {
                application.reactNativeHost.reactInstanceManager.recreateReactContextInBackground()
            }
        }
    }

    companion object {
        @Volatile
        private var reloadCount = 0
    }
}

class TestReloadPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(TestReloadModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
