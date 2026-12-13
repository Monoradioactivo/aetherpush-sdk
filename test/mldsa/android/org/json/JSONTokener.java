package org.json;

public class JSONTokener {
    private final String mInput;
    private int mPosition;

    public JSONTokener(String input) {
        mInput = input;
    }

    public Object nextValue() throws JSONException {
        char character = nextNonWhitespace();
        switch (character) {
            case '{':
                return readObject();
            case '[':
                return readArray();
            case '"':
                return readString();
            case 't':
                return readLiteral("true", Boolean.TRUE);
            case 'f':
                return readLiteral("false", Boolean.FALSE);
            case 'n':
                return readLiteral("null", JSONObject.NULL);
            default:
                if (character == '-' || (character >= '0' && character <= '9')) {
                    return readNumber();
                }
                throw syntaxError("Unexpected character " + describe(character));
        }
    }

    private JSONObject readObject() throws JSONException {
        JSONObject result = new JSONObject();
        mPosition++;
        if (nextNonWhitespace() == '}') {
            mPosition++;
            return result;
        }
        while (true) {
            if (nextNonWhitespace() != '"') {
                throw syntaxError("Expected a quoted name");
            }
            String name = readString();
            if (nextNonWhitespace() != ':') {
                throw syntaxError("Expected ':' after " + name);
            }
            mPosition++;
            result.putParsed(name, nextValue());
            char separator = nextNonWhitespace();
            mPosition++;
            if (separator == '}') {
                return result;
            }
            if (separator != ',') {
                throw syntaxError("Unterminated object");
            }
        }
    }

    private JSONArray readArray() throws JSONException {
        JSONArray result = new JSONArray();
        mPosition++;
        if (nextNonWhitespace() == ']') {
            mPosition++;
            return result;
        }
        while (true) {
            result.addParsed(nextValue());
            char separator = nextNonWhitespace();
            mPosition++;
            if (separator == ']') {
                return result;
            }
            if (separator != ',') {
                throw syntaxError("Unterminated array");
            }
        }
    }

    private String readString() throws JSONException {
        mPosition++;
        StringBuilder builder = new StringBuilder();
        while (mPosition < mInput.length()) {
            char character = mInput.charAt(mPosition++);
            if (character == '"') {
                return builder.toString();
            }
            if (character < 0x20) {
                throw syntaxError("Unescaped control character in a string");
            }
            if (character != '\\') {
                builder.append(character);
                continue;
            }
            if (mPosition >= mInput.length()) {
                break;
            }
            char escaped = mInput.charAt(mPosition++);
            switch (escaped) {
                case '"':
                case '\\':
                case '/':
                    builder.append(escaped);
                    break;
                case 'b':
                    builder.append('\b');
                    break;
                case 'f':
                    builder.append('\f');
                    break;
                case 'n':
                    builder.append('\n');
                    break;
                case 'r':
                    builder.append('\r');
                    break;
                case 't':
                    builder.append('\t');
                    break;
                case 'u':
                    builder.append(readUnicodeEscape());
                    break;
                default:
                    throw syntaxError("Invalid escape " + describe(escaped));
            }
        }
        throw syntaxError("Unterminated string");
    }

    private char readUnicodeEscape() throws JSONException {
        if (mPosition + 4 > mInput.length()) {
            throw syntaxError("Unterminated escape sequence");
        }
        String hex = mInput.substring(mPosition, mPosition + 4);
        mPosition += 4;
        try {
            return (char) Integer.parseInt(hex, 16);
        } catch (NumberFormatException e) {
            throw syntaxError("Invalid escape sequence \\u" + hex);
        }
    }

    private Object readLiteral(String literal, Object value) throws JSONException {
        if (!mInput.startsWith(literal, mPosition)) {
            throw syntaxError("Expected " + literal);
        }
        mPosition += literal.length();
        return value;
    }

    private Object readNumber() throws JSONException {
        int start = mPosition;
        while (mPosition < mInput.length() && "+-0123456789.eE".indexOf(mInput.charAt(mPosition)) >= 0) {
            mPosition++;
        }
        String number = mInput.substring(start, mPosition);
        try {
            if (number.indexOf('.') < 0 && number.indexOf('e') < 0 && number.indexOf('E') < 0) {
                return Long.parseLong(number);
            }
            return Double.parseDouble(number);
        } catch (NumberFormatException e) {
            throw syntaxError("Invalid number " + number);
        }
    }

    private char nextNonWhitespace() throws JSONException {
        while (mPosition < mInput.length()) {
            char character = mInput.charAt(mPosition);
            if (character != ' ' && character != '\t' && character != '\n' && character != '\r') {
                return character;
            }
            mPosition++;
        }
        throw syntaxError("End of input");
    }

    private JSONException syntaxError(String message) {
        return new JSONException(message + " at character " + mPosition);
    }

    private static String describe(char character) {
        return "'" + character + "'";
    }
}
