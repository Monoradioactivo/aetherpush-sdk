import CodePush from "@aetherpush/react-native-code-push";
import { NativeModules } from "react-native";

const QueuedRestartMissedAfterMilliseconds = 5000;

function expectQueuedRestart(testApp) {
    setTimeout(() => testApp.sendTestMessage("QUEUED_RESTART_MISSED"), QueuedRestartMissedAfterMilliseconds);
}

module.exports = {
    startTest: function (testApp) {
        NativeModules.TestReload.getFixedBundleURLHandOutCount().then((handOutCount) => {
            if (handOutCount === 0) {
                NativeModules.TestReload.useFixedBundleURL();
                return NativeModules.TestReload.getFixedBundleURLHandOutCount().then(() => {
                    CodePush.disallowRestart();
                    CodePush.restartApp();
                    CodePush.allowRestart();
                    expectQueuedRestart(testApp);
                });
            }
            if (handOutCount === 1) {
                CodePush.disallowRestart();
                CodePush.restartApp(true);
                CodePush.restartApp();
                CodePush.allowRestart();
                expectQueuedRestart(testApp);
            }
        }).catch(() => testApp.sendTestMessage("QUEUED_RESTART_FAILURE"));
    },

    getScenarioName: function () {
        return "allowRestart Runs a restartApp Queued while Restarts were Disallowed";
    }
};
