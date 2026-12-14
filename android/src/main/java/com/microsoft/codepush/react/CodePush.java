package com.microsoft.codepush.react;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Resources;

import com.facebook.react.BaseReactPackage;
import com.facebook.react.ReactPackage;
import com.facebook.react.ReactHost;
import com.facebook.react.ReactInstanceManager;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.module.model.ReactModuleInfo;
import com.facebook.react.module.model.ReactModuleInfoProvider;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.locks.ReentrantLock;

public class CodePush extends BaseReactPackage implements ReactPackage {
    private static final Object LOCK = new Object();
    private static volatile CodePush mCurrentInstance;
    public static CodePush getInstance(String deploymentKey, Context context, boolean isDebugMode) {
        if (mCurrentInstance == null) {
            synchronized (LOCK) {
                if (mCurrentInstance == null) {
                    mCurrentInstance = new CodePush(deploymentKey, context, isDebugMode);
                }
            }
        }
        return mCurrentInstance;
    }

    private static boolean sIsRunningBinaryVersion = false;
    private static boolean sNeedToReportRollback = false;
    private static volatile boolean sDidUpdate = false;
    private static boolean sTestConfigurationFlag = false;
    private static String sAppVersion = null;

    private String mAssetsBundleFileName;

    private CodePushUpdateManager mUpdateManager;
    private CodePushTelemetryManager mTelemetryManager;
    private SettingsManager mSettingsManager;

    private String mDeploymentKey;
    private static String mServerUrl = "https://api.aetherpush.com/";

    private Context mContext;
    private boolean mIsDebugMode = false;

    private static String mPublicKey;

    private static CodePushKeyConfiguration sKeyConfiguration = CodePushKeyConfiguration.disabled();

    private static ReactInstanceHolder mReactInstanceHolder;

    private static ReactHostHolder mReactHostHolder;

    public CodePush(String deploymentKey, Context context) {
        this(deploymentKey, context, false);
    }

    public static String getServiceUrl() {
        return mServerUrl;
    }

    public CodePush() {
    }

    public CodePush(Context context) {
        ensureInitialized(context);
    }

    private CodePush(String deploymentKey, Context context, boolean isDebugMode) {
        initialize(deploymentKey, context, isDebugMode);
    }

    private void initialize(String deploymentKey, Context context, boolean isDebugMode) {
        mContext = context.getApplicationContext();

        mUpdateManager = new CodePushUpdateManager(context.getFilesDir().getAbsolutePath());
        mTelemetryManager = new CodePushTelemetryManager(mContext);
        mDeploymentKey = deploymentKey;
        mIsDebugMode = isDebugMode;
        mSettingsManager = new SettingsManager(mContext);

        ensureBinaryIdentityChecked();

        if (sAppVersion == null) {
            try {
                PackageInfo pInfo = mContext.getPackageManager().getPackageInfo(mContext.getPackageName(), 0);
                sAppVersion = pInfo.versionName;
            } catch (PackageManager.NameNotFoundException e) {
                throw new CodePushUnknownException("Unable to get package info for " + mContext.getPackageName(), e);
            }
        }

        mCurrentInstance = this;

        String publicKeyFromStrings = getCustomPropertyFromStringsIfExist("PublicKey");
        if (publicKeyFromStrings != null) mPublicKey = publicKeyFromStrings;
        sKeyConfiguration = CodePushKeyConfiguration.load(mContext, mPublicKey, publicKeyFromStrings != null);

        String serverUrlFromStrings = getCustomPropertyFromStringsIfExist("ServerUrl");
        if (serverUrlFromStrings != null) mServerUrl = serverUrlFromStrings;

        clearDebugCacheIfNeeded(false);
        runRestartCheckOncePerProcess();
    }

    private void runRestartCheckOncePerProcess() {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            if (CodePushProcessState.claimRestartCheck()) {
                initializeUpdateAfterRestart();
            }
        } finally {
            lock.unlock();
        }
    }

    private synchronized void ensureInitialized(Context context) {
        if (mUpdateManager != null) {
            return;
        }
        mContext = context.getApplicationContext();
        String deploymentKey = getCustomPropertyFromStringsIfExist("DeploymentKey");
        boolean isDebugMode = (mContext.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        initialize(deploymentKey, mContext, isDebugMode);
    }

    private CodePush(String deploymentKey, Context context, boolean isDebugMode, String serverUrl) {
        this(deploymentKey, context, isDebugMode);
        mServerUrl = serverUrl;
    }

    private CodePush(String deploymentKey, Context context, boolean isDebugMode, int publicKeyResourceDescriptor) {
        this(deploymentKey, context, isDebugMode);

        mPublicKey = getPublicKeyByResourceDescriptor(publicKeyResourceDescriptor);
        sKeyConfiguration = CodePushKeyConfiguration.load(mContext, mPublicKey, false);
    }

    private CodePush(String deploymentKey, Context context, boolean isDebugMode, String serverUrl, Integer publicKeyResourceDescriptor) {
        this(deploymentKey, context, isDebugMode);

        if (publicKeyResourceDescriptor != null) {
            mPublicKey = getPublicKeyByResourceDescriptor(publicKeyResourceDescriptor);
            sKeyConfiguration = CodePushKeyConfiguration.load(mContext, mPublicKey, false);
        }

        mServerUrl = serverUrl;
    }

    private String getPublicKeyByResourceDescriptor(int publicKeyResourceDescriptor){
        String publicKey;
        try {
            publicKey = mContext.getString(publicKeyResourceDescriptor);
        } catch (Resources.NotFoundException e) {
            throw new CodePushInvalidPublicKeyException(
                    "Unable to get public key, related resource descriptor " +
                            publicKeyResourceDescriptor +
                            " can not be found", e
            );
        }

        if (publicKey.isEmpty()) {
            throw new CodePushInvalidPublicKeyException("Specified public key is empty");
        }
        return publicKey;
    }

    private String getCustomPropertyFromStringsIfExist(String propertyName) {
        String property = getPropertyFromStrings("CodePush" + propertyName, propertyName);

        if (property == null) {
            property = getPropertyFromStrings("Aether" + propertyName, propertyName);
        }

        return property;
    }

    private String getPropertyFromStrings(String resourceName, String propertyName) {
        String property;

        String packageName = mContext.getPackageName();
        int resId = mContext.getResources().getIdentifier(resourceName, "string", packageName);

        if (resId != 0) {
            property = mContext.getString(resId);

            if (!property.isEmpty()) {
                return property;
            } else {
                CodePushUtils.log("Specified " + propertyName + " is empty");
            }
        }

        return null;
    }

    public void clearDebugCacheIfNeeded(boolean isLiveReloadEnabled) {
        if (mIsDebugMode && mSettingsManager.isPendingUpdate(null) && !isLiveReloadEnabled) {
            File cachedDevBundle = new File(mContext.getFilesDir(), "ReactNativeDevBundle.js");
            if (cachedDevBundle.exists()) {
                cachedDevBundle.delete();
            }
        }
    }

    public boolean didUpdate() {
        return sDidUpdate;
    }

    void setDidUpdate(boolean didUpdate) {
        sDidUpdate = didUpdate;
    }

    public String getAppVersion() {
        return sAppVersion;
    }

    public String getAssetsBundleFileName() {
        return mAssetsBundleFileName;
    }

    public String getPublicKey() {
        return mPublicKey;
    }

    CodePushKeyConfiguration getKeyConfiguration() {
        return sKeyConfiguration;
    }

    long getBinaryResourcesModifiedTime() {
        try {
            String packageName = this.mContext.getPackageName();
            int codePushApkBuildTimeId = this.mContext.getResources().getIdentifier(CodePushConstants.CODE_PUSH_APK_BUILD_TIME_KEY, "string", packageName);
            String codePushApkBuildTime = this.mContext.getResources().getString(codePushApkBuildTimeId).replaceAll("\"","");
            return Long.parseLong(codePushApkBuildTime);
        } catch (Exception e) {
            throw new CodePushUnknownException("Error in getting binary resources modified time", e);
        }
    }

    public String getPackageFolder() {
        JSONObject codePushLocalPackage = mUpdateManager.getCurrentPackage();
        if (codePushLocalPackage == null) {
            return null;
        }
        return mUpdateManager.getPackageFolderPath(codePushLocalPackage.optString("packageHash"));
    }

    @Deprecated
    public static String getBundleUrl() {
        return getJSBundleFile();
    }

    @Deprecated
    public static String getBundleUrl(String assetsBundleFileName) {
        return getJSBundleFile(assetsBundleFileName);
    }

    public Context getContext() {
        return mContext;
    }

    public String getDeploymentKey() {
        return mDeploymentKey;
    }

    public static String getJSBundleFile() {
        return CodePush.getJSBundleFile(CodePushConstants.DEFAULT_JS_BUNDLE_NAME);
    }

    public static String getJSBundleFile(String assetsBundleFileName) {
        if (mCurrentInstance == null) {
            throw new CodePushNotInitializedException("A CodePush instance has not been created yet. Have you added it to your app's list of ReactPackages?");
        }

        return mCurrentInstance.getJSBundleFileInternal(assetsBundleFileName);
    }

    public String getJSBundleFileInternal(String assetsBundleFileName) {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            CodePushResolvedBundle bundle = resolveBundle(assetsBundleFileName);
            recordLoadedBundle(bundle);
            return bundle.path;
        } finally {
            lock.unlock();
        }
    }

    void recordLoadedBundle(CodePushResolvedBundle bundle) {
        CodePushUtils.logBundleUrl(bundle.path);
        sIsRunningBinaryVersion = bundle.isBinary();
        CodePushProcessState.setLoadedPackageHash(bundle.packageHash);
    }

    CodePushResolvedBundle resolveBundle(String assetsBundleFileName) {
        ensureBinaryIdentityChecked();
        this.mAssetsBundleFileName = assetsBundleFileName;
        CodePushResolvedBundle binaryBundle = CodePushResolvedBundle.binary(CodePushConstants.ASSETS_BUNDLE_PREFIX + assetsBundleFileName);

        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            if (CodePushProcessState.isUpdateStorageUnavailable()) {
                return binaryBundle;
            }

            String currentPackageHash = null;
            JSONObject packageMetadata = null;
            String packageFilePath = null;
            try {
                currentPackageHash = mUpdateManager.getCurrentPackageHash();
                if (currentPackageHash != null) {
                    packageMetadata = mUpdateManager.getPackage(currentPackageHash);
                    packageFilePath = mUpdateManager.getPackageBundlePath(currentPackageHash, packageMetadata, this.mAssetsBundleFileName);
                }
            } catch (CodePushMalformedDataException e) {
                CodePushUtils.log(e.getMessage());
                clearUpdates();
                return binaryBundle;
            }

            if (packageFilePath == null) {
                return binaryBundle;
            }

            if (isPackageBundleLatest(packageMetadata)) {
                return CodePushResolvedBundle.update(packageFilePath, currentPackageHash);
            }

            sDidUpdate = false;
            if (!this.mIsDebugMode || hasBinaryVersionChanged(packageMetadata)) {
                this.clearUpdates();
            }
            return binaryBundle;
        } finally {
            lock.unlock();
        }
    }

    private void ensureBinaryIdentityChecked() {
        if (!CodePushProcessState.claimBinaryIdentityCheck()) {
            return;
        }

        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            String currentIdentity = CodePushBinaryIdentity.read(mContext);
            String storedIdentity = mSettingsManager.getBinaryIdentity();
            if (currentIdentity != null && currentIdentity.equals(storedIdentity)) {
                return;
            }

            if (currentIdentity != null && storedIdentity != null && mIsDebugMode
                    && CodePushBinaryIdentity.haveSameAppVersion(currentIdentity, storedIdentity)) {
                mSettingsManager.saveBinaryIdentity(currentIdentity);
                return;
            }

            CodePushUtils.log("The binary changed or was installed for the first time, clearing stored updates.");
            CodePushProcessState.advanceStorageEpoch();
            boolean codePushRootDeleted = mUpdateManager.deleteCodePushRoot();
            mSettingsManager.removeUpdateRecords();
            if (!codePushRootDeleted) {
                CodePushUtils.log("Unable to clear the stored updates; running the binary bundle until the next launch.");
                CodePushProcessState.markUpdateStorageUnavailable();
                return;
            }

            if (currentIdentity != null) {
                mSettingsManager.saveBinaryIdentity(currentIdentity);
            }
        } finally {
            lock.unlock();
            mUpdateManager.scheduleStagingSweep();
        }
    }

    public String getServerUrl() {
        return mServerUrl;
    }

    void initializeUpdateAfterRestart() {
        sDidUpdate = false;

        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            JSONObject pendingUpdate = mSettingsManager.getPendingUpdate();
            if (pendingUpdate == null) {
                return;
            }

            String pendingHash = pendingUpdate.optString(CodePushConstants.PENDING_UPDATE_HASH_KEY);
            String currentHash;
            JSONObject packageMetadata;
            try {
                currentHash = this.mUpdateManager.getCurrentPackageHash();
                packageMetadata = this.mUpdateManager.getCurrentPackage();
            } catch (CodePushMalformedDataException e) {
                CodePushUtils.log(e);
                clearUpdates();
                return;
            }

            if (!pendingHash.equals(currentHash)) {
                String replacedPendingHash = mSettingsManager.getReplacedPendingHash(pendingUpdate);
                if (replacedPendingHash == null || !replacedPendingHash.equals(currentHash)) {
                    CodePushUtils.log("Removing a pending update record that does not name the current package.");
                    mSettingsManager.removePendingUpdate();
                    return;
                }

                CodePushUtils.log("Restoring the pending update record of the current package, which an interrupted install replaced.");
                mSettingsManager.savePendingUpdate(currentHash, false);
                pendingHash = currentHash;
                pendingUpdate = mSettingsManager.getPendingUpdate();
                if (pendingUpdate == null) {
                    return;
                }
            }

            if (packageMetadata == null) {
                if (!pendingUpdate.optBoolean(CodePushConstants.PENDING_UPDATE_IS_LOADING_KEY)) {
                    CodePushUtils.log("Removing the pending update record of a package that cannot be read.");
                    mSettingsManager.removePendingUpdate();
                }
                return;
            }

            if (!isPackageBundleLatest(packageMetadata) && hasBinaryVersionChanged(packageMetadata)) {
                CodePushUtils.log("Skipping initializeUpdateAfterRestart(), binary version is newer");
                return;
            }

            if (pendingUpdate.optBoolean(CodePushConstants.PENDING_UPDATE_IS_LOADING_KEY)) {
                CodePushUtils.log("Update did not finish loading the last time, rolling back to a previous version.");
                sNeedToReportRollback = rollbackPackage();
            } else {
                sDidUpdate = true;
                mSettingsManager.savePendingUpdate(pendingHash, true);
            }
        } finally {
            lock.unlock();
        }
    }

    void invalidateCurrentInstance() {
        mCurrentInstance = null;
    }

    boolean isDebugMode() {
        return mIsDebugMode;
    }

    boolean isRunningBinaryVersion() {
        return sIsRunningBinaryVersion;
    }

    private boolean isPackageBundleLatest(JSONObject packageMetadata) {
        try {
            Long binaryModifiedDateDuringPackageInstall = null;
            String binaryModifiedDateDuringPackageInstallString = packageMetadata.optString(CodePushConstants.BINARY_MODIFIED_TIME_KEY, null);
            if (binaryModifiedDateDuringPackageInstallString != null) {
                binaryModifiedDateDuringPackageInstall = Long.parseLong(binaryModifiedDateDuringPackageInstallString);
            }
            String packageAppVersion = packageMetadata.optString("appVersion", null);
            long binaryResourcesModifiedTime = this.getBinaryResourcesModifiedTime();
            return binaryModifiedDateDuringPackageInstall != null &&
                    binaryModifiedDateDuringPackageInstall == binaryResourcesModifiedTime &&
                    (isUsingTestConfiguration() || sAppVersion.equals(packageAppVersion));
        } catch (NumberFormatException e) {
            CodePushUtils.log("Unable to read the binary modified date from package metadata, treating the package as outdated.");
            return false;
        }
    }

    private boolean hasBinaryVersionChanged(JSONObject packageMetadata) {
        String packageAppVersion = packageMetadata.optString("appVersion", null);
        return !sAppVersion.equals(packageAppVersion);
    }

    boolean needToReportRollback() {
        return sNeedToReportRollback;
    }

    public static void overrideAppVersion(String appVersionOverride) {
        sAppVersion = appVersionOverride;
    }

    private boolean rollbackPackage() {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            String currentHash = mUpdateManager.getCurrentPackageHash();
            String previousHash = mUpdateManager.getPreviousPackageHash();
            if (currentHash == null || currentHash.equals(previousHash)) {
                if (writeRollbackStatus(currentHash)) {
                    mSettingsManager.removePendingUpdate();
                }
                return false;
            }

            JSONObject failedPackage = mUpdateManager.getPackageIfReadable(currentHash);
            if (failedPackage == null) {
                failedPackage = new JSONObject();
                CodePushUtils.setJSONValueForKey(failedPackage, CodePushConstants.PACKAGE_HASH_KEY, currentHash);
            }

            if (!writeRollbackStatus(previousHash)) {
                return false;
            }
            mSettingsManager.saveFailedUpdate(failedPackage);
            mSettingsManager.saveRollbackReport(failedPackage);
            mSettingsManager.removePendingUpdate();
            mUpdateManager.removePackageFolders(Collections.singletonList(currentHash));
            return true;
        } finally {
            lock.unlock();
        }
    }

    private boolean writeRollbackStatus(String runningPackageHash) {
        try {
            mUpdateManager.writePackageHashes(runningPackageHash, null);
            return true;
        } catch (RuntimeException e) {
            CodePushUtils.log("Unable to write the rollback to the status file; running the binary bundle until the next launch. " + e.getMessage());
            CodePushProcessState.markUpdateStorageUnavailable();
            return false;
        }
    }

    public void setNeedToReportRollback(boolean needToReportRollback) {
        CodePush.sNeedToReportRollback = needToReportRollback;
    }

    public static boolean isUsingTestConfiguration() {
        return sTestConfigurationFlag;
    }

    public void setDeploymentKey(String deploymentKey) {
        mDeploymentKey = deploymentKey;
    }

    public static void setUsingTestConfiguration(boolean shouldUseTestConfiguration) {
        sTestConfigurationFlag = shouldUseTestConfiguration;
    }

    public void clearUpdates() {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            CodePushProcessState.advanceStorageEpoch();
            mUpdateManager.clearUpdates();
            mSettingsManager.removePendingUpdate();
            mSettingsManager.removeFailedUpdates();
            mSettingsManager.removeRollbackReport();
            mSettingsManager.removeBinaryIdentity();
            if (!CodePushProcessState.isUpdateStorageUnavailable()) {
                String currentIdentity = CodePushBinaryIdentity.read(mContext);
                if (currentIdentity != null) {
                    mSettingsManager.saveBinaryIdentity(currentIdentity);
                }
            }
        } finally {
            lock.unlock();
        }
    }

    public static void setReactInstanceHolder(ReactInstanceHolder reactInstanceHolder) {
        mReactInstanceHolder = reactInstanceHolder;
    }

    public static void setReactHost(ReactHostHolder reactHostHolder) {
        mReactHostHolder = reactHostHolder;
    }

    static ReactInstanceManager getReactInstanceManager() {
        if (mReactInstanceHolder == null) {
            return null;
        }
        return mReactInstanceHolder.getReactInstanceManager();
    }

    static ReactHost getReactHost() {
        if (mReactHostHolder == null) {
            return null;
        }

        return mReactHostHolder.getReactHost();
    }

    @Override
    public NativeModule getModule(String name, ReactApplicationContext reactApplicationContext) {
        switch (name) {
            case "CodePush":
                ensureInitialized(reactApplicationContext);
                return new CodePushNativeModule(reactApplicationContext, this, mUpdateManager, mTelemetryManager, mSettingsManager);
            case "CodePushDialog":
                return new CodePushDialog(reactApplicationContext);
            default:
                return null;
        }
    }

    @Override
    public ReactModuleInfoProvider getReactModuleInfoProvider() {
        return () -> {
            Map<String, ReactModuleInfo> moduleInfos = new HashMap<>();
            moduleInfos.put("CodePush", new ReactModuleInfo(
                "CodePush",
                CodePushNativeModule.class.getName(),
                false,
                false,
                false,
                true
            ));
            moduleInfos.put("CodePushDialog", new ReactModuleInfo(
                "CodePushDialog",
                CodePushDialog.class.getName(),
                false,
                false,
                false,
                false
            ));
            return moduleInfos;
        };
    }
}
