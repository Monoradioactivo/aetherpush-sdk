import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compatibilityCases } from "./compatibility.mjs";
import { JAVA_SOURCES, LIBRARY_NAME, buildMlDsa65Library, run, tool } from "./jvm-host.mjs";
import { PACKAGE_ROOT, listFiles } from "./vendored.mjs";
import { readReleases } from "./vectors.mjs";

const ANDROID_STAND_INS = join(PACKAGE_ROOT, "test", "mldsa", "android");
const STAND_IN_PACKAGE = "com/microsoft/codepush/react/";
const REACT_FACING_STAND_INS = ["CodePushUtils.java", "CodePushUpdateUtils.java"];
const VERIFIER_SOURCES = [
  "CodePushReleaseVerifier.java",
  "CodePushKeyConfiguration.java",
  "CodePushSignaturePolicy.java",
  "CodePushMlDsa65.java",
  "CodePushSignatureRejectedException.java",
  "CodePushUnknownException.java",
  "CodePushConstants.java",
];
const SIGNATURE_FILE = join("CodePush", ".codepushrelease");
const MAX_SIGNATURE_FILE_BYTES = 64 * 1024;
const ML_DSA_65_OID = Buffer.from("0609608648016503040312", "hex");

const WORK = mkdtempSync(join(tmpdir(), "aether-mldsa65-android-"));
test.after(() => rmSync(WORK, { recursive: true, force: true }));
const libraryDirectory = join(WORK, "lib");
const classes = join(WORK, "classes");

function base64Url(value) {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

function signRs256(header, claims, privateKey) {
  const signingInput = `${base64Url(header)}.${base64Url(claims)}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput, "ascii"), privateKey);
  return `${signingInput}.${signature.toString("base64url")}`;
}

function pem(der) {
  const body = der.toString("base64").match(/.{1,64}/g).join("\n");
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----\n`;
}

function derFromPem(key) {
  return Buffer.from(key.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\s/g, ""), "base64");
}

function derElement(tag, content) {
  const length = content.length < 0x80 ? Buffer.from([content.length]) : Buffer.from([0x81, content.length]);
  return Buffer.concat([Buffer.from([tag]), length, content]);
}

function payload(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

function androidOnlyCases() {
  const { contentHash, publicKeys, tokens } = readReleases();
  const signer = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const signerKey = signer.publicKey.export({ type: "spki", format: "pem" });
  const ecKey = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" });
  const shortMlDsaKey = pem(derElement(0x30, Buffer.concat([derElement(0x30, ML_DSA_65_OID), derElement(0x03, Buffer.alloc(33))])));
  const rsaKeyWithTrailingByte = pem(Buffer.concat([derFromPem(publicKeys.rsa), Buffer.from([0])]));
  const nested = payload(tokens.dual).sigs[0];
  const outer = (sigs) => signRs256({ alg: "RS256" }, { claimVersion: "1.1.0", contentHash, sigs }, signer.privateKey);
  const padded = (token, length) => token + " ".repeat(length - token.length);

  const rejected = (reason) => ({ expected: "rejected", expectedDetail: reason });
  const installs = { expected: "installs" };
  const rsaBinary = { legacyKey: publicKeys.rsa };
  const legacyKeyBinary = (legacyKey) => ({ legacyKey, token: tokens.rsaOnly, ...installs });
  const misconfigured = (additional, reason) => ({ ...rsaBinary, ...additional, token: tokens.rsaOnly, ...rejected(reason) });
  const rsaRelease = (writeSignature, outcome) => ({ ...rsaBinary, writeSignature, ...outcome });
  const signerBinary = (header, claims, outcome) => ({ legacyKey: signerKey, token: signRs256(header, claims, signer.privateKey), ...outcome });
  const mlDsaOnlyBinary = (token, outcome) => ({ additionalKind: "array", additionalKeys: [publicKeys.mlDsa], token, ...outcome });
  const writeSignature = (contents) => (folder) => writeFileSync(join(folder, SIGNATURE_FILE), contents, "ascii");
  const notRegularFile = "its signature is not a regular file";
  const noConfiguredRs256 = "no RS256 signature from a configured key covers its contents";
  const malformedSigs = "its signature carries a malformed sigs claim";

  const cases = [
    ["rsa legacy key with CRLF line endings, rsaOnly release", legacyKeyBinary(publicKeys.rsa.replace(/\n/g, "\r\n"))],
    ["rsa legacy key with its lines collapsed to spaces, rsaOnly release", legacyKeyBinary(publicKeys.rsa.trim().split("\n").join(" "))],
    ["rsa legacy key with indented lines, rsaOnly release", legacyKeyBinary(publicKeys.rsa.split("\n").map((line) => `    ${line}`).join("\n"))],
    ["rsa legacy key without a trailing newline, rsaOnly release", legacyKeyBinary(publicKeys.rsa.trimEnd())],
    ["rsa legacy key followed by trailing data, rsaOnly release", legacyKeyBinary(rsaKeyWithTrailingByte)],
    ["rsa binary with a non-key additional entry, rsaOnly release", misconfigured({ additionalKind: "array", additionalKeys: ["not-a-key"] }, "a public key is not a DER SubjectPublicKeyInfo")],
    ["rsa binary with an empty additional entry, rsaOnly release", misconfigured({ additionalKind: "array", additionalKeys: [""] }, "element 0 of AetherAdditionalPublicKeys is empty")],
    ["rsa binary with a wrongly sized ML-DSA-65 additional key, rsaOnly release", misconfigured({ additionalKind: "array", additionalKeys: [shortMlDsaKey] }, "an ML-DSA-65 public key has an unexpected encoding")],
    ["rsa binary with an EC P-256 additional key, rsaOnly release", misconfigured({ additionalKind: "array", additionalKeys: [ecKey] }, "a public key names an unsupported algorithm")],
    ["rsa binary with an additional key followed by trailing data, rsaOnly release", misconfigured({ additionalKind: "array", additionalKeys: [rsaKeyWithTrailingByte] }, "a public key holds data after its key structure")],
    ["rsa binary with a non-string additional entry, rsaOnly release", misconfigured({ additionalKind: "array", additionalKeys: [7] }, "element 0 of AetherAdditionalPublicKeys is not a string")],
    ["rsa binary with additional keys declared as a string, rsaOnly release", misconfigured({ additionalKind: "string", additionalKeys: [publicKeys.mlDsa] }, "AetherAdditionalPublicKeys must be a string-array resource")],
    ["binary whose only key source is additional keys declared as a string, mlDsaOnly release", { additionalKind: "string", additionalKeys: [publicKeys.mlDsa], token: tokens.mlDsaOnly, ...rejected("AetherAdditionalPublicKeys must be a string-array resource") }],
    ["rsa binary, signature path is a symlink to a valid rsaOnly token", rsaRelease((folder) => {
      const target = join(folder, "elsewhere");
      writeFileSync(target, tokens.rsaOnly, "ascii");
      symlinkSync(target, join(folder, SIGNATURE_FILE));
    }, rejected(notRegularFile))],
    ["rsa binary, signature path is a directory", rsaRelease((folder) => mkdirSync(join(folder, SIGNATURE_FILE)), rejected(notRegularFile))],
    ["rsa binary, CodePush is a regular file", rsaRelease((folder) => {
      rmSync(join(folder, "CodePush"), { recursive: true });
      writeFileSync(join(folder, "CodePush"), tokens.rsaOnly, "ascii");
    }, rejected("no signature was found"))],
    ["rsa binary, rsaOnly token padded with spaces to one byte over the size cap", rsaRelease(writeSignature(padded(tokens.rsaOnly, MAX_SIGNATURE_FILE_BYTES + 1)), rejected("its signature file is too large"))],
    ["rsa binary, rsaOnly token padded with spaces to exactly the size cap", rsaRelease(writeSignature(padded(tokens.rsaOnly, MAX_SIGNATURE_FILE_BYTES)), installs)],
    ["rsa binary, rsaOnly token followed by CRLF", rsaRelease(writeSignature(`${tokens.rsaOnly}\r\n`), installs)],
    ["rsaAndMlDsa binary, dual release whose announced hash differs from its contents", { legacyKey: publicKeys.rsa, additionalKind: "array", additionalKeys: [publicKeys.mlDsa], token: tokens.dual, announcedHash: "f".repeat(64), ...rejected("do not match the announced package hash") }],
    ["RS256 binary, release with claimVersion 1.0.0", signerBinary({ alg: "RS256" }, { claimVersion: "1.0.0", contentHash }, installs)],
    ["RS256 binary, release without claimVersion", signerBinary({ alg: "RS256" }, { contentHash }, installs)],
    ["RS256 binary, release with a crit header", signerBinary({ alg: "RS256", crit: ["exp"], exp: 4102444800 }, { claimVersion: "1.0.0", contentHash }, rejected(noConfiguredRs256))],
    ["RS256 binary, release with claimVersion 2.0.0", signerBinary({ alg: "RS256" }, { claimVersion: "2.0.0", contentHash }, rejected(noConfiguredRs256))],
    ["RS256 binary, release whose sigs claim is a string", signerBinary({ alg: "RS256" }, { claimVersion: "1.1.0", contentHash, sigs: nested }, rejected(malformedSigs))],
    ["mlDsaOnly binary, unauthenticated outer carrying the valid nested signature", mlDsaOnlyBinary(outer([nested]), installs)],
    ["mlDsaOnly binary, outer sigs with eight entries", mlDsaOnlyBinary(outer(Array(8).fill(nested)), installs)],
    ["mlDsaOnly binary, outer sigs with nine entries", mlDsaOnlyBinary(outer(Array(9).fill(nested)), rejected(malformedSigs))],
    ["mlDsaOnly binary, outer sigs with an entry over 16 KiB", mlDsaOnlyBinary(outer([nested, "x".repeat(16 * 1024 + 1)]), rejected(malformedSigs))],
  ];
  const names = cases.map(([name]) => name);
  assert.equal(new Set(names).size, names.length, "every Android-only case needs its own name");
  return cases.map(([name, testCase]) => ({ contentHash, ...testCase, name: `${name}: ${testCase.expected}` }));
}

function compatibilityCase(testCase) {
  const additionalKeys = testCase.info.AetherAdditionalPublicKeys ?? [];
  return {
    name: testCase.name,
    expected: testCase.expected,
    contentHash: testCase.contentHash,
    legacyKey: testCase.info.CodePushPublicKey,
    additionalKind: additionalKeys.length === 0 ? "none" : "array",
    additionalKeys,
    token: testCase.token,
  };
}

function encodeElement(element) {
  return typeof element === "string" ? `s:${Buffer.from(element, "utf8").toString("base64")}` : `i:${element}`;
}

function caseLine(runDirectory, testCase, index) {
  const packageFolder = join(runDirectory, String(index));
  mkdirSync(join(packageFolder, "CodePush"), { recursive: true });
  if (testCase.writeSignature) {
    testCase.writeSignature(packageFolder);
  } else if (testCase.token !== null && testCase.token !== undefined) {
    writeFileSync(join(packageFolder, SIGNATURE_FILE), testCase.token, "ascii");
  }
  const additionalKeys = testCase.additionalKeys ?? [];
  return [
    testCase.name,
    testCase.expected,
    testCase.contentHash,
    testCase.announcedHash ?? testCase.contentHash,
    packageFolder,
    testCase.legacyKey === undefined ? "-" : Buffer.from(testCase.legacyKey, "utf8").toString("base64"),
    testCase.additionalKind ?? "none",
    additionalKeys.length === 0 ? "-" : additionalKeys.map(encodeElement).join(","),
    testCase.expectedDetail === undefined ? "-" : Buffer.from(testCase.expectedDetail, "utf8").toString("base64"),
  ].join("\t");
}

function runCases(cases) {
  const runDirectory = mkdtempSync(join(WORK, "run-"));
  const casesFile = join(runDirectory, "cases.tsv");
  writeFileSync(casesFile, cases.map((testCase, index) => caseLine(runDirectory, testCase, index)).join("\n") + "\n");
  return run(tool("java"), [`-Djava.library.path=${libraryDirectory}`, "-cp", classes, "com.microsoft.codepush.react.ReleaseVerifierHost", casesFile]);
}

test("the real Android release verifier and key configuration build on the host JDK", () => {
  const standIns = listFiles(ANDROID_STAND_INS).filter((path) => path.endsWith(".java"));
  const realSources = new Set(readdirSync(JAVA_SOURCES));
  const replacedRealSources = standIns
    .filter((path) => path.startsWith(STAND_IN_PACKAGE))
    .map((path) => path.slice(STAND_IN_PACKAGE.length))
    .filter((name) => realSources.has(name) && !REACT_FACING_STAND_INS.includes(name));
  assert.deepEqual(replacedRealSources, [], "a stand-in may replace only the React-facing helpers; compile any other SDK class from android/src");

  mkdirSync(libraryDirectory);
  const library = buildMlDsa65Library(libraryDirectory);
  assert.equal(library.status, 0, library.output);
  assert.ok(existsSync(join(libraryDirectory, LIBRARY_NAME)));

  const compile = run(tool("javac"), [
    "-d",
    classes,
    ...VERIFIER_SOURCES.map((name) => join(JAVA_SOURCES, name)),
    ...standIns.map((path) => join(ANDROID_STAND_INS, path)),
  ]);
  assert.equal(compile.status, 0, compile.output);
});

test("the stand-in reads the signature where the real CodePushUpdateUtils does", () => {
  const source = readFileSync(join(JAVA_SOURCES, "CodePushUpdateUtils.java"), "utf8");
  const method = /public static String getSignatureFilePath\(String updateFolderPath\) \{([\s\S]*?)\n    \}/.exec(source);
  assert.ok(method, "getSignatureFilePath not found in CodePushUpdateUtils.java");
  assert.equal(
    method[1].replace(/\s/g, ""),
    "returnCodePushUtils.appendPathComponent(CodePushUtils.appendPathComponent(updateFolderPath,CodePushConstants.CODE_PUSH_FOLDER_PREFIX),CodePushConstants.BUNDLE_JWT_FILE);",
  );
});

function assertEveryCasePasses(t, cases) {
  const result = runCases(cases);
  for (const line of result.output.split("\n").filter((line) => /^(PASS|FAIL) /.test(line))) {
    t.diagnostic(line);
  }
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, new RegExp(`cases=${cases.length} failures=0`));
}

test("every SDK-B compatibility case and negative release gets its expected outcome on Android", (t) => {
  assertEveryCasePasses(t, compatibilityCases().map(compatibilityCase));
});

test("misconfigured keys, signature file shapes, claim checks and nested sigs limits get their expected outcome on Android", (t) => {
  assertEveryCasePasses(t, androidOnlyCases());
});
