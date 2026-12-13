package org.json;

import java.util.LinkedHashMap;
import java.util.Map;

public class JSONObject {
    public static final Object NULL = new Object() {
        @Override
        public String toString() {
            return "null";
        }
    };

    private final Map<String, Object> mNameValuePairs = new LinkedHashMap<>();

    void putParsed(String name, Object value) {
        mNameValuePairs.put(name, value);
    }

    public boolean has(String name) {
        return mNameValuePairs.containsKey(name);
    }

    public Object opt(String name) {
        return mNameValuePairs.get(name);
    }
}
