#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "aether_mldsa65.h"

static int hexValue(int character)
{
  if (character >= '0' && character <= '9') return character - '0';
  if (character >= 'a' && character <= 'f') return character - 'a' + 10;
  if (character >= 'A' && character <= 'F') return character - 'A' + 10;
  return -1;
}

static unsigned char *decodeHex(const char *hex, size_t *length)
{
  if (strcmp(hex, "-") == 0) {
    *length = 0;
    return malloc(1);
  }
  size_t hexLength = strlen(hex);
  if (hexLength % 2 != 0) return NULL;
  unsigned char *bytes = malloc(hexLength / 2 + 1);
  if (bytes == NULL) return NULL;
  for (size_t index = 0; index < hexLength / 2; index++) {
    int high = hexValue(hex[2 * index]);
    int low = hexValue(hex[2 * index + 1]);
    if (high < 0 || low < 0) {
      free(bytes);
      return NULL;
    }
    bytes[index] = (unsigned char)(high * 16 + low);
  }
  *length = hexLength / 2;
  return bytes;
}

int main(void)
{
  static char line[1 << 20];
  unsigned long total = 0;
  unsigned long accepted = 0;
  unsigned long failures = 0;
  while (fgets(line, sizeof line, stdin) != NULL) {
    char *id = strtok(line, " \n");
    char *expected = strtok(NULL, " \n");
    char *publicKeyHex = strtok(NULL, " \n");
    char *messageHex = strtok(NULL, " \n");
    char *signatureHex = strtok(NULL, " \n");
    if (id == NULL || expected == NULL || publicKeyHex == NULL || messageHex == NULL || signatureHex == NULL) {
      fprintf(stderr, "malformed vector line\n");
      return 2;
    }
    size_t publicKeyLength = 0;
    size_t messageLength = 0;
    size_t signatureLength = 0;
    unsigned char *publicKey = decodeHex(publicKeyHex, &publicKeyLength);
    unsigned char *message = decodeHex(messageHex, &messageLength);
    unsigned char *signature = decodeHex(signatureHex, &signatureLength);
    if (publicKey == NULL || message == NULL || signature == NULL) {
      fprintf(stderr, "%s: malformed hex\n", id);
      return 2;
    }
    int result = AetherPushMLDSA65Verify(signature, signatureLength, message, messageLength, publicKey, publicKeyLength);
    int verified = result == AETHERPUSH_MLDSA65_VALID;
    int wanted = strcmp(expected, "valid") == 0;
    total++;
    if (verified) accepted++;
    if (verified != wanted) {
      failures++;
      printf("MISMATCH %s expected=%s result=%d\n", id, expected, result);
    }
    free(publicKey);
    free(message);
    free(signature);
  }
  printf("vectors=%lu accepted=%lu mismatches=%lu\n", total, accepted, failures);
  return failures == 0 && total > 0 ? 0 : 1;
}
