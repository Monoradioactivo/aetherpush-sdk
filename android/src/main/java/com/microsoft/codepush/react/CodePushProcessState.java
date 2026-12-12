package com.microsoft.codepush.react;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

final class CodePushProcessState {
    static final ReentrantLock LOCK = new ReentrantLock();

    static final ExecutorService SERIAL_EXECUTOR = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override
        public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "CodePushSerialExecutor");
            thread.setDaemon(true);
            return thread;
        }
    });

    private static final AtomicLong sStorageEpoch = new AtomicLong();
    private static final AtomicBoolean sBinaryIdentityChecked = new AtomicBoolean(false);
    private static final AtomicBoolean sRestartChecked = new AtomicBoolean(false);
    private static volatile boolean sUpdateStorageUnavailable = false;
    private static volatile String sLoadedPackageHash = null;

    private CodePushProcessState() {
    }

    static boolean claimBinaryIdentityCheck() {
        return sBinaryIdentityChecked.compareAndSet(false, true);
    }

    static boolean claimRestartCheck() {
        return sRestartChecked.compareAndSet(false, true);
    }

    static long currentStorageEpoch() {
        return sStorageEpoch.get();
    }

    static void advanceStorageEpoch() {
        sStorageEpoch.incrementAndGet();
    }

    static boolean isUpdateStorageUnavailable() {
        return sUpdateStorageUnavailable;
    }

    static void markUpdateStorageUnavailable() {
        sUpdateStorageUnavailable = true;
    }

    static String getLoadedPackageHash() {
        return sLoadedPackageHash;
    }

    static void setLoadedPackageHash(String packageHash) {
        sLoadedPackageHash = packageHash;
    }
}
