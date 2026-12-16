package com.microsoft.codepush.react;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.locks.ReentrantLock;

public class SettingsManager {

    private SharedPreferences mSettings;

    public SettingsManager(Context applicationContext) {
        mSettings = applicationContext.getSharedPreferences(CodePushConstants.CODE_PUSH_PREFERENCES, 0);
    }

    public JSONArray getFailedUpdates() {
        String failedUpdatesString = CodePushUtils.getPreferenceString(mSettings, CodePushConstants.FAILED_UPDATES_KEY);
        if (failedUpdatesString == null) {
            return new JSONArray();
        }

        try {
            return new JSONArray(failedUpdatesString);
        } catch (JSONException e) {
            JSONArray emptyArray = new JSONArray();
            mSettings.edit().putString(CodePushConstants.FAILED_UPDATES_KEY, emptyArray.toString()).commit();
            return emptyArray;
        }
    }

    public JSONObject getPendingUpdate() {
        String pendingUpdateString = CodePushUtils.getPreferenceString(mSettings, CodePushConstants.PENDING_UPDATE_KEY);
        if (pendingUpdateString == null) {
            return null;
        }

        JSONObject pendingUpdate;
        try {
            pendingUpdate = new JSONObject(pendingUpdateString);
        } catch (JSONException e) {
            CodePushUtils.log("Unable to parse pending update metadata " + pendingUpdateString +
                    " stored in SharedPreferences");
            return null;
        }

        Object pendingHash = pendingUpdate.opt(CodePushConstants.PENDING_UPDATE_HASH_KEY);
        Object isLoading = pendingUpdate.opt(CodePushConstants.PENDING_UPDATE_IS_LOADING_KEY);
        if (!(pendingHash instanceof String) || !CodePushUpdateUtils.isValidPackageHash((String) pendingHash) || !(isLoading instanceof Boolean)) {
            return null;
        }
        return pendingUpdate;
    }

    public boolean isFailedHash(String packageHash) {
        if (!CodePushUpdateUtils.isValidPackageHash(packageHash)) {
            return false;
        }

        JSONArray failedUpdates = getFailedUpdates();
        for (int i = 0; i < failedUpdates.length(); i++) {
            JSONObject failedPackage = failedUpdates.optJSONObject(i);
            if (failedPackage != null && packageHash.equals(failedPackage.opt(CodePushConstants.PACKAGE_HASH_KEY))) {
                return true;
            }
        }

        return false;
    }

    public boolean isPendingUpdate(String packageHash) {
        if (CodePushProcessState.isUpdateStorageUnavailable()) {
            return false;
        }
        JSONObject pendingUpdate = getPendingUpdate();
        return pendingUpdate != null &&
                !pendingUpdate.optBoolean(CodePushConstants.PENDING_UPDATE_IS_LOADING_KEY) &&
                (packageHash == null || packageHash.equals(pendingUpdate.optString(CodePushConstants.PENDING_UPDATE_HASH_KEY)));
    }

    public boolean isPendingUpdateShownToJavaScript(String packageHash) {
        if (!isPendingUpdate(packageHash)) {
            return false;
        }
        JSONObject pendingUpdate = getPendingUpdate();
        return pendingUpdate != null && !pendingUpdate.optBoolean(CodePushConstants.PENDING_UPDATE_CONFIRMED_BEFORE_LOADING_KEY);
    }

    public void keepPendingUpdateConfirmedBeforeLoading(JSONObject pendingUpdate) {
        try {
            JSONObject keptUpdate = new JSONObject(pendingUpdate.toString());
            keptUpdate.put(CodePushConstants.PENDING_UPDATE_CONFIRMED_BEFORE_LOADING_KEY, true);
            mSettings.edit().putString(CodePushConstants.PENDING_UPDATE_KEY, keptUpdate.toString()).commit();
        } catch (JSONException e) {
            throw new CodePushUnknownException("Unable to keep the pending update.", e);
        }
    }

    public void removeFailedUpdates() {
        mSettings.edit().remove(CodePushConstants.FAILED_UPDATES_KEY).commit();
    }

    public void removePendingUpdate() {
        mSettings.edit().remove(CodePushConstants.PENDING_UPDATE_KEY).commit();
    }

    public boolean saveFailedUpdate(JSONObject failedPackage) {
        JSONObject failedUpdateRecord = createUpdateRecord(failedPackage);
        if (failedUpdateRecord == null) {
            return false;
        }

        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            if (isFailedHash(failedUpdateRecord.optString(CodePushConstants.PACKAGE_HASH_KEY))) {
                return false;
            }

            JSONArray storedFailedUpdates = getFailedUpdates();
            JSONArray failedUpdates = new JSONArray();
            int firstKeptIndex = Math.max(0, storedFailedUpdates.length() + 1 - CodePushConstants.MAX_FAILED_UPDATES);
            for (int i = firstKeptIndex; i < storedFailedUpdates.length(); i++) {
                failedUpdates.put(storedFailedUpdates.opt(i));
            }
            failedUpdates.put(failedUpdateRecord);
            mSettings.edit().putString(CodePushConstants.FAILED_UPDATES_KEY, failedUpdates.toString()).commit();
            return true;
        } finally {
            lock.unlock();
        }
    }

    public void saveRollbackReport(JSONObject rolledBackPackage) {
        JSONObject rollbackReport = createUpdateRecord(rolledBackPackage);
        if (rollbackReport == null) {
            return;
        }
        mSettings.edit().putString(CodePushConstants.ROLLBACK_REPORT_KEY, rollbackReport.toString()).commit();
    }

    public JSONObject getRollbackReport() {
        String rollbackReportString = CodePushUtils.getPreferenceString(mSettings, CodePushConstants.ROLLBACK_REPORT_KEY);
        if (rollbackReportString == null) {
            return null;
        }

        try {
            JSONObject rollbackReport = new JSONObject(rollbackReportString);
            Object packageHash = rollbackReport.opt(CodePushConstants.PACKAGE_HASH_KEY);
            if (!(packageHash instanceof String) || !CodePushUpdateUtils.isValidPackageHash((String) packageHash)) {
                return null;
            }
            return rollbackReport;
        } catch (JSONException e) {
            CodePushUtils.log("Unable to parse the rollback report stored in SharedPreferences");
            return null;
        }
    }

    public void removeRollbackReport() {
        mSettings.edit().remove(CodePushConstants.ROLLBACK_REPORT_KEY).commit();
    }

    public String getBinaryIdentity() {
        return CodePushUtils.getPreferenceString(mSettings, CodePushConstants.BINARY_IDENTITY_KEY);
    }

    public void saveBinaryIdentity(String binaryIdentity) {
        mSettings.edit().putString(CodePushConstants.BINARY_IDENTITY_KEY, binaryIdentity).commit();
    }

    public void removeBinaryIdentity() {
        mSettings.edit().remove(CodePushConstants.BINARY_IDENTITY_KEY).commit();
    }

    public void removeUpdateRecords() {
        mSettings.edit()
                .remove(CodePushConstants.PENDING_UPDATE_KEY)
                .remove(CodePushConstants.FAILED_UPDATES_KEY)
                .remove(CodePushConstants.ROLLBACK_REPORT_KEY)
                .remove(CodePushConstants.LATEST_ROLLBACK_INFO_KEY)
                .remove(CodePushConstants.RETRY_DEPLOYMENT_REPORT_KEY)
                .commit();
    }

    public JSONObject getLatestRollbackInfo() {
        String latestRollbackInfoString = CodePushUtils.getPreferenceString(mSettings, CodePushConstants.LATEST_ROLLBACK_INFO_KEY);
        if (latestRollbackInfoString == null) {
            return null;
        }

        try {
            return new JSONObject(latestRollbackInfoString);
        } catch (JSONException e) {
            CodePushUtils.log("Unable to parse latest rollback metadata " + latestRollbackInfoString +
                    " stored in SharedPreferences");
            return null;
        }
    }

    public void setLatestRollbackInfo(String packageHash) {
        JSONObject latestRollbackInfo = getLatestRollbackInfo();
        int count = 0;

        if (latestRollbackInfo != null) {
            try {
                String latestRollbackPackageHash = latestRollbackInfo.getString(CodePushConstants.LATEST_ROLLBACK_PACKAGE_HASH_KEY);
                if (latestRollbackPackageHash.equals(packageHash)) {
                    count = latestRollbackInfo.getInt(CodePushConstants.LATEST_ROLLBACK_COUNT_KEY);
                }
            } catch (JSONException e) {
                CodePushUtils.log("Unable to parse latest rollback info.");
            }
        } else {
            latestRollbackInfo = new JSONObject();
        }

        try {
            latestRollbackInfo.put(CodePushConstants.LATEST_ROLLBACK_PACKAGE_HASH_KEY, packageHash);
            latestRollbackInfo.put(CodePushConstants.LATEST_ROLLBACK_TIME_KEY, System.currentTimeMillis());
            latestRollbackInfo.put(CodePushConstants.LATEST_ROLLBACK_COUNT_KEY, count + 1);
            mSettings.edit().putString(CodePushConstants.LATEST_ROLLBACK_INFO_KEY, latestRollbackInfo.toString()).commit();
        } catch (JSONException e) {
            throw new CodePushUnknownException("Unable to save latest rollback info.", e);
        }
    }

    public void restorePendingUpdate(JSONObject pendingUpdate) {
        if (pendingUpdate == null) {
            removePendingUpdate();
        } else {
            mSettings.edit().putString(CodePushConstants.PENDING_UPDATE_KEY, pendingUpdate.toString()).commit();
        }
    }

    public boolean savePendingUpdate(String packageHash, boolean isLoading) {
        return savePendingUpdate(packageHash, isLoading, null);
    }

    public boolean savePendingUpdate(String packageHash, boolean isLoading, String replacedPendingHash) {
        JSONObject pendingUpdate = new JSONObject();
        try {
            pendingUpdate.put(CodePushConstants.PENDING_UPDATE_HASH_KEY, packageHash);
            pendingUpdate.put(CodePushConstants.PENDING_UPDATE_IS_LOADING_KEY, isLoading);
            if (replacedPendingHash != null) {
                pendingUpdate.put(CodePushConstants.PENDING_UPDATE_REPLACES_KEY, replacedPendingHash);
            }
            return mSettings.edit().putString(CodePushConstants.PENDING_UPDATE_KEY, pendingUpdate.toString()).commit();
        } catch (JSONException e) {
            throw new CodePushUnknownException("Unable to save pending update.", e);
        }
    }

    public String getReplacedPendingHash(JSONObject pendingUpdate) {
        Object replacedPendingHash = pendingUpdate.opt(CodePushConstants.PENDING_UPDATE_REPLACES_KEY);
        if (replacedPendingHash instanceof String && CodePushUpdateUtils.isValidPackageHash((String) replacedPendingHash)) {
            return (String) replacedPendingHash;
        }
        return null;
    }

    private static JSONObject createUpdateRecord(JSONObject updatePackage) {
        if (updatePackage == null) {
            return null;
        }
        Object packageHash = updatePackage.opt(CodePushConstants.PACKAGE_HASH_KEY);
        if (!(packageHash instanceof String) || !CodePushUpdateUtils.isValidPackageHash((String) packageHash)) {
            return null;
        }

        JSONObject record = new JSONObject();
        CodePushUtils.setJSONValueForKey(record, CodePushConstants.PACKAGE_HASH_KEY, packageHash);
        copyBoundedString(updatePackage, record, CodePushConstants.LABEL_KEY);
        copyBoundedString(updatePackage, record, CodePushConstants.APP_VERSION_KEY);
        copyBoundedString(updatePackage, record, CodePushConstants.DEPLOYMENT_KEY_KEY);
        return record;
    }

    private static void copyBoundedString(JSONObject source, JSONObject destination, String key) {
        Object value = source.opt(key);
        if (!(value instanceof String)) {
            return;
        }
        String text = (String) value;
        int length = Math.min(text.length(), CodePushConstants.MAX_RECORDED_FIELD_LENGTH);
        if (length > 0 && length < text.length() && Character.isHighSurrogate(text.charAt(length - 1))) {
            length--;
        }
        CodePushUtils.setJSONValueForKey(destination, key, text.substring(0, length));
    }
}
