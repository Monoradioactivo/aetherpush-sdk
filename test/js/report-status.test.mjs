import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const codePushPath = fileURLToPath(new URL("../../CodePush.js", import.meta.url));
const SLICE_START = 'const PackageMixins = require("./package-mixins")(NativeCodePush);';
const SLICE_END = "async function restartApp(";
const NATIVE_KEY = "native-deployment-key";

function loadReportFlow() {
  const source = readFileSync(codePushPath, "utf8");
  const start = source.indexOf(SLICE_START);
  const end = source.indexOf(SLICE_END);
  assert.ok(start !== -1, `CodePush.js no longer has the line: ${SLICE_START}`);
  assert.ok(end > start, `CodePush.js no longer has ${SLICE_END} after the PackageMixins line`);
  const slice = source.slice(start + SLICE_START.length, end);
  const factory = vm.runInThisContext(
    `(function (module, NativeCodePush, requestFetchAdapter, AppState, Platform, log, PackageMixins, CodePush) {\n${slice}\n` +
      "return { checkForUpdate, notifyApplicationReady, setUpTestDependencies };\n})",
    { filename: codePushPath },
  );

  const sdkCalls = { reports: [], queries: [] };
  let refuseReports = false;
  class FakeSdk {
    constructor(_adapter, config) {
      this.config = config;
    }
  }
  FakeSdk.prototype.reportStatusDeploy = function (deployedPackage, status, _previousLabel, _previousKey, callback) {
    sdkCalls.reports.push({ deploymentKey: this.config.deploymentKey, status, label: deployedPackage && deployedPackage.label });
    callback(refuseReports ? new Error("refused") : null);
  };
  FakeSdk.prototype.queryUpdateWithCurrentPackage = function (_queryPackage, callback) {
    sdkCalls.queries.push({ deploymentKey: this.config.deploymentKey });
    callback(null, null);
  };

  const nativeCalls = { setLatestRollbackInfo: [], savedForRetry: [], recorded: [] };
  let pendingStatusReport = null;
  const native = {
    getConfiguration: async () => ({ deploymentKey: NATIVE_KEY, appVersion: "1.0.0", serverUrl: "https://example.invalid/" }),
    notifyApplicationReady: async () => {},
    getNewStatusReport: async () => pendingStatusReport,
    setLatestRollbackInfo: async (packageHash) => { nativeCalls.setLatestRollbackInfo.push(packageHash); },
    saveStatusReportForRetry: (statusReport) => { nativeCalls.savedForRetry.push(statusReport); },
    recordStatusReported: (statusReport) => { nativeCalls.recorded.push(statusReport); },
  };

  const module = { exports: { AcquisitionSdk: FakeSdk, getCurrentPackage: async () => null } };
  const appState = { addEventListener: () => ({ remove() {} }) };
  const flow = factory(module, native, {}, appState, { OS: "ios" }, () => {}, {}, undefined);

  return {
    flow,
    sdkCalls,
    nativeCalls,
    setStatusReport(statusReport) { pendingStatusReport = statusReport; },
    refuseReports(value) { refuseReports = value; },
  };
}

async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
}

function rollbackReport(extra = {}) {
  return {
    status: "DeploymentFailed",
    package: { label: "v1", packageHash: "rolled-back-hash", deploymentKey: "rolled-back-key" },
    ...extra,
  };
}

test("a rollback report is sent with the failed package's key and later update checks keep the configured key", async () => {
  const harness = loadReportFlow();
  harness.setStatusReport(rollbackReport());

  await harness.flow.notifyApplicationReady();
  await settle();
  await harness.flow.checkForUpdate();

  assert.deepEqual(harness.sdkCalls.reports, [{ deploymentKey: "rolled-back-key", status: "DeploymentFailed", label: "v1" }]);
  assert.deepEqual(harness.sdkCalls.queries, [{ deploymentKey: NATIVE_KEY }]);
});

test("a success report still makes later update checks use the installed package's key", async () => {
  const harness = loadReportFlow();
  harness.setStatusReport({ status: "DeploymentSucceeded", package: { label: "v2", packageHash: "h2", deploymentKey: "beta-key" } });

  await harness.flow.notifyApplicationReady();
  await settle();
  await harness.flow.checkForUpdate();

  assert.deepEqual(harness.sdkCalls.queries, [{ deploymentKey: "beta-key" }]);
});

test("a rollback whose send fails is counted once and saved for retry as counted", async () => {
  const harness = loadReportFlow();
  harness.setStatusReport(rollbackReport());
  harness.refuseReports(true);

  await harness.flow.notifyApplicationReady();
  await settle();

  assert.deepEqual(harness.nativeCalls.setLatestRollbackInfo, ["rolled-back-hash"]);
  assert.equal(harness.nativeCalls.savedForRetry.length, 1);
  assert.equal(harness.nativeCalls.savedForRetry[0].latestRollbackInfoRecorded, true);
  assert.equal(harness.nativeCalls.savedForRetry[0].status, "DeploymentFailed");
});

test("a resent rollback report that was already counted is not counted again", async () => {
  const harness = loadReportFlow();
  harness.setStatusReport(rollbackReport({ latestRollbackInfoRecorded: true }));

  await harness.flow.notifyApplicationReady();
  await settle();

  assert.deepEqual(harness.nativeCalls.setLatestRollbackInfo, []);
  assert.equal(harness.sdkCalls.reports.length, 1);
  assert.equal(harness.nativeCalls.recorded.length, 1);
});
