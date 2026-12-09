package com.microsoft.codepush.react;

import android.os.Build;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.Collection;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import java.util.zip.ZipException;

import javax.net.ssl.HttpsURLConnection;

public class CodePushUpdateManager {

    private String mDocumentsDirectory;
    private final CodePushStaging mStaging;

    public CodePushUpdateManager(String documentsDirectory) {
        mDocumentsDirectory = documentsDirectory;
        mStaging = new CodePushStaging(getCodePushRootPath());
    }

    private String getDocumentsDirectory() {
        return mDocumentsDirectory;
    }

    String getCodePushRootPath() {
        return CodePushUtils.appendPathComponent(getDocumentsDirectory(), CodePushConstants.CODE_PUSH_FOLDER_PREFIX);
    }

    private String getCodePushPath() {
        String codePushPath = getCodePushRootPath();
        if (CodePush.isUsingTestConfiguration()) {
            codePushPath = CodePushUtils.appendPathComponent(codePushPath, "TestPackages");
        }

        return codePushPath;
    }

    private String getStatusFilePath() {
        return CodePushUtils.appendPathComponent(getCodePushPath(), CodePushConstants.STATUS_FILE);
    }

    public JSONObject getCurrentPackageInfo() {
        String statusFilePath = getStatusFilePath();
        if (!FileUtils.fileAtPathExists(statusFilePath)) {
            return new JSONObject();
        }

        try {
            return CodePushUtils.getJsonObjectFromFile(statusFilePath);
        } catch (IOException e) {
            throw new CodePushUnknownException("Error getting current package info", e);
        }
    }

    public void updateCurrentPackageInfo(JSONObject packageInfo) {
        try {
            new File(getCodePushPath()).mkdirs();
            mStaging.writeAtomically(packageInfo.toString(), new File(getStatusFilePath()));
        } catch (IOException e) {
            throw new CodePushUnknownException("Error updating current package info", e);
        }
    }

    public String getCurrentPackageFolderPath() {
        String packageHash = getCurrentPackageHash();
        if (packageHash == null) {
            return null;
        }

        return getPackageFolderPath(packageHash);
    }

    public String getCurrentPackageBundlePath(String bundleFileName) {
        String packageHash = getCurrentPackageHash();
        if (packageHash == null) {
            return null;
        }

        return getPackageBundlePath(packageHash, getPackage(packageHash), bundleFileName);
    }

    String getPackageBundlePath(String packageHash, JSONObject packageMetadata, String bundleFileName) {
        String packageFolder = getPackageFolderPath(packageHash);
        if (packageFolder == null || packageMetadata == null) {
            return null;
        }

        String relativeBundlePath = packageMetadata.optString(CodePushConstants.RELATIVE_BUNDLE_PATH_KEY, null);
        if (relativeBundlePath == null) {
            return CodePushUtils.appendPathComponent(packageFolder, bundleFileName);
        } else {
            return CodePushUtils.appendPathComponent(packageFolder, relativeBundlePath);
        }
    }

    public String getPackageFolderPath(String packageHash) {
        if (!CodePushUpdateUtils.isValidPackageHash(packageHash)) {
            return null;
        }
        return CodePushUtils.appendPathComponent(getCodePushPath(), packageHash);
    }

    public String getCurrentPackageHash() {
        return readPackageHash(getCurrentPackageInfo(), CodePushConstants.CURRENT_PACKAGE_KEY);
    }

    public String getPreviousPackageHash() {
        return readPackageHash(getCurrentPackageInfo(), CodePushConstants.PREVIOUS_PACKAGE_KEY);
    }

    private static String readPackageHash(JSONObject packageInfo, String key) {
        Object packageHash = packageInfo.opt(key);
        if (packageHash instanceof String && CodePushUpdateUtils.isValidPackageHash((String) packageHash)) {
            return (String) packageHash;
        }
        return null;
    }

    public JSONObject getCurrentPackage() {
        String packageHash = getCurrentPackageHash();
        if (packageHash == null) {
            return null;
        }

        return getPackage(packageHash);
    }

    public JSONObject getPreviousPackage() {
        String packageHash = getPreviousPackageHash();
        if (packageHash == null) {
            return null;
        }

        return getPackage(packageHash);
    }

    public JSONObject getPackage(String packageHash) {
        String folderPath = getPackageFolderPath(packageHash);
        if (folderPath == null) {
            return null;
        }
        String packageFilePath = CodePushUtils.appendPathComponent(folderPath, CodePushConstants.PACKAGE_FILE_NAME);
        try {
            return CodePushUtils.getJsonObjectFromFile(packageFilePath);
        } catch (IOException e) {
            return null;
        }
    }

    JSONObject getPackageIfReadable(String packageHash) {
        try {
            return getPackage(packageHash);
        } catch (RuntimeException e) {
            return null;
        }
    }

    public CodePushStagedDownload downloadToStaging(JSONObject updatePackage, long storageEpoch, DownloadProgressCallback progressCallback) throws IOException {
        File stagingFolder = mStaging.createDownloadFolder();
        File downloadFile = CodePushStagedDownload.downloadFileIn(stagingFolder);
        boolean downloaded = false;
        try {
            boolean isZip = downloadFile(updatePackage.optString(CodePushConstants.DOWNLOAD_URL_KEY, null), downloadFile, progressCallback);
            downloaded = true;
            return new CodePushStagedDownload(stagingFolder, storageEpoch, isZip);
        } finally {
            if (!downloaded) {
                mStaging.remove(stagingFolder);
            }
        }
    }

    private boolean downloadFile(String downloadUrlString, File downloadFile, DownloadProgressCallback progressCallback) throws IOException {
        HttpURLConnection connection = null;
        BufferedInputStream bin = null;
        FileOutputStream fos = null;
        BufferedOutputStream bout = null;

        try {
            URL downloadUrl = new URL(downloadUrlString);
            connection = (HttpURLConnection) (downloadUrl.openConnection());

            if (android.os.Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP &&
                downloadUrl.toString().startsWith("https")) {
                try {
                    ((HttpsURLConnection)connection).setSSLSocketFactory(new TLSSocketFactory());
                } catch (Exception e) {
                    throw new CodePushUnknownException("Error set SSLSocketFactory. ", e);
                }
            }

            connection.setRequestProperty("Accept-Encoding", "identity");
            bin = new BufferedInputStream(connection.getInputStream());

            long totalBytes = connection.getContentLength();
            long receivedBytes = 0;

            fos = new FileOutputStream(downloadFile);
            bout = new BufferedOutputStream(fos, CodePushConstants.DOWNLOAD_BUFFER_SIZE);
            byte[] data = new byte[CodePushConstants.DOWNLOAD_BUFFER_SIZE];
            byte[] header = new byte[4];

            int numBytesRead = 0;
            while ((numBytesRead = bin.read(data, 0, CodePushConstants.DOWNLOAD_BUFFER_SIZE)) >= 0) {
                if (receivedBytes < 4) {
                    for (int i = 0; i < numBytesRead; i++) {
                        int headerOffset = (int) (receivedBytes) + i;
                        if (headerOffset >= 4) {
                            break;
                        }

                        header[headerOffset] = data[i];
                    }
                }

                receivedBytes += numBytesRead;
                bout.write(data, 0, numBytesRead);
                progressCallback.call(new DownloadProgress(totalBytes, receivedBytes));
            }

            if (receivedBytes == 0) {
                throw new CodePushUnknownException("The update download returned an empty response.");
            }

            if (totalBytes != receivedBytes) {
                throw new CodePushUnknownException("Received " + receivedBytes + " bytes, expected " + totalBytes);
            }

            return ByteBuffer.wrap(header).getInt() == 0x504b0304;
        } catch (MalformedURLException e) {
            throw new CodePushMalformedDataException(downloadUrlString, e);
        } finally {
            try {
                if (bout != null) bout.close();
                if (fos != null) fos.close();
                if (bin != null) bin.close();
                if (connection != null) connection.disconnect();
            } catch (IOException e) {
                throw new CodePushUnknownException("Error closing IO resources.", e);
            }
        }
    }

    public JSONObject buildAndCommitPackage(CodePushStagedDownload download, JSONObject updatePackage,
                                            String expectedBundleFileName,
                                            CodePushKeyConfiguration keyConfiguration) throws IOException {
        String packageHash = updatePackage.optString(CodePushConstants.PACKAGE_HASH_KEY);
        File packageFolder = download.getPackageFolder();

        if (download.isZip()) {
            buildPackageFromZip(download, updatePackage, expectedBundleFileName, keyConfiguration);
        } else if (keyConfiguration.isVerificationEnabled()) {
            rejectSingleFileDownload(download.getDownloadFile(), packageHash);
        } else {
            FileUtils.moveFile(download.getDownloadFile(), packageFolder.getAbsolutePath(), expectedBundleFileName);
        }

        CodePushUtils.writeJsonToFile(updatePackage, new File(packageFolder, CodePushConstants.PACKAGE_FILE_NAME).getAbsolutePath());
        commitPackage(download, packageHash, updatePackage, expectedBundleFileName);
        return getPackage(packageHash);
    }

    public void discardStagedDownload(CodePushStagedDownload download) {
        mStaging.remove(download.getFolder());
    }

    private void buildPackageFromZip(CodePushStagedDownload download, JSONObject updatePackage,
                                     String expectedBundleFileName,
                                     CodePushKeyConfiguration keyConfiguration) throws IOException {
        String packageHash = updatePackage.optString(CodePushConstants.PACKAGE_HASH_KEY);
        File unzippedFolder = download.getUnzippedFolder();
        File packageFolder = download.getPackageFolder();

        try {
            FileUtils.unzipFile(download.getDownloadFile(), unzippedFolder.getAbsolutePath());
        } catch (IllegalStateException e) {
            throw new CodePushInvalidUpdateException("Update is invalid - the archive holds an entry that resolves outside its folder.", false);
        } catch (ZipException | EOFException e) {
            throw new CodePushInvalidUpdateException("Update is invalid - the archive is corrupt.", false);
        }
        FileUtils.deleteFileOrFolderSilently(download.getDownloadFile());

        File diffManifestFile = new File(unzippedFolder, CodePushConstants.DIFF_MANIFEST_FILE_NAME);
        boolean isDiffUpdate = diffManifestFile.exists();
        if (isDiffUpdate) {
            copyCurrentPackageForDiff(diffManifestFile, packageFolder);
            diffManifestFile.delete();
            FileUtils.copyDirectoryContents(unzippedFolder.getAbsolutePath(), packageFolder.getAbsolutePath());
            FileUtils.deleteFileOrFolderSilently(unzippedFolder);
            CodePushUtils.log("Applying diff update.");
        } else {
            if (!unzippedFolder.renameTo(packageFolder)) {
                throw new CodePushUnknownException("Unable to move the unzipped update into its staging package folder.");
            }
            CodePushUtils.log("Applying full update.");
        }

        boolean isSignatureVerificationEnabled = keyConfiguration.isVerificationEnabled();
        if (isSignatureVerificationEnabled) {
            CodePushUpdateUtils.deleteHashIgnoredEntries(packageFolder);
            String computedHash = CodePushUpdateUtils.computeFolderHash(packageFolder.getAbsolutePath());
            if (!computedHash.equals(packageHash)) {
                throw new CodePushInvalidUpdateException("The update contents do not match the announced package hash.", false);
            }
            verifySignature(packageFolder, computedHash, packageHash, keyConfiguration);
        }

        String relativeBundlePath = CodePushUpdateUtils.findJSBundleInUpdateContents(packageFolder.getAbsolutePath(), expectedBundleFileName);
        if (relativeBundlePath == null) {
            throw new CodePushInvalidUpdateException("Update is invalid - A JS bundle file named \"" + expectedBundleFileName + "\" could not be found within the downloaded contents. Please check that you are releasing your CodePush updates using the exact same JS bundle file name that was shipped with your app's binary.");
        }

        if (!isSignatureVerificationEnabled) {
            boolean isSignatureAppearedInBundle = FileUtils.fileAtPathExists(CodePushUpdateUtils.getSignatureFilePath(packageFolder.getAbsolutePath()));
            if (isSignatureAppearedInBundle) {
                CodePushUtils.log(
                        "Warning! JWT signature exists in codepush update but code integrity check couldn't be performed because there is no public key configured. " +
                        "Please ensure that public key is properly configured within your application."
                );
                CodePushUpdateUtils.verifyFolderHash(packageFolder.getAbsolutePath(), packageHash);
            } else if (isDiffUpdate) {
                CodePushUpdateUtils.verifyFolderHash(packageFolder.getAbsolutePath(), packageHash);
            }
        }

        CodePushUtils.setJSONValueForKey(updatePackage, CodePushConstants.RELATIVE_BUNDLE_PATH_KEY, relativeBundlePath);
    }

    private void copyCurrentPackageForDiff(File diffManifestFile, File packageFolder) throws IOException {
        String currentPackageFolderPath;
        boolean currentPackageFolderExisted;
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            currentPackageFolderPath = getCurrentPackageFolderPath();
            currentPackageFolderExisted = currentPackageFolderPath != null && new File(currentPackageFolderPath).isDirectory();
        } finally {
            lock.unlock();
        }

        CodePushUpdateUtils.copyNecessaryFilesFromCurrentPackage(diffManifestFile.getAbsolutePath(), currentPackageFolderPath, packageFolder.getAbsolutePath());
        if (currentPackageFolderExisted && !new File(currentPackageFolderPath).isDirectory()) {
            throw new CodePushUnknownException("The current package folder was removed while the diff update was copying it.");
        }
    }

    private static void verifySignature(File packageFolder, String computedHash, String packageHash, CodePushKeyConfiguration keyConfiguration) {
        CodePushReleaseVerifier.verify(packageFolder, computedHash, packageHash, keyConfiguration);
    }

    private static void rejectSingleFileDownload(File downloadFile, String packageHash) throws IOException {
        if (CodePushUpdateUtils.computeFileHash(downloadFile).equals(packageHash)) {
            throw new CodePushSignatureRejectedException("The update is a single file, and signature verification accepts only signed zip releases.");
        }
        throw new CodePushInvalidUpdateException("The downloaded file does not match the announced package hash.", false);
    }

    private void commitPackage(CodePushStagedDownload download, String packageHash, JSONObject updatePackage,
                               String expectedBundleFileName) throws IOException {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            if (download.getStorageEpoch() != CodePushProcessState.currentStorageEpoch()) {
                throw new CodePushUnknownException("The update storage was cleared while the update was downloading.");
            }

            File stagedPackageFolder = download.getPackageFolder();
            if (!stagedPackageFolder.isDirectory()) {
                throw new CodePushUnknownException("The staging folder of the update disappeared before it was installed.");
            }

            File packageFolder = new File(getPackageFolderPath(packageHash));
            if (packageFolder.exists()) {
                JSONObject keptMetadata = getMetadataOfKeepablePackage(packageHash, packageFolder, expectedBundleFileName);
                if (keptMetadata != null) {
                    updatePackage.remove(CodePushConstants.RELATIVE_BUNDLE_PATH_KEY);
                    Object keptBundlePath = keptMetadata.opt(CodePushConstants.RELATIVE_BUNDLE_PATH_KEY);
                    if (keptBundlePath != null) {
                        CodePushUtils.setJSONValueForKey(updatePackage, CodePushConstants.RELATIVE_BUNDLE_PATH_KEY, keptBundlePath);
                    }
                    mStaging.writeAtomically(updatePackage.toString(), new File(packageFolder, CodePushConstants.PACKAGE_FILE_NAME));
                    return;
                }

                if (packageHash.equals(CodePushProcessState.getLoadedPackageHash())) {
                    throw new CodePushUnknownException("The folder of the running package cannot be replaced.");
                }
                mStaging.discard(packageFolder);
                if (packageFolder.exists()) {
                    throw new CodePushUnknownException("Unable to remove the existing folder of package " + packageHash + ".");
                }
            }

            packageFolder.getParentFile().mkdirs();
            if (!stagedPackageFolder.renameTo(packageFolder)) {
                throw new CodePushUnknownException("Unable to move the update into its package folder.");
            }
        } finally {
            lock.unlock();
        }
    }

    private JSONObject getMetadataOfKeepablePackage(String packageHash, File packageFolder, String expectedBundleFileName) {
        if (!packageHash.equals(getCurrentPackageHash()) && !packageHash.equals(getPreviousPackageHash())) {
            return null;
        }

        JSONObject metadata = getPackageIfReadable(packageHash);
        if (metadata == null) {
            return null;
        }

        Object bundlePath = metadata.opt(CodePushConstants.RELATIVE_BUNDLE_PATH_KEY);
        String relativeBundlePath;
        if (bundlePath == null) {
            relativeBundlePath = expectedBundleFileName;
        } else if (bundlePath instanceof String) {
            relativeBundlePath = (String) bundlePath;
        } else {
            return null;
        }

        return new File(packageFolder, relativeBundlePath).isFile() ? metadata : null;
    }

    public Set<String> installPackage(String packageHash, boolean hasUnloadedPendingUpdate) {
        Set<String> releasedPackageHashes = new HashSet<>();
        JSONObject info = getCurrentPackageInfo();
        String currentPackageHash = readPackageHash(info, CodePushConstants.CURRENT_PACKAGE_KEY);
        String previousPackageHash = readPackageHash(info, CodePushConstants.PREVIOUS_PACKAGE_KEY);
        if (packageHash.equals(currentPackageHash)) {
            return releasedPackageHashes;
        }

        String newPreviousPackageHash = hasUnloadedPendingUpdate ? previousPackageHash : currentPackageHash;
        writePackageHashes(info, packageHash, newPreviousPackageHash);

        for (String oldPackageHash : new String[] { currentPackageHash, previousPackageHash }) {
            if (oldPackageHash != null && !oldPackageHash.equals(packageHash) && !oldPackageHash.equals(newPreviousPackageHash)) {
                releasedPackageHashes.add(oldPackageHash);
            }
        }
        return releasedPackageHashes;
    }

    public void writePackageHashes(String currentPackageHash, String previousPackageHash) {
        writePackageHashes(getCurrentPackageInfo(), currentPackageHash, previousPackageHash);
    }

    private void writePackageHashes(JSONObject info, String currentPackageHash, String previousPackageHash) {
        CodePushUtils.setJSONValueForKey(info, CodePushConstants.CURRENT_PACKAGE_KEY, currentPackageHash);
        CodePushUtils.setJSONValueForKey(info, CodePushConstants.PREVIOUS_PACKAGE_KEY, previousPackageHash);
        updateCurrentPackageInfo(info);
    }

    public void removePackageFolders(Collection<String> packageHashes) {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            for (String packageHash : packageHashes) {
                if (packageHash.equals(CodePushProcessState.getLoadedPackageHash())) {
                    continue;
                }
                String packageFolderPath = getPackageFolderPath(packageHash);
                if (packageFolderPath != null) {
                    mStaging.discard(new File(packageFolderPath));
                }
            }
        } finally {
            lock.unlock();
        }
    }

    public void scheduleStagingSweep() {
        CodePushProcessState.SERIAL_EXECUTOR.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    mStaging.sweepLeftovers();
                    removeOrphanPackageFolders();
                } catch (RuntimeException e) {
                    CodePushUtils.log("Unable to sweep leftover update folders: " + e.getMessage());
                }
            }
        });
    }

    private void removeOrphanPackageFolders() {
        ReentrantLock lock = CodePushProcessState.LOCK;
        lock.lock();
        try {
            File[] entries = new File(getCodePushPath()).listFiles();
            if (entries == null) {
                return;
            }

            JSONObject info = getCurrentPackageInfo();
            String currentPackageHash = readPackageHash(info, CodePushConstants.CURRENT_PACKAGE_KEY);
            String previousPackageHash = readPackageHash(info, CodePushConstants.PREVIOUS_PACKAGE_KEY);
            String loadedPackageHash = CodePushProcessState.getLoadedPackageHash();
            for (File entry : entries) {
                String name = entry.getName();
                if (CodePushUpdateUtils.isValidPackageHash(name) && entry.isDirectory()
                        && !name.equals(currentPackageHash) && !name.equals(previousPackageHash) && !name.equals(loadedPackageHash)) {
                    CodePushUtils.log("Removing package folder " + name + ", which the status file no longer names.");
                    mStaging.discard(entry);
                }
            }
        } finally {
            lock.unlock();
        }
    }

    public void downloadAndReplaceCurrentBundle(String remoteBundleUrl, String bundleFileName) throws IOException {
        URL downloadUrl;
        HttpURLConnection connection = null;
        BufferedInputStream bin = null;
        FileOutputStream fos = null;
        BufferedOutputStream bout = null;
        try {
            downloadUrl = new URL(remoteBundleUrl);
            connection = (HttpURLConnection) (downloadUrl.openConnection());
            bin = new BufferedInputStream(connection.getInputStream());
            File downloadFile = new File(getCurrentPackageBundlePath(bundleFileName));
            downloadFile.delete();
            fos = new FileOutputStream(downloadFile);
            bout = new BufferedOutputStream(fos, CodePushConstants.DOWNLOAD_BUFFER_SIZE);
            byte[] data = new byte[CodePushConstants.DOWNLOAD_BUFFER_SIZE];
            int numBytesRead = 0;
            while ((numBytesRead = bin.read(data, 0, CodePushConstants.DOWNLOAD_BUFFER_SIZE)) >= 0) {
                bout.write(data, 0, numBytesRead);
            }
        } catch (MalformedURLException e) {
            throw new CodePushMalformedDataException(remoteBundleUrl, e);
        } finally {
            try {
                if (bout != null) bout.close();
                if (fos != null) fos.close();
                if (bin != null) bin.close();
                if (connection != null) connection.disconnect();
            } catch (IOException e) {
                throw new CodePushUnknownException("Error closing IO resources.", e);
            }
        }
    }

    public void clearUpdates() {
        FileUtils.deleteDirectoryAtPath(getCodePushPath());
    }

    public boolean deleteCodePushRoot() {
        File codePushRoot = new File(getCodePushRootPath());
        FileUtils.deleteDirectoryAtPath(codePushRoot.getAbsolutePath());
        return !codePushRoot.exists();
    }
}
