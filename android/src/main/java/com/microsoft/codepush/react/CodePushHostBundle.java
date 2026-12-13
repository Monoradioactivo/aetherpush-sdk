package com.microsoft.codepush.react;

import android.content.Context;
import android.content.res.AssetManager;

import androidx.annotation.OptIn;

import com.facebook.react.bridge.JSBundleLoader;
import com.facebook.react.bridge.JSBundleLoaderDelegate;
import com.facebook.react.common.annotations.UnstableReactNativeAPI;
import com.facebook.react.runtime.ReactHostDelegate;

import java.lang.reflect.Field;

@OptIn(markerClass = UnstableReactNativeAPI.class)
final class CodePushHostBundle {
    private static JSBundleLoader sInstalledLoader = null;

    private CodePushHostBundle() {
    }

    static boolean pointTo(ReactHostDelegate hostDelegate, String bundlePath, Context context) {
        if (hostDelegate == null) {
            return false;
        }
        return bundlePath.equals(currentPath(hostDelegate)) || replaceLoader(hostDelegate, bundlePath, context);
    }

    static JSBundleLoader createLoader(String bundlePath, Context context) {
        if (bundlePath.toLowerCase().startsWith(CodePushConstants.ASSETS_BUNDLE_PREFIX)) {
            return JSBundleLoader.createAssetLoader(context.getApplicationContext(), bundlePath, false);
        }
        return JSBundleLoader.createFileLoader(bundlePath);
    }

    private static String currentPath(ReactHostDelegate hostDelegate) {
        try {
            PathRecorder recorder = new PathRecorder();
            hostDelegate.getJsBundleLoader().loadScript(recorder);
            return recorder.path;
        } catch (Exception e) {
            CodePushUtils.log("Unable to read the bundle path of the React host: " + e.getMessage());
            return null;
        }
    }

    private static boolean replaceLoader(ReactHostDelegate hostDelegate, String bundlePath, Context context) {
        try {
            Field loaderField = CodePushBundleLoaderField.find(hostDelegate.getClass(), JSBundleLoader.class);
            if (loaderField == null || isTakenByAnotherLibrary(loaderField, hostDelegate)) {
                return false;
            }
            JSBundleLoader loader = createLoader(bundlePath, context);
            loaderField.set(hostDelegate, loader);
            sInstalledLoader = loader;
            return hostDelegate.getJsBundleLoader() == loader;
        } catch (Exception e) {
            CodePushUtils.log("Unable to replace the bundle loader of the React host: " + e.getMessage());
            return false;
        }
    }

    private static boolean isTakenByAnotherLibrary(Field loaderField, ReactHostDelegate hostDelegate) throws IllegalAccessException {
        if (!CodePushBundleLoaderField.isOverride(loaderField)) {
            return false;
        }
        Object override = loaderField.get(hostDelegate);
        return override != null && override != sInstalledLoader;
    }

    private static final class PathRecorder implements JSBundleLoaderDelegate {
        private String path = null;

        @Override
        public void loadScriptFromAssets(AssetManager assetManager, String assetURL, boolean loadSynchronously) {
            path = assetURL;
        }

        @Override
        public void loadScriptFromFile(String fileName, String sourceURL, boolean loadSynchronously) {
            path = fileName;
        }

        @Override
        public void loadSplitBundleFromFile(String fileName, String sourceURL) {
        }

        @Override
        public void setSourceURLs(String deviceURL, String remoteURL) {
        }
    }
}
