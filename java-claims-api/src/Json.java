import java.util.LinkedHashMap;
import java.util.Map;
import java.util.StringJoiner;

/** Deliberately small JSON profile for this API: one object, strings and signed 64-bit integers. */
final class Json {
    private final String source;
    private int offset;

    private Json(String source) { this.source = source; }

    static Map<String, Object> parse(String source) {
        Json reader = new Json(source);
        Map<String, Object> values = new LinkedHashMap<>();
        reader.expect('{');
        if (!reader.take('}')) {
            do {
                String key = reader.string();
                reader.expect(':');
                reader.skipSpace();
                Object value = reader.peek() == '"' ? reader.string() : reader.integer();
                if (values.putIfAbsent(key, value) != null) throw invalid();
            } while (reader.take(','));
            reader.expect('}');
        }
        reader.skipSpace();
        if (reader.offset != source.length()) throw invalid();
        return values;
    }

    private char peek() {
        if (offset >= source.length()) throw invalid();
        return source.charAt(offset);
    }

    private void skipSpace() {
        while (offset < source.length() && " \n\t\r".indexOf(peek()) >= 0) offset++;
    }

    private boolean take(char expected) {
        skipSpace();
        if (offset == source.length() || peek() != expected) return false;
        offset++;
        return true;
    }

    private void expect(char expected) {
        if (!take(expected)) throw invalid();
    }

    private Long integer() {
        int start = offset;
        if (peek() == '-') offset++;
        int digits = offset;
        while (offset < source.length() && peek() >= '0' && peek() <= '9') offset++;
        if (digits == offset || (offset > digits + 1 && source.charAt(digits) == '0')) throw invalid();
        try {
            return Long.valueOf(source.substring(start, offset));
        } catch (NumberFormatException ex) {
            throw invalid();
        }
    }

    private String string() {
        expect('"');
        StringBuilder value = new StringBuilder();
        while (true) {
            char c = peek();
            offset++;
            if (c == '"') {
                if (value.codePoints().anyMatch(cp -> cp >= 0xd800 && cp <= 0xdfff)) throw invalid();
                return value.toString();
            }
            if (c < 0x20) throw invalid();
            if (c == '\\') {
                char escape = peek();
                offset++;
                c = switch (escape) {
                    case '"', '\\', '/' -> escape;
                    case 'b' -> '\b';
                    case 'f' -> '\f';
                    case 'n' -> '\n';
                    case 'r' -> '\r';
                    case 't' -> '\t';
                    case 'u' -> unicode();
                    default -> throw invalid();
                };
            }
            value.append(c);
        }
    }

    private char unicode() {
        int unit = 0;
        for (int i = 0; i < 4; i++) {
            int digit = Character.digit(peek(), 16);
            if (digit < 0 || peek() > 127) throw invalid();
            unit = 16 * unit + digit;
            offset++;
        }
        return (char) unit;
    }

    private static Claims.Problem invalid() {
        return new Claims.Problem(400, "Expected a flat JSON object with unique keys, strings and integers");
    }

    static String encode(Map<String, Object> values) {
        StringJoiner fields = new StringJoiner(",", "{", "}");
        values.forEach((key, value) -> fields.add(quote(key) + ":" +
                (value instanceof Long ? value.toString() : quote(value.toString()))));
        return fields.toString();
    }

    private static String quote(String text) {
        StringBuilder out = new StringBuilder("\"");
        for (char c : text.toCharArray()) {
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20) out.append(String.format("\\u%04x", (int)c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
