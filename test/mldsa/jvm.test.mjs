import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PACKAGE_ROOT } from "./vendored.mjs";
import { readVectors, spawnOutput, vectorLines } from "./vectors.mjs";

const JAVA_SOURCES = join(PACKAGE_ROOT, "android", "src", "main", "java", "com", "microsoft", "codepush", "react");
function javaHome() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const settings = spawnSync("java", ["-XshowSettings:properties", "-version"], { encoding: "utf8" });
  const match = /java\.home = (.+)/.exec(settings.stderr ?? "");
  assert.ok(match, "set JAVA_HOME or put a JDK's java on PATH");
  return match[1].trim();
}

const JAVA_HOME = javaHome();
const WORK = mkdtempSync(join(tmpdir(), "aether-mldsa65-jvm-"));
test.after(() => rmSync(WORK, { recursive: true, force: true }));
const tool = (name) => join(JAVA_HOME, "bin", name);
const platformInclude = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux";
const libraryName = process.platform === "darwin" ? "libaetherpush_mldsa65.dylib" : "libaetherpush_mldsa65.so";
const libraryDirectory = join(WORK, "lib");
const emptyLibraryDirectory = join(WORK, "empty");
const classes = join(WORK, "classes");

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1 << 24 });
  return { status: result.status, output: spawnOutput(result) };
}

function runJava(libraryPath, ...args) {
  return run(tool("java"), [`-Djava.library.path=${libraryPath}`, "-cp", classes, "com.microsoft.codepush.react.MlDsa65JvmTest", ...args]);
}

test("the JNI library and the ML-DSA-65 Java classes build on the host JDK", () => {
  mkdirSync(libraryDirectory);
  mkdirSync(emptyLibraryDirectory);
  const library = run(process.env.CC || "cc", [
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
    join(libraryDirectory, libraryName),
  ]);
  assert.equal(library.status, 0, library.output);
  assert.ok(existsSync(join(libraryDirectory, libraryName)));

  const compile = run(tool("javac"), [
    "-d",
    classes,
    join(JAVA_SOURCES, "CodePushMlDsa65.java"),
    join(JAVA_SOURCES, "CodePushSignaturePolicy.java"),
    join(JAVA_SOURCES, "CodePushSignatureRejectedException.java"),
    join(PACKAGE_ROOT, "test", "mldsa", "jvm", "MlDsa65JvmTest.java"),
  ]);
  assert.equal(compile.status, 0, compile.output);
});

test("the Android ML-DSA-65 path through JNI gets every vector's expected result", () => {
  const vectors = readVectors();
  const lines = join(WORK, "vectors.txt");
  writeFileSync(lines, vectorLines(vectors));
  const result = runJava(libraryDirectory, "vectors", lines);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, new RegExp(`vectors=${vectors.length} accepted=${vectors.filter((vector) => vector.expected === "valid").length} mismatches=0`));
});

test("the Android signature policy requires one valid signature per held algorithm", () => {
  const result = runJava(libraryDirectory, "policy");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /policy-failures=0/);
});

test("a missing ML-DSA-65 library rejects the update instead of skipping verification", () => {
  const result = runJava(emptyLibraryDirectory, "missing-library");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /missing-library=rejected cached=true message=The ML-DSA-65 verifier library could not be loaded/);
});
