import { readReleases } from "./vectors.mjs";

export function compatibilityCases() {
  const { contentHash, publicKeys, tokens } = readReleases();
  const binaries = {
    rsa: { CodePushPublicKey: publicKeys.rsa },
    rsaAndMlDsa: { CodePushPublicKey: publicKeys.rsa, AetherAdditionalPublicKeys: [publicKeys.mlDsa] },
    mlDsaOnly: { AetherAdditionalPublicKeys: [publicKeys.mlDsa] },
    mlDsaInLegacyEntry: { CodePushPublicKey: publicKeys.mlDsa },
    rsaAndOtherMlDsa: { CodePushPublicKey: publicKeys.rsa, AetherAdditionalPublicKeys: [publicKeys.otherMlDsa] },
    rsaAndBothMlDsa: { CodePushPublicKey: publicKeys.rsa, AetherAdditionalPublicKeys: [publicKeys.otherMlDsa, publicKeys.mlDsa] },
  };

  const table = [
    ["rsa", null, "rejected"],
    ["rsa", "rsaOnly", "installs"],
    ["rsa", "dual", "installs"],
    ["rsa", "mlDsaOnly", "rejected"],
    ["rsa", "dualOuterOtherRsaKey", "rejected"],

    ["rsaAndMlDsa", null, "rejected"],
    ["rsaAndMlDsa", "rsaOnly", "rejected"],
    ["rsaAndMlDsa", "dual", "installs"],
    ["rsaAndMlDsa", "mlDsaOnly", "rejected"],
    ["rsaAndMlDsa", "dualNonEmptyContext", "rejected"],
    ["rsaAndMlDsa", "dualTruncatedSignature", "rejected"],
    ["rsaAndMlDsa", "dualWrongKey", "rejected"],
    ["rsaAndMlDsa", "dualNestedOtherContentHash", "rejected"],
    ["rsaAndMlDsa", "dualNestedUnknownClaimVersionMajor", "rejected"],
    ["rsaAndMlDsa", "dualNestedCritical", "rejected"],
    ["rsaAndMlDsa", "dualOuterOtherRsaKey", "rejected"],

    ["mlDsaOnly", null, "rejected"],
    ["mlDsaOnly", "rsaOnly", "rejected"],
    ["mlDsaOnly", "dual", "installs"],
    ["mlDsaOnly", "mlDsaOnly", "installs"],
    ["mlDsaOnly", "mlDsaOnlyNonEmptyContext", "rejected"],
    ["mlDsaOnly", "mlDsaOnlyTruncatedSignature", "rejected"],
    ["mlDsaOnly", "mlDsaOnlyWrongKey", "rejected"],
    ["mlDsaOnly", "dualWrongKey", "rejected"],
    ["mlDsaOnly", "dualOuterOtherRsaKey", "installs"],

    ["mlDsaInLegacyEntry", "rsaOnly", "rejected"],
    ["mlDsaInLegacyEntry", "dual", "installs"],
    ["mlDsaInLegacyEntry", "mlDsaOnly", "installs"],

    ["rsaAndOtherMlDsa", "dual", "rejected"],
    ["rsaAndBothMlDsa", "dual", "installs"],
  ];

  const cases = table.map(([binary, release, expected]) => {
    if (!(binary in binaries)) {
      throw new Error(`compatibility table names an unknown binary: ${binary}`);
    }
    if (release !== null && !(release in tokens)) {
      throw new Error(`compatibility table names a release missing from releases.json: ${release}`);
    }
    return {
      name: `${binary} binary, ${release ?? "unsigned"} release: ${expected}`,
      info: binaries[binary],
      token: release === null ? null : tokens[release],
      contentHash,
      expected,
    };
  });
  cases.push({
    name: "rsaAndMlDsa binary, dual release over other contents: rejected",
    info: binaries.rsaAndMlDsa,
    token: tokens.dual,
    contentHash: "0".repeat(64),
    expected: "rejected",
  });
  return cases;
}
