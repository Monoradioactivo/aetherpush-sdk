var CodePushWrapper = require("../codePushWrapper.js");
import CodePush from "@aetherpush/react-native-code-push";
import { NativeModules, TurboModuleRegistry } from "react-native";

const NativeCodePush = (TurboModuleRegistry && TurboModuleRegistry.get("CodePush")) || NativeModules.CodePush;

module.exports = {
    startTest: function (testApp) {
        NativeCodePush.getLatestRollbackInfo()
            .then((latestRollbackInfo) => CodePush.notifyAppReady()
                .then((statusReport) => testApp.sendTestMessage("STATUS_REPORT", [
                    statusReport && statusReport.status ? statusReport.status : null,
                    statusReport && statusReport.package ? statusReport.package.label : null,
                    statusReport && statusReport.appVersion ? statusReport.appVersion : null,
                    latestRollbackInfo && latestRollbackInfo.count ? latestRollbackInfo.count : null])))
            .then(() => CodePushWrapper.checkForUpdate(testApp, (remotePackage) => {
                if (!remotePackage || remotePackage.failedInstall) return;
                return CodePushWrapper.download(testApp,
                    (localPackage) => CodePushWrapper.install(testApp, undefined, undefined, CodePush.InstallMode.ON_NEXT_RESTART, undefined, undefined, localPackage),
                    undefined,
                    remotePackage);
            }))
            .catch(() => testApp.sendTestMessage("NOTIFY_APP_READY_FAILURE"));
    },

    getScenarioName: function () {
        return "Report the Status and the Rollback Count, then Install on Restart unless the Update Failed Before";
    }
};
