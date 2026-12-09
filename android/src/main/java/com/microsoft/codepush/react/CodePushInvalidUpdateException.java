package com.microsoft.codepush.react;

public class CodePushInvalidUpdateException extends RuntimeException {
    private final boolean mRecordedAsFailedUpdate;

    public CodePushInvalidUpdateException(String message) {
        this(message, true);
    }

    public CodePushInvalidUpdateException(String message, boolean recordedAsFailedUpdate) {
        super(message);
        mRecordedAsFailedUpdate = recordedAsFailedUpdate;
    }

    public boolean isRecordedAsFailedUpdate() {
        return mRecordedAsFailedUpdate;
    }
}
