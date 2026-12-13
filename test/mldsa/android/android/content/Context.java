package android.content;

import android.content.res.Resources;

public class Context {
    private final Resources mResources;
    private final String mPackageName;

    public Context(Resources resources, String packageName) {
        mResources = resources;
        mPackageName = packageName;
    }

    public Resources getResources() {
        return mResources;
    }

    public String getPackageName() {
        return mPackageName;
    }

    public final String getString(int resId) {
        return mResources.getString(resId);
    }
}
