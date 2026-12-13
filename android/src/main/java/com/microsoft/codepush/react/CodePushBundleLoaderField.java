package com.microsoft.codepush.react;

import java.lang.reflect.Field;

final class CodePushBundleLoaderField {
    private static final String REACT_NATIVE_FIELD_NAME = "jsBundleLoader";
    private static final String EXPO_FIELD_NAME = "_jsBundleLoader";
    private static final String[] FIELD_NAMES = { REACT_NATIVE_FIELD_NAME, EXPO_FIELD_NAME };

    private CodePushBundleLoaderField() {
    }

    static boolean isOverride(Field loaderField) {
        return EXPO_FIELD_NAME.equals(loaderField.getName());
    }

    static Field find(Class<?> hostDelegateClass, Class<?> bundleLoaderClass) {
        for (String fieldName : FIELD_NAMES) {
            try {
                Field field = hostDelegateClass.getDeclaredField(fieldName);
                if (field.getType().isAssignableFrom(bundleLoaderClass)) {
                    field.setAccessible(true);
                    return field;
                }
            } catch (NoSuchFieldException e) {
                continue;
            }
        }
        return null;
    }
}
