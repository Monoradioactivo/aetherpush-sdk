package android.content.res;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class Resources {
    private static final int FIRST_RESOURCE_ID = 0x7f010001;

    private final String mPackageName;
    private final Map<String, Integer> mIdentifiers = new HashMap<>();
    private final Map<Integer, String> mStrings = new HashMap<>();
    private final Map<Integer, List<Object>> mArrays = new HashMap<>();

    public Resources(String packageName, Map<String, String> strings, Map<String, List<Object>> arrays) {
        mPackageName = packageName;
        int nextId = FIRST_RESOURCE_ID;
        for (Map.Entry<String, String> entry : strings.entrySet()) {
            mIdentifiers.put("string/" + entry.getKey(), nextId);
            mStrings.put(nextId++, entry.getValue());
        }
        for (Map.Entry<String, List<Object>> entry : arrays.entrySet()) {
            mIdentifiers.put("array/" + entry.getKey(), nextId);
            mArrays.put(nextId++, entry.getValue());
        }
    }

    public int getIdentifier(String name, String defType, String defPackage) {
        if (!mPackageName.equals(defPackage)) {
            return 0;
        }
        Integer id = mIdentifiers.get(defType + "/" + name);
        return id == null ? 0 : id;
    }

    public String getString(int id) {
        String value = mStrings.get(id);
        if (value == null) {
            throw new RuntimeException("No string resource with id 0x" + Integer.toHexString(id));
        }
        return value;
    }

    public TypedArray obtainTypedArray(int id) {
        List<Object> values = mArrays.get(id);
        if (values == null) {
            throw new RuntimeException("No array resource with id 0x" + Integer.toHexString(id));
        }
        return new TypedArray(values);
    }
}
