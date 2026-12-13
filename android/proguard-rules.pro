-keepclassmembers class com.facebook.react.ReactInstanceManager {
    private final ** mBundleLoader;
}

-keepclassmembers class com.facebook.react.runtime.ReactHostImpl {
    private final ** mReactHostDelegate;
    private final ** reactHostDelegate;
}

-keep interface com.facebook.react.runtime.ReactHostDelegate { *; }

-keep class * implements com.facebook.react.runtime.ReactHostDelegate { *; }

-dontwarn com.nimbusds.jose.**

-keepclasseswithmembernames,includedescriptorclasses class com.microsoft.codepush.react.CodePushMlDsa65 {
    native <methods>;
}
