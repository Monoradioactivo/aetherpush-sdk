import { useEffect } from "react";
import { Text, TurboModuleRegistry, View } from "react-native";
import { reloadAppAsync } from "expo";
import codePush from "@aetherpush/react-native-code-push";
import { BUNDLE, SERVER_URL } from "./cycle-config";

const STILL_RUNNING_DELAY_MS = 8000;
const CRASH_BUNDLE = "crash";

const INSTALL_MODES = {
  restart: codePush.InstallMode.ON_NEXT_RESTART,
  resume: codePush.InstallMode.ON_NEXT_RESUME,
  suspend: codePush.InstallMode.ON_NEXT_SUSPEND,
  reload: codePush.InstallMode.ON_NEXT_RESTART,
};

async function installedLabel(state) {
  const metadata = await codePush.getUpdateMetadata(state);
  return metadata ? metadata.label : null;
}

async function send(body) {
  await fetch(`${SERVER_URL}/report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle: BUNDLE, ...body }),
  });
}

async function report(event) {
  const running = await installedLabel(codePush.UpdateState.RUNNING);
  const pending = await installedLabel(codePush.UpdateState.PENDING);
  const constants = TurboModuleRegistry.getEnforcing("CodePush").getConstants();
  const restartConstants = {
    inProcessRestart: constants.codePushInProcessRestartSupported,
    checksHostBundle: constants.codePushReloadChecksHostBundle,
  };
  await send({ event, running, pending, restartConstants });
}

function reportError(error) {
  console.error(`Reload cycle failed: ${error.message}`);
  send({ event: "error", message: String(error.stack ?? error) }).catch(() => {});
}

async function syncAndReloadOnInstall() {
  await codePush.sync({ installMode: codePush.InstallMode.ON_NEXT_RESTART }, (status) => {
    if (status === codePush.SyncStatus.UPDATE_INSTALLED) {
      report("sync-installed").then(() => reloadAppAsync("sync reported UPDATE_INSTALLED")).catch(reportError);
    } else if (status === codePush.SyncStatus.UP_TO_DATE) {
      report("up-to-date").catch(reportError);
    }
  });
}

async function downloadUpdate() {
  const update = await codePush.checkForUpdate();
  if (!update) {
    await report("up-to-date");
    return null;
  }
  if (update.failedInstall) {
    await report("failed-previously");
    return null;
  }
  return update.download();
}

async function installUpdate(mode) {
  const localPackage = await downloadUpdate();
  if (!localPackage) return;
  await localPackage.install(INSTALL_MODES[mode]);
  await report("installed");
  if (mode === "restart") {
    setTimeout(() => report("still-running").catch(reportError), STILL_RUNNING_DELAY_MS);
    await codePush.restartApp();
  } else if (mode === "reload") {
    await reloadAppAsync("the app reloads its own JavaScript");
  }
}

async function restartBeforeNotify() {
  const localPackage = await downloadUpdate();
  if (!localPackage) {
    await codePush.notifyAppReady();
    return;
  }
  await localPackage.install(codePush.InstallMode.ON_NEXT_RESTART);
  await report("installed");
  codePush.restartApp(true);
  await codePush.notifyAppReady();
  await report("confirmed");
}

async function currentMode() {
  const response = await fetch(`${SERVER_URL}/mode?bundle=${BUNDLE}`);
  const { mode } = await response.json();
  return mode;
}

async function runCycle() {
  await report("started");
  if (BUNDLE === CRASH_BUNDLE) {
    setTimeout(() => {
      throw new Error("This update throws before it calls notifyAppReady.");
    }, 0);
    return;
  }
  const mode = await currentMode();
  if (mode === "restart-before-notify") {
    await restartBeforeNotify();
    return;
  }
  await codePush.notifyAppReady();
  await report("confirmed");
  if (mode === "idle") {
    await report("idle");
  } else if (mode === "reload-on-installed") {
    await syncAndReloadOnInstall();
  } else {
    await installUpdate(mode);
  }
}

export default function App() {
  useEffect(() => {
    runCycle().catch(reportError);
  }, []);

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <Text>{BUNDLE}</Text>
    </View>
  );
}
