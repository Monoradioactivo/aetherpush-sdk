var CodePushWrapper = require("../codePushWrapper.js");
import CodePush from "@aetherpush/react-native-code-push";
import { NativeModules } from "react-native";

module.exports = {
    startTest: function (testApp) {
        NativeModules.TestReload.getReloadCount().then((reloadCount) => {
            if (reloadCount > 0) {
                return CodePush.notifyAppReady().then(() => testApp.sendTestMessage("NOTIFY_APP_READY_SUCCESS"));
            }
            return CodePushWrapper.checkAndInstall(testApp,
                () => NativeModules.TestReload.reload(),
                undefined,
                CodePush.InstallMode.ON_NEXT_RESTART);
        }).catch(() => testApp.sendTestMessage("NOTIFY_APP_READY_FAILURE"));
    },

    getScenarioName: function () {
        return "Install on Restart, then Reload JavaScript Outside CodePush";
    }
};
