import { NativeEventEmitter, Platform } from "react-native";
import { AcquisitionStatus } from "./acquisition-sdk";
import log from "./logging";
import nativeConstants from "./native-constants";

const SIGNATURE_REJECTED_CODE = "CodePushSignatureRejected";
const INVALID_UPDATE_CODE = "CodePushInvalidUpdate";
const MAX_INVALID_DOWNLOADS_BEFORE_PAUSE = 2;
const FIRST_INVALID_DOWNLOAD_PAUSE_MS = 60 * 60 * 1000;
const LONGEST_INVALID_DOWNLOAD_PAUSE_MS = 24 * 60 * 60 * 1000;
const PACKAGE_HASH_PATTERN = /^[0-9a-f]{64}$/;

module.exports = (NativeCodePush) => {
  const constants = nativeConstants(NativeCodePush);
  const exposesConstantsAsProperties = Boolean(NativeCodePush) && NativeCodePush.codePushInstallModeImmediate !== undefined;
  const restartsInProcess = Platform.OS !== "android"
    || exposesConstantsAsProperties
    || constants.codePushInProcessRestartSupported === true;
  const invalidDownloads = new Map();

  const pauseAfter = (count) => {
    const doublings = count - MAX_INVALID_DOWNLOADS_BEFORE_PAUSE;
    return Math.min(FIRST_INVALID_DOWNLOAD_PAUSE_MS * Math.pow(2, doublings), LONGEST_INVALID_DOWNLOAD_PAUSE_MS);
  };

  const isPausedAfterInvalidDownloads = (packageHash) => {
    const record = invalidDownloads.get(packageHash);
    if (!record || record.count < MAX_INVALID_DOWNLOADS_BEFORE_PAUSE) {
      return false;
    }
    const elapsed = Date.now() - record.lastFailureAt;
    return elapsed >= 0 && elapsed < pauseAfter(record.count);
  };

  const recordInvalidDownload = (packageHash) => {
    if (typeof packageHash !== "string" || !PACKAGE_HASH_PATTERN.test(packageHash)) {
      return;
    }
    const record = invalidDownloads.get(packageHash);
    invalidDownloads.set(packageHash, { count: (record ? record.count : 0) + 1, lastFailureAt: Date.now() });
  };

  const invalidDownloadPauseError = (packageHash) => {
    const error = new Error(`Skipping update ${packageHash}: it failed validation ${MAX_INVALID_DOWNLOADS_BEFORE_PAUSE} or more times; it is retried after a pause that doubles with each failure, up to 24 hours.`);
    error.code = INVALID_UPDATE_CODE;
    return error;
  };

  const remote = (reportStatusDownload, reportStatusDeploy) => {
    return {
      async download(downloadProgressCallback) {
        if (!this.downloadUrl) {
          throw new Error("Cannot download an update without a download url");
        }

        if (isPausedAfterInvalidDownloads(this.packageHash)) {
          throw invalidDownloadPauseError(this.packageHash);
        }

        let downloadProgressSubscription;
        if (downloadProgressCallback) {
          const codePushEventEmitter = new NativeEventEmitter(NativeCodePush);
          downloadProgressSubscription = codePushEventEmitter.addListener(
            "CodePushDownloadProgress",
            downloadProgressCallback
          );
        }

        try {
          const updatePackageCopy = Object.assign({}, this);
          Object.keys(updatePackageCopy).forEach((key) => (typeof updatePackageCopy[key] === 'function') && delete updatePackageCopy[key]);

          let downloadedPackage;
          try {
            downloadedPackage = await NativeCodePush.downloadUpdate(updatePackageCopy, !!downloadProgressCallback);
          } catch (error) {
            if (error && error.code === INVALID_UPDATE_CODE) {
              recordInvalidDownload(this.packageHash);
            }
            if (error && error.code === SIGNATURE_REJECTED_CODE && reportStatusDeploy) {
              reportStatusDeploy(this, AcquisitionStatus.DeploymentSignatureRejected, null, null)
                .catch((err) => {
                  log(`Report signature rejection failed: ${err}`);
                });
            }
            throw error;
          }

          if (reportStatusDownload) {
            reportStatusDownload(this)
            .catch((err) => {
              log(`Report download status failed: ${err}`);
            });
          }

          return { ...downloadedPackage, ...local };
        } finally {
          downloadProgressSubscription && downloadProgressSubscription.remove();
        }
      },

      isPending: false
    };
  };

  const local = {
    async install(installMode = constants.codePushInstallModeOnNextRestart, minimumBackgroundDuration = 0, updateInstalledCallback) {
      const localPackage = this;
      const unfrozenPackageCopy = Object.assign({}, localPackage);
      const isImmediate = installMode == constants.codePushInstallModeImmediate;
      const restartsNow = isImmediate && restartsInProcess;
      const nativeInstallMode = isImmediate && !restartsInProcess
        ? constants.codePushInstallModeOnNextRestart
        : installMode;
      await NativeCodePush.installUpdate(unfrozenPackageCopy, nativeInstallMode, minimumBackgroundDuration);
      updateInstalledCallback && updateInstalledCallback();
      if (restartsNow) {
        NativeCodePush.restartApp(false);
      } else {
        NativeCodePush.clearPendingRestart();
        localPackage.isPending = true;
      }
    },

    isPending: false
  };

  return { local, remote };
};
