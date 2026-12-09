package com.microsoft.codepush.react;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

final class CodePushStaging {
    private static final String TEMPORARY_FILE_PREFIX = "tmp-";
    private static final String TRASH_FOLDER_PREFIX = "trash-";
    private static final Set<String> sEntriesCreatedByThisProcess = Collections.synchronizedSet(new HashSet<String>());

    private final File mStagingFolder;

    CodePushStaging(String codePushRootPath) {
        mStagingFolder = new File(codePushRootPath, CodePushConstants.STAGING_FOLDER_NAME);
    }

    File createDownloadFolder() throws IOException {
        File folder = reserveEntry("");
        if (!folder.mkdirs()) {
            releaseEntry(folder);
            throw new IOException("Unable to create staging folder " + folder.getAbsolutePath());
        }
        return folder;
    }

    void remove(File stagedEntry) {
        if (stagedEntry.exists()) {
            FileUtils.deleteFileOrFolderSilently(stagedEntry);
        }
        releaseEntry(stagedEntry);
    }

    void discard(File file) {
        if (!file.exists()) {
            return;
        }

        mStagingFolder.mkdirs();
        final File trash = reserveEntry(TRASH_FOLDER_PREFIX);
        if (!file.renameTo(trash)) {
            releaseEntry(trash);
            FileUtils.deleteFileOrFolderSilently(file);
            return;
        }

        CodePushProcessState.SERIAL_EXECUTOR.execute(new Runnable() {
            @Override
            public void run() {
                remove(trash);
            }
        });
    }

    void writeAtomically(String content, File target) throws IOException {
        mStagingFolder.mkdirs();
        File temporaryFile = reserveEntry(TEMPORARY_FILE_PREFIX);
        boolean replaced = false;
        try {
            FileOutputStream stream = new FileOutputStream(temporaryFile);
            try {
                stream.write(content.getBytes("UTF-8"));
                stream.flush();
                stream.getFD().sync();
            } finally {
                stream.close();
            }

            if (!temporaryFile.renameTo(target)) {
                throw new IOException("Unable to replace " + target.getAbsolutePath());
            }
            replaced = true;
        } finally {
            if (!replaced) {
                temporaryFile.delete();
            }
            releaseEntry(temporaryFile);
        }
    }

    void sweepLeftovers() {
        File[] entries = mStagingFolder.listFiles();
        if (entries == null) {
            return;
        }

        for (File entry : entries) {
            if (!sEntriesCreatedByThisProcess.contains(entry.getName())) {
                FileUtils.deleteFileOrFolderSilently(entry);
            }
        }
    }

    private File reserveEntry(String prefix) {
        String name = prefix + UUID.randomUUID().toString();
        sEntriesCreatedByThisProcess.add(name);
        return new File(mStagingFolder, name);
    }

    private void releaseEntry(File entry) {
        sEntriesCreatedByThisProcess.remove(entry.getName());
    }
}
