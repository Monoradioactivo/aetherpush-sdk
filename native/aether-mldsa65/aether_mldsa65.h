#ifndef AETHERPUSH_MLDSA65_H
#define AETHERPUSH_MLDSA65_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define AETHERPUSH_MLDSA65_SIGNATURE_BYTES 3309
#define AETHERPUSH_MLDSA65_PUBLIC_KEY_BYTES 1952
#define AETHERPUSH_MLDSA65_MAXIMUM_MESSAGE_BYTES 65536

#define AETHERPUSH_MLDSA65_VALID 0
#define AETHERPUSH_MLDSA65_INVALID_SIGNATURE 1
#define AETHERPUSH_MLDSA65_INVALID_INPUT 2

__attribute__((visibility("hidden")))
int AetherPushMLDSA65Verify(const uint8_t *signature, size_t signatureLength,
                            const uint8_t *message, size_t messageLength,
                            const uint8_t *publicKey, size_t publicKeyLength);

#ifdef __cplusplus
}
#endif

#endif
