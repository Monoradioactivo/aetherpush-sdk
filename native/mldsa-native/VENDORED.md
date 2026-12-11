# Vendored mldsa-native

The files in this directory are an unmodified subset of
[mldsa-native](https://github.com/pq-code-package/mldsa-native), tag `v2.1.0`,
commit `c9999d77599a9f0f0281ad745ad59a83f177b22c`. They implement ML-DSA-65
verification (FIPS 204) for release signatures on iOS and Android.

- License: Apache-2.0 OR ISC OR MIT (`LICENSE`). This package uses it under MIT.
- Subset: the portable C sources needed for verification. The assembly
  backends, tests, proofs and examples are left out. `test/mldsa/vendored.mjs`
  pins each file's git blob id at the upstream commit, so
  `git ls-tree -r c9999d77599a9f0f0281ad745ad59a83f177b22c` in any clone of
  upstream checks the copy. `test/mldsa/vendored-tree.test.mjs` fails if a file
  is added, removed or changed.
- Build: `native/aether-mldsa65/aether_mldsa65.c` includes
  `mldsa/mldsa_native.c` as a single translation unit with the ML-DSA-65
  parameter set, verification only (no key generation, no signing), every
  symbol prefixed `AETHERPUSH_MLDSA65` and hidden from the linker's export
  table. It needs `native/mldsa-native/mldsa` on the include path.
- Advisories: Adrian Moreno (GitHub `Monoradioactivo`) watches the upstream
  repository's security advisories and releases, and owns updating this copy.

## Updating

1. Check out the new upstream tag in a clean clone.
2. In `test/mldsa/vendored.mjs`, change `MLDSA_NATIVE_TAG` and
   `MLDSA_NATIVE_COMMIT`, and replace `VENDORED_BLOBS` with the output of
   `git ls-tree -r <commit>` for the same paths.
3. Check the pin against GitHub rather than the clone that supplied it:
   `gh api repos/pq-code-package/mldsa-native/git/ref/tags/<tag>` must name the
   commit, and every path and blob id in `VENDORED_BLOBS` must appear in
   `gh api "repos/pq-code-package/mldsa-native/git/trees/<commit>?recursive=1"`.
4. Run `node test/mldsa/vendor.mjs <clone>`. It refuses a checkout at another
   commit or with local changes, replaces the subset, keeps this file, and
   fails if a copied file does not match its pinned blob id.
5. Update the tag and commit in this file, then run the suites CI runs:
   `node --test test/mldsa/vectors.test.mjs test/mldsa/vendored-tree.test.mjs test/mldsa/jvm.test.mjs`,
   and `node --test test/mldsa/ios-verifier.test.mjs` on macOS.
