import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { latestFromDistTags, newestSample, parseStableVersion, releaseWatchVerdict, sampleVersion } from "./react-native-release-watch.mjs";

const SAMPLES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "samples");

function pinned(sample, version) {
  return sampleVersion(sample, { dependencies: { "react-native": version } });
}

const samples = [pinned("AetherSmoke076", "0.76.9"), pinned("AetherSmoke089", "0.89.1"), pinned("AetherSmoke086", "0.86.0")];

test("a stable minor newer than the newest sample is reported", () => {
  const verdict = releaseWatchVerdict({ latest: "0.90.0", samples });
  assert.equal(verdict.report, true);
  assert.equal(verdict.latest, "0.90.0");
  assert.equal(verdict.newest.sample, "AetherSmoke089");
});

test("a new major is reported", () => {
  assert.equal(releaseWatchVerdict({ latest: "1.0.0", samples }).report, true);
});

test("a patch of the newest sample's minor is not reported", () => {
  assert.equal(releaseWatchVerdict({ latest: "0.89.4", samples }).report, false);
});

test("the newest sample's own version is not reported", () => {
  assert.equal(releaseWatchVerdict({ latest: "0.89.1", samples }).report, false);
});

test("a release candidate on latest is not reported", () => {
  const verdict = releaseWatchVerdict({ latest: "0.90.0-rc.1", samples });
  assert.equal(verdict.report, false);
  assert.match(verdict.reason, /not a stable version/);
});

test("dist-tags without a string latest are an error, not a silent pass", () => {
  for (const tags of [{}, null, undefined, { latest: "" }, { latest: 89 }, { error: "Not found" }]) {
    assert.throws(() => latestFromDistTags(tags), /no latest version/);
  }
});

test("dist-tags with a latest version return it", () => {
  assert.equal(latestFromDistTags({ latest: "0.89.1", next: "0.90.0-rc.0" }), "0.89.1");
});

test("minors compare as numbers, not text", () => {
  const verdict = releaseWatchVerdict({ latest: "0.100.0", samples: [pinned("AetherSmoke099", "0.99.0")] });
  assert.equal(verdict.report, true);
});

test("the newest sample is chosen by minor, then patch", () => {
  const newest = newestSample([pinned("A", "0.88.2"), pinned("B", "0.88.10"), pinned("C", "0.87.9")]);
  assert.equal(newest.sample, "B");
});

test("a sample without an exact stable pin fails loudly", () => {
  assert.throws(() => pinned("Ranged", "^0.89.0"), /exact stable version/);
  assert.throws(() => sampleVersion("Missing", { dependencies: {} }), /exact stable version/);
});

test("no samples is an error, not a silent pass", () => {
  assert.throws(() => releaseWatchVerdict({ latest: "0.90.0", samples: [] }), /no sample/);
});

test("parseStableVersion rejects prereleases and ranges", () => {
  assert.equal(parseStableVersion("0.89.0-rc.5"), null);
  assert.equal(parseStableVersion("~0.89.1"), null);
  assert.deepEqual(parseStableVersion("0.89.1"), { major: 0, minor: 89, patch: 1, text: "0.89.1" });
});

test("every checked-in sample pins an exact stable react-native", () => {
  const checkedIn = readdirSync(SAMPLES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => sampleVersion(entry.name, JSON.parse(readFileSync(join(SAMPLES_DIR, entry.name, "package.json"), "utf8"))));
  assert.ok(checkedIn.length >= 1);
});
