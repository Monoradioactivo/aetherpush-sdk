package android.content.res;

import android.util.TypedValue;

import java.util.List;

public class TypedArray {
    private final List<Object> mValues;
    private boolean mRecycled = false;

    TypedArray(List<Object> values) {
        mValues = values;
    }

    public int length() {
        requireNotRecycled();
        return mValues.size();
    }

    public int getType(int index) {
        requireNotRecycled();
        return mValues.get(index) instanceof String ? TypedValue.TYPE_STRING : TypedValue.TYPE_INT_DEC;
    }

    public String getString(int index) {
        requireNotRecycled();
        return String.valueOf(mValues.get(index));
    }

    public void recycle() {
        requireNotRecycled();
        mRecycled = true;
    }

    private void requireNotRecycled() {
        if (mRecycled) {
            throw new RuntimeException("Cannot make calls to a recycled instance!");
        }
    }
}
