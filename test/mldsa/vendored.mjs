import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const MLDSA_NATIVE_REPOSITORY = "https://github.com/pq-code-package/mldsa-native";
export const MLDSA_NATIVE_TAG = "v2.1.0";
export const MLDSA_NATIVE_COMMIT = "c9999d77599a9f0f0281ad745ad59a83f177b22c";

export const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const VENDORED_ROOT = join(PACKAGE_ROOT, "native", "mldsa-native");
export const VENDORED_RECORD = "VENDORED.md";
export const NATIVE_SOURCE_FILES = [
  "native/aether-mldsa65/aether_mldsa65.c",
  "native/aether-mldsa65/aether_mldsa65.h",
  "android/src/main/cpp/CMakeLists.txt",
  "android/src/main/cpp/aether_mldsa65_jni.c",
];

export const VENDORED_BLOBS = {
  LICENSE: "85aabdecaabae5367d7c88ed271af4eb9e7a4f9f",
  "mldsa/mldsa_native.c": "2abdd333257698f68efdd8edb24293654fb1598c",
  "mldsa/mldsa_native.h": "a68c14cd3c73587353a07d169ab4080e2e60684c",
  "mldsa/mldsa_native_config.h": "0b0308de378e9f8b2c79fab25606e9c90ec7b244",
  "mldsa/src/capability.h": "c6cbb2103187067d22d0fde73be2432b30e0e020",
  "mldsa/src/cbmc.h": "6b1b171b973b93658bef3fc422e969fe0c268e79",
  "mldsa/src/common.h": "48a03beb637cdb85070a0e40e3053ca189e3e24b",
  "mldsa/src/context.h": "487f5a0743471ed428e0b285144738b8ef8cdfb7",
  "mldsa/src/ct.c": "010b1a52a86a57af8c2b9cbc2e2a051ce2f4379c",
  "mldsa/src/ct.h": "524de872992952384d2bd21502fb42c8689cd984",
  "mldsa/src/debug.c": "0f19f3bd5335ff6eac59f0d8e93618252b4ddc8b",
  "mldsa/src/debug.h": "9499bd91467abea8fbd78ad55961c3daba38f68c",
  "mldsa/src/fips202/fips202.c": "fa7f682b5491db6f358b4fe79fe322678709d219",
  "mldsa/src/fips202/fips202.h": "0664d3b704cf9166faa7e49d3d3364fef1b0e46d",
  "mldsa/src/fips202/fips202x4.c": "23da9ac800c16f0d865cab30363b12ff94b0392c",
  "mldsa/src/fips202/fips202x4.h": "2f5db18e6ac4403b0953e81a37f661f207bae966",
  "mldsa/src/fips202/keccakf1600.c": "18d2e6e04bb2c5e3109e6786cc3ad92747a3c8fe",
  "mldsa/src/fips202/keccakf1600.h": "c0875f4a6be95edde20af56471b4a651f714b2f2",
  "mldsa/src/packing.c": "3549e416b399737251f3159fa16d6f5bf0e03206",
  "mldsa/src/packing.h": "713dff79f8f5521b8baf182af6fc3c5d20fd74f2",
  "mldsa/src/params.h": "02314338c579a75ad64292564092846949e32233",
  "mldsa/src/poly.c": "f87df2e816c39da956e4b797531f10e29c51275e",
  "mldsa/src/poly.h": "d88c04eaf3e706a47b04f3282af109b4acb54914",
  "mldsa/src/poly_kl.c": "66fa95059eef34db8d909a3ae60ec53102c7cf94",
  "mldsa/src/poly_kl.h": "d31510ceb93cc2dd5b40761632b0e54cc51523a1",
  "mldsa/src/polyvec.c": "0b70c9c38ab5efc4c3f2940e0dea97c44a64ce1b",
  "mldsa/src/polyvec.h": "857dc1b56b952a4d96be9d57a7369bc72887082f",
  "mldsa/src/polyvec_lazy.c": "91e32f667c123dcc8977a9e8c08bb3be1b9cdbc0",
  "mldsa/src/polyvec_lazy.h": "e865f39dc78d51efe0d013854442d21a74aebe48",
  "mldsa/src/randombytes.h": "ee34dc9b487f5c802b63acceae8f2c3a6f445e8c",
  "mldsa/src/reduce.h": "e0b58e1b8d708140eddb9315fef1eafcda9e9e35",
  "mldsa/src/rounding.h": "2cf4eda9e106fd3bc40a6178e0184ff31d87ee8a",
  "mldsa/src/sign.c": "6c101bb5ca5c537b4f7a49f9ddfae59171eacba8",
  "mldsa/src/sign.h": "d3c639c8a0ad47a597aabfaa3e6481ac39319fe2",
  "mldsa/src/symmetric.h": "4bbd4f19c07401b0552b447447470c5ddcaa208b",
  "mldsa/src/sys.h": "934951f37653cf083971219d28cdc9be2fbda94a",
  "mldsa/src/zetas.inc": "fa30344406427927cc048e7e704fb609b691b382",
};

export const VENDORED_FILES = Object.keys(VENDORED_BLOBS).sort();

export function listFiles(root) {
  const found = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.push(relative(root, path).split(sep).join("/"));
    }
  };
  walk(root);
  return found.sort();
}

export function gitBlobId(path) {
  const contents = readFileSync(path);
  return createHash("sha1").update(`blob ${contents.length}\0`).update(contents).digest("hex");
}
