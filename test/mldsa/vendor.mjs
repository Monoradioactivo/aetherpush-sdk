import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MLDSA_NATIVE_COMMIT, VENDORED_BLOBS, VENDORED_FILES, VENDORED_RECORD, VENDORED_ROOT, gitBlobId } from "./vendored.mjs";

const checkout = process.argv[2];
if (!checkout) {
  console.error("usage: node test/mldsa/vendor.mjs <mldsa-native checkout>");
  process.exit(2);
}
const source = resolve(checkout);
const git = (...args) => execFileSync("git", ["-C", source, ...args], { encoding: "utf8" }).trim();

const head = git("rev-parse", "HEAD");
if (head !== MLDSA_NATIVE_COMMIT) {
  console.error(`checkout is at ${head}, expected ${MLDSA_NATIVE_COMMIT}`);
  process.exit(1);
}
const dirty = git("status", "--porcelain", "--", ...VENDORED_FILES);
if (dirty) {
  console.error(`checkout has local changes:\n${dirty}`);
  process.exit(1);
}

const record = join(VENDORED_ROOT, VENDORED_RECORD);
const recordContents = existsSync(record) ? readFileSync(record) : null;
rmSync(VENDORED_ROOT, { recursive: true, force: true });
for (const file of VENDORED_FILES) {
  const target = join(VENDORED_ROOT, file);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(source, file), target);
}
if (recordContents) writeFileSync(record, recordContents);

const mismatched = VENDORED_FILES.filter((file) => gitBlobId(join(VENDORED_ROOT, file)) !== VENDORED_BLOBS[file]);
console.log(`files=${VENDORED_FILES.length} blob-mismatches=${mismatched.length}${mismatched.length ? `\n${mismatched.join("\n")}` : ""}`);
process.exit(mismatched.length === 0 ? 0 : 1);
