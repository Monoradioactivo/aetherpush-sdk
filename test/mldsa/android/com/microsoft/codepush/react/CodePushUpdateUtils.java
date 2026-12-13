package com.microsoft.codepush.react;

public class CodePushUpdateUtils {
    public static final String NEW_LINE = System.getProperty("line.separator");

    public static String getSignatureFilePath(String updateFolderPath) {
        return CodePushUtils.appendPathComponent(
                CodePushUtils.appendPathComponent(updateFolderPath, CodePushConstants.CODE_PUSH_FOLDER_PREFIX),
                CodePushConstants.BUNDLE_JWT_FILE
        );
    }
}
