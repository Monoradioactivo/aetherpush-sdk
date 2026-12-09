package com.microsoft.codepush.react;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.system.Os;

final class CodePushBinaryIdentity {
    private static final char SEPARATOR = '|';

    private CodePushBinaryIdentity() {
    }

    static String read(Context context) {
        try {
            long inode = Os.stat(context.getApplicationInfo().sourceDir).st_ino;
            PackageInfo packageInfo = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return String.valueOf(inode) + SEPARATOR + packageInfo.versionName + SEPARATOR + packageInfo.versionCode;
        } catch (Exception e) {
            CodePushUtils.log("Unable to read the binary identity: " + e.getMessage());
            return null;
        }
    }

    static boolean haveSameAppVersion(String identity, String otherIdentity) {
        String appVersion = appVersionOf(identity);
        return appVersion != null && appVersion.equals(appVersionOf(otherIdentity));
    }

    private static String appVersionOf(String identity) {
        int separatorIndex = identity.indexOf(SEPARATOR);
        if (separatorIndex < 0) {
            return null;
        }
        return identity.substring(separatorIndex + 1);
    }
}
