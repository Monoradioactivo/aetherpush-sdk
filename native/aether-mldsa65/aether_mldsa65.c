#define MLD_CONFIG_PARAMETER_SET 65
#define MLD_CONFIG_NAMESPACE_PREFIX AETHERPUSH_MLDSA65
#define MLD_CONFIG_EXTERNAL_API_QUALIFIER __attribute__((visibility("hidden")))
#define MLD_CONFIG_INTERNAL_API_QUALIFIER static
#define MLD_CONFIG_NO_KEYPAIR_API
#define MLD_CONFIG_NO_SIGN_API
#define MLD_CONFIG_NO_RANDOMIZED_API
#undef MLD_CONFIG_FILE

#include "../mldsa-native/mldsa/mldsa_native.c"

#include "aether_mldsa65.h"

#if MLD_CONFIG_PARAMETER_SET != 65
#error "mldsa-native was configured with a parameter set other than ML-DSA-65"
#endif

#include "../mldsa-native/mldsa/mldsa_native.h"

#if MLDSA_BYTES(MLD_CONFIG_PARAMETER_SET) != AETHERPUSH_MLDSA65_SIGNATURE_BYTES
#error "the ML-DSA-65 signature size does not match the wrapper"
#endif
#if MLDSA_PUBLICKEYBYTES(MLD_CONFIG_PARAMETER_SET) != AETHERPUSH_MLDSA65_PUBLIC_KEY_BYTES
#error "the ML-DSA-65 public key size does not match the wrapper"
#endif

__attribute__((visibility("hidden")))
int AetherPushMLDSA65Verify(const uint8_t *signature, size_t signatureLength,
                            const uint8_t *message, size_t messageLength,
                            const uint8_t *publicKey, size_t publicKeyLength)
{
  if (signature == NULL || message == NULL || publicKey == NULL) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  if (signatureLength != AETHERPUSH_MLDSA65_SIGNATURE_BYTES ||
      publicKeyLength != AETHERPUSH_MLDSA65_PUBLIC_KEY_BYTES ||
      messageLength > AETHERPUSH_MLDSA65_MAXIMUM_MESSAGE_BYTES) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  return AETHERPUSH_MLDSA65_verify(signature, message, messageLength, NULL, 0,
                                   publicKey) == 0
             ? AETHERPUSH_MLDSA65_VALID
             : AETHERPUSH_MLDSA65_INVALID_SIGNATURE;
}
