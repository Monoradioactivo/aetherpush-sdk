var CodePushWrapper = require("../codePushWrapper.js");
import CodePush from "@aetherpush/react-native-code-push";
import { NativeModules } from "react-native";

const RestartRefusedAfterMilliseconds = 5000;

module.exports = {
    startTest: function (testApp) {
        NativeModules.TestReload.getFixedBundleURLHandOutCount().then((handOutCount) => {
            if (handOutCount > 0) {
                return CodePush.notifyAppReady()
                    .then(() => testApp.sendTestMessage("NOTIFY_APP_READY_SUCCESS"))
                    .then(() => CodePush.getUpdateMetadata())
                    .then((runningPackage) => testApp.sendTestMessage(runningPackage && runningPackage.isFirstRun ? "FIRST_RUN_TRUE" : "FIRST_RUN_FALSE"))
                    .then(() => {
                        CodePush.restartApp();
                        setTimeout(() => testApp.sendTestMessage("RESTART_REFUSED"), RestartRefusedAfterMilliseconds);
                    });
            }
            return CodePush.notifyAppReady().then(() => {
                NativeModules.TestReload.useFixedBundleURL();
                return CodePushWrapper.checkAndInstall(testApp,
                    () => CodePush.restartApp(),
                    undefined,
                    CodePush.InstallMode.ON_NEXT_RESTART);
            });
        }).catch(() => testApp.sendTestMessage("NOTIFY_APP_READY_FAILURE"));
    },

    getScenarioName: function () {
        return "Install on Restart, then Restart through CodePush on a Host with a Fixed Bundle URL";
    }
};
