package com.microsoft.codepush.react;

import java.io.BufferedReader;
import java.io.FileReader;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class MlDsa65JvmTest {
    private MlDsa65JvmTest() {
    }

    public static void main(String[] arguments) throws IOException {
        switch (arguments[0]) {
            case "vectors":
                System.exit(runVectors(arguments[1]));
                break;
            case "policy":
                System.exit(runPolicy());
                break;
            case "missing-library":
                System.exit(runMissingLibrary());
                break;
            default:
                System.err.println("unknown mode " + arguments[0]);
                System.exit(2);
        }
    }

    private static int runVectors(String path) throws IOException {
        int total = 0;
        int accepted = 0;
        int mismatches = 0;
        try (BufferedReader reader = new BufferedReader(new FileReader(path))) {
            String line;
            while ((line = reader.readLine()) != null) {
                String[] fields = line.split(" ");
                byte[] publicKey = hex(fields[2]);
                byte[] message = hex(fields[3]);
                byte[] signature = hex(fields[4]);
                boolean verified = CodePushMlDsa65.verifiesUnderAnyKey(message, signature, Collections.singletonList(publicKey));
                boolean wanted = "valid".equals(fields[1]);
                total++;
                if (verified) {
                    accepted++;
                }
                if (verified != wanted) {
                    mismatches++;
                    System.out.println("MISMATCH " + fields[0] + " expected=" + fields[1]);
                }
            }
        }
        System.out.println("vectors=" + total + " accepted=" + accepted + " mismatches=" + mismatches);
        return mismatches == 0 && total > 0 ? 0 : 1;
    }

    private static int runMissingLibrary() {
        try {
            CodePushMlDsa65.verifiesUnderAnyKey(new byte[16], new byte[CodePushMlDsa65.SIGNATURE_BYTES],
                    Collections.singletonList(new byte[CodePushMlDsa65.PUBLIC_KEY_BYTES]));
            System.out.println("missing-library=accepted-or-false");
            return 1;
        } catch (CodePushSignatureRejectedException e) {
            String second = CodePushMlDsa65.loadFailure();
            System.out.println("missing-library=rejected cached=" + (second != null) + " message=" + e.getMessage());
            return second != null ? 0 : 1;
        }
    }

    private static int runPolicy() {
        List<String> failures = new ArrayList<>();
        String rs256 = CodePushSignaturePolicy.RS256;
        String mlDsa65 = CodePushSignaturePolicy.ML_DSA_65;

        expectEqual(failures, "no keys require nothing", CodePushSignaturePolicy.requiredAlgorithms(0, 0), Collections.<String>emptyList());
        expectEqual(failures, "RSA keys require RS256", CodePushSignaturePolicy.requiredAlgorithms(2, 0), Collections.singletonList(rs256));
        expectEqual(failures, "ML-DSA keys require ML-DSA-65", CodePushSignaturePolicy.requiredAlgorithms(0, 1), Collections.singletonList(mlDsa65));
        expectEqual(failures, "both key kinds require both", CodePushSignaturePolicy.requiredAlgorithms(1, 3), Arrays.asList(rs256, mlDsa65));

        try {
            CodePushSignaturePolicy.unsatisfiedAlgorithm(Collections.<String>emptyList(), Collections.singletonList("rsa-valid"), check());
            failures.add("an empty required set rejects");
        } catch (CodePushSignatureRejectedException expected) {
        }

        List<String> both = Arrays.asList(rs256, mlDsa65);
        expectUnsatisfied(failures, "dual release on a dual-key binary installs", both, Arrays.asList("rsa-valid", "ml-valid"), null);
        expectUnsatisfied(failures, "dual release installs whatever the candidate order", both, Arrays.asList("ml-valid", "rsa-valid"), null);
        expectUnsatisfied(failures, "RSA-only release on a dual-key binary is rejected", both, Collections.singletonList("rsa-valid"), mlDsa65);
        expectUnsatisfied(failures, "ML-DSA-only release on a dual-key binary is rejected", both, Collections.singletonList("ml-valid"), rs256);
        expectUnsatisfied(failures, "a present but invalid ML-DSA candidate does not count", both, Arrays.asList("rsa-valid", "ml-invalid"), mlDsa65);
        expectUnsatisfied(failures, "a present but invalid RSA candidate does not count", both, Arrays.asList("rsa-invalid", "ml-valid"), rs256);
        expectUnsatisfied(failures, "one valid candidate per algorithm is enough", both, Arrays.asList("rsa-invalid", "rsa-valid", "ml-invalid", "ml-valid"), null);
        expectUnsatisfied(failures, "ML-DSA-only release on an ML-DSA-only binary installs", Collections.singletonList(mlDsa65), Collections.singletonList("ml-valid"), null);
        expectUnsatisfied(failures, "dual release on an ML-DSA-only binary installs", Collections.singletonList(mlDsa65), Arrays.asList("rsa-valid", "ml-valid"), null);
        expectUnsatisfied(failures, "RSA-only release on an ML-DSA-only binary is rejected", Collections.singletonList(mlDsa65), Collections.singletonList("rsa-valid"), mlDsa65);
        expectUnsatisfied(failures, "RSA-only release on an RSA-only binary installs", Collections.singletonList(rs256), Collections.singletonList("rsa-valid"), null);
        expectUnsatisfied(failures, "ML-DSA-only release on an RSA-only binary is rejected", Collections.singletonList(rs256), Collections.singletonList("ml-valid"), rs256);
        expectUnsatisfied(failures, "no candidates are rejected", both, Collections.<String>emptyList(), rs256);

        for (String failure : failures) {
            System.out.println("FAILED " + failure);
        }
        System.out.println("policy-failures=" + failures.size());
        return failures.isEmpty() ? 0 : 1;
    }

    private static CodePushSignaturePolicy.CandidateCheck check() {
        final Map<String, Set<String>> satisfies = new HashMap<>();
        satisfies.put("rsa-valid", new HashSet<>(Collections.singletonList(CodePushSignaturePolicy.RS256)));
        satisfies.put("ml-valid", new HashSet<>(Collections.singletonList(CodePushSignaturePolicy.ML_DSA_65)));
        return new CodePushSignaturePolicy.CandidateCheck() {
            @Override
            public boolean satisfies(String candidate, String algorithm) {
                Set<String> algorithms = satisfies.get(candidate);
                return algorithms != null && algorithms.contains(algorithm);
            }
        };
    }

    private static void expectUnsatisfied(List<String> failures, String name, List<String> required, List<String> candidates, String expected) {
        String actual = CodePushSignaturePolicy.unsatisfiedAlgorithm(required, candidates, check());
        if (expected == null ? actual != null : !expected.equals(actual)) {
            failures.add(name + " (unsatisfied " + actual + ", expected " + expected + ")");
        }
    }

    private static void expectEqual(List<String> failures, String name, List<String> actual, List<String> expected) {
        if (!actual.equals(expected)) {
            failures.add(name + " (" + actual + ", expected " + expected + ")");
        }
    }

    private static byte[] hex(String value) {
        if ("-".equals(value)) {
            return new byte[0];
        }
        byte[] bytes = new byte[value.length() / 2];
        for (int index = 0; index < bytes.length; index++) {
            bytes[index] = (byte) Integer.parseInt(value.substring(2 * index, 2 * index + 2), 16);
        }
        return bytes;
    }
}
