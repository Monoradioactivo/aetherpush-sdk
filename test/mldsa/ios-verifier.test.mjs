import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compatibilityCases } from "./compatibility.mjs";
import { PACKAGE_ROOT } from "./vendored.mjs";
import { spawnOutput } from "./vectors.mjs";

const WORK = mkdtempSync(join(tmpdir(), "aether-mldsa65-ios-"));
test.after(() => rmSync(WORK, { recursive: true, force: true }));
const HOST = join(WORK, "release-verifier-host");

test("the iOS release verifier builds for the host with the vendored ML-DSA-65 code", () => {
  const build = spawnSync(
    "xcrun",
    [
      "clang",
      "-fobjc-arc",
      "-Os",
      "-Wall",
      "-I",
      join(PACKAGE_ROOT, "test", "mldsa", "ios"),
      "-I",
      join(PACKAGE_ROOT, "ios", "CodePush"),
      "-I",
      join(PACKAGE_ROOT, "native", "mldsa-native", "mldsa"),
      join(PACKAGE_ROOT, "ios", "CodePush", "CodePushReleaseVerifier.m"),
      join(PACKAGE_ROOT, "native", "aether-mldsa65", "aether_mldsa65.c"),
      join(PACKAGE_ROOT, "test", "mldsa", "ios", "ReleaseVerifierHost.m"),
      "-framework",
      "Foundation",
      "-framework",
      "Security",
      "-o",
      HOST,
    ],
    { encoding: "utf8" },
  );
  assert.equal(build.status, 0, spawnOutput(build));
});

test("every SDK-B compatibility case and negative release gets its expected outcome on iOS", () => {
  const cases = compatibilityCases();
  const casesFile = join(WORK, "cases.json");
  writeFileSync(casesFile, JSON.stringify(cases));
  const run = spawnSync(HOST, [casesFile], { encoding: "utf8" });
  assert.equal(run.status, 0, spawnOutput(run));
  assert.match(run.stdout, new RegExp(`cases=${cases.length} failures=0`));
});
