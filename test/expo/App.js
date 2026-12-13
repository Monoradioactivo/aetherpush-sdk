import { useEffect } from "react";
import { Text, TurboModuleRegistry, View } from "react-native";
import codePush from "@aetherpush/react-native-code-push";
import { BUNDLE, SERVER_URL } from "./cycle-config";

const STILL_RUNNING_DELAY_MS = 8000;

const INSTALL_MODES = {
  restart: codePush.InstallMode.ON_NEXT_RESTART,
  resume: codePush.InstallMode.ON_NEXT_RESUME,
  suspend: codePush.InstallMode.ON_NEXT_SUSPEND,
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

async function installUpdate() {
  const response = await fetch(`${SERVER_URL}/mode`);
  const { mode } = await response.json();
  const update = await codePush.checkForUpdate();
  if (!update) {
    await report("up-to-date");
    return;
  }
  const localPackage = await update.download();
  await localPackage.install(INSTALL_MODES[mode]);
  await report("installed");
  if (mode === "restart") {
    setTimeout(() => report("still-running").catch(reportError), STILL_RUNNING_DELAY_MS);
    await codePush.restartApp();
  }
}

async function runCycle() {
  await report("started");
  await codePush.notifyAppReady();
  await report("confirmed");
  await installUpdate();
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
