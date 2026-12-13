package android.util;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

public final class Base64 {
    public static final int DEFAULT = 0;
    public static final int NO_PADDING = 1;
    public static final int NO_WRAP = 2;
    public static final int URL_SAFE = 8;

    private static final String STANDARD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    private static final String URL_SAFE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

    private Base64() {
    }

    public static byte[] decode(String input, int flags) {
        return decode(input.getBytes(StandardCharsets.ISO_8859_1), flags);
    }

    public static byte[] decode(byte[] input, int flags) {
        boolean urlSafe = (flags & URL_SAFE) != 0;
        String alphabet = urlSafe ? URL_SAFE_ALPHABET : STANDARD_ALPHABET;
        ByteArrayOutputStream kept = new ByteArrayOutputStream(input.length);
        for (byte value : input) {
            char character = (char) (value & 0xff);
            if (character == '=' || alphabet.indexOf(character) >= 0) {
                kept.write(value);
            }
        }
        byte[] alphabetOnly = kept.toByteArray();
        return urlSafe ? java.util.Base64.getUrlDecoder().decode(alphabetOnly) : java.util.Base64.getDecoder().decode(alphabetOnly);
    }
}
