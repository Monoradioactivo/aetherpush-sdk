package com.microsoft.codepush.react;

import java.io.File;

public class CodePushUtils {
    public static String appendPathComponent(String basePath, String appendPathComponent) {
        return new File(basePath, appendPathComponent).getAbsolutePath();
    }

    public static void log(String message) {
        System.err.println("[CodePush] " + message);
    }
}
