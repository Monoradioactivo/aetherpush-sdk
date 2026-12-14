import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const SDK_ROOT = resolve(HERE, "..", "..");
const SUPPORTED_EXPO_SDKS = ["55", "56", "57"];
const APP_ID = "com.aetherpush.reloadcycle";
const APP_VERSION = "1.0.0";
const PLUGIN = "@aetherpush/expo-code-push-plugin";
const SERVER_PORT = 3010;
const SERVER_URL = `http://10.0.2.2:${SERVER_PORT}`;
const REPORT_TIMEOUT_MS = 90_000;
const BACKGROUND_DELAY_MS = 3_000;
const LATE_REPORT_DELAY_MS = 1_000;
const RELOAD_SETTLE_MS = 10_000;
const LOADER_FIELD = "_jsBundleLoader";
const REFUSAL_LOG = "Not reloading";
const ROLLBACK_LOG = "Update did not finish loading";
const RESTART_HOLD_LOG = "Leaving the pending update to the restart";
const DEPLOYMENT_SUCCEEDED = "DeploymentSucceeded";
const UPDATES = ["first", "second", "crash"];
const PREFERENCES_PATH = `/data/data/${APP_ID}/shared_prefs/CodePush.xml`;
const BINARY_IDENTITY_PREFERENCE = "CODE_PUSH_BINARY_IDENTITY";
const PACKAGE_FOLDER = (packageHash) => `/data/data/${APP_ID}/files/CodePush/${packageHash}`;

const { values: options } = parseArgs({
  options: {
    "work-dir": { type: "string" },
    expo: { type: "string" },
    "sdk-package": { type: "string" },
    "without-loader-field": { type: "boolean" },
    minify: { type: "boolean" },
    "skip-build": { type: "boolean" },
    checks: { type: "string" },
  },
});

assert.ok(options["work-dir"], "--work-dir names the folder the app is built in");

const workDirectory = resolve(options["work-dir"]);
const appDirectory = join(workDirectory, "app");
const androidDirectory = join(appDirectory, "android");
const apkPath = join(androidDirectory, "app", "build", "outputs", "apk", "release", "app-release.apk");
const buildRecordPath = join(workDirectory, "reload-cycle-build.json");
const archivePath = (bundle) => join(workDirectory, `${bundle}.zip`);
const labelOf = (bundle) => `reload-cycle-${bundle}`;

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, CI: "1" } });
  assert.equal(result.status, 0, `${command} ${args.join(" ")} exited with ${result.status}`);
}

function capture(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  assert.equal(result.status, 0, `${command} ${args.join(" ")} exited with ${result.status}\n${result.error ?? result.stderr}`);
  return result.stdout;
}

const adb = (...args) => capture("adb", args);
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeBuildRecord = (record) => writeFileSync(buildRecordPath, JSON.stringify(record, null, 2));

function replaceOnce(path, search, replacement) {
  const contents = readFileSync(path, "utf8");
  assert.equal(contents.split(search).length, 2, `${path} does not contain exactly one "${search}"`);
  writeFileSync(path, contents.replace(search, replacement));
}

function writeCycleConfig(bundle) {
  writeFileSync(
    join(appDirectory, "cycle-config.js"),
    `export const BUNDLE = ${JSON.stringify(bundle)};\nexport const SERVER_URL = ${JSON.stringify(SERVER_URL)};\n`,
  );
}

function claimWorkDirectory() {
  mkdirSync(workDirectory, { recursive: true });
  const isOwn = existsSync(buildRecordPath);
  assert.ok(isOwn || readdirSync(workDirectory).length === 0, `${workDirectory} holds files this script did not create`);
  writeBuildRecord({ complete: false });
}

function packSdk() {
  if (options["sdk-package"]) return resolve(options["sdk-package"]);
  const [{ filename }] = JSON.parse(capture("npm", ["pack", "--json", "--pack-destination", workDirectory], SDK_ROOT));
  return join(workDirectory, filename);
}

function createApp(expo, sdkPackage) {
  rmSync(appDirectory, { recursive: true, force: true });
  run("npx", ["--yes", "create-expo-app@latest", "app", "--template", `blank@sdk-${expo}`, "--yes"], workDirectory);
  run("npm", ["install", sdkPackage, PLUGIN], appDirectory);

  const manifestPath = join(appDirectory, "app.json");
  const manifest = readJson(manifestPath);
  manifest.expo.version = APP_VERSION;
  manifest.expo.android = { ...manifest.expo.android, package: APP_ID };
  manifest.expo.plugins = [
    ...(manifest.expo.plugins ?? []),
    [PLUGIN, { iosDeploymentKey: "reload-cycle-ios", androidDeploymentKey: "reload-cycle-android", serverUrl: `${SERVER_URL}/` }],
  ];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  copyFileSync(join(HERE, "App.js"), join(appDirectory, "App.js"));
}

function removeLoaderField() {
  const factory = join(appDirectory, "node_modules", "expo", "android", "src", "main", "java", "expo", "modules", "ExpoReactHostFactory.kt");
  const contents = readFileSync(factory, "utf8");
  assert.ok(contents.includes(LOADER_FIELD), `${factory} has no ${LOADER_FIELD}`);
  writeFileSync(factory, contents.replaceAll(LOADER_FIELD, "renamedLoader"));
}

function buildUpdateArchive(bundle) {
  const updateDirectory = join(workDirectory, "update");
  const contentsDirectory = join(updateDirectory, "CodePush");
  rmSync(updateDirectory, { recursive: true, force: true });
  rmSync(archivePath(bundle), { force: true });
  mkdirSync(contentsDirectory, { recursive: true });
  writeCycleConfig(bundle);
  run(
    "npx",
    ["expo", "export:embed", "--platform", "android", "--dev", "false", "--reset-cache", "--entry-file", "index.js",
      "--bundle-output", join(contentsDirectory, "index.android.bundle"), "--assets-dest", contentsDirectory],
    appDirectory,
  );
  run("zip", ["-q", "-r", archivePath(bundle), "CodePush"], updateDirectory);
}

function buildApk(minify) {
  writeCycleConfig("binary");
  run("npx", ["expo", "prebuild", "--platform", "android", "--no-install", "--clean"], appDirectory);
  const mainManifest = join(androidDirectory, "app", "src", "main", "AndroidManifest.xml");
  replaceOnce(mainManifest, "<application ", '<application android:usesCleartextTraffic="true" ');
  const abi = adb("shell", "getprop", "ro.product.cpu.abi").trim();
  run(
    "./gradlew",
    ["assembleRelease", `-PreactNativeArchitectures=${abi}`, `-Pandroid.enableMinifyInReleaseBuilds=${minify}`],
    androidDirectory,
  );
  const mapping = join(androidDirectory, "app", "build", "outputs", "mapping", "release", "mapping.txt");
  assert.equal(existsSync(mapping), minify, `R8 runs only when --minify asks for it (${mapping})`);
}

function installedVersion(name) {
  return readJson(join(appDirectory, "node_modules", name, "package.json")).version;
}

function build() {
  const expo = options.expo ?? "57";
  assert.ok(SUPPORTED_EXPO_SDKS.includes(expo), `--expo takes one of ${SUPPORTED_EXPO_SDKS.join(", ")}`);
  const minify = options.minify ?? false;
  const withoutLoaderField = options["without-loader-field"] ?? false;

  claimWorkDirectory();
  const sdkPackage = packSdk();
  createApp(expo, sdkPackage);
  if (withoutLoaderField) removeLoaderField();
  UPDATES.forEach(buildUpdateArchive);
  buildApk(minify);

  const record = {
    complete: true,
    expo: installedVersion("expo"),
    reactNative: installedVersion("react-native"),
    plugin: installedVersion(PLUGIN),
    sdkPackage: `${basename(sdkPackage)} sha256:${sha256(sdkPackage)}`,
    apk: sha256(apkPath),
    appSource: sha256(join(appDirectory, "App.js")),
    minify,
    withoutLoaderField,
  };
  writeBuildRecord(record);
  return record;
}

function previousBuild() {
  const buildOptions = ["expo", "sdk-package", "without-loader-field", "minify"].filter((name) => options[name] !== undefined);
  assert.deepEqual(buildOptions, [], "--skip-build tests the app as it was built, so it takes no build options");
  assert.ok(existsSync(buildRecordPath), `${workDirectory} has no earlier build`);
  const record = readJson(buildRecordPath);
  assert.ok(record.complete, `the build in ${workDirectory} did not finish`);
  assert.equal(sha256(apkPath), record.apk, "the APK is the one the build record describes");
  assert.equal(record.appSource, sha256(join(HERE, "App.js")), "the app was built from the current App.js");
  return record;
}

function loadUpdates() {
  return UPDATES.map((bundle) => ({ bundle, archive: readFileSync(archivePath(bundle)), packageHash: sha256(archivePath(bundle)) }));
}

const updateNamed = (state, bundle) => state.updates.find((update) => update.bundle === bundle);

function nextUpdate(state, installedHash) {
  const offered = state.offered.map((bundle) => updateNamed(state, bundle));
  const installedIndex = offered.findIndex(({ packageHash }) => packageHash === installedHash);
  return offered[installedIndex + 1];
}

function updateInfo(update) {
  if (!update) return { is_available: false };
  return {
    download_url: `${SERVER_URL}/${update.bundle}.zip`,
    description: "",
    is_available: true,
    is_mandatory: false,
    target_binary_range: APP_VERSION,
    label: labelOf(update.bundle),
    package_hash: update.packageHash,
    package_size: update.archive.length,
    update_app_version: false,
  };
}

function startServer() {
  const state = { mode: null, modes: {}, offered: [], reports: [], deployReports: [], updates: loadUpdates() };

  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, SERVER_URL);
    const sendJson = (body) => {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(body));
    };

    if (pathname === "/mode") return sendJson({ mode: state.modes[searchParams.get("bundle")] ?? state.mode });
    if (pathname === "/v1/public/aether/update_check") {
      return sendJson({ update_info: updateInfo(nextUpdate(state, searchParams.get("package_hash"))) });
    }
    const requested = state.updates.find(({ bundle }) => pathname === `/${bundle}.zip`);
    if (requested) return response.end(requested.archive);

    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      if (pathname === "/report") {
        const received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        state.reports.push({ ...received, pid: processId() });
        console.log(`report ${JSON.stringify(state.reports.at(-1))}`);
      } else if (pathname.endsWith("/report_status/deploy")) {
        const { label = null, status = null } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        state.deployReports.push({ label, status });
        console.log(`deploy report ${JSON.stringify(state.deployReports.at(-1))}`);
      }
      sendJson({});
    });
  });

  return new Promise((resolveServer, rejectServer) => {
    server.once("error", rejectServer);
    server.listen(SERVER_PORT, () => resolveServer({ server, state }));
  });
}

function processId() {
  const result = spawnSync("adb", ["shell", "pidof", APP_ID], { encoding: "utf8" });
  return (result.stdout ?? "").trim();
}

const launch = () => adb("shell", "am", "start", "-W", "-n", `${APP_ID}/.MainActivity`);
const forceStop = () => adb("shell", "am", "force-stop", APP_ID);
const sendToBackground = () => adb("shell", "input", "keyevent", "KEYCODE_HOME");
const codePushLog = () => adb("logcat", "-d", "-v", "time", "-s", "ReactNative:D").split("\n").filter((line) => line.includes("[CodePush]"));
const logIncludes = (text) => codePushLog().some((line) => line.includes(text));

function decodeXml(text) {
  return text.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function pendingRecord() {
  const preferences = adb("shell", "cat", PREFERENCES_PATH);
  assert.ok(preferences.includes(`name="${BINARY_IDENTITY_PREFERENCE}"`), `${PREFERENCES_PATH} is the SDK's preference file`);
  const match = preferences.match(/<string name="CODE_PUSH_PENDING_UPDATE">([^<]*)<\/string>/);
  const record = match ? JSON.parse(decodeXml(match[1])) : null;
  console.log(`observed pending record: ${JSON.stringify(record)}`);
  return record;
}

function enableRoot() {
  console.log(`adb root: ${adb("root").trim()}`);
  adb("wait-for-device");
  assert.equal(adb("shell", "id", "-u").trim(), "0", "adb runs as root, so the app's private files can be read");
}

async function waitUntil(description, find) {
  const deadline = Date.now() + REPORT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const found = find();
    if (found) return found;
    await delay(250);
  }
  throw new Error(`timed out waiting for ${description}`);
}

function reportsOf(state, event, bundle) {
  return state.reports.filter((report) => report.event === event && report.bundle === bundle);
}

function waitForReports(state, event, bundle, count) {
  return waitUntil(`${count} "${event}" from the ${bundle} bundle`, () => {
    const failed = state.reports.find((report) => report.event === "error");
    assert.ok(!failed, `the ${failed?.bundle} bundle failed: ${failed?.message}`);
    const found = reportsOf(state, event, bundle);
    return found.length >= count ? found[count - 1] : null;
  });
}

const waitForReport = (state, event, bundle) => waitForReports(state, event, bundle, 1);

const waitForLog = (text) => waitUntil(`"${text}" in logcat`, () => logIncludes(text));

const waitForExit = () => waitUntil("the app's process to end", () => processId() === "");

const startedReports = (state) => state.reports.filter(({ event }) => event === "started");

const deploySuccessesOf = (state, bundle) =>
  state.deployReports.filter(({ label, status }) => label === labelOf(bundle) && status === DEPLOYMENT_SUCCEEDED);

function waitForDeploySuccess(state, bundle) {
  return waitUntil(`the success report of ${labelOf(bundle)}`, () => deploySuccessesOf(state, bundle).length > 0);
}

async function startCycle(state, { mode = "idle", modes = {}, offered }) {
  adb("shell", "pm", "clear", APP_ID);
  await delay(LATE_REPORT_DELAY_MS);
  adb("logcat", "-c");
  Object.assign(state, { mode, modes, offered, reports: [], deployReports: [] });
  launch();
}

async function installFirstUpdate(state, mode, offered) {
  await startCycle(state, { mode, offered });
  const installed = await waitForReport(state, "installed", "binary");
  assert.match(installed.pid, /^\d+$/, "the app's process ID is known");
  return installed;
}

async function assertUpdateRan(state, { bundle, packageHash }) {
  const started = await waitForReport(state, "started", bundle);
  await waitForReport(state, "confirmed", bundle);
  assert.equal(started.running, labelOf(bundle), "the running package is the update");
  assert.equal(started.pending, null, "the update is no longer pending");
  assert.deepEqual(started.restartConstants, { inProcessRestart: true, checksHostBundle: true }, "the binary says how it restarts");
  assert.ok(
    codePushLog().some((line) => line.includes("Loading JS bundle") && line.includes(`/CodePush/${packageHash}/`)),
    "logcat names the update's bundle path",
  );
  return started;
}

function assertStartedBundles(state, bundles) {
  assert.deepEqual(startedReports(state).map(({ bundle }) => bundle), bundles, "the bundles started in this order and no other time");
}

function assertKeptRecord(update) {
  const record = pendingRecord();
  assert.ok(record, "the pending record outlives the confirmation from another bundle");
  assert.equal(record.hash, update.packageHash, "the record names the update");
  assert.equal(record.isLoading, false, "the update has not loaded yet");
  assert.equal(record.confirmedBeforeLoading, true, "the record says another bundle already confirmed");
}

async function crashThenRollBack(state, bundlesBefore) {
  await waitForReport(state, "started", "crash");
  await waitForExit();
  pendingRecord();
  launch();
  await waitForReport(state, "failed-previously", "binary");
  assert.ok(logIncludes(ROLLBACK_LOG), "logcat says the update was rolled back");
  assertStartedBundles(state, [...bundlesBefore, "crash", "binary"]);
}

async function reloadWhileUpdateWaits(state, bundle) {
  const installed = await installFirstUpdate(state, "reload", [bundle]);
  const reloaded = await waitForReports(state, "started", "binary", 2);
  assert.equal(reloaded.pid, installed.pid, "the app reloaded its JavaScript in the same process");
  await waitForReports(state, "confirmed", "binary", 2);
  const upToDate = await waitForReport(state, "up-to-date", "binary");
  assert.equal(upToDate.pending, null, "JavaScript does not see the update as pending after the reload");
  assert.equal(upToDate.running, labelOf(bundle), "JavaScript reports the waiting update as the running package");
  assertKeptRecord(updateNamed(state, bundle));
}

async function checkRestart(state) {
  const installed = await installFirstUpdate(state, "restart", ["first", "second"]);
  for (const update of state.updates.slice(0, 2)) {
    const started = await assertUpdateRan(state, update);
    assert.equal(started.pid, installed.pid, "the update started by a reload, not by a new process");
  }
  await waitForReport(state, "up-to-date", "second");
  assertStartedBundles(state, ["binary", "first", "second"]);
}

async function checkBackgroundReload(state, mode, otherMode) {
  const installed = await installFirstUpdate(state, mode, ["first"]);
  sendToBackground();
  if (mode === "suspend") await waitForLog("Loading bundle on suspend");
  await delay(BACKGROUND_DELAY_MS);
  launch();

  const started = await assertUpdateRan(state, updateNamed(state, "first"));
  assert.equal(started.pid, installed.pid, "the update started by a reload, not by a new process");
  await waitForReport(state, "up-to-date", "first");
  assertStartedBundles(state, ["binary", "first"]);
  const log = codePushLog();
  assert.ok(log.some((line) => line.includes(`Loading bundle on ${mode}`)), `the ${mode} reloaded the app`);
  assert.ok(!log.some((line) => line.includes(`Loading bundle on ${otherMode}`)), `the ${otherMode} did not reload the app`);
}

async function checkRefusedReload(state) {
  await installFirstUpdate(state, "restart", ["first"]);
  const stillRunning = await waitForReport(state, "still-running", "binary");
  assert.equal(stillRunning.pending, labelOf("first"), "the update stays pending");
  assert.equal(stillRunning.running, null, "the running package is still the binary");
  assert.ok(logIncludes(REFUSAL_LOG), "logcat says why the app did not reload");

  forceStop();
  launch();
  await assertUpdateRan(state, updateNamed(state, "first"));
  await waitForReport(state, "up-to-date", "first");
  assertStartedBundles(state, ["binary", "first"]);
  assert.ok(!logIncludes("rolling back"), "the cold start did not roll the update back");
}

async function checkReloadRollback(state) {
  await reloadWhileUpdateWaits(state, "crash");
  forceStop();
  launch();
  await crashThenRollBack(state, ["binary", "binary"]);
}

async function checkReloadOnInstalled(state) {
  await startCycle(state, { mode: "reload-on-installed", offered: ["first"] });
  const upToDate = await waitForReport(state, "up-to-date", "binary");
  await delay(RELOAD_SETTLE_MS);
  const started = reportsOf(state, "started", "binary");
  const installed = reportsOf(state, "sync-installed", "binary");
  console.log(`observed reload count: ${started.length} starts, ${installed.length} UPDATE_INSTALLED, pids ${started.map(({ pid }) => pid).join(",")}`);
  assert.equal(installed.length, 1, "sync() reported UPDATE_INSTALLED once");
  assert.equal(started.length, 2, "the binary bundle started twice: at launch and after its one reload");
  assert.ok(started.every(({ pid }) => pid === upToDate.pid), "both starts ran in one process");
  assertKeptRecord(updateNamed(state, "first"));

  state.mode = "idle";
  forceStop();
  launch();
  await assertUpdateRan(state, updateNamed(state, "first"));
  await waitForDeploySuccess(state, "first");
  assert.equal(pendingRecord(), null, "the update's own confirmation removed the record");

  forceStop();
  launch();
  await waitForReports(state, "confirmed", "first", 2);
  assert.ok(!logIncludes(ROLLBACK_LOG), "no launch rolled the update back");
  assertStartedBundles(state, ["binary", "binary", "first", "first"]);
  assert.equal(deploySuccessesOf(state, "first").length, 1, "the update's install was reported once");
}

async function checkReloadAfterUpdate(state) {
  await startCycle(state, { modes: { binary: "restart", first: "reload" }, offered: ["first", "second"] });
  await assertUpdateRan(state, updateNamed(state, "first"));
  await waitForDeploySuccess(state, "first");
  const reloaded = await waitForReports(state, "started", "first", 2);
  await waitForReport(state, "up-to-date", "first");
  console.log(`observed bundle after the reload: ${reloaded.bundle} in pid ${reloaded.pid}`);
  await delay(RELOAD_SETTLE_MS);
  assert.deepEqual(deploySuccessesOf(state, "second"), [], "the waiting update was not reported before it ran");
  assertKeptRecord(updateNamed(state, "second"));

  state.modes = {};
  forceStop();
  launch();
  await assertUpdateRan(state, updateNamed(state, "second"));
  await waitForDeploySuccess(state, "second");
  assertStartedBundles(state, ["binary", "first", "first", "second"]);
}

async function checkRestartBeforeNotify(state) {
  await startCycle(state, { mode: "restart-before-notify", offered: ["crash"] });
  const installed = await waitForReport(state, "installed", "binary");
  const crashed = await waitForReport(state, "started", "crash");
  assert.equal(crashed.pid, installed.pid, "the restart loaded the update in the same process");
  await crashThenRollBack(state, ["binary"]);
  assert.ok(logIncludes(RESTART_HOLD_LOG), "the old bundle's notifyAppReady reached the SDK during the restart");
  assert.deepEqual(deploySuccessesOf(state, "crash"), [], "no bundle reported the update that crashed as installed");
}

async function checkRefusedRestartBeforeNotify(state) {
  await startCycle(state, { mode: "restart-before-notify", offered: ["crash"] });
  const confirmed = await waitForReport(state, "confirmed", "binary");
  assert.ok(logIncludes(REFUSAL_LOG), "logcat says why the app did not reload");
  assert.equal(confirmed.pending, null, "JavaScript does not see the update as pending after the binary confirmed");
  assertKeptRecord(updateNamed(state, "crash"));

  forceStop();
  launch();
  await crashThenRollBack(state, ["binary"]);
}

async function checkMissingPackageFolder(state) {
  await reloadWhileUpdateWaits(state, "first");
  const { packageHash } = updateNamed(state, "first");
  state.mode = "idle";

  forceStop();
  adb("shell", "ls", PACKAGE_FOLDER(packageHash));
  adb("shell", "rm", "-rf", PACKAGE_FOLDER(packageHash));
  assert.equal(spawnSync("adb", ["shell", "ls", PACKAGE_FOLDER(packageHash)]).status === 0, false, "the package folder is gone");
  launch();
  const idle = await waitForReport(state, "idle", "binary");
  assert.equal(idle.pending, null, "JavaScript sees no pending update");
  assert.equal(pendingRecord(), null, "the cold start removed the record of an update whose folder is gone");
  assertStartedBundles(state, ["binary", "binary", "binary"]);
}

const DEFAULT_CHECKS = {
  "restart reload": checkRestart,
  "resume reload": (state) => checkBackgroundReload(state, "resume", "suspend"),
  "suspend reload": (state) => checkBackgroundReload(state, "suspend", "resume"),
  "reload rollback": checkReloadRollback,
  "reload on installed": checkReloadOnInstalled,
  "reload after update": checkReloadAfterUpdate,
  "restart before notify": checkRestartBeforeNotify,
  "missing package folder": checkMissingPackageFolder,
};

const REFUSED_CHECKS = {
  "refused reload": checkRefusedReload,
  "refused restart before notify": checkRefusedRestartBeforeNotify,
};

async function runChecks(checks) {
  const { server, state } = await startServer();
  let failures = 0;
  try {
    enableRoot();
    adb("install", "-r", apkPath);
    for (const [name, check] of checks) {
      const startedAt = Date.now();
      try {
        await check(state);
        console.log(`PASS ${name} (${Math.round((Date.now() - startedAt) / 1000)}s)`);
      } catch (error) {
        failures += 1;
        console.error(`FAIL ${name}: ${error.message}`);
      }
      writeFileSync(join(workDirectory, `${name.replaceAll(" ", "-")}.logcat`), adb("logcat", "-d", "-v", "time"));
    }
  } finally {
    server.close();
    server.closeAllConnections();
    spawnSync("adb", ["uninstall", APP_ID]);
  }
  return failures;
}

const record = options["skip-build"] ? previousBuild() : build();
console.log(`testing ${JSON.stringify(record)}`);

function selectedChecks() {
  const available = record.withoutLoaderField ? REFUSED_CHECKS : DEFAULT_CHECKS;
  const names = options.checks ? options.checks.split(",") : Object.keys(available);
  names.forEach((name) => assert.ok(available[name], `--checks names unknown check "${name}" for this build`));
  return names.map((name) => [name, available[name]]);
}

process.exitCode = (await runChecks(selectedChecks())) === 0 ? 0 : 1;
