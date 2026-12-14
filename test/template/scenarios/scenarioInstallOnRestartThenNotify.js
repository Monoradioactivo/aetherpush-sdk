var CodePushWrapper = require("../codePushWrapper.js");
import CodePush from "@aetherpush/react-native-code-push";

module.exports = {
    startTest: function (testApp) {
        CodePushWrapper.checkAndInstall(testApp,
            () => CodePush.notifyAppReady().then(
                () => testApp.sendTestMessage("NOTIFY_APP_READY_SUCCESS"),
                () => testApp.sendTestMessage("NOTIFY_APP_READY_FAILURE")),
            undefined,
            CodePush.InstallMode.ON_NEXT_RESTART);
    },

    getScenarioName: function () {
        return "Install on Restart, then Notify App Ready";
    }
};
