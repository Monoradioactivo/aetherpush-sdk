package com.microsoft.codepush.react;

import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.security.GeneralSecurityException;
import java.security.Signature;
import java.security.SignatureException;
import java.security.interfaces.RSAPublicKey;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class CodePushReleaseVerifier {
    private static final int MAX_SIGNATURE_FILE_BYTES = 64 * 1024;
    private static final int MAX_NESTED_SIGNATURES = 8;
    private static final int MAX_NESTED_SIGNATURE_LENGTH = 16 * 1024;
    private static final String RS256_JCA_ALGORITHM = "SHA256withRSA";
    private static final String SUPPORTED_CLAIM_VERSION_MAJOR = "1";
    private static final Pattern BASE64URL_SEGMENT = Pattern.compile("[A-Za-z0-9_-]+");
    private static final Pattern SEMANTIC_VERSION = Pattern.compile(
            "(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)" +
            "(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?");
    private static final Charset ASCII = Charset.forName("US-ASCII");
    private static final Charset LATIN_1 = Charset.forName("ISO-8859-1");
    private static final Charset UTF_8 = Charset.forName("UTF-8");

    private CodePushReleaseVerifier() {
    }

    static void verify(File packageFolder, final String computedHash, String announcedHash, final CodePushKeyConfiguration keyConfiguration) {
        String rejectionReason = keyConfiguration.getRejectionReason();
        if (rejectionReason != null) {
            throw new CodePushSignatureRejectedException(rejectionReason);
        }

        if (!computedHash.equals(announcedHash)) {
            throw new CodePushSignatureRejectedException("The update contents do not match the announced package hash.");
        }

        List<String> requiredAlgorithms = CodePushSignaturePolicy.requiredAlgorithms(keyConfiguration.getRsaKeys().size(), keyConfiguration.getMlDsa65Keys().size());
        String token = readSignatureToken(new File(CodePushUpdateUtils.getSignatureFilePath(packageFolder.getAbsolutePath())));
        String unsatisfiedAlgorithm = CodePushSignaturePolicy.unsatisfiedAlgorithm(requiredAlgorithms, collectCandidates(token), new CodePushSignaturePolicy.CandidateCheck() {
            @Override
            public boolean satisfies(String candidate, String algorithm) {
                return candidateVerifies(candidate, algorithm, keyConfiguration, computedHash);
            }
        });
        if (unsatisfiedAlgorithm != null) {
            throw new CodePushSignatureRejectedException("The update could not be verified because no " + unsatisfiedAlgorithm + " signature from a configured key covers its contents.");
        }
        CodePushUtils.log("The update contents succeeded the code signing check.");
    }

    private static String readSignatureToken(File signatureFile) {
        StructStat stat;
        try {
            stat = Os.lstat(signatureFile.getAbsolutePath());
        } catch (ErrnoException e) {
            if (e.errno == OsConstants.ENOENT || e.errno == OsConstants.ENOTDIR) {
                throw new CodePushSignatureRejectedException("The update could not be verified because no signature was found.");
            }
            throw new CodePushUnknownException("Unable to inspect the signature file of the update.", e);
        }
        if (!OsConstants.S_ISREG(stat.st_mode)) {
            throw new CodePushSignatureRejectedException("The update could not be verified because its signature is not a regular file.");
        }
        if (stat.st_size > MAX_SIGNATURE_FILE_BYTES) {
            throw new CodePushSignatureRejectedException("The update could not be verified because its signature file is too large.");
        }

        byte[] contents = readAtMost(signatureFile, MAX_SIGNATURE_FILE_BYTES);
        return trimAsciiWhitespace(new String(contents, LATIN_1));
    }

    private static byte[] readAtMost(File file, int maximumBytes) {
        byte[] buffer = new byte[maximumBytes + 1];
        int totalRead = 0;
        InputStream stream = null;
        try {
            stream = new FileInputStream(file);
            int bytesRead;
            while (totalRead < buffer.length && (bytesRead = stream.read(buffer, totalRead, buffer.length - totalRead)) != -1) {
                totalRead += bytesRead;
            }
        } catch (IOException e) {
            throw new CodePushUnknownException("Unable to read the signature file of the update.", e);
        } finally {
            if (stream != null) {
                try {
                    stream.close();
                } catch (IOException e) {
                    CodePushUtils.log(e.getMessage());
                }
            }
        }

        if (totalRead > maximumBytes) {
            throw new CodePushSignatureRejectedException("The update could not be verified because its signature file is too large.");
        }
        byte[] contents = new byte[totalRead];
        System.arraycopy(buffer, 0, contents, 0, totalRead);
        return contents;
    }

    private static String trimAsciiWhitespace(String value) {
        int start = 0;
        int end = value.length();
        while (start < end && isAsciiWhitespace(value.charAt(start))) {
            start++;
        }
        while (end > start && isAsciiWhitespace(value.charAt(end - 1))) {
            end--;
        }
        return value.substring(start, end);
    }

    private static boolean isAsciiWhitespace(char character) {
        return character == ' ' || character == '\t' || character == '\n' || character == '\r' || character == '\f' || character == 0x0b;
    }

    private static List<String> collectCandidates(String token) {
        List<String> candidates = new ArrayList<>();
        candidates.add(token);

        String[] parts = splitCompactToken(token);
        if (parts == null) {
            return candidates;
        }
        JSONObject outerPayload = decodeJsonObject(parts[1]);
        if (outerPayload == null || !outerPayload.has("sigs")) {
            return candidates;
        }

        Object nestedSignatures = outerPayload.opt("sigs");
        if (!(nestedSignatures instanceof JSONArray) || ((JSONArray) nestedSignatures).length() > MAX_NESTED_SIGNATURES) {
            throw new CodePushSignatureRejectedException("The update could not be verified because its signature carries a malformed sigs claim.");
        }
        JSONArray nestedSignatureArray = (JSONArray) nestedSignatures;
        for (int index = 0; index < nestedSignatureArray.length(); index++) {
            Object nestedSignature = nestedSignatureArray.opt(index);
            if (!(nestedSignature instanceof String) || ((String) nestedSignature).length() > MAX_NESTED_SIGNATURE_LENGTH) {
                throw new CodePushSignatureRejectedException("The update could not be verified because its signature carries a malformed sigs claim.");
            }
            candidates.add((String) nestedSignature);
        }
        return candidates;
    }

    private static boolean candidateVerifies(String candidate, String requiredAlgorithm, CodePushKeyConfiguration keyConfiguration, String computedHash) {
        String[] parts = splitCompactToken(candidate);
        if (parts == null) {
            return false;
        }

        JSONObject header = decodeJsonObject(parts[0]);
        if (header == null || header.has("crit")) {
            return false;
        }
        Object algorithm = header.opt("alg");
        if (!(algorithm instanceof String) || !requiredAlgorithm.equals(algorithm)) {
            return false;
        }

        byte[] signature = decodeBase64Url(parts[2]);
        if (signature == null || !signatureVerifies(requiredAlgorithm, (parts[0] + "." + parts[1]).getBytes(ASCII), signature, keyConfiguration)) {
            return false;
        }

        JSONObject claims = decodeJsonObject(parts[1]);
        if (claims == null) {
            return false;
        }
        Object contentHash = claims.opt("contentHash");
        if (!(contentHash instanceof String) || !computedHash.equals(contentHash)) {
            return false;
        }
        return !claims.has("claimVersion") || isSupportedClaimVersion(claims.opt("claimVersion"));
    }

    private static boolean signatureVerifies(String algorithm, byte[] signingInput, byte[] signature, CodePushKeyConfiguration keyConfiguration) {
        if (CodePushSignaturePolicy.RS256.equals(algorithm)) {
            return signature.length > 0 && verifiesUnderAnyRsaKey(signingInput, signature, keyConfiguration.getRsaKeys());
        }
        if (CodePushSignaturePolicy.ML_DSA_65.equals(algorithm)) {
            return CodePushMlDsa65.verifiesUnderAnyKey(signingInput, signature, keyConfiguration.getMlDsa65Keys());
        }
        return false;
    }

    private static boolean verifiesUnderAnyRsaKey(byte[] signingInput, byte[] signature, List<RSAPublicKey> rsaKeys) {
        for (RSAPublicKey rsaKey : rsaKeys) {
            Signature verifier;
            try {
                verifier = Signature.getInstance(RS256_JCA_ALGORITHM);
                verifier.initVerify(rsaKey);
            } catch (GeneralSecurityException e) {
                throw new CodePushUnknownException("Unable to set up RS256 verification.", e);
            }

            try {
                verifier.update(signingInput);
                if (verifier.verify(signature)) {
                    return true;
                }
            } catch (SignatureException e) {
                CodePushUtils.log("A signature candidate does not verify under a configured key: " + e.getMessage());
            }
        }
        return false;
    }

    private static boolean isSupportedClaimVersion(Object claimVersion) {
        if (!(claimVersion instanceof String)) {
            return false;
        }
        Matcher matcher = SEMANTIC_VERSION.matcher((String) claimVersion);
        return matcher.matches() && SUPPORTED_CLAIM_VERSION_MAJOR.equals(matcher.group(1));
    }

    private static String[] splitCompactToken(String token) {
        String[] parts = token.split("\\.", -1);
        if (parts.length != 3) {
            return null;
        }
        for (String part : parts) {
            if (!BASE64URL_SEGMENT.matcher(part).matches()) {
                return null;
            }
        }
        return parts;
    }

    private static byte[] decodeBase64Url(String segment) {
        try {
            return Base64.decode(segment, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static JSONObject decodeJsonObject(String segment) {
        byte[] decoded = decodeBase64Url(segment);
        if (decoded == null) {
            return null;
        }
        try {
            Object value = new JSONTokener(new String(decoded, UTF_8)).nextValue();
            return value instanceof JSONObject ? (JSONObject) value : null;
        } catch (Exception | StackOverflowError e) {
            return null;
        }
    }
}
