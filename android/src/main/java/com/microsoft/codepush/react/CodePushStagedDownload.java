package com.microsoft.codepush.react;

import java.io.File;

final class CodePushStagedDownload {
    private final File mFolder;
    private final long mStorageEpoch;
    private final boolean mIsZip;

    CodePushStagedDownload(File folder, long storageEpoch, boolean isZip) {
        mFolder = folder;
        mStorageEpoch = storageEpoch;
        mIsZip = isZip;
    }

    static File downloadFileIn(File stagingFolder) {
        return new File(stagingFolder, CodePushConstants.STAGED_DOWNLOAD_FILE_NAME);
    }

    File getFolder() {
        return mFolder;
    }

    File getDownloadFile() {
        return downloadFileIn(mFolder);
    }

    File getUnzippedFolder() {
        return new File(mFolder, CodePushConstants.UNZIPPED_FOLDER_NAME);
    }

    File getPackageFolder() {
        return new File(mFolder, CodePushConstants.STAGED_PACKAGE_FOLDER_NAME);
    }

    long getStorageEpoch() {
        return mStorageEpoch;
    }

    boolean isZip() {
        return mIsZip;
    }
}
