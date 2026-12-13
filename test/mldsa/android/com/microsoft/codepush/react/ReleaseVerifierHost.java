package com.microsoft.codepush.react;

import android.content.Context;
import android.content.res.Resources;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class ReleaseVerifierHost {
    private static final String PACKAGE_NAME = "com.aether.releaseverifierhost";
    private static final String LEGACY_PUBLIC_KEY_RESOURCE = "CodePushPublicKey";
    private static final String ABSENT = "-";
    private static final String STRING_ELEMENT = "s:";
    private static final String INTEGER_ELEMENT = "i:";

    private ReleaseVerifierHost() {
    }

    public static void main(String[] arguments) throws IOException {
        List<String> lines = Files.readAllLines(Paths.get(arguments[0]), StandardCharsets.UTF_8);
        int failures = 0;
        for (String line : lines) {
            String[] fields = line.split("\t", -1);
            String name = fields[0];
            String expected = fields[1];
            String computedHash = fields[2];
            String announcedHash = fields[3];
            File packageFolder = new File(fields[4]);
            String legacyPublicKey = ABSENT.equals(fields[5]) ? null : decode(fields[5]);
            String additionalKeysKind = fields[6];
            List<Object> additionalKeys = decodeElements(fields[7]);
            String expectedDetail = ABSENT.equals(fields[8]) ? "" : decode(fields[8]);

            CodePushKeyConfiguration keyConfiguration = loadKeyConfiguration(legacyPublicKey, additionalKeysKind, additionalKeys);
            String outcome;
            String detail = "";
            try {
                CodePushReleaseVerifier.verify(packageFolder, computedHash, announcedHash, keyConfiguration);
                outcome = "installs";
            } catch (CodePushSignatureRejectedException e) {
                outcome = "rejected";
                detail = e.getMessage();
            } catch (RuntimeException e) {
                outcome = "error";
                detail = e.toString();
            }

            boolean passed = keyConfiguration.isVerificationEnabled() && outcome.equals(expected) && detail.contains(expectedDetail);
            if (!passed) {
                failures++;
            }
            System.out.println((passed ? "PASS " : "FAIL ") + name + " -> " + outcome
                    + (keyConfiguration.isVerificationEnabled() ? "" : " (verification disabled)")
                    + (detail.isEmpty() ? "" : ": " + detail));
        }
        System.out.println("cases=" + lines.size() + " failures=" + failures);
        System.exit(failures == 0 && !lines.isEmpty() ? 0 : 1);
    }

    private static CodePushKeyConfiguration loadKeyConfiguration(String legacyPublicKey, String additionalKeysKind, List<Object> additionalKeys) {
        Map<String, String> strings = new HashMap<>();
        Map<String, List<Object>> arrays = new HashMap<>();
        if (legacyPublicKey != null) {
            strings.put(LEGACY_PUBLIC_KEY_RESOURCE, legacyPublicKey);
        }
        if ("array".equals(additionalKeysKind)) {
            arrays.put(CodePushKeyConfiguration.ADDITIONAL_PUBLIC_KEYS_RESOURCE, additionalKeys);
        } else if ("string".equals(additionalKeysKind)) {
            strings.put(CodePushKeyConfiguration.ADDITIONAL_PUBLIC_KEYS_RESOURCE, String.valueOf(additionalKeys.get(0)));
        }
        Context context = new Context(new Resources(PACKAGE_NAME, strings, arrays), PACKAGE_NAME);
        return CodePushKeyConfiguration.load(context, legacyPublicKey, legacyPublicKey != null);
    }

    private static List<Object> decodeElements(String field) {
        List<Object> elements = new ArrayList<>();
        if (ABSENT.equals(field)) {
            return elements;
        }
        for (String element : field.split(",")) {
            if (element.startsWith(STRING_ELEMENT)) {
                elements.add(decode(element.substring(STRING_ELEMENT.length())));
            } else if (element.startsWith(INTEGER_ELEMENT)) {
                elements.add(Integer.parseInt(element.substring(INTEGER_ELEMENT.length())));
            } else {
                throw new IllegalArgumentException("unknown resource element " + element);
            }
        }
        return elements;
    }

    private static String decode(String encoded) {
        return new String(Base64.getDecoder().decode(encoded), StandardCharsets.UTF_8);
    }
}
