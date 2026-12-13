import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { PACKAGE_ROOT } from "./vendored.mjs";
import { spawnOutput } from "./vectors.mjs";

export const JAVA_SOURCES = join(PACKAGE_ROOT, "android", "src", "main", "java", "com", "microsoft", "codepush", "react");
export const LIBRARY_NAME = process.platform === "darwin" ? "libaetherpush_mldsa65.dylib" : "libaetherpush_mldsa65.so";

function javaHome() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const settings = spawnSync("java", ["-XshowSettings:properties", "-version"], { encoding: "utf8" });
  const match = /java\.home = (.+)/.exec(settings.stderr ?? "");
  assert.ok(match, "set JAVA_HOME or put a JDK's java on PATH");
  return match[1].trim();
}

export const JAVA_HOME = javaHome();
export const tool = (name) => join(JAVA_HOME, "bin", name);
const platformInclude = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux";

export function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1 << 24 });
  return { status: result.status, output: spawnOutput(result) };
}

export function buildMlDsa65Library(libraryDirectory) {
  return run(process.env.CC || "cc", [
    "-shared",
    "-fPIC",
    "-Os",
    "-std=c99",
    "-Wall",
    "-Wextra",
    "-fvisibility=hidden",
    "-I",
    join(JAVA_HOME, "include"),
    "-I",
    join(JAVA_HOME, "include", platformInclude),
    "-I",
    join(PACKAGE_ROOT, "native", "mldsa-native", "mldsa"),
    join(PACKAGE_ROOT, "android", "src", "main", "cpp", "aether_mldsa65_jni.c"),
    "-o",
    join(libraryDirectory, LIBRARY_NAME),
  ]);
}
