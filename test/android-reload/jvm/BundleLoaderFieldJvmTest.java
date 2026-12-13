package com.microsoft.codepush.react;

import java.lang.reflect.Field;

public final class BundleLoaderFieldJvmTest {
    static class BundleLoader {
    }

    static final class FileBundleLoader extends BundleLoader {
    }

    static final class ReactNativeHostDelegate {
        private final BundleLoader jsBundleLoader;

        ReactNativeHostDelegate(BundleLoader bundleLoader) {
            jsBundleLoader = bundleLoader;
        }
    }

    static final class ExpoHostDelegate {
        private BundleLoader _jsBundleLoader = null;
    }

    static final class UnknownHostDelegate {
        private BundleLoader renamedLoader = null;
    }

    static final class OtherTypeHostDelegate {
        private String jsBundleLoader = "index.android.bundle";
    }

    private BundleLoaderFieldJvmTest() {
    }

    private static String swap(Object hostDelegate) throws IllegalAccessException {
        Field field = CodePushBundleLoaderField.find(hostDelegate.getClass(), BundleLoader.class);
        if (field == null) {
            return "none";
        }
        BundleLoader latest = new FileBundleLoader();
        field.set(hostDelegate, latest);
        return field.get(hostDelegate) == latest ? field.getName() : "unchanged";
    }

    public static void main(String[] args) throws IllegalAccessException {
        System.out.println("react-native=" + swap(new ReactNativeHostDelegate(new BundleLoader())));
        System.out.println("expo=" + swap(new ExpoHostDelegate()));
        System.out.println("unknown=" + swap(new UnknownHostDelegate()));
        System.out.println("other-type=" + swap(new OtherTypeHostDelegate()));
    }
}
