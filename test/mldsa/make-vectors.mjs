import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCES = {
  wycheproof: {
    url: "https://github.com/C2SP/wycheproof/blob/7a325932231bd7a724c791c8b0d65ea4d6d2f435/testvectors_v1/mldsa_65_verify_test.json",
    sha256: "1ca235f61928421a173a171780beb00264ae9155dc33c52a11e1766cc7979034",
  },
  acvpPrompt: {
    url: "https://github.com/usnistgov/ACVP-Server/blob/975de31eb83d87039ec88934fdc47d8c312b892d/gen-val/json-files/ML-DSA-sigVer-FIPS204/prompt.json",
    sha256: "e2cba4589389756fa0bea1a7e6837138bf0a81f9d14234c9ee8f6d33caa1654e",
  },
  acvpExpected: {
    url: "https://github.com/usnistgov/ACVP-Server/blob/975de31eb83d87039ec88934fdc47d8c312b892d/gen-val/json-files/ML-DSA-sigVer-FIPS204/expectedResults.json",
    sha256: "e1d84ef1b2f35196278ab0b0ed6a46ec62cc03d2dfa92c564199e1999bfb8ea6",
  },
};

const OUTPUT = fileURLToPath(new URL("./vectors/", import.meta.url));
const CONTENT_HASH = crypto.createHash("sha256").update("aetherpush-sdk ML-DSA-65 test release").digest("hex");
const ML_DSA_65_SPKI_BYTES = 1974;
const ML_DSA_65_SPKI_PREFIX_BYTES = 22;

const [wycheproofPath, acvpPromptPath, acvpExpectedPath] = process.argv.slice(2);
if (!wycheproofPath || !acvpPromptPath || !acvpExpectedPath) {
  console.error("usage: node test/mldsa/make-vectors.mjs <wycheproof mldsa_65_verify_test.json> <ACVP ML-DSA-sigVer prompt.json> <ACVP expectedResults.json>");
  process.exit(2);
}

function readPinned(file, source) {
  const bytes = fs.readFileSync(file);
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  if (digest !== source.sha256) {
    throw new Error(`${file} has SHA-256 ${digest}, expected ${source.sha256} (${source.url})`);
  }
  return JSON.parse(bytes.toString("utf8"));
}

const base64 = (hex) => Buffer.from(hex ?? "", "hex").toString("base64");
const base64url = (value) => Buffer.from(value).toString("base64url");
const jsonPart = (value) => base64url(JSON.stringify(value));

function knownAnswerVectors() {
  const keys = [];
  const keyIndex = new Map();
  const indexOfKey = (hex) => {
    if (!keyIndex.has(hex)) {
      keyIndex.set(hex, keys.length);
      keys.push(base64(hex));
    }
    return keyIndex.get(hex);
  };
  const vectors = [];

  const wycheproof = readPinned(wycheproofPath, SOURCES.wycheproof);
  for (const group of wycheproof.testGroups) {
    for (const test of group.tests) {
      const hasContext = typeof test.ctx === "string" && test.ctx.length > 0;
      vectors.push({
        id: `wycheproof-${test.tcId}`,
        expected: test.result === "valid" && !hasContext ? "valid" : "invalid",
        key: indexOfKey(group.publicKey),
        message: base64(test.msg),
        signature: base64(test.sig),
      });
    }
  }

  const prompt = readPinned(acvpPromptPath, SOURCES.acvpPrompt);
  const expected = readPinned(acvpExpectedPath, SOURCES.acvpExpected);
  const passed = new Map();
  for (const group of expected.testGroups) for (const test of group.tests) passed.set(test.tcId, test.testPassed);
  for (const group of prompt.testGroups) {
    if (group.parameterSet !== "ML-DSA-65" || group.signatureInterface !== "external") continue;
    for (const test of group.tests) {
      if (passed.get(test.tcId) !== true) continue;
      const hasContext = typeof test.context === "string" && test.context.length > 0;
      if (group.preHash === "pure" && !hasContext) continue;
      vectors.push({
        id: group.preHash === "pure" ? `acvp-context-${test.tcId}` : `acvp-hashmldsa-${test.hashAlg}-${test.tcId}`,
        expected: "invalid",
        key: indexOfKey(test.pk),
        message: base64(test.message),
        signature: base64(test.signature),
      });
    }
  }

  return { sources: SOURCES, keys, vectors };
}

function rawMlDsaKey(publicKey) {
  const der = publicKey.export({ type: "spki", format: "der" });
  if (der.length !== ML_DSA_65_SPKI_BYTES) throw new Error(`unexpected ML-DSA-65 SPKI length ${der.length}`);
  return der.subarray(ML_DSA_65_SPKI_PREFIX_BYTES);
}

function signMlDsa(claims, privateKey, options = {}) {
  const signingInput = `${jsonPart(options.header ?? { alg: "ML-DSA-65" })}.${jsonPart(claims)}`;
  const key = options.context ? { key: privateKey, context: options.context } : privateKey;
  let signature = crypto.sign(null, Buffer.from(signingInput, "ascii"), key);
  if (options.truncate) signature = signature.subarray(0, signature.length - 1);
  return { signingInput, signature, token: `${signingInput}.${base64url(signature)}` };
}

function signRs256(claims, privateKey) {
  const signingInput = `${jsonPart({ alg: "RS256", typ: "JWT" })}.${jsonPart(claims)}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput, "ascii"), privateKey);
  return `${signingInput}.${base64url(signature)}`;
}

function interopVectorsAndReleases() {
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const otherRsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const mlDsa = crypto.generateKeyPairSync("ml-dsa-65");
  const otherMlDsa = crypto.generateKeyPairSync("ml-dsa-65");
  const issuedAt = 1765411200;

  const nestedClaims = { claimVersion: "1.1.0", contentHash: CONTENT_HASH };
  const valid = signMlDsa(nestedClaims, mlDsa.privateKey);
  const withContext = signMlDsa(nestedClaims, mlDsa.privateKey, { context: Buffer.from("aetherpush") });
  const truncated = signMlDsa(nestedClaims, mlDsa.privateKey, { truncate: true });
  const otherKey = signMlDsa(nestedClaims, otherMlDsa.privateKey);
  const tamperedInput = Buffer.from(valid.signingInput, "ascii");
  tamperedInput[tamperedInput.length - 1] ^= 1;

  const mlDsaKey = rawMlDsaKey(mlDsa.publicKey).toString("base64");
  const interop = [
    { id: "node-valid", expected: "valid", key: mlDsaKey, message: Buffer.from(valid.signingInput, "ascii").toString("base64"), signature: valid.signature.toString("base64") },
    { id: "node-tampered-message", expected: "invalid", key: mlDsaKey, message: tamperedInput.toString("base64"), signature: valid.signature.toString("base64") },
    { id: "node-nonempty-context", expected: "invalid", key: mlDsaKey, message: Buffer.from(withContext.signingInput, "ascii").toString("base64"), signature: withContext.signature.toString("base64") },
    { id: "node-truncated-signature", expected: "invalid", key: mlDsaKey, message: Buffer.from(truncated.signingInput, "ascii").toString("base64"), signature: truncated.signature.toString("base64") },
    { id: "node-wrong-key", expected: "invalid", key: rawMlDsaKey(otherMlDsa.publicKey).toString("base64"), message: Buffer.from(valid.signingInput, "ascii").toString("base64"), signature: valid.signature.toString("base64") },
  ];

  const otherContentHash = signMlDsa({ claimVersion: "1.1.0", contentHash: crypto.createHash("sha256").update("another release").digest("hex") }, mlDsa.privateKey);
  const unknownMajor = signMlDsa({ claimVersion: "2.0.0", contentHash: CONTENT_HASH }, mlDsa.privateKey);
  const critical = signMlDsa(nestedClaims, mlDsa.privateKey, { header: { alg: "ML-DSA-65", crit: ["exp"], exp: 4102444800 } });
  const dual = (nested, signer = rsa.privateKey) => signRs256({ claimVersion: "1.1.0", contentHash: CONTENT_HASH, sigs: [nested], iat: issuedAt }, signer);
  const releases = {
    contentHash: CONTENT_HASH,
    publicKeys: {
      rsa: rsa.publicKey.export({ type: "spki", format: "pem" }),
      mlDsa: mlDsa.publicKey.export({ type: "spki", format: "pem" }),
      otherMlDsa: otherMlDsa.publicKey.export({ type: "spki", format: "pem" }),
    },
    tokens: {
      rsaOnly: signRs256({ claimVersion: "1.0.0", contentHash: CONTENT_HASH, iat: issuedAt }, rsa.privateKey),
      dual: dual(valid.token),
      mlDsaOnly: valid.token,
      dualNonEmptyContext: dual(withContext.token),
      dualTruncatedSignature: dual(truncated.token),
      dualWrongKey: dual(otherKey.token),
      dualNestedOtherContentHash: dual(otherContentHash.token),
      dualNestedUnknownClaimVersionMajor: dual(unknownMajor.token),
      dualNestedCritical: dual(critical.token),
      dualOuterOtherRsaKey: dual(valid.token, otherRsa.privateKey),
      mlDsaOnlyNonEmptyContext: withContext.token,
      mlDsaOnlyTruncatedSignature: truncated.token,
      mlDsaOnlyWrongKey: otherKey.token,
    },
  };

  return { interop, releases };
}

const kat = knownAnswerVectors();
const { interop, releases } = interopVectorsAndReleases();
fs.mkdirSync(OUTPUT, { recursive: true });
fs.writeFileSync(path.join(OUTPUT, "known-answer.json"), `${JSON.stringify(kat)}\n`);
fs.writeFileSync(path.join(OUTPUT, "interop.json"), `${JSON.stringify({ generator: `node ${process.versions.node}`, vectors: interop }, null, 2)}\n`);
fs.writeFileSync(path.join(OUTPUT, "releases.json"), `${JSON.stringify({ generator: `node ${process.versions.node}`, ...releases }, null, 2)}\n`);
console.log(`known-answer=${kat.vectors.length} keys=${kat.keys.length} interop=${interop.length} tokens=${Object.keys(releases.tokens).length}`);
