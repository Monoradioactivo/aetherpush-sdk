package com.microsoft.codepush.react;

import java.util.ArrayList;
import java.util.List;

final class CodePushSignaturePolicy {
    static final String RS256 = "RS256";
    static final String ML_DSA_65 = "ML-DSA-65";

    interface CandidateCheck {
        boolean satisfies(String candidate, String algorithm);
    }

    private CodePushSignaturePolicy() {
    }

    static List<String> requiredAlgorithms(int rsaKeyCount, int mlDsa65KeyCount) {
        List<String> algorithms = new ArrayList<>();
        if (rsaKeyCount > 0) {
            algorithms.add(RS256);
        }
        if (mlDsa65KeyCount > 0) {
            algorithms.add(ML_DSA_65);
        }
        return algorithms;
    }

    static String unsatisfiedAlgorithm(List<String> requiredAlgorithms, List<String> candidates, CandidateCheck check) {
        if (requiredAlgorithms.isEmpty()) {
            throw new CodePushSignatureRejectedException("Signature verification is enabled but no public key is configured.");
        }
        for (String algorithm : requiredAlgorithms) {
            boolean satisfied = false;
            for (String candidate : candidates) {
                if (check.satisfies(candidate, algorithm)) {
                    satisfied = true;
                    break;
                }
            }
            if (!satisfied) {
                return algorithm;
            }
        }
        return null;
    }
}
