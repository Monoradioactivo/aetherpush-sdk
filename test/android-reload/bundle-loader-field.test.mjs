import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, "..", "..");
const JAVA_SOURCES = join(PACKAGE_ROOT, "android", "src", "main", "java", "com", "microsoft", "codepush", "react");
const CLASSES = mkdtempSync(join(tmpdir(), "aether-bundle-loader-field-"));
test.after(() => rmSync(CLASSES, { recursive: true, force: true }));

function runJdkTool(name, args) {
  const command = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", name) : name;
  const result = spawnSync(command, args, { encoding: "utf8" });
  assert.equal(result.status, 0, `${name} failed: ${result.error ?? result.stderr}`);
  return result.stdout;
}

function swapResults() {
  runJdkTool("javac", [
    "-d",
    CLASSES,
    join(JAVA_SOURCES, "CodePushBundleLoaderField.java"),
    join(HERE, "jvm", "BundleLoaderFieldJvmTest.java"),
  ]);
  const output = runJdkTool("java", ["-cp", CLASSES, "com.microsoft.codepush.react.BundleLoaderFieldJvmTest"]);
  return Object.fromEntries(output.trim().split("\n").map((line) => line.split("=")));
}

const results = swapResults();

test("the loader of React Native's host delegate is swapped", () => {
  assert.equal(results["react-native"], "jsBundleLoader");
});

test("the loader of Expo's host delegate is swapped", () => {
  assert.equal(results.expo, "_jsBundleLoader");
});

test("a host delegate without a known loader field is reported as not swappable", () => {
  assert.equal(results.unknown, "none");
});

test("a field with the right name and another type is not used", () => {
  assert.equal(results["other-type"], "none");
});
