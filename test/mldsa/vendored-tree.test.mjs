import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  NATIVE_SOURCE_FILES,
  PACKAGE_ROOT,
  VENDORED_BLOBS,
  VENDORED_FILES,
  VENDORED_RECORD,
  VENDORED_ROOT,
  gitBlobId,
  listFiles,
} from "./vendored.mjs";

test("the vendored mldsa-native tree holds exactly the pinned files", () => {
  assert.deepEqual(listFiles(VENDORED_ROOT), [...VENDORED_FILES, VENDORED_RECORD].sort());
});

test("every vendored file has the git blob id it has at the pinned upstream commit", () => {
  const mismatched = VENDORED_FILES.filter((file) => gitBlobId(join(VENDORED_ROOT, file)) !== VENDORED_BLOBS[file]);
  assert.deepEqual(mismatched, []);
});

test("the npm package ships every vendored and native source file and no test file", () => {
  const pack = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: PACKAGE_ROOT, encoding: "utf8" });
  assert.equal(pack.status, 0, `${pack.stderr ?? ""}${pack.error ? pack.error.message : ""}`);
  const packed = new Set(JSON.parse(pack.stdout)[0].files.map((file) => file.path));
  const required = [...VENDORED_FILES.map((file) => `native/mldsa-native/${file}`), ...NATIVE_SOURCE_FILES];
  assert.deepEqual(required.filter((file) => !packed.has(file)), []);
  assert.deepEqual([...packed].filter((file) => file.startsWith("test/")), []);
});
