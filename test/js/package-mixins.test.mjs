import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const mixinsPath = fileURLToPath(new URL("../../package-mixins.js", import.meta.url));
const nativeConstants = require("../../native-constants.js");

const IMPORT_LINES = [
  'import { NativeEventEmitter, Platform } from "react-native";',
  'import { AcquisitionStatus } from "./acquisition-sdk";',
  'import log from "./logging";',
  'import nativeConstants from "./native-constants";',
];

const INSTALL_MODES = {
  codePushInstallModeImmediate: 0,
  codePushInstallModeOnNextRestart: 1,
  codePushInstallModeOnNextResume: 2,
  codePushInstallModeOnNextSuspend: 3,
};

function loadMixinsFactory(platformOS) {
  let source = readFileSync(mixinsPath, "utf8");
  for (const line of IMPORT_LINES) {
    assert.ok(source.includes(line), `package-mixins.js no longer has the import line: ${line}`);
    source = source.replace(line, "");
  }
  const wrapper = vm.runInThisContext(
    `(function (module, NativeEventEmitter, Platform, AcquisitionStatus, log, nativeConstants) {\n${source}\n})`,
    { filename: mixinsPath },
  );
  const module = { exports: undefined };
  class NativeEventEmitter {
    addListener() {
      return { remove() {} };
    }
  }
  wrapper(module, NativeEventEmitter, { OS: platformOS }, {}, () => {}, nativeConstants);
  return module.exports;
}

function recordingCalls(target) {
  const calls = [];
  target.installUpdate = async (pkg, installMode, minimumBackgroundDuration) => {
    calls.push(["installUpdate", installMode, minimumBackgroundDuration]);
  };
  target.restartApp = (onlyIfUpdateIsPending) => {
    calls.push(["restartApp", onlyIfUpdateIsPending]);
  };
  target.clearPendingRestart = () => {
    calls.push(["clearPendingRestart"]);
  };
  return calls;
}

function turboModule(extraConstants = {}) {
  const module = { getConstants: () => ({ ...INSTALL_MODES, ...extraConstants }) };
  return { module, calls: recordingCalls(module) };
}

function legacyModule() {
  const module = { ...INSTALL_MODES, getConstants: () => ({ ...INSTALL_MODES }) };
  return { module, calls: recordingCalls(module) };
}

function propertiesOnlyModule() {
  const module = { ...INSTALL_MODES };
  return { module, calls: recordingCalls(module) };
}

async function install(platformOS, nativeModule, ...installArgs) {
  const { local } = loadMixinsFactory(platformOS)(nativeModule);
  const localPackage = { ...local, label: "v1" };
  await localPackage.install(...installArgs);
  return localPackage;
}

test("an IMMEDIATE install restarts when the module exposes constants only through getConstants()", async () => {
  const { module, calls } = turboModule();
  const localPackage = await install("ios", module, 0);
  assert.deepEqual(calls, [["installUpdate", 0, 0], ["restartApp", false]]);
  assert.equal(localPackage.isPending, false);
});

test("an install with no mode passes ON_NEXT_RESTART from getConstants() and stays pending", async () => {
  const { module, calls } = turboModule();
  const localPackage = await install("ios", module);
  assert.deepEqual(calls, [["installUpdate", 1, 0], ["clearPendingRestart"]]);
  assert.equal(localPackage.isPending, true);
});

test("an Android TurboModule that reports in-process restart support restarts on IMMEDIATE", async () => {
  const { module, calls } = turboModule({ codePushInProcessRestartSupported: true });
  await install("android", module, 0, 5);
  assert.deepEqual(calls, [["installUpdate", 0, 5], ["restartApp", false]]);
});

test("an Android TurboModule without in-process restart support installs IMMEDIATE as ON_NEXT_RESTART", async () => {
  const { module, calls } = turboModule();
  const localPackage = await install("android", module, 0, 5);
  assert.deepEqual(calls, [["installUpdate", 1, 5], ["clearPendingRestart"]]);
  assert.equal(localPackage.isPending, true);
});

test("an Android legacy module that carries its constants as properties restarts on IMMEDIATE", async () => {
  const { module, calls } = legacyModule();
  await install("android", module, 0);
  assert.deepEqual(calls, [["installUpdate", 0, 0], ["restartApp", false]]);
});

test("a module without getConstants() reads the install modes from its properties", async () => {
  const { module, calls } = propertiesOnlyModule();
  await install("ios", module, 0);
  assert.deepEqual(calls, [["installUpdate", 0, 0], ["restartApp", false]]);
});

test("non-IMMEDIATE modes pass through unchanged and stay pending", async () => {
  const { module, calls } = turboModule();
  const localPackage = await install("android", module, 2, 10);
  assert.deepEqual(calls, [["installUpdate", 2, 10], ["clearPendingRestart"]]);
  assert.equal(localPackage.isPending, true);
});

test("the factory does not throw when the native module is missing", () => {
  const factory = loadMixinsFactory("android");
  assert.doesNotThrow(() => factory(undefined));
  assert.doesNotThrow(() => factory(null));
});

test("nativeConstants falls back to an empty object when getConstants() returns nothing", () => {
  assert.deepEqual(nativeConstants({ getConstants: () => undefined }), {});
  assert.deepEqual(nativeConstants(undefined), {});
});
