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
const LOADER_FIELD = "_jsBundleLoader";
const REFUSAL_LOG = "Not reloading";
const UPDATES = ["first", "second"];

const { values: options } = parseArgs({
  options: {
    "work-dir": { type: "string" },
    expo: { type: "string" },
    "sdk-package": { type: "string" },
    "without-loader-field": { type: "boolean" },
    minify: { type: "boolean" },
    "skip-build": { type: "boolean" },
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

function nextUpdate(state, installedHash) {
  const installedIndex = state.updates.findIndex(({ packageHash }) => packageHash === installedHash);
  return state.updates.slice(0, state.offered)[installedIndex + 1];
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
  const state = { mode: null, offered: 0, reports: [], updates: loadUpdates() };

  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, SERVER_URL);
    const sendJson = (body) => {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(body));
    };

    if (pathname === "/mode") return sendJson({ mode: state.mode });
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
const sendToBackground = () => adb("shell", "input", "keyevent", "KEYCODE_HOME");
const codePushLog = () => adb("logcat", "-d", "-v", "time", "-s", "ReactNative:D").split("\n").filter((line) => line.includes("[CodePush]"));

async function waitUntil(description, find) {
  const deadline = Date.now() + REPORT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const found = find();
    if (found) return found;
    await delay(250);
  }
  throw new Error(`timed out waiting for ${description}`);
}

function waitForReport(state, event, bundle) {
  return waitUntil(`"${event}" from the ${bundle} bundle`, () => {
    const failed = state.reports.find((report) => report.event === "error");
    assert.ok(!failed, `the ${failed?.bundle} bundle failed: ${failed?.message}`);
    return state.reports.find((report) => report.event === event && report.bundle === bundle);
  });
}

const waitForLog = (text) => waitUntil(`"${text}" in logcat`, () => codePushLog().some((line) => line.includes(text)));

async function installFirstUpdate(state, mode, offered) {
  adb("shell", "pm", "clear", APP_ID);
  await delay(LATE_REPORT_DELAY_MS);
  adb("logcat", "-c");
  Object.assign(state, { mode, offered, reports: [] });
  launch();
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
  const started = state.reports.filter(({ event }) => event === "started").map(({ bundle }) => bundle);
  assert.deepEqual(started, bundles, "the bundles started in this order and no other time");
}

async function checkRestart(state) {
  const installed = await installFirstUpdate(state, "restart", 2);
  for (const update of state.updates) {
    const started = await assertUpdateRan(state, update);
    assert.equal(started.pid, installed.pid, "the update started by a reload, not by a new process");
  }
  await waitForReport(state, "up-to-date", "second");
  assertStartedBundles(state, ["binary", "first", "second"]);
}

async function checkBackgroundReload(state, mode, otherMode) {
  const installed = await installFirstUpdate(state, mode, 1);
  sendToBackground();
  if (mode === "suspend") await waitForLog("Loading bundle on suspend");
  await delay(BACKGROUND_DELAY_MS);
  launch();

  const started = await assertUpdateRan(state, state.updates[0]);
  assert.equal(started.pid, installed.pid, "the update started by a reload, not by a new process");
  await waitForReport(state, "up-to-date", "first");
  assertStartedBundles(state, ["binary", "first"]);
  const log = codePushLog();
  assert.ok(log.some((line) => line.includes(`Loading bundle on ${mode}`)), `the ${mode} reloaded the app`);
  assert.ok(!log.some((line) => line.includes(`Loading bundle on ${otherMode}`)), `the ${otherMode} did not reload the app`);
}

async function checkRefusedReload(state) {
  await installFirstUpdate(state, "restart", 1);
  const stillRunning = await waitForReport(state, "still-running", "binary");
  assert.equal(stillRunning.pending, labelOf("first"), "the update stays pending");
  assert.equal(stillRunning.running, null, "the running package is still the binary");
  assert.ok(codePushLog().some((line) => line.includes(REFUSAL_LOG)), "logcat says why the app did not reload");

  adb("shell", "am", "force-stop", APP_ID);
  launch();
  await assertUpdateRan(state, state.updates[0]);
  await waitForReport(state, "up-to-date", "first");
  assertStartedBundles(state, ["binary", "first"]);
  assert.ok(!codePushLog().some((line) => line.includes("rolling back")), "the cold start did not roll the update back");
}

async function runChecks(checks) {
  const { server, state } = await startServer();
  let failures = 0;
  try {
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

const checks = record.withoutLoaderField
  ? [["refused reload", checkRefusedReload]]
  : [
      ["restart reload", checkRestart],
      ["resume reload", (state) => checkBackgroundReload(state, "resume", "suspend")],
      ["suspend reload", (state) => checkBackgroundReload(state, "suspend", "resume")],
    ];

process.exitCode = (await runChecks(checks)) === 0 ? 0 : 1;
