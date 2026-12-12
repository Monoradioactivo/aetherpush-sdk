package com.microsoft.codepush.react;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.AsyncTask;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Choreographer;

import androidx.annotation.OptIn;

import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.ReactInstanceManager;
import com.facebook.react.ReactRootView;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.BaseJavaModule;
import com.facebook.react.bridge.JSBundleLoader;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.common.annotations.UnstableReactNativeAPI;
import com.facebook.react.devsupport.interfaces.DevSupportManager;
import com.facebook.react.module.annotations.ReactModule;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.facebook.react.modules.core.ReactChoreographer;
import com.facebook.react.modules.debug.interfaces.DeveloperSettings;
import com.facebook.react.runtime.ReactHostDelegate;
import com.facebook.react.runtime.ReactHostImpl;

import org.json.JSONObject;

import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;

// Shared implementation for both architectures. The per-architecture
// CodePushNativeModule subclasses (src/newarch and src/oldarch) delegate to this.
@OptIn(markerClass = UnstableReactNativeAPI.class)
public class CodePushNativeModuleImpl {
    static final String NAME = "CodePush";

    private final ReactApplicationContext mReactApplicationContext;
    private String mBinaryContentsHash = null;
    private String mClientUniqueId = null;
    private LifecycleEventListener mLifecycleEventListener = null;
    private int mMinimumBackgroundDuration = 0;

    private CodePush mCodePush;
    private SettingsManager mSettingsManager;
    private CodePushTelemetryManager mTelemetryManager;
    private CodePushUpdateManager mUpdateManager;

    private  boolean _allowed = true;
    private  boolean _restartInProgress = false;
    private  ArrayList<Boolean> _restartQueue = new ArrayList<>();

    public CodePushNativeModuleImpl(ReactApplicationContext reactContext, CodePush codePush, CodePushUpdateManager codePushUpdateManager, CodePushTelemetryManager codePushTelemetryManager, SettingsManager settingsManager) {
        this.mReactApplicationContext = reactContext;

        mCodePush = codePush;
        mSettingsManager = settingsManager;
        mTelemetryManager = codePushTelemetryManager;
        mUpdateManager = codePushUpdateManager;

        mBinaryContentsHash = CodePushUpdateUtils.getHashForBinaryContents(reactContext, mCodePush.isDebugMode());

        SharedPreferences preferences = codePush.getContext().getSharedPreferences(CodePushConstants.CODE_PUSH_PREFERENCES, 0);
        mClientUniqueId = CodePushUtils.getPreferenceString(preferences, CodePushConstants.CLIENT_UNIQUE_ID_KEY);
        if (mClientUniqueId == null) {
            mClientUniqueId = UUID.randomUUID().toString();
            preferences.edit().putString(CodePushConstants.CLIENT_UNIQUE_ID_KEY, mClientUniqueId).apply();
        }
    }

    public Map<String, Object> getConstants() {
        final Map<String, Object> constants = new HashMap<>();

        constants.put("codePushInstallModeImmediate", CodePushInstallMode.IMMEDIATE.getValue());
        constants.put("codePushInstallModeOnNextRestart", CodePushInstallMode.ON_NEXT_RESTART.getValue());
        constants.put("codePushInstallModeOnNextResume", CodePushInstallMode.ON_NEXT_RESUME.getValue());
        constants.put("codePushInstallModeOnNextSuspend", CodePushInstallMode.ON_NEXT_SUSPEND.getValue());

        constants.put("codePushUpdateStateRunning", CodePushUpdateState.RUNNING.getValue());
        constants.put("codePushUpdateStatePending", CodePushUpdateState.PENDING.getValue());
        constants.put("codePushUpdateStateLatest", CodePushUpdateState.LATEST.getValue());
        constants.put("codePushInProcessRestartSupported", true);

        return constants;
    }

    private void loadBundleLegacy() {
        final Activity currentActivity = mReactApplicationContext.getCurrentActivity();
        if (currentActivity == null) {
            // The currentActivity can be null if it is backgrounded / destroyed, so we simply
            // no-op to prevent any null pointer exceptions.
            return;
        }
        mCodePush.invalidateCurrentInstance();

        currentActivity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                currentActivity.recreate();
            }
        });
    }

    // Use reflection to find and set the appropriate fields on ReactInstanceManager. See #556 for a proposal for a less brittle way
    // to approach this.
    private void setJSBundle(ReactInstanceManager instanceManager, String latestJSBundleFile) throws IllegalAccessException {
        try {
            JSBundleLoader latestJSBundleLoader;
            if (latestJSBundleFile.toLowerCase().startsWith("assets://")) {
                latestJSBundleLoader = JSBundleLoader.createAssetLoader(mReactApplicationContext, latestJSBundleFile, false);
            } else {
                latestJSBundleLoader = JSBundleLoader.createFileLoader(latestJSBundleFile);
            }

            Field bundleLoaderField = instanceManager.getClass().getDeclaredField("mBundleLoader");
            bundleLoaderField.setAccessible(true);
            bundleLoaderField.set(instanceManager, latestJSBundleLoader);
        } catch (Exception e) {
            CodePushUtils.log("Unable to set JSBundle of ReactInstanceManager - CodePush may not support this version of React Native");
            throw new IllegalAccessException("Could not setJSBundle");
        }
    }

    // Use reflection to find and set the appropriate fields on ReactHostDelegate. See #556 for a proposal for a less brittle way
    // to approach this.
    private void setJSBundle(ReactHostDelegate reactHostDelegate, String latestJSBundleFile) throws IllegalAccessException {
        try {
            JSBundleLoader latestJSBundleLoader;
            if (latestJSBundleFile.toLowerCase().startsWith("assets://")) {
                latestJSBundleLoader = JSBundleLoader.createAssetLoader(mReactApplicationContext, latestJSBundleFile, false);
            } else {
                latestJSBundleLoader = JSBundleLoader.createFileLoader(latestJSBundleFile);
            }

            Field bundleLoaderField = reactHostDelegate.getClass().getDeclaredField("jsBundleLoader");
            bundleLoaderField.setAccessible(true);
            bundleLoaderField.set(reactHostDelegate, latestJSBundleLoader);
        }
        catch (NoSuchFieldException noSuchFileFound) {
            // Ignore this error for Expo
        }
        catch (Exception e) {
            CodePushUtils.log("Unable to set JSBundle of ReactHostDelegate - CodePush may not support this version of React Native");
            throw new IllegalAccessException("Could not setJSBundle");
        }
    }

    private void loadBundle() {
        clearLifecycleEventListener();

        // ReactNative core components are changed on new architecture.
        if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
            try {
                DevSupportManager devSupportManager = null;
                    ReactHost reactHost = resolveReactHost();
                    if (reactHost != null) {
                        devSupportManager = reactHost.getDevSupportManager();
                    }
                boolean isLiveReloadEnabled = isLiveReloadEnabled(devSupportManager);

                mCodePush.clearDebugCacheIfNeeded(isLiveReloadEnabled);
            } catch(Exception e) {
                // If we got error in out reflection we should clear debug cache anyway.
                mCodePush.clearDebugCacheIfNeeded(false);
            }

            try {
                // #1) Get the ReactHost instance, which is what includes the
                //     logic to reload the current React context.
                final ReactHost reactHost = resolveReactHost();
                if (reactHost == null) {
                    loadBundleLegacy();
                    return;
                }

                String latestJSBundleFile = mCodePush.getJSBundleFileInternal(mCodePush.getAssetsBundleFileName());

                try {
                    if (reactHost instanceof ReactHostImpl) {
                        ReactHostDelegate delegate = getReactHostDelegate((ReactHostImpl) reactHost);
                        if (delegate != null) {
                            // #2) Update the locally stored JS bundle file path
                            setJSBundle(delegate, latestJSBundleFile);
                        }
                    }
                } catch (Exception e) {
                    CodePushUtils.log("Exception setJSBundle: " + e.getMessage());
                }

                // #3) Get the context creation method
                try {
                    reactHost.reload("CodePush triggers reload");
                    mCodePush.initializeUpdateAfterRestart();
                } catch (Exception e) {
                    // The recreation method threw an unknown exception
                    // so just simply fallback to restarting the Activity (if it exists)
                    loadBundleLegacy();
                }

            } catch (Exception e) {
                // Our reflection logic failed somewhere
                // so fall back to restarting the Activity (if it exists)
                CodePushUtils.log("Failed to load the bundle, falling back to restarting the Activity (if it exists). " + e.getMessage());
                loadBundleLegacy();
            }

        } else {

            try {
                DevSupportManager devSupportManager = null;
                ReactInstanceManager reactInstanceManager = resolveInstanceManager();
                if (reactInstanceManager != null) {
                    devSupportManager = reactInstanceManager.getDevSupportManager();
                }
                boolean isLiveReloadEnabled = isLiveReloadEnabled(devSupportManager);

                mCodePush.clearDebugCacheIfNeeded(isLiveReloadEnabled);
            } catch(Exception e) {
                // If we got error in out reflection we should clear debug cache anyway.
                mCodePush.clearDebugCacheIfNeeded(false);
            }

            try {
                // #1) Get the ReactInstanceManager instance, which is what includes the
                //     logic to reload the current React context.
                final ReactInstanceManager instanceManager = resolveInstanceManager();
                if (instanceManager == null) {
                    return;
                }

                String latestJSBundleFile = mCodePush.getJSBundleFileInternal(mCodePush.getAssetsBundleFileName());

                // #2) Update the locally stored JS bundle file path
                setJSBundle(instanceManager, latestJSBundleFile);

                // #3) Get the context creation method and fire it on the UI thread (which RN enforces)
                new Handler(Looper.getMainLooper()).post(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            // We don't need to resetReactRootViews anymore
                            // due the issue https://github.com/facebook/react-native/issues/14533
                            // has been fixed in RN 0.46.0
                            //resetReactRootViews(instanceManager);

                            instanceManager.recreateReactContextInBackground();
                            mCodePush.initializeUpdateAfterRestart();
                        } catch (Exception e) {
                            // The recreation method threw an unknown exception
                            // so just simply fallback to restarting the Activity (if it exists)
                            loadBundleLegacy();
                        }
                    }
                });

            } catch (Exception e) {
                // Our reflection logic failed somewhere
                // so fall back to restarting the Activity (if it exists)
                CodePushUtils.log("Failed to load the bundle, falling back to restarting the Activity (if it exists). " + e.getMessage());
                loadBundleLegacy();
            }

        }
    }

    private boolean isLiveReloadEnabled(DevSupportManager devSupportManager) {
        if (devSupportManager != null) {
            DeveloperSettings devSettings = devSupportManager.getDevSettings();
            Method[] methods = devSettings.getClass().getMethods();
            for (Method m : methods) {
                if (m.getName().equals("isReloadOnJSChangeEnabled")) {
                    try {
                        return (boolean) m.invoke(devSettings);
                    } catch (Exception x) {
                        return false;
                    }
                }
            }
        }

        return false;
    }

    // This workaround has been implemented in order to fix https://github.com/facebook/react-native/issues/14533
    // resetReactRootViews allows to call recreateReactContextInBackground without any exceptions
    // This fix also relates to https://github.com/microsoft/react-native-code-push/issues/878
    private void resetReactRootViews(ReactInstanceManager instanceManager) throws NoSuchFieldException, IllegalAccessException {
        Field mAttachedRootViewsField = instanceManager.getClass().getDeclaredField("mAttachedRootViews");
        mAttachedRootViewsField.setAccessible(true);
        List<ReactRootView> mAttachedRootViews = (List<ReactRootView>)mAttachedRootViewsField.get(instanceManager);
        for (ReactRootView reactRootView : mAttachedRootViews) {
            reactRootView.removeAllViews();
            reactRootView.setId(View.NO_ID);
        }
        mAttachedRootViewsField.set(instanceManager, mAttachedRootViews);
    }

    private void clearLifecycleEventListener() {
        // Remove LifecycleEventListener to prevent infinite restart loop
        if (mLifecycleEventListener != null) {
            mReactApplicationContext.removeLifecycleEventListener(mLifecycleEventListener);
            mLifecycleEventListener = null;
        }
    }

    // Use reflection to find the ReactInstanceManager. See #556 for a proposal for a less brittle way to approach this.
    private ReactInstanceManager resolveInstanceManager() throws NoSuchFieldException, IllegalAccessException {
        ReactInstanceManager instanceManager = CodePush.getReactInstanceManager();
        if (instanceManager != null) {
            return instanceManager;
        }

        final Activity currentActivity = mReactApplicationContext.getCurrentActivity();
        if (currentActivity == null) {
            return null;
        }

        ReactApplication reactApplication = (ReactApplication) currentActivity.getApplication();
        instanceManager = reactApplication.getReactNativeHost().getReactInstanceManager();

        return instanceManager;
    }

    private ReactHost resolveReactHost() throws NoSuchFieldException, IllegalAccessException {
        ReactHost reactHost = CodePush.getReactHost();
        if (reactHost != null) {
            return reactHost;
        }

        final Activity currentActivity = mReactApplicationContext.getCurrentActivity();
        if (currentActivity == null) {
            return null;
        }

        ReactApplication reactApplication = (ReactApplication) currentActivity.getApplication();
        return reactApplication.getReactHost();
    }

    private void restartAppInternal(boolean onlyIfUpdateIsPending) {
        if (this._restartInProgress) {
            CodePushUtils.log("Restart request queued until the current restart is completed");
            this._restartQueue.add(onlyIfUpdateIsPending);
            return;
        } else if (!this._allowed) {
            CodePushUtils.log("Restart request queued until restarts are re-allowed");
            this._restartQueue.add(onlyIfUpdateIsPending);
            return;
        }

        this._restartInProgress = true;
        if (!onlyIfUpdateIsPending || mSettingsManager.isPendingUpdate(null)) {
            loadBundle();
            CodePushUtils.log("Restarting app");
            return;
        }

        this._restartInProgress = false;
        if (this._restartQueue.size() > 0) {
            boolean buf = this._restartQueue.get(0);
            this._restartQueue.remove(0);
            this.restartAppInternal(buf);
        }
    }

    public void allow(Promise promise) {
        CodePushUtils.log("Re-allowing restarts");
        this._allowed = true;

        if (_restartQueue.size() > 0) {
            CodePushUtils.log("Executing pending restart");
            boolean buf = this._restartQueue.get(0);
            this._restartQueue.remove(0);
            this.restartAppInternal(buf);
        }

        promise.resolve(null);
        return;
    }

    public void clearPendingRestart(Promise promise) {
        this._restartQueue.clear();
        promise.resolve(null);
        return;
    }

    public void disallow(Promise promise) {
        CodePushUtils.log("Disallowing restarts");
        this._allowed = false;
        promise.resolve(null);
        return;
    }

    public void restartApp(boolean onlyIfUpdateIsPending, Promise promise) {
        try {
            restartAppInternal(onlyIfUpdateIsPending);
            promise.resolve(null);
        } catch(CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void downloadUpdate(final ReadableMap updatePackage, final boolean notifyProgress, final Promise promise) {
        AsyncTask<Void, Void, Void> asyncTask = new AsyncTask<Void, Void, Void>() {
            @Override
            protected Void doInBackground(Void... params) {
                JSONObject mutableUpdatePackage = null;
                long storageEpoch = CodePushProcessState.currentStorageEpoch();
                try {
                    mutableUpdatePackage = CodePushUtils.convertReadableToJsonObject(updatePackage);
                    Object packageHash = mutableUpdatePackage.opt(CodePushConstants.PACKAGE_HASH_KEY);
                    if (!(packageHash instanceof String) || !CodePushUpdateUtils.isValidPackageHash((String) packageHash)) {
                        throw new CodePushInvalidUpdateException("Update is invalid - the package hash is not 64 lowercase hexadecimal characters.", false);
                    }
                    if (CodePushProcessState.isUpdateStorageUnavailable()) {
                        throw new CodePushUnknownException("Stored updates could not be cleared at launch, so downloads are disabled until the next launch.");
                    }

                    CodePushKeyConfiguration keyConfiguration = mCodePush.getKeyConfiguration();
                    String rejectionReason = keyConfiguration.getRejectionReason();
                    if (rejectionReason != null) {
                        throw new CodePushSignatureRejectedException(rejectionReason);
                    }

                    CodePushUtils.setJSONValueForKey(mutableUpdatePackage, CodePushConstants.BINARY_MODIFIED_TIME_KEY, "" + mCodePush.getBinaryResourcesModifiedTime());
                    CodePushStagedDownload download = mUpdateManager.downloadToStaging(mutableUpdatePackage, storageEpoch, createDownloadProgressCallback(notifyProgress));
                    finishDownloadOnSerialExecutor(download, mutableUpdatePackage, keyConfiguration, promise);
                } catch (Throwable e) {
                    settleFailedDownload(e, mutableUpdatePackage, storageEpoch, promise);
                }

                return null;
            }
        };

        asyncTask.executeOnExecutor(AsyncTask.THREAD_POOL_EXECUTOR);
    }

    private void finishDownloadOnSerialExecutor(final CodePushStagedDownload download, final JSONObject updatePackage,
                                                final CodePushKeyConfiguration keyConfiguration, final Promise promise) {
        final String expectedBundleFileName = mCodePush.getAssetsBundleFileName();
        Runnable buildAndCommit = new Runnable() {
            @Override
            public void run() {
                try {
                    JSONObject newPackage = mUpdateManager.buildAndCommitPackage(download, updatePackage, expectedBundleFileName, keyConfiguration);
                    resolveSafely(promise, CodePushUtils.convertJsonObjectToWritable(newPackage));
                } catch (Throwable e) {
                    settleFailedDownload(e, updatePackage, download.getStorageEpoch(), promise);
                } finally {
                    mUpdateManager.discardStagedDownload(download);
                }
            }
        };

        try {
            CodePushProcessState.SERIAL_EXECUTOR.execute(buildAndCommit);
        } catch (RuntimeException e) {
            mUpdateManager.discardStagedDownload(download);
            throw e;
        }
    }

    private DownloadProgressCallback createDownloadProgressCallback(final boolean notifyProgress) {
        return new DownloadProgressCallback() {
            private boolean hasScheduledNextFrame = false;
            private DownloadProgress latestDownloadProgress = null;

            @Override
            public void call(DownloadProgress downloadProgress) {
                if (!notifyProgress) {
                    return;
                }

                latestDownloadProgress = downloadProgress;
                if (latestDownloadProgress.isCompleted()) {
                    dispatchDownloadProgressEvent();
                    return;
                }

                if (hasScheduledNextFrame) {
                    return;
                }

                hasScheduledNextFrame = true;
                try {
                    mReactApplicationContext.runOnUiQueueThread(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                ReactChoreographer.getInstance().postFrameCallback(ReactChoreographer.CallbackType.TIMERS_EVENTS, new Choreographer.FrameCallback() {
                                    @Override
                                    public void doFrame(long frameTimeNanos) {
                                        if (!latestDownloadProgress.isCompleted()) {
                                            dispatchDownloadProgressEvent();
                                        }

                                        hasScheduledNextFrame = false;
                                    }
                                });
                            } catch (Throwable e) {
                                hasScheduledNextFrame = false;
                                CodePushUtils.log("Unable to schedule a download progress event: " + e.getMessage());
                            }
                        }
                    });
                } catch (Throwable e) {
                    hasScheduledNextFrame = false;
                    CodePushUtils.log("Unable to schedule a download progress event: " + e.getMessage());
                }
            }

            private void dispatchDownloadProgressEvent() {
                try {
                    mReactApplicationContext
                            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                            .emit(CodePushConstants.DOWNLOAD_PROGRESS_EVENT_NAME, latestDownloadProgress.createWritableMap());
                } catch (Throwable e) {
                    CodePushUtils.log("Unable to send a download progress event: " + e.getMessage());
                }
            }
        };
    }

    private enum FailedUpdateRecording { NEWLY_RECORDED, ALREADY_RECORDED, NOT_RECORDED }

    private void settleFailedDownload(Throwable error, JSONObject failedPackage, long storageEpoch, Promise promise) {
        CodePushUtils.log(error);
        boolean isSignatureRejection = error instanceof CodePushSignatureRejectedException;
        boolean isInvalidUpdate = error instanceof CodePushInvalidUpdateException;
        if (!isSignatureRejection && !(isInvalidUpdate && ((CodePushInvalidUpdateException) error).isRecordedAsFailedUpdate())) {
            if (isInvalidUpdate) {
                rejectSafely(promise, CodePushConstants.INVALID_UPDATE_ERROR_CODE, error.getMessage());
            } else {
                rejectTransiently(promise, error);
            }
            return;
        }

        FailedUpdateRecording recording = recordFailedUpdate(failedPackage, storageEpoch);
        if (recording == FailedUpdateRecording.NOT_RECORDED) {
            rejectTransiently(promise, new CodePushUnknownException("The failed update was not recorded because the update storage changed during the download.", error));
        } else if (isSignatureRejection && recording == FailedUpdateRecording.NEWLY_RECORDED) {
            rejectSafely(promise, CodePushConstants.SIGNATURE_REJECTED_ERROR_CODE, error.getMessage());
        } else {
            rejectSafely(promise, CodePushConstants.INVALID_UPDATE_ERROR_CODE, error.getMessage());
        }
    }

    private FailedUpdateRecording recordFailedUpdate(JSONObject failedPackage, long storageEpoch) {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            if (storageEpoch != CodePushProcessState.currentStorageEpoch()) {
                return FailedUpdateRecording.NOT_RECORDED;
            }
            return mSettingsManager.saveFailedUpdate(failedPackage) ? FailedUpdateRecording.NEWLY_RECORDED : FailedUpdateRecording.ALREADY_RECORDED;
        } catch (Throwable e) {
            CodePushUtils.log("Unable to record the failed update: " + e.getMessage());
            return FailedUpdateRecording.NOT_RECORDED;
        } finally {
            lock.unlock();
        }
    }

    private static void rejectTransiently(Promise promise, Throwable error) {
        try {
            promise.reject(error);
        } catch (Throwable e) {
            CodePushUtils.log("Unable to reject the download promise: " + e.getMessage());
        }
    }

    private static void resolveSafely(Promise promise, Object value) {
        try {
            promise.resolve(value);
        } catch (Throwable e) {
            CodePushUtils.log("Unable to resolve the download promise: " + e.getMessage());
        }
    }

    private static void rejectSafely(Promise promise, String code, String message) {
        try {
            promise.reject(code, message);
        } catch (Throwable e) {
            CodePushUtils.log("Unable to reject the download promise: " + e.getMessage());
        }
    }

    public void getConfiguration(Promise promise) {
        try {
            WritableMap configMap =  Arguments.createMap();
            configMap.putString("appVersion", mCodePush.getAppVersion());
            configMap.putString("clientUniqueId", mClientUniqueId);
            configMap.putString("deploymentKey", mCodePush.getDeploymentKey());
            configMap.putString("serverUrl", mCodePush.getServerUrl());

            // The binary hash may be null in debug builds
            if (mBinaryContentsHash != null) {
                configMap.putString(CodePushConstants.PACKAGE_HASH_KEY, mBinaryContentsHash);
            }

            promise.resolve(configMap);
        } catch(CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void getUpdateMetadata(final int updateState, final Promise promise) {
        AsyncTask<Void, Void, Void> asyncTask = new AsyncTask<Void, Void, Void>() {
            @Override
            protected Void doInBackground(Void... params) {
                try {
                    JSONObject currentPackage = mUpdateManager.getCurrentPackage();

                    if (currentPackage == null) {
                        promise.resolve(null);
                        return null;
                    }

                    Boolean currentUpdateIsPending = false;

                    if (currentPackage.has(CodePushConstants.PACKAGE_HASH_KEY)) {
                        String currentHash = currentPackage.optString(CodePushConstants.PACKAGE_HASH_KEY, null);
                        currentUpdateIsPending = mSettingsManager.isPendingUpdate(currentHash);
                    }

                    if (updateState == CodePushUpdateState.PENDING.getValue() && !currentUpdateIsPending) {
                        // The caller wanted a pending update
                        // but there isn't currently one.
                        promise.resolve(null);
                    } else if (updateState == CodePushUpdateState.RUNNING.getValue() && currentUpdateIsPending) {
                        // The caller wants the running update, but the current
                        // one is pending, so we need to grab the previous.
                        JSONObject previousPackage = mUpdateManager.getPreviousPackage();

                        if (previousPackage == null) {
                            promise.resolve(null);
                            return null;
                        }

                        promise.resolve(CodePushUtils.convertJsonObjectToWritable(previousPackage));
                    } else {
                        // The current package satisfies the request:
                        // 1) Caller wanted a pending, and there is a pending update
                        // 2) Caller wanted the running update, and there isn't a pending
                        // 3) Caller wants the latest update, regardless if it's pending or not
                        if (mCodePush.isRunningBinaryVersion()) {
                            // This only matters in Debug builds. Since we do not clear "outdated" updates,
                            // we need to indicate to the JS side that somehow we have a current update on
                            // disk that is not actually running.
                            CodePushUtils.setJSONValueForKey(currentPackage, "_isDebugOnly", true);
                        }

                        // Enable differentiating pending vs. non-pending updates
                        CodePushUtils.setJSONValueForKey(currentPackage, "isPending", currentUpdateIsPending);
                        promise.resolve(CodePushUtils.convertJsonObjectToWritable(currentPackage));
                    }
                } catch (CodePushMalformedDataException e) {
                    // We need to recover the app in case 'codepush.json' is corrupted
                    CodePushUtils.log(e.getMessage());
                    clearUpdates();
                    promise.resolve(null);
                } catch(CodePushUnknownException e) {
                    CodePushUtils.log(e);
                    promise.reject(e);
                }

                return null;
            }
        };

        asyncTask.executeOnExecutor(AsyncTask.THREAD_POOL_EXECUTOR);
    }

    public void getNewStatusReport(final Promise promise) {
        AsyncTask<Void, Void, Void> asyncTask = new AsyncTask<Void, Void, Void>() {
            @Override
            protected Void doInBackground(Void... params) {
                try {
                    if (mCodePush.needToReportRollback()) {
                        mCodePush.setNeedToReportRollback(false);
                        JSONObject rolledBackPackageJSON = mSettingsManager.getRollbackReport();
                        if (rolledBackPackageJSON != null) {
                            WritableMap rolledBackPackage = CodePushUtils.convertJsonObjectToWritable(rolledBackPackageJSON);
                            WritableMap failedStatusReport = mTelemetryManager.getRollbackReport(rolledBackPackage);
                            mSettingsManager.removeRollbackReport();
                            if (failedStatusReport != null) {
                                promise.resolve(failedStatusReport);
                                return null;
                            }
                        }
                    } else if (mCodePush.didUpdate()) {
                        JSONObject currentPackage = mUpdateManager.getCurrentPackage();
                        if (currentPackage != null) {
                            WritableMap newPackageStatusReport = mTelemetryManager.getUpdateReport(CodePushUtils.convertJsonObjectToWritable(currentPackage));
                            if (newPackageStatusReport != null) {
                                promise.resolve(newPackageStatusReport);
                                return null;
                            }
                        }
                    } else if (mCodePush.isRunningBinaryVersion()) {
                        WritableMap newAppVersionStatusReport = mTelemetryManager.getBinaryUpdateReport(mCodePush.getAppVersion());
                        if (newAppVersionStatusReport != null) {
                            promise.resolve(newAppVersionStatusReport);
                            return null;
                        }
                    } else {
                        WritableMap retryStatusReport = mTelemetryManager.getRetryStatusReport();
                        if (retryStatusReport != null) {
                            promise.resolve(retryStatusReport);
                            return null;
                        }
                    }

                    promise.resolve("");
                } catch(CodePushUnknownException e) {
                    CodePushUtils.log(e);
                    promise.reject(e);
                }
                return null;
            }
        };

        asyncTask.executeOnExecutor(AsyncTask.THREAD_POOL_EXECUTOR);
    }

    public void installUpdate(final ReadableMap updatePackage, final int installMode, final int minimumBackgroundDuration, final Promise promise) {
        AsyncTask<Void, Void, Void> asyncTask = new AsyncTask<Void, Void, Void>() {
            @Override
            protected Void doInBackground(Void... params) {
                try {
                    if (CodePushProcessState.isUpdateStorageUnavailable()) {
                        throw new CodePushUnknownException("Stored updates could not be cleared at launch, so installs are disabled until the next launch.");
                    }

                    String pendingHash = CodePushUtils.tryGetString(updatePackage, CodePushConstants.PACKAGE_HASH_KEY);
                    if (!CodePushUpdateUtils.isValidPackageHash(pendingHash)) {
                        throw new CodePushUnknownException("Update package to be installed has no valid hash.");
                    }

                    ReentrantLock lock = CodePushProcessState.LOCK;
                    lock.lock();
                    try {
                        JSONObject replacedPendingUpdate = mSettingsManager.getPendingUpdate();
                        boolean hasUnloadedPendingUpdate = mSettingsManager.isPendingUpdate(null);
                        String replacedPendingHash = null;
                        if (hasUnloadedPendingUpdate) {
                            String unloadedPendingHash = replacedPendingUpdate.optString(CodePushConstants.PENDING_UPDATE_HASH_KEY);
                            if (unloadedPendingHash.equals(mUpdateManager.getCurrentPackageHash())) {
                                replacedPendingHash = unloadedPendingHash;
                            }
                        }
                        if (!mSettingsManager.savePendingUpdate(pendingHash, false, replacedPendingHash)) {
                            mSettingsManager.restorePendingUpdate(replacedPendingUpdate);
                            throw new CodePushUnknownException("Unable to save the pending update record.");
                        }
                        Set<String> releasedPackageHashes;
                        try {
                            releasedPackageHashes = mUpdateManager.installPackage(pendingHash, hasUnloadedPendingUpdate);
                        } catch (RuntimeException e) {
                            mSettingsManager.restorePendingUpdate(replacedPendingUpdate);
                            throw e;
                        }
                        mUpdateManager.removePackageFolders(releasedPackageHashes);
                    } finally {
                        lock.unlock();
                    }

                    if (installMode == CodePushInstallMode.ON_NEXT_RESUME.getValue() ||
                        installMode == CodePushInstallMode.IMMEDIATE.getValue() ||
                        installMode == CodePushInstallMode.ON_NEXT_SUSPEND.getValue()) {

                        CodePushNativeModuleImpl.this.mMinimumBackgroundDuration = minimumBackgroundDuration;

                        if (mLifecycleEventListener == null) {
                            mLifecycleEventListener = new LifecycleEventListener() {
                                private Date lastPausedDate = null;
                                private Handler appSuspendHandler = new Handler(Looper.getMainLooper());
                                private Runnable loadBundleRunnable = new Runnable() {
                                    @Override
                                    public void run() {
                                        CodePushUtils.log("Loading bundle on suspend");
                                        restartAppInternal(false);
                                    }
                                };

                                @Override
                                public void onHostResume() {
                                    appSuspendHandler.removeCallbacks(loadBundleRunnable);
                                    if (lastPausedDate != null) {
                                        long durationInBackground = (new Date().getTime() - lastPausedDate.getTime()) / 1000;
                                        if (installMode == CodePushInstallMode.IMMEDIATE.getValue()
                                                || durationInBackground >= CodePushNativeModuleImpl.this.mMinimumBackgroundDuration) {
                                            CodePushUtils.log("Loading bundle on resume");
                                            restartAppInternal(false);
                                        }
                                    }
                                }

                                @Override
                                public void onHostPause() {
                                    lastPausedDate = new Date();

                                    if (installMode == CodePushInstallMode.ON_NEXT_SUSPEND.getValue() && mSettingsManager.isPendingUpdate(null)) {
                                        appSuspendHandler.postDelayed(loadBundleRunnable, (long) (minimumBackgroundDuration * 1000));
                                    }
                                }

                                @Override
                                public void onHostDestroy() {
                                }
                            };

                            mReactApplicationContext.addLifecycleEventListener(mLifecycleEventListener);
                        }
                    }

                    promise.resolve("");
                } catch(CodePushUnknownException e) {
                    CodePushUtils.log(e);
                    promise.reject(e);
                }

                return null;
            }
        };

        asyncTask.executeOnExecutor(AsyncTask.THREAD_POOL_EXECUTOR);
    }

    public void isFailedUpdate(String packageHash, Promise promise) {
        try {
            promise.resolve(mSettingsManager.isFailedHash(packageHash));
        } catch (CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void getLatestRollbackInfo(Promise promise) {
        try {
            JSONObject latestRollbackInfo = mSettingsManager.getLatestRollbackInfo();
            if (latestRollbackInfo != null) {
                promise.resolve(CodePushUtils.convertJsonObjectToWritable(latestRollbackInfo));
            } else {
                promise.resolve(null);
            }
        } catch (CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void setLatestRollbackInfo(String packageHash, Promise promise) {
        try {
            mSettingsManager.setLatestRollbackInfo(packageHash);
            promise.resolve(null);
        } catch (CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void isFirstRun(String packageHash, Promise promise) {
        try {
            boolean isFirstRun = mCodePush.didUpdate()
                    && packageHash != null
                    && packageHash.length() > 0
                    && packageHash.equals(mUpdateManager.getCurrentPackageHash());
            promise.resolve(isFirstRun);
        } catch(CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void notifyApplicationReady(Promise promise) {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            if (!CodePushProcessState.isUpdateStorageUnavailable()) {
                mSettingsManager.removePendingUpdate();
            }
        } finally {
            lock.unlock();
        }

        try {
            promise.resolve("");
        } catch(CodePushUnknownException e) {
            CodePushUtils.log(e);
            promise.reject(e);
        }
    }

    public void recordStatusReported(ReadableMap statusReport) {
        try {
            mTelemetryManager.recordStatusReported(statusReport);
        } catch(CodePushUnknownException e) {
            CodePushUtils.log(e);
        }
    }

    public void saveStatusReportForRetry(ReadableMap statusReport) {
        try {
            mTelemetryManager.saveStatusReportForRetry(statusReport);
        } catch(CodePushUnknownException e) {
            CodePushUtils.log(e);
        }
    }

    // Replaces the current bundle with the one downloaded from removeBundleUrl.
    // It is only to be used during tests. No-ops if the test configuration flag is not set.
    public void downloadAndReplaceCurrentBundle(String remoteBundleUrl) {
        try {
            if (mCodePush.isUsingTestConfiguration()) {
                try {
                    mUpdateManager.downloadAndReplaceCurrentBundle(remoteBundleUrl, mCodePush.getAssetsBundleFileName());
                } catch (IOException e) {
                    throw new CodePushUnknownException("Unable to replace current bundle", e);
                }
            }
        } catch(CodePushUnknownException | CodePushMalformedDataException e) {
            CodePushUtils.log(e);
        }
    }

    /**
     * This method clears CodePush's downloaded updates.
     * It is needed to switch to a different deployment if the current deployment is more recent.
     * Note: we don’t recommend to use this method in scenarios other than that (CodePush will call
     * this method automatically when needed in other cases) as it could lead to unpredictable
     * behavior.
     */
    public void clearUpdates() {
        CodePushUtils.log("Clearing updates.");
        mCodePush.clearUpdates();
    }

    public void addListener(String eventName) {
        // Set up any upstream listeners or background tasks as necessary
    }

    public void removeListeners(int count) {
        // Remove upstream listeners, stop unnecessary background tasks
    }

    public ReactHostDelegate getReactHostDelegate(ReactHostImpl reactHostImpl) {
        // The field holding the delegate is named differently across React Native
        // versions: RN 0.76+ declares it as "mReactHostDelegate", while earlier
        // New Architecture builds used "reactHostDelegate". Probe both so restartApp()
        // can swap the JS bundle instead of silently reloading the stale one.
        String[] candidateFieldNames = { "mReactHostDelegate", "reactHostDelegate" };
        for (String fieldName : candidateFieldNames) {
            try {
                Field field = reactHostImpl.getClass().getDeclaredField(fieldName);
                field.setAccessible(true);

                // Get the value of the field for the provided instance
                return (ReactHostDelegate) field.get(reactHostImpl);
            } catch (NoSuchFieldException e) {
                // Field name not present on this RN version - try the next candidate.
            } catch (IllegalAccessException e) {
                e.printStackTrace();
                return null;
            }
        }
        CodePushUtils.log("Unable to resolve the ReactHostDelegate field on ReactHostImpl - restartApp may not apply updates on this React Native version");
        return null;
    }
}
