# ADR 0003: a versioned, algorithm-agile release signature

- Status: accepted, 2026-12-08, for the format and the verifier rules. Adrian approved the one new dependency (§ Dependencies for approval) on 2026-12-11. Each change is a card in § Cards; the SDK-B card chose the JNI route on Android (§ Devices).
- Card: https://trello.com/c/ZnntPf3l (`sdk-release-signature-format-agility`), a follow-up of the post-quantum research card https://trello.com/c/xTDhgco8.
- Numbering follows the workspace: ADR 0001 is `aether-server` `docs/mcp/adr-0001-mcp-server.md`, ADR 0002 is `aether-mcp` `docs/adr-0002-sign-in-and-full-catalog.md`.
- Anchors: `aetherpush-sdk` main `66b51c5`, `aether-cli` main `d738e6f`, `aether-expo-plugin` main `a35b2f7`. Paths without a repository name are in `aetherpush-sdk`.
- Probe records: run log `sdk-release-signature-format-agility-run` in the Aether vault, § Facts established (F1 to F7).

## Summary

1. `.codepushrelease` keeps its name and stays one compact JWS. The existing `claimVersion` claim becomes the format version, read as semver.
2. A key's algorithm comes from the key itself, through its SPKI algorithm identifier, and never from the token header. RSA means RS256 and nothing else.
3. A release can carry a post-quantum signature next to the RSA one, as a nested JWS inside the RSA token's payload. The published `@aetherpush/react-native-code-push` verifiers accept that token in every version probed: all five `nimbus-jose-jwt` versions the Android SDK has shipped, and the iOS `JWT` pod 3.0.0-beta.14 (F4, F5).
4. A device requires a valid signature for every algorithm it holds a key for. Within one algorithm, any of its keys is enough.
5. The post-quantum algorithm is ML-DSA-65. Devices verify it with one vendored C implementation on every iOS and Android version. The CLI signs with `node:crypto` on Node 24.6 or later.
6. The SDK has five paths today that let unsigned files run or land before or around the signature check. They are closed first, at priority `high` (§ What the verifier skips today).

## Facts this rests on

Probed on 2026-12-08 (run log, § Facts established):

- Node 22.23.5 cannot generate an ML-DSA key in `node:crypto` (`ERR_INVALID_ARG_VALUE ... Received 'ml-dsa-65'`). Node 22.22.3 with OpenSSL 3.5.6 does parse an ML-DSA-65 public key, and reports no `asymmetricKeyType` for it. Node 24.14.1 and 25.9.0 sign and verify ML-DSA-65. The Node 24 docs date the key support to v24.6.0. Node 22 reaches end of life on 2027-04-30.
- An ML-DSA-65 signature is 3309 bytes. The raw public key is 1952 bytes, its SPKI DER 1974 bytes, and the SPKI starts with `308207b2300b0609608648016503040312038207a100` (OID `2.16.840.1.101.3.4.3.18`). Node exports it as an ordinary `BEGIN PUBLIC KEY` PEM.
- `jsonwebtoken` 9.0.3, the CLI's signer, refuses an RSA key under 2048 bits for RS256 and refuses the algorithm name `ML-DSA-65`.
- The iOS SDK in Xcode 27.2 declares CryptoKit `MLDSA65` as `@available(iOS 26.0, ...)`. The pod's deployment target is 15.5 (`CodePush.podspec:13`).
- The Android verifier, copied verbatim and run on a desktop JVM (OpenJDK 26.0.1), not an Android runtime, against `nimbus-jose-jwt` 9.37.3 and every version a published SDK shipped (9.37.4, 10.0.2, 10.9.1, 10.10), with the same results on each:
  - It accepts an RS256 token whose payload carries an extra `sigs` claim with a 4.6 KB nested ML-DSA-65 JWS; the whole token is 6687 characters.
  - It accepts PS256 and RS512 tokens from the same key.
  - It rejects a token signed by another key.
  - It rejects a token whose header says `ML-DSA-65`: "Unsupported JWS algorithm ML-DSA-65".
- The iOS verifier, copied verbatim and run against the `JWT` pod 3.0.0-beta.14 (what `~> 3.0.0-beta.12` resolves to) on an iOS 18.6 simulator:
  - It accepts the same RS256 token with the nested claim.
  - It rejects PS256, RS512 and `ML-DSA-65` tokens: "Algorithm doesn't match name in header."
  - Pod versions beta.12 and beta.13 were not probed.
- Microsoft's `react-native-code-push`, which the Aether docs keep for apps on the legacy architecture (`aether-docs` `src/content/docs/migration/codepush.md`), was not probed.
- `.codepushrelease` is the only release file, besides `__MACOSX/` and `.DS_Store`, that the server (`aether-server` `script/utils/hash-utils.ts:201-206`) and both SDKs (`CodePushUpdateUtils.java:37-47`, `CodePushUpdateUtils.m:17-25`) leave out of the package hash. A second signature file would change the hash that every published SDK computes.

Read in the code:

- The CLI already writes `claimVersion: "1.0.0"` next to `contentHash` (`aether-cli` `script/sign.ts:7,67-70`). No verifier reads it; both read `contentHash` only (`CodePushUpdateUtils.m:366-373`, `CodePushUpdateUtils.java:264-271`).
- A key is configured as `CodePushPublicKey` or `AetherPublicKey`, in Info.plist (`CodePushConfig.m:38`) or in `strings.xml` (`CodePush.java:118-119,181-189`). Two private Android constructors take a resource id (`CodePush.java:147-161`), but nothing calls them. The Expo plugin writes `CodePushPublicKey` on both platforms from its `publicKey` prop (`aether-expo-plugin` `src/ios.ts:23-24`, `src/android.ts:37-38`).
- An empty entry means different things today. Android treats an empty value as absent and falls through to the `Aether` name (`CodePush.java:197-207`). iOS takes an empty `CodePushPublicKey` as the key and never reads `AetherPublicKey`, so verification is on with a key that verifies nothing (`CodePushConfig.m:38`, `CodePushPackage.m:241`).
- The server sends full packages only: the update check answers the release's own blob URL (`aether-server` `script/utils/acquisition.ts:113`), and the server has no diff path today.

## What the verifier skips today

The format below protects the bytes a signature covers. Five paths in the published SDK let a server or a blob store that is compromised get around it. The fifth was reproduced with the iOS SDK's unzip library on macOS (F9); the other four were read in the code, not reproduced on a device. The first two run JavaScript no signature covers, on a binary that has a key configured:

- A download that is not a zip is installed unchecked. Both SDKs test the first four bytes for `PK\3\4` (`CodePushUpdateManager.java:216`, `CodePushDownloadHandler.m:126`). Hash and signature checks run only on the zip branch. The other branch moves the file into place as the bundle (`CodePushUpdateManager.java:301-304`, `CodePushPackage.m:311-323`). No signed release is ever a single file: the CLI refuses to sign one (`aether-cli` `script/command-executor.ts:1897-1902`) and zips every directory (`script/management-sdk.ts:481-503`).
- The bundle that runs can sit outside the hashed set. The hash skips any entry named `.DS_Store` or `.codepushrelease` at any depth, and anything under a top-level `__MACOSX/`. It skips such a directory before descending into it (`CodePushUpdateUtils.java:37-60`, `CodePushUpdateUtils.m:19-47`). The bundle locator descends into every directory and returns the first file with the bundle's name (`CodePushUpdateUtils.java:124-143`, `CodePushUpdateUtils.m:163-191`). Add `.DS_Store/main.jsbundle` to a signed zip and the hash and signature still pass. The file that runs then depends on the order in which the file system lists directories.

The other three are outside the format but on the same adversary's route, and they act on every binary, with or without a key:

- A diff manifest's `deletedFiles` entries are joined to the update folder with no confinement, and they are deleted before any signature check (`CodePushUpdateUtils.java:110-117`, `CodePushPackage.m:174-185`).
- The update folder is named by the update check's `packageHash` with no validation. It is deleted if it exists and filled with the download before any check (`CodePushUpdateManager.java:148-155,247`, `CodePushPackage.m:54-62,195`). A value such as `.` writes into the CodePush root, status file included, and one with `..` segments reaches any folder in the app's data container, preferences included, on both platforms. Validating the format closes `.` but not a valid hash that names an installed package. While an update is pending, the JS check compares only against the pending package (`CodePush.js:100,132-133`), so the server can name the rollback target. Its folder is deleted and refilled, and a zip with no bundle fails before the folder's `app.json` is removed (`CodePushUpdateManager.java:252-260`, `CodePushPackage.m:210-231`). A rollback then runs whatever that `app.json` names.
- On iOS, the unzip writes through symbolic links that the same zip created. SSZipArchive 2.5.5 refuses a link whose target leaves the folder when it creates the link, but a chain passes that check: `p -> q/..` is created while `q` does not exist, then `q -> .`, and a later entry `p/escaped.txt` lands outside the destination folder. The unzip still reports success (F9), and the SDK ignores its result anyway (`CodePushPackage.m:104-105`). Each further link climbs one more level: three links put a file two levels above the unzip folder (F9). The reach is any file the app can write in its container, starting with the CodePush root one level up, which holds the status file and every package folder. Apart from the records the wipe below clears, a file written outside the CodePush root survives every fix below; the SDK records it keeps (the client id and the telemetry reports) change no code that runs. Android's unzip writes every entry as a regular file (`FileUtils.java:139-177`).

The security claims in this document hold only once the SDK does six things. They are requirements; SDK-A's plan designs the mechanisms and its acceptance criteria test them.

- A binary with a key rejects a non-zip download.
- A binary with a key deletes every hash-ignored entry, other than the signature file it reads, from the merged update folder before it locates the bundle, matching with the same rule the hash uses. What remains is exactly the hashed set.
- Every binary confines `deletedFiles` to the update folder.
- Every binary accepts a `packageHash` only as 64 lowercase hex characters before it builds any path from it, and builds each download in a fresh staging folder. The staging folder is deleted on any failure. Once every check passes, a package-hash folder that the status file names as the current or previous package, and whose metadata can be read, keeps its files: the download replaces only its metadata file, atomically and keeping the relative bundle path the old metadata recorded, and deletes the staging folder. Any other folder with that name cannot run; it is deleted and the staging folder moved into its place. A download never deletes the files of a package that can run, and writes nothing into its folder but new metadata. No install deletes a folder the status file still names as current or previous. Today, installing the previous package's hash while an update is pending leaves the status file naming one folder twice, and the next install deletes it while it runs (`CodePushUpdateManager.java:320-345`, `CodePushPackage.m:520-577`).
- Every binary clears the CodePush root and every update and cache record the SDK keeps (pending, failed updates, the rollback report's, the latest rollback information, and the iOS binary-hash cache, `CodePushUpdateUtils.m:198-213`, which decides the hash a binary reports) on the first launch of an SDK-A binary and on every later binary change, whether or not a package is installed, before it reads any of that state. Today the wipe on a binary change runs only when the status file names a current package, and on Android after the constructor has already acted on the old state (`CodePush.java:98-127,302-321`, `CodePush.mm:185-216`). A status file and package folder planted on 1.3.3 by the paths above would survive the upgrade to a binary with a key, and the keep-files rule would adopt them. The binary identity it compares includes a value the OS assigns when the binary is installed or updated, so a device written on 1.3.3 cannot hold a matching record in advance, and reading it never throws. Debug builds keep today's exception for rebuilds of the same app version. A rejection recorded by one binary then never blocks the binary that replaces it.
- Every iOS binary refuses a symbolic-link entry while it unzips, through the SSZipArchive delegate that can stop extraction before an entry is written, and treats a failed unzip as a failed download. Checking the extracted tree afterwards is too late. The delegate tests the entry's mode bits whatever system made the entry, and the SDK tests the unzip's return value, because a refusal returns NO with no error. A refusal is recorded as an invalid update; any other unzip failure, such as a full disk, is an error the next sync retries.

Those fixes are the first goals of the SDK-A card.

Deleting the hash-ignored entries, rather than rejecting an update that holds one, keeps valid releases installing. The CLI zips every file in the release directory (`aether-cli` `script/management-sdk.ts:507-516`), so a release made on a Mac can carry a Finder `.DS_Store` that the signature never covered and never needed to.

## Decision 1: the format version

| Option | Verdict |
|---|---|
| A. The existing `claimVersion` claim, read as semver | **Chosen** |
| B. A new header parameter or a custom `typ` | Rejected: the JWT pod's handling of an unknown `typ` was not probed, and the claim already exists |
| C. A JSON wrapper file around one or more tokens | Rejected: every published SDK reads the file as one compact JWS and would reject every signed update |

The rules:

- A token without `claimVersion` reads as 1.0.0.
- A minor or patch change only adds claims. A reader of the same major ignores claims it does not know.
- A major is reserved for a change to what a signature binds, such as the hash definition or binding the app or deployment. When a binding major ships, it ships with a per-binary minimum major, because a device that still accepts major 1 accepts every 1.x release.
- A candidate token (Decision 3) whose `claimVersion` is not a string, is not semver, or has a major the SDK does not know does not count as a signature. It does not make the file fail on its own. This lets one release carry a 1.x and a 2.x candidate across the next boundary.
- With no key configured, the version is never read.
- The nested form in Decision 3 is additive, so it is 1.1.0. A release signed with one RSA key stays byte-for-byte what the CLI writes today, 1.0.0.

The file name is frozen as `.codepushrelease`. The CLI's planned rename to `.aetherrelease` (`aether-cli` `script/sign.ts:8-10`) is dropped: a new name would be hashed and looked up as a normal file by every published SDK (F7).

## Decision 2: the key names its algorithm

The algorithm comes from the key's SPKI algorithm identifier:

| Key | Algorithm | Other rules |
|---|---|---|
| `rsaEncryption` (`1.2.840.113549.1.1.1`) | RS256 only | modulus of at least 2048 bits; see Decision 6 |
| `id-ml-dsa-65` (`2.16.840.1.101.3.4.3.18`) | ML-DSA-65 | the SPKI is exactly 1974 bytes with the prefix above; the 1952 raw bytes go to the verifier |
| anything else | none | configuration error |

A token counts for a key only when its header `alg` equals the key's algorithm, and it is always verified with that algorithm. The header never selects how to verify. Header parameters that point at keys (`jwk`, `jku`, `x5c`, `x5u`) are ignored, and a token that carries `crit` does not count.

| Option | Verdict |
|---|---|
| A. Algorithm from the key's SPKI identifier | **Chosen** |
| B. An `alg` field next to each key in the configuration | Rejected: a second source of truth that can disagree with the key, a new shape on three surfaces, and it fails the plugin's PEM check |
| C. Algorithm from the token header (Android today) | Rejected: the header is attacker-supplied |

### Where keys live

- The existing entries keep their meaning, one PEM: `CodePushPublicKey`, then `AetherPublicKey`, in Info.plist or `strings.xml`. The legacy entry is the first of the two that is not empty, on both platforms.
- More keys go in a new array entry, `AetherAdditionalPublicKeys`: an array of strings in Info.plist, a `string-array` in Android resources. A device's key set is the legacy entry plus the array. The name is deliberately not `AetherPublicKeys`, one letter away from the existing `AetherPublicKey`. An array put under the singular name by mistake would reach a published iOS SDK's key reader, which expects a string.
- Verification is on whenever either entry holds a value that is not empty, even one that cannot be parsed. A configuration error then rejects every update rather than turning verification off.
- An element of `AetherAdditionalPublicKeys` that is empty or cannot be parsed is a configuration error on both platforms. The array is new, so it has no older meaning to keep, and dropping an empty element would ship a binary that silently verifies fewer algorithms than its owner configured.
- A present but empty legacy entry keeps today's meaning on each platform in SDK-A. On Android it is no key. On iOS verification is on, the entry yields no key, and every update is rejected as a configuration error. Empty means zero-length, before any trimming. On iOS the case is that neither name holds a non-empty value and at least one is present and empty; an empty `CodePushPublicKey` beside a non-empty `AetherPublicKey` verifies with `AetherPublicKey`, by the first bullet. A minor release must not take OTA away from an Android binary that ships an empty placeholder. The next SDK major, which also rejects RSA keys under 2048 bits (Decision 6), makes an empty entry a configuration error on both platforms.
- The legacy entry always holds one key: the RSA key, or the ML-DSA key on a binary that has no RSA key. A published SDK ignores the array, so a binary built against one still verifies RSA as it does today. If it gets an ML-DSA key in the legacy entry, it rejects every signed update, which fails closed. The Expo plugin always writes the legacy entry and refuses the array prop when the installed SDK is too old to read it.
- Putting several PEM blocks in the legacy entry was rejected. Published SDKs on both platforms verify with the first block and ignore the rest, so a published binary would never trust the second key.

## Decision 3: two signatures in one file

A dual-signed release keeps the outer token every published SDK reads:

```
.codepushrelease = RS256 compact JWS
  header  {"alg":"RS256","typ":"JWT"}
  payload {"claimVersion":"1.1.0","contentHash":"<hex>","sigs":["<compact JWS>", ...]}

each sigs entry = compact JWS
  header  {"alg":"ML-DSA-65","typ":"JWT"}
  payload {"claimVersion":"1.1.0","contentHash":"<hex>"}
```

A post-quantum-only release is the nested JWS alone. Published SDKs with a key configured reject it (F4, F5), so the CLI writes one only when explicitly asked (§ Cards, CLI).

| Option | Verdict |
|---|---|
| A. Nested compact JWS in a `sigs` claim of the RS256 token | **Chosen**: the published Aether SDK verifiers accept it in every version probed (F4, F5) |
| B. JWS JSON serialization with several signatures | Rejected: published parsers expect compact form |
| C. A second signature file | Rejected: changes the package hash on every published SDK (F7) |
| D. A composite algorithm (`draft-ietf-jose-pq-composite-sigs-06`) | Rejected: still an Internet-Draft, and published SDKs reject an unknown `alg` |

### What a device requires

The candidates are the file's own token plus each string in its payload's `sigs`. To find the candidates, the device reads the outer payload before verifying it. That payload is never trusted: each candidate is verified on its own, and the claims used for a key come only from the candidate that verified under it.

For each algorithm the device holds a key for, at least one candidate must:

- carry that `alg` in its header;
- verify under one of the device's keys of that algorithm;
- carry a `contentHash` equal to the hash the device computes over the extracted update, which must also equal the `packageHash` the update check announced;
- carry a `claimVersion` with a known major.

Tokens for algorithms the device holds no key for are ignored. A device with verification on and no key rejects every update: an entry that holds a value but yields no key is the configuration error of Decision 2, and an empty legacy entry on iOS is treated the same way. The rule above never passes over an empty set of algorithms.

| Option | Verdict |
|---|---|
| A. AND across algorithms, OR within one algorithm | **Chosen** |
| B. Any one valid signature | Rejected: strip the ML-DSA token and forge the RSA one, and the post-quantum key adds nothing |
| C. Every configured key | Rejected: losing any private key, a backup key included, ends OTA for that binary |

The first update after this rule arrives must be signed for every algorithm in the binary. A release signed before dual signing began is therefore rejected by a binary that holds an ML-DSA key, and that includes a rollback or promote target. Decision 5 sets the order that avoids this.

A rejected release cannot be repaired by signing it again. The device keys a failed update by package hash and skips that hash on later syncs (`CodePush.js:112,260-261,394`), and the server refuses the same content as a duplicate (Decision 5). Recovery is a new release with changed content.

### Bounds before verification

The outer payload is attacker-controlled JSON that is read before any signature check:

- `.codepushrelease` larger than 64 KiB: rejected (a dual-signed file is about 6.7 KB).
- `sigs`: an array of at most 8 strings, each at most 16 KiB. Only the top-level `sigs` is read; a candidate's own `sigs` is ignored.
- A candidate that does not parse, or names an algorithm the device holds no key for, is skipped. It is never fatal and never trusted.
- Every failure on this path, including an `Error` or `Throwable` and a native library that did not load, rejects the update. None of them turns verification off.

### What a rejection does

Today Android records a rejected package hash as a failed update. iOS passes the JWT library's error through and downloads the package again on every sync (`CodePushUpdateUtils.m:333`, `CodePush.mm:785-788`). The new verifier records a signature failure as a failed install of that package hash on both platforms, so later syncs skip it. Today the rollback report sends the last failed-updates entry as `DeploymentFailed` (`CodePushNativeModuleImpl.java:583-590`, `CodePush.mm:1091-1098`), so any download failure recorded after a rollback, signature or not, takes the rolled-back package's place. The rollback report reads a record of its own, written only when a package is rolled back; download failures never enter it. Today a download-time rejection sends no report (`package-mixins.js:27-43`).

A rejection is recorded only when the files the device received hash to the announced `packageHash` (for a single file, the sha256 of its bytes), so a truncated or corrupted download is retried on the next sync. The package hash does not cover `.codepushrelease`, though, and a symbolic link entry is refused before any hash exists. A compromised server or blob store can therefore mark one release hash as failed on devices that hold a key, by serving that release's files with a broken signature file or a zip with a link in it. It cannot install anything. The hash stays skipped until a new release with different content, or a binary update, which clears the record.

The SDK reports the rejection with a new status value, `DeploymentSignatureRejected`, not `DeploymentFailed`. The report carries the rejected package's `label` and no previous label, because the device stays on what it runs. The SDK sends it once, outside the saved-report retry loop, and a 4xx answer leaves the retry slot and the rollback information untouched (`CodePush.js:225-252`). A `DeploymentFailed` report for the current release feeds the server's auto-halt (`aether-server` `script/routes/acquisition.ts:817-838`). A group of binaries that rejects every release, such as an SDK-A binary holding an ML-DSA key or a dual-key binary offered an RSA-only rollback, could then disable a release that every other binary accepts. The server answers an unknown status with a 400 today (`acquisition.ts:753-756`). Every other status falls into the success branch today, which marks the device active on the release and counts a success (`acquisition.ts:808-866`). The server card gives the value its own branch: it needs a valid label, counts in release health, never changes the device's active label or the succeeded count, and stays out of auto-halt. Until that card ships, the report is refused and logged once, and the failed install is still recorded on the device.

## Decision 4: the post-quantum algorithm and where it comes from

| Option | Verdict |
|---|---|
| ML-DSA-65 (FIPS 204, RFC 9964) | **Chosen**: standardized, registered for JOSE, in Node and CryptoKit |
| ML-DSA-44 | Rejected: a lower security category to save about 900 bytes per release |
| ML-DSA-87 | Rejected for now: larger, and aimed at national-security profiles. Adding it later is one more row in the Decision 2 table, a minor version |
| SLH-DSA (FIPS 205) | Rejected: signatures of 7.8 KB and more, and not in RFC 9964 |
| FN-DSA (FIPS 206) | Rejected: not final |
| LMS, XMSS | Rejected: stateful keys do not fit signing from CI |

The verification operation is FIPS 204 ML-DSA.Verify, pure, with an empty context (RFC 9964): the external `verify` entry with no context, not the internal, external-mu or pre-hash variants. The signed message is the received ASCII `header.payload`. The signature must be exactly 3309 bytes.

### Devices

One implementation on every OS version: `mldsa-native` (PQ Code Package), tag `v2.1.0` (`c9999d7`), vendored as verify-only portable C. On iOS it compiles into the pod through its own explicit `source_files` entry for the wrapper, which includes the vendored unit; the vendored directory itself is in `preserve_paths`. The existing glob, `ios/CodePush/*.{h,m,mm}` (`CodePush.podspec:17`), does not recurse on purpose: `ios/CodePush/` holds stale copies of SSZipArchive, JWT and Base64 that the pod takes as dependencies instead, and a recursive glob would compile them too.

On Android it is one of:

- the same C through JNI;
- BouncyCastle's lightweight `MLDSASigner`.

The SDK-B card measures both in a release APK before choosing. JNI keeps one implementation and one set of test vectors across platforms. Its costs: it is the library's first native build, which needs the NDK and CMake on the customer's CI, four ABIs and 16 KB page alignment. BouncyCastle has no native surface. Its cost is a large jar that shrinks only when the app runs R8, plus duplicate-class failures beside another library's `bcprov-jdk15on`.

The SDK-B card measured both routes. It built release APKs of a React Native 0.86 app for four ABIs with NDK 27.1:

| Route | APK growth, R8 off | APK growth, R8 on | Beside `bcprov-jdk15on` 1.70 |
|---|---|---|---|
| JNI | 82,249 bytes | 82,249 bytes | builds |
| BouncyCastle `bcprov-jdk18on` 1.87 | 2,228,676 bytes | 33,006 bytes | fails `checkReleaseDuplicateClasses` |

JNI ships. The React Native templates turn R8 off by default, which is BouncyCastle's worst case. A New Architecture app's release build already runs CMake and the NDK for its own native code. On React Native 0.76 to 0.81 an app that turns the New Architecture off does not (`NdkConfiguratorUtils.kt` skips the NDK setup), so that app's CI needs the NDK and CMake for this library alone. On 0.86, where the sizes above were measured, the flag does not turn the NDK off. Each `.so` is 13 to 18 KB, has 16 KB `LOAD` alignment and exports only the JNI entry point. Verification takes about 44 KB of stack, measured with `-fstack-usage`.

Whichever route ships must:

- prefix the vendored symbols with an Aether namespace, with hidden visibility, so they cannot collide with another pod vendoring the same library;
- pin the upstream commit and the vendored tree's hash;
- check lengths before crossing into C;
- verify on the SDK's own queue or executor (the library's verify is reported to use about 100 KB of stack);
- name an owner for upstream advisories, which Renovate does not see in vendored C.

| Option | Verdict |
|---|---|
| A. `mldsa-native` everywhere (Android route measured: JNI or BouncyCastle) | **Chosen** |
| B. CryptoKit on iOS 26 and later | Rejected: a Swift-only API in an Objective-C pod, and a second code path until the deployment target reaches 26 |
| C. Android platform ML-DSA (Android 17, API 37; secondary sources only) | Rejected as the only path: the SDK's minimum API level will not reach 37 for years |
| D. `liboqs` | Rejected: far larger than one verify function needs |

### CLI

The CLI uses `node:crypto` ML-DSA, which needs Node 24.6.0 or later. It checks the Node version when the arguments are parsed, before bundling or upload, and only when an ML-DSA key is given. RSA-only signing is unchanged on Node 22. The ML-DSA token is built directly, because `jsonwebtoken` refuses the algorithm (F2).

| Option | Verdict |
|---|---|
| A. `node:crypto`, Node 24.6+ for ML-DSA keys only | **Chosen** |
| B. `@noble/post-quantum` 0.7.1 (MIT, 745 KB unpacked, three `@noble` dependencies) | Rejected: a supply-chain addition for a Node line that ends on 2027-04-30 |
| C. Raise `engines.node` to 24 | Rejected: breaks Node 22 users today; the deploy action defaults to Node 22 (`aetherpush-deploy-action` `action.yml:28-31`), and the CI templates use `node:22` |

## Decision 5: migration

Customers who sign with one RSA key see nothing change. The CLI keeps writing 1.0.0 tokens.

To add a post-quantum key, in this order:

1. Generate an ML-DSA-65 key pair.
2. Sign every release with both keys. Installed binaries on `@aetherpush/react-native-code-push` keep working, because its published verifiers read the outer RS256 token (F4, F5). The CLI card runs the same check on a 1.3.3 release build on a device, and on Microsoft's SDK, before the CLI writes the token.
3. Before submitting the first binary that holds the ML-DSA key, publish two dual-signed releases with changed content to every target binary range that binary matches. The second gives the first a rollback target, because the binary rejects every release signed before dual signing began. Re-releasing the current release's content with a new signature is refused as a duplicate, because the package hash leaves the signature file out (`aether-server` `script/routes/management.ts:1808-1815`). Keep every release you might roll back to or promote dual-signed.
4. Ship binaries with SDK-B or later and the ML-DSA public key in `AetherAdditionalPublicKeys`, the RSA key staying in the legacy entry. SDK-A reads the array but cannot verify ML-DSA, so a binary built with it and that key rejects every update.

RSA signing continues as long as any binary holding an RSA key is installed. For binaries that hold both keys, that is for as long as they are installed. RSA signing costs nothing extra, so this is accepted.

A binary that is never updated keeps its RSA-only verifier and the RSA key compiled into it. No format can protect it, because the public key and the verifying code ship inside the customer's app. The only lever is to stop releasing to those binary versions.

There is no revocation. A signed release stays installable on every binary that holds its key until that key leaves the binary.

Two other paths were rejected. Switching a customer straight to ML-DSA-only signing would cut off every installed binary, since those hold only the RSA key. Having the server sign existing releases again would put customers' private keys on the server.

## Decision 6: the three verifier properties

1. Algorithm pinning. Android checks that the header says RS256 before calling `RSASSAVerifier`, as iOS already does. Every Aether CLI signs with RS256 (`aether-cli` `script/sign.ts:73`), so this costs nobody anything.
2. Minimum key size. RSA keys need at least 2048 bits.
   - SDK-A logs a warning for a smaller key and keeps verifying. The SDK rejects such a key from its next major version. That gives customers who migrated from another CodePush CLI a release in which to rotate. Rejecting small keys in SDK-A was rejected: a minor release would then stop OTA for every binary built with such a key.
   - The Expo plugin rejects a smaller key at prebuild, which fails before any binary ships. It identifies ML-DSA first, by the SPKI prefix and the 1974-byte length, and checks the RSA size only when `createPublicKey` reports `asymmetricKeyType` `rsa`. Node 22 with OpenSSL 3.5 parses an ML-DSA key but reports no type and no modulus, so a check that reads only the modulus would pass an ML-DSA key as RSA.
   - The `aether` CLI cannot sign with a smaller key today (F2).
   - Every key that verifies on SDK 1.3.3 must still parse, tested against a corpus that covers CRLF line endings, indentation, space-collapsed `strings.xml` values and a missing trailing newline.
3. No hash check on an unsigned full update when no key is configured (`CodePushPackage.m:286-295`, `CodePushUpdateManager.java:286-296`). This stays as it is and is only recorded here, as the card's scope says. The check would compare the bundle with a hash served by the same server, which adds integrity but no authenticity.

## Versions and compatibility

The SDK, CLI and plugin version numbers below are the next minor of each package today (SDK 1.3.3, CLI 0.16.2, plugin 1.0.2). The cards decide the actual release numbers, and the CHANGELOGs record them.

| Package | Release | Carries |
|---|---|---|
| `@aetherpush/react-native-code-push` | SDK-A, expected 1.4.0 | the six fixes in § What the verifier skips today; RS256 pin; RSA size warning; lenient-parse corpus; `claimVersion` reading; candidates, bounds and the AND rule; `AetherAdditionalPublicKeys`; the identifier table, where an ML-DSA key is recognized but cannot be verified yet, so it rejects every update and logs that at startup; rejection semantics and the new status value |
| `@aetherpush/react-native-code-push` | SDK-B, the next minor after SDK-A | ML-DSA-65 verification on iOS and Android |
| `@aetherpush/cli` | expected 0.17.0 | more than one signing key, nested tokens, the explicit post-quantum-only flag, the Node 24.6 check |
| `@aetherpush/expo-code-push-plugin` | expected 1.1.0 | key validation, the array prop, the installed-SDK gate |
| `aetherpush-deploy-action` | next minor | more than one signing key |
| `aether-server` | next release | the signature-rejection status value, counted in release health and kept out of auto-halt |

What each SDK does with each release:

| SDK and keys | No signature | RSA token, 1.0.0 (any CLI) | RSA and ML-DSA, 1.1.0 | ML-DSA only |
|---|---|---|---|---|
| ≤ 1.3.3, no key | installs; diff updates hash-checked | hash-checked, installs | hash-checked, installs | hash-checked, installs |
| ≤ 1.3.3, RSA key | rejected (zip); installed unchecked (not a zip) | installs | installs (F4, F5) | rejected (F4, F5) |
| SDK-A or later, no key | unchanged | unchanged | unchanged | unchanged |
| SDK-A or later, RSA key(s) | rejected | installs | installs | rejected |
| SDK-A, an ML-DSA key in either entry | rejected | rejected | rejected | rejected |
| SDK-B or later, RSA and ML-DSA keys | rejected | rejected | installs | rejected |
| SDK-B or later, ML-DSA key only | rejected | rejected | installs | installs |

Android SDKs up to 1.3.3 also accept PS256 and RS512 tokens from the same key. No Aether CLI writes them.

## Dependencies for approval

| Dependency | Where | License | Size | Status |
|---|---|---|---|---|
| `mldsa-native` v2.1.0, vendored verify-only C, ML-DSA-65 | `aetherpush-sdk` iOS, and Android if the JNI route wins | Apache-2.0 OR ISC OR MIT (the SDK is MIT) | 13,520 bytes of code and constants on iOS arm64 at `-Os` (F6) | approved 2026-12-11; vendored on iOS and Android by the SDK-B card |
| BouncyCastle `bcprov-jdk18on` (lightweight `MLDSASigner`) | `aetherpush-sdk` Android, only if it beats JNI | Bouncy Castle licence (MIT-style) | 1.79 jar 8,575,537 bytes; its ML-DSA classes 100,899 bytes uncompressed | not adopted (§ Devices) |

No npm dependency is proposed. Interop between a Node-made ML-DSA-65 signature and `mldsa-native` was not run in this card. The SDK-B card ran it together with negative vectors (a non-empty context, HashML-DSA, a truncated signature, a wrong key) and the Wycheproof ML-DSA-65 verify set, and committed them under `test/mldsa/`.

## Cards

| Card | Repo | Priority | Waits for |
|---|---|---|---|
| SDK-A: [Close the unsigned-payload bypasses and pin the release verifier](https://trello.com/c/nEcjouyU) | `aetherpush-sdk` | high | nothing |
| SDK-B: [Verify ML-DSA-65 release signatures on iOS and Android](https://trello.com/c/tntlCaqj) | `aetherpush-sdk` | medium | SDK-A on main; the server card verified; Adrian's dependency approval |
| Server: [Accept a signature-rejection status and keep it out of auto-halt](https://trello.com/c/8l985VhL) | `aether-server` | medium | nothing |
| CLI: [Sign releases with an RSA key and an ML-DSA-65 key](https://trello.com/c/BjTkEItl) | `aether-cli` | medium | nothing: the published Aether SDKs accept the nested token (F4, F5) |
| Expo plugin: [Validate public keys and write additional keys for the SDK](https://trello.com/c/oU2TRsto) | `aether-expo-plugin` | medium | SDK-B verified |
| Deploy action: [Pass more than one signing key to the CLI](https://trello.com/c/MqesMsqB) | `aetherpush-deploy-action` | low | CLI verified |
| Docs: [Document dual release signing and the stricter verifier](https://trello.com/c/xdB5ldWZ) | `aether-docs` | low | SDK-B, CLI and plugin verified |

The CLI card also fixes the flag's shape. `--privateKeyPath` becomes repeatable with one value per occurrence (`type: "array"` with `nargs: 1`). Without `nargs: 1` it would swallow positionals the way `extraHermesFlags` does. The first RSA key given signs the outer token, and the CLI prints which key that is. A single empty `-k ""` keeps today's meaning, do not sign (`aether-cli` `script/sign.ts:23-25`). With more than one `-k`, the release aborts when any key value is empty, fails to load, has an unsupported type or fails to sign, and each signature is checked against its public key before upload. Log lines name key paths only and go to stderr under `--json`. The CLI stops packaging hash-ignored files.

The CLI and the SDK build the token in different repositories, so a mistake mirrored on both sides would pass each side's own tests. Each SDK card therefore installs, on an iOS and an Android device before its release, a dual-signed release made by the CLI card's code: the published CLI, or an `npm pack` of the CLI card's branch when the CLI has not published yet. SDK-A carries the six fixes and does not wait for the CLI: if the CLI card has no branch that signs when SDK-A is ready, the CLI card runs the check against the published SDK-A instead. The CLI card, if it publishes first, installs its output on the published SDK versions. SDK-B commits its test vectors (tokens, public keys and the script that made them) so its tests never depend on the Node version CI runs. Until SDK-B ships, no SDK verifies the CLI's ML-DSA signature, and the CLI CHANGELOG says so.

## Not covered by this format

- A signature binds `contentHash` and `claimVersion`. It does not bind the app, the deployment, the label or the binary version. A compromised server can serve any earlier release signed with the same key, including one from another app of the same customer. Rollback is a product feature, so binding claims would be a new major (Decision 1) and are not decided here.
- Transport security, key storage on the customer's machine or CI, and the server's own credentials are out of scope.
