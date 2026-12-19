import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { NATIVE_SOURCE_FILES, PACKAGE_ROOT, VENDORED_FILES, gitBlobId, listFiles } from "../mldsa/vendored.mjs";
import {
  ZIP_ARCHIVE_BLOBS,
  ZIP_ARCHIVE_FILES,
  ZIP_ARCHIVE_PATH,
  ZIP_ARCHIVE_RECORD,
  ZIP_ARCHIVE_REPOSITORY,
  ZIP_ARCHIVE_ROOT,
  ZIP_ARCHIVE_TAG,
} from "./vendored-zip-archive.mjs";

const manifest = readFileSync(join(PACKAGE_ROOT, "Package.swift"), "utf8");

function topLevelSources(directory) {
  return readdirSync(join(PACKAGE_ROOT, directory), { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(h|m|mm)$/.test(entry.name))
    .map((entry) => `${directory}/${entry.name}`);
}

test("the vendored SSZipArchive tree holds exactly the files of the pinned upstream tag", () => {
  assert.deepEqual(listFiles(ZIP_ARCHIVE_ROOT), [...ZIP_ARCHIVE_FILES, ZIP_ARCHIVE_RECORD].sort());
  const mismatched = ZIP_ARCHIVE_FILES.filter(
    (file) => gitBlobId(join(ZIP_ARCHIVE_ROOT, file)) !== ZIP_ARCHIVE_BLOBS[file],
  );
  assert.deepEqual(mismatched, []);
  const record = readFileSync(join(ZIP_ARCHIVE_ROOT, ZIP_ARCHIVE_RECORD), "utf8");
  assert.ok(record.includes(`${ZIP_ARCHIVE_REPOSITORY}/tree/${ZIP_ARCHIVE_TAG}/SSZipArchive`));
});

test("package.json and react-native.config.js give React Native the name the Swift package and its product use", () => {
  const { name } = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")).swiftpmConfig;
  assert.equal(createRequire(import.meta.url)(join(PACKAGE_ROOT, "react-native.config.js")).spm.name, name);
  assert.match(manifest, new RegExp(`Package\\(\\s*name: "${name}"`));
  assert.match(manifest, new RegExp(`\\.library\\(name: "${name}"`));
});

test("the npm package ships every file the Swift package compiles", () => {
  const pack = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: PACKAGE_ROOT, encoding: "utf8" });
  assert.equal(pack.status, 0, `${pack.stderr ?? ""}${pack.error ? pack.error.message : ""}`);
  const packed = new Set(JSON.parse(pack.stdout)[0].files.map((file) => file.path));
  const required = [
    "Package.swift",
    "ios/PrivacyInfo.xcprivacy",
    ...listFiles(join(PACKAGE_ROOT, "ios", "SwiftPackage")).map((file) => `ios/SwiftPackage/${file}`),
    ...topLevelSources("ios/CodePush"),
    ...ZIP_ARCHIVE_FILES.map((file) => `${ZIP_ARCHIVE_PATH}/${file}`),
    ...VENDORED_FILES.map((file) => `native/mldsa-native/${file}`),
    ...NATIVE_SOURCE_FILES.filter((file) => file.startsWith("native/")),
  ];
  assert.deepEqual(required.filter((file) => !packed.has(file)), []);
});
