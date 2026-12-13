package org.json;

import java.util.ArrayList;
import java.util.List;

public class JSONArray {
    private final List<Object> mValues = new ArrayList<>();

    void addParsed(Object value) {
        mValues.add(value);
    }

    public int length() {
        return mValues.size();
    }

    public Object opt(int index) {
        return index >= 0 && index < mValues.size() ? mValues.get(index) : null;
    }
}
