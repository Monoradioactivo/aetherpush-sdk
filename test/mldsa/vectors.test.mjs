import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { buildRunner, readVectors, runVectors } from "./vectors.mjs";

const vectors = readVectors();
const runner = buildRunner();
test.after(() => rmSync(runner.directory, { recursive: true, force: true }));

test("the vendored verifier compiles", (context) => {
  assert.equal(runner.status, 0, runner.diagnostics);
  if (runner.diagnostics.trim()) context.diagnostic(runner.diagnostics);
});

test("every known-answer and Node interop vector gets its expected result", () => {
  const result = runVectors(runner.output, vectors);
  assert.equal(result.status, 0, result.output);
  assert.equal(result.mismatches, 0, result.output);
  assert.equal(result.total, vectors.length);
  assert.equal(result.accepted, vectors.filter((vector) => vector.expected === "valid").length);
  assert.ok(result.accepted > 0);
});

test("the vector set holds each negative the card names", () => {
  const invalid = (prefix) => vectors.filter((vector) => vector.id.startsWith(prefix) && vector.expected === "invalid").length;
  assert.ok(invalid("acvp-context-") > 0);
  assert.ok(invalid("acvp-hashmldsa-") > 0);
  assert.equal(invalid("node-nonempty-context"), 1);
  assert.equal(invalid("node-truncated-signature"), 1);
  assert.equal(invalid("node-wrong-key"), 1);
  assert.ok(vectors.some((vector) => vector.id === "node-valid" && vector.expected === "valid"));
});

test("the runner reports a vector whose expectation is wrong", () => {
  const flipped = vectors.map((vector) => (vector.id === "node-valid" ? { ...vector, expected: "invalid" } : vector));
  const result = runVectors(runner.output, flipped);
  assert.notEqual(result.status, 0);
  assert.equal(result.mismatches, 1);
  assert.match(result.output, /MISMATCH node-valid expected=invalid/);
});
