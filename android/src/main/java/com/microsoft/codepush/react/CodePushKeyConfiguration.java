package com.microsoft.codepush.react;

import android.content.Context;
import android.content.res.Resources;
import android.content.res.TypedArray;
import android.util.Base64;
import android.util.TypedValue;

import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

final class CodePushKeyConfiguration {
    static final String ADDITIONAL_PUBLIC_KEYS_RESOURCE = "AetherAdditionalPublicKeys";
    private static final String CODE_PUSH_PUBLIC_KEY_RESOURCE = "CodePushPublicKey";
    private static final String AETHER_PUBLIC_KEY_RESOURCE = "AetherPublicKey";

    private static final String[] NON_ARRAY_RESOURCE_TYPES = { "string", "plurals", "integer", "bool" };
    private static final byte[] RSA_ENCRYPTION_OID = {
            0x2a, (byte) 0x86, 0x48, (byte) 0x86, (byte) 0xf7, 0x0d, 0x01, 0x01, 0x01
    };
    private static final byte[] ML_DSA_65_OID = {
            0x60, (byte) 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12
    };
    private static final byte[] ML_DSA_65_SPKI_PREFIX = {
            0x30, (byte) 0x82, 0x07, (byte) 0xb2, 0x30, 0x0b, 0x06, 0x09, 0x60, (byte) 0x86, 0x48,
            0x01, 0x65, 0x03, 0x04, 0x03, 0x12, 0x03, (byte) 0x82, 0x07, (byte) 0xa1, 0x00
    };
    private static final int ML_DSA_65_SPKI_LENGTH = 1974;
    private static final int MINIMUM_RSA_KEY_BITS = 2048;
    private static final int DER_SEQUENCE = 0x30;
    private static final int DER_OBJECT_IDENTIFIER = 0x06;
    private static final int DER_BIT_STRING = 0x03;

    private final boolean mVerificationEnabled;
    private final List<RSAPublicKey> mRsaKeys = new ArrayList<>();
    private final List<byte[]> mMlDsa65Keys = new ArrayList<>();
    private String mConfigurationError = null;

    private CodePushKeyConfiguration(boolean verificationEnabled) {
        mVerificationEnabled = verificationEnabled;
    }

    static CodePushKeyConfiguration disabled() {
        return new CodePushKeyConfiguration(false);
    }

    static CodePushKeyConfiguration load(Context context, String legacyPublicKey, boolean isLegacyEntry) {
        boolean hasLegacyKey = legacyPublicKey != null && !legacyPublicKey.isEmpty();
        List<String> additionalKeys = Collections.emptyList();
        String additionalKeysError = null;
        try {
            additionalKeys = readAdditionalPublicKeys(context);
        } catch (InvalidKeyConfigurationException e) {
            additionalKeysError = e.getMessage();
        }

        CodePushKeyConfiguration configuration = new CodePushKeyConfiguration(hasLegacyKey || !additionalKeys.isEmpty() || additionalKeysError != null);
        configuration.mConfigurationError = additionalKeysError;
        if (hasLegacyKey) {
            configuration.addKey(legacyPublicKey, isLegacyEntry ? legacyEntryName(context) : null);
        }
        for (String additionalKey : additionalKeys) {
            configuration.addKey(additionalKey, null);
        }
        configuration.logStartupState();
        return configuration;
    }

    boolean isVerificationEnabled() {
        return mVerificationEnabled;
    }

    List<RSAPublicKey> getRsaKeys() {
        return Collections.unmodifiableList(mRsaKeys);
    }

    List<byte[]> getMlDsa65Keys() {
        return Collections.unmodifiableList(mMlDsa65Keys);
    }

    String getUnverifiableReason() {
        if (!mVerificationEnabled) {
            return null;
        }
        if (mConfigurationError != null) {
            return "The public key configuration is invalid: " + mConfigurationError;
        }
        if (mRsaKeys.isEmpty() && mMlDsa65Keys.isEmpty()) {
            return "Signature verification is enabled but no public key is configured.";
        }
        return null;
    }

    String getRejectionReason() {
        String unverifiableReason = getUnverifiableReason();
        if (unverifiableReason != null || mMlDsa65Keys.isEmpty()) {
            return unverifiableReason;
        }
        return CodePushMlDsa65.loadFailure();
    }

    private void addKey(String encodedKey, String legacyEntryName) {
        try {
            byte[] der = decodeLikeLegacyParser(encodedKey);
            if (legacyEntryName != null) {
                der = truncateToFirstSubjectPublicKeyInfo(der, legacyEntryName);
            }
            byte[] algorithm = readAlgorithmIdentifier(der);
            if (Arrays.equals(algorithm, RSA_ENCRYPTION_OID)) {
                addRsaKey(der);
            } else if (Arrays.equals(algorithm, ML_DSA_65_OID)) {
                addMlDsa65Key(der);
            } else {
                throw new InvalidKeyConfigurationException("a public key names an unsupported algorithm");
            }
        } catch (InvalidKeyConfigurationException e) {
            recordError(e.getMessage());
        }
    }

    private void addRsaKey(byte[] der) throws InvalidKeyConfigurationException {
        PublicKey publicKey;
        try {
            publicKey = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(der));
        } catch (Exception e) {
            throw new InvalidKeyConfigurationException("an RSA public key cannot be parsed");
        }
        if (!(publicKey instanceof RSAPublicKey)) {
            throw new InvalidKeyConfigurationException("an RSA public key cannot be parsed");
        }

        RSAPublicKey rsaPublicKey = (RSAPublicKey) publicKey;
        int keyBits = rsaPublicKey.getModulus().bitLength();
        if (keyBits < MINIMUM_RSA_KEY_BITS) {
            CodePushUtils.log("Warning! A configured RSA public key has " + keyBits + " bits. Keys under " +
                    MINIMUM_RSA_KEY_BITS + " bits still verify in this version and will be rejected from the next major version.");
        }
        mRsaKeys.add(rsaPublicKey);
    }

    private void addMlDsa65Key(byte[] der) throws InvalidKeyConfigurationException {
        if (der.length != ML_DSA_65_SPKI_LENGTH || !startsWith(der, ML_DSA_65_SPKI_PREFIX)) {
            throw new InvalidKeyConfigurationException("an ML-DSA-65 public key has an unexpected encoding");
        }
        mMlDsa65Keys.add(Arrays.copyOfRange(der, ML_DSA_65_SPKI_PREFIX.length, ML_DSA_65_SPKI_LENGTH));
    }

    private void recordError(String error) {
        if (mConfigurationError == null) {
            mConfigurationError = error;
        }
    }

    private void logStartupState() {
        String unverifiableReason = getUnverifiableReason();
        if (unverifiableReason != null) {
            CodePushUtils.log(unverifiableReason + " Every update will be rejected.");
        }
    }

    private static List<String> readAdditionalPublicKeys(Context context) throws InvalidKeyConfigurationException {
        Resources resources = context.getResources();
        String packageName = context.getPackageName();
        int arrayId = resources.getIdentifier(ADDITIONAL_PUBLIC_KEYS_RESOURCE, "array", packageName);
        if (arrayId == 0) {
            for (String resourceType : NON_ARRAY_RESOURCE_TYPES) {
                if (resources.getIdentifier(ADDITIONAL_PUBLIC_KEYS_RESOURCE, resourceType, packageName) != 0) {
                    throw new InvalidKeyConfigurationException(ADDITIONAL_PUBLIC_KEYS_RESOURCE + " must be a string-array resource");
                }
            }
            return Collections.emptyList();
        }

        TypedArray typedArray;
        try {
            typedArray = resources.obtainTypedArray(arrayId);
        } catch (RuntimeException e) {
            throw new InvalidKeyConfigurationException(ADDITIONAL_PUBLIC_KEYS_RESOURCE + " cannot be read");
        }

        try {
            List<String> encodedKeys = new ArrayList<>();
            for (int index = 0; index < typedArray.length(); index++) {
                if (typedArray.getType(index) != TypedValue.TYPE_STRING) {
                    throw new InvalidKeyConfigurationException("element " + index + " of " + ADDITIONAL_PUBLIC_KEYS_RESOURCE + " is not a string");
                }
                String encodedKey = typedArray.getString(index);
                if (encodedKey == null || encodedKey.isEmpty()) {
                    throw new InvalidKeyConfigurationException("element " + index + " of " + ADDITIONAL_PUBLIC_KEYS_RESOURCE + " is empty");
                }
                encodedKeys.add(encodedKey);
            }
            return encodedKeys;
        } catch (RuntimeException e) {
            throw new InvalidKeyConfigurationException(ADDITIONAL_PUBLIC_KEYS_RESOURCE + " cannot be read");
        } finally {
            typedArray.recycle();
        }
    }

    private static byte[] decodeLikeLegacyParser(String encodedKey) throws InvalidKeyConfigurationException {
        String body = encodedKey
                .replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "")
                .replace(CodePushUpdateUtils.NEW_LINE, "");
        try {
            return Base64.decode(body.getBytes(), Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            throw new InvalidKeyConfigurationException("a public key is not valid base64");
        }
    }

    private static byte[] truncateToFirstSubjectPublicKeyInfo(byte[] der, String legacyEntryName) throws InvalidKeyConfigurationException {
        int[] subjectPublicKeyInfo = readElement(der, 0, der.length, DER_SEQUENCE);
        if (subjectPublicKeyInfo[1] == der.length) {
            return der;
        }
        CodePushUtils.log(legacyEntryName + " holds data after its first public key; only the first key is used and the rest is ignored.");
        return Arrays.copyOf(der, subjectPublicKeyInfo[1]);
    }

    private static String legacyEntryName(Context context) {
        try {
            int codePushPublicKeyId = context.getResources().getIdentifier(CODE_PUSH_PUBLIC_KEY_RESOURCE, "string", context.getPackageName());
            if (codePushPublicKeyId != 0 && !context.getString(codePushPublicKeyId).isEmpty()) {
                return CODE_PUSH_PUBLIC_KEY_RESOURCE;
            }
        } catch (RuntimeException e) {
            CodePushUtils.log("Unable to read " + CODE_PUSH_PUBLIC_KEY_RESOURCE + ": " + e.getMessage());
        }
        return AETHER_PUBLIC_KEY_RESOURCE;
    }

    private static byte[] readAlgorithmIdentifier(byte[] der) throws InvalidKeyConfigurationException {
        int[] subjectPublicKeyInfo = readElement(der, 0, der.length, DER_SEQUENCE);
        if (subjectPublicKeyInfo[1] != der.length) {
            throw new InvalidKeyConfigurationException("a public key holds data after its key structure");
        }

        int[] algorithmIdentifier = readElement(der, subjectPublicKeyInfo[0], subjectPublicKeyInfo[1], DER_SEQUENCE);
        int[] objectIdentifier = readElement(der, algorithmIdentifier[0], algorithmIdentifier[1], DER_OBJECT_IDENTIFIER);
        if (objectIdentifier[0] == objectIdentifier[1]) {
            throw new InvalidKeyConfigurationException("a public key has an empty algorithm identifier");
        }

        int[] subjectPublicKey = readElement(der, algorithmIdentifier[1], subjectPublicKeyInfo[1], DER_BIT_STRING);
        if (subjectPublicKey[1] != subjectPublicKeyInfo[1]) {
            throw new InvalidKeyConfigurationException("a public key holds data after its key bits");
        }

        return Arrays.copyOfRange(der, objectIdentifier[0], objectIdentifier[1]);
    }

    private static int[] readElement(byte[] der, int offset, int limit, int expectedTag) throws InvalidKeyConfigurationException {
        if (offset + 2 > limit || (der[offset] & 0xff) != expectedTag) {
            throw new InvalidKeyConfigurationException("a public key is not a DER SubjectPublicKeyInfo");
        }

        int position = offset + 1;
        int firstLengthByte = der[position++] & 0xff;
        long contentLength;
        if (firstLengthByte < 0x80) {
            contentLength = firstLengthByte;
        } else {
            int lengthByteCount = firstLengthByte & 0x7f;
            if (lengthByteCount == 0 || lengthByteCount > 4 || position + lengthByteCount > limit) {
                throw new InvalidKeyConfigurationException("a public key has an invalid DER length");
            }
            contentLength = 0;
            for (int index = 0; index < lengthByteCount; index++) {
                contentLength = (contentLength << 8) | (der[position++] & 0xff);
            }
        }

        if (contentLength > limit - position) {
            throw new InvalidKeyConfigurationException("a public key has a DER length beyond its bounds");
        }
        return new int[] { position, position + (int) contentLength };
    }

    private static boolean startsWith(byte[] bytes, byte[] prefix) {
        if (bytes.length < prefix.length) {
            return false;
        }
        for (int index = 0; index < prefix.length; index++) {
            if (bytes[index] != prefix[index]) {
                return false;
            }
        }
        return true;
    }

    private static final class InvalidKeyConfigurationException extends Exception {
        InvalidKeyConfigurationException(String message) {
            super(message);
        }
    }
}
