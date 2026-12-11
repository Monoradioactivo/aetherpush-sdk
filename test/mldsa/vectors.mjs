import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PACKAGE_ROOT } from "./vendored.mjs";

const VECTORS = join(PACKAGE_ROOT, "test", "mldsa", "vectors");

const hex = (base64) => (base64.length === 0 ? "-" : Buffer.from(base64, "base64").toString("hex"));

export function readVectors() {
  const knownAnswer = JSON.parse(readFileSync(join(VECTORS, "known-answer.json"), "utf8"));
  const interop = JSON.parse(readFileSync(join(VECTORS, "interop.json"), "utf8"));
  return [
    ...knownAnswer.vectors.map((vector) => ({ ...vector, key: knownAnswer.keys[vector.key] })),
    ...interop.vectors,
  ];
}

export function readReleases() {
  return JSON.parse(readFileSync(join(VECTORS, "releases.json"), "utf8"));
}

export function vectorLines(vectors) {
  return vectors.map((vector) => [vector.id, vector.expected, hex(vector.key), hex(vector.message), hex(vector.signature)].join(" ")).join("\n") + "\n";
}

export function spawnOutput(result) {
  return `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? result.error.message : ""}`;
}

export function buildRunner(compiler = process.env.CC || "cc") {
  const directory = mkdtempSync(join(tmpdir(), "aether-mldsa65-"));
  const output = join(directory, "verify-vectors");
  const build = spawnSync(
    compiler,
    [
      "-std=c99",
      "-Wall",
      "-Wextra",
      "-Os",
      "-I",
      join(PACKAGE_ROOT, "native", "mldsa-native", "mldsa"),
      "-I",
      join(PACKAGE_ROOT, "native", "aether-mldsa65"),
      join(PACKAGE_ROOT, "test", "mldsa", "verify-vectors.c"),
      join(PACKAGE_ROOT, "native", "aether-mldsa65", "aether_mldsa65.c"),
      "-o",
      output,
    ],
    { encoding: "utf8" },
  );
  return { directory, output, status: build.status, diagnostics: spawnOutput(build) };
}

export function runVectors(runner, vectors) {
  const run = spawnSync(runner, [], { input: vectorLines(vectors), encoding: "utf8", maxBuffer: 1 << 24 });
  const summary = /vectors=(\d+) accepted=(\d+) mismatches=(\d+)/.exec(run.stdout);
  return {
    status: run.status,
    output: spawnOutput(run),
    total: summary ? Number(summary[1]) : -1,
    accepted: summary ? Number(summary[2]) : -1,
    mismatches: summary ? Number(summary[3]) : -1,
  };
}
