package com.microsoft.codepush.react;

final class CodePushResolvedBundle {
    final String path;
    final String packageHash;

    private CodePushResolvedBundle(String path, String packageHash) {
        this.path = path;
        this.packageHash = packageHash;
    }

    static CodePushResolvedBundle binary(String path) {
        return new CodePushResolvedBundle(path, null);
    }

    static CodePushResolvedBundle update(String path, String packageHash) {
        return new CodePushResolvedBundle(path, packageHash);
    }

    boolean isBinary() {
        return packageHash == null;
    }
}
