package com.microsoft.codepush.react;

public class CodePushSignatureRejectedException extends RuntimeException {
    public CodePushSignatureRejectedException(String message) {
        super(message);
    }

    public CodePushSignatureRejectedException(String message, Throwable cause) {
        super(message, cause);
    }
}
