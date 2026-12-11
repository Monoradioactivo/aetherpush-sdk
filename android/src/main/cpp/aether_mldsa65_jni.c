#include <jni.h>

#include "../../../../native/aether-mldsa65/aether_mldsa65.c"

JNIEXPORT jint JNICALL
Java_com_microsoft_codepush_react_CodePushMlDsa65_nativeVerify(JNIEnv *env, jclass type,
                                                               jbyteArray signature,
                                                               jbyteArray message,
                                                               jbyteArray publicKey)
{
  (void)type;
  if (signature == NULL || message == NULL || publicKey == NULL) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  jsize signatureLength = (*env)->GetArrayLength(env, signature);
  jsize messageLength = (*env)->GetArrayLength(env, message);
  jsize publicKeyLength = (*env)->GetArrayLength(env, publicKey);
  if (signatureLength < 0 || messageLength < 0 || publicKeyLength < 0) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  if (signatureLength != AETHERPUSH_MLDSA65_SIGNATURE_BYTES ||
      publicKeyLength != AETHERPUSH_MLDSA65_PUBLIC_KEY_BYTES ||
      messageLength > AETHERPUSH_MLDSA65_MAXIMUM_MESSAGE_BYTES) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }

  jbyte signatureBytes[AETHERPUSH_MLDSA65_SIGNATURE_BYTES];
  jbyte publicKeyBytes[AETHERPUSH_MLDSA65_PUBLIC_KEY_BYTES];
  (*env)->GetByteArrayRegion(env, signature, 0, signatureLength, signatureBytes);
  if ((*env)->ExceptionCheck(env)) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  (*env)->GetByteArrayRegion(env, publicKey, 0, publicKeyLength, publicKeyBytes);
  if ((*env)->ExceptionCheck(env)) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  jbyte *messageBytes = (*env)->GetByteArrayElements(env, message, NULL);
  if (messageBytes == NULL) {
    return AETHERPUSH_MLDSA65_INVALID_INPUT;
  }
  int result = AetherPushMLDSA65Verify((const uint8_t *)signatureBytes, (size_t)signatureLength,
                                       (const uint8_t *)messageBytes, (size_t)messageLength,
                                       (const uint8_t *)publicKeyBytes, (size_t)publicKeyLength);
  (*env)->ReleaseByteArrayElements(env, message, messageBytes, JNI_ABORT);
  return result;
}
