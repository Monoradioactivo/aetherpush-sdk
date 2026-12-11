package com.microsoft.codepush.react;

import java.util.List;

final class CodePushMlDsa65 {
    static final int SIGNATURE_BYTES = 3309;
    static final int PUBLIC_KEY_BYTES = 1952;
    static final int MAXIMUM_MESSAGE_BYTES = 65536;

    private static final String LIBRARY = "aetherpush_mldsa65";
    private static final int VALID = 0;

    private static boolean sLoadAttempted = false;
    private static String sLoadFailure = null;

    private CodePushMlDsa65() {
    }

    static synchronized String loadFailure() {
        if (!sLoadAttempted) {
            sLoadAttempted = true;
            try {
                System.loadLibrary(LIBRARY);
            } catch (LinkageError | SecurityException e) {
                sLoadFailure = "The ML-DSA-65 verifier library could not be loaded (" + e.getClass().getSimpleName() + ": " + e.getMessage() + ").";
            }
        }
        return sLoadFailure;
    }

    static boolean verifiesUnderAnyKey(byte[] signingInput, byte[] signature, List<byte[]> publicKeys) {
        String failure = loadFailure();
        if (failure != null) {
            throw new CodePushSignatureRejectedException(failure);
        }
        if (signature.length != SIGNATURE_BYTES || signingInput.length > MAXIMUM_MESSAGE_BYTES) {
            return false;
        }
        for (byte[] publicKey : publicKeys) {
            if (publicKey.length != PUBLIC_KEY_BYTES) {
                continue;
            }
            int result;
            try {
                result = nativeVerify(signature, signingInput, publicKey);
            } catch (LinkageError e) {
                throw new CodePushSignatureRejectedException("The ML-DSA-65 verifier could not run (" + e.getClass().getSimpleName() + ": " + e.getMessage() + ").");
            }
            if (result == VALID) {
                return true;
            }
        }
        return false;
    }

    private static native int nativeVerify(byte[] signature, byte[] message, byte[] publicKey);
}
