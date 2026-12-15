import CodePush from "@aetherpush/react-native-code-push";
import { NativeModules } from "react-native";

module.exports = {
    startTest: function (testApp) {
        NativeModules.TestReload.getFixedBundleURLHandOutCount().then((handOutCount) => {
            if (handOutCount === 0) {
                NativeModules.TestReload.useFixedBundleURL();
                return testApp.readyAfterUpdate().then(() => NativeModules.TestReload.reload());
            }
            if (handOutCount === 1) return CodePush.notifyAppReady();
            return testApp.sendTestMessage("ROLLED_BACK_BUNDLE_RUNS", [handOutCount]);
        });
    },

    getScenarioName: function () {
        return "Bad Update that Reloads JavaScript on a Host with a Fixed Bundle URL";
    }
};
