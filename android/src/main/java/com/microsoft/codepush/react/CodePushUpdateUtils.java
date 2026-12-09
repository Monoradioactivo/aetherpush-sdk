package com.microsoft.codepush.react;

import android.content.Context;

import org.json.JSONArray;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class CodePushUpdateUtils {

    public static final String NEW_LINE = System.getProperty("line.separator");
    private static final int PACKAGE_HASH_LENGTH = 64;
    private static final String SIGNATURE_FILE_RELATIVE_PATH = CodePushConstants.CODE_PUSH_FOLDER_PREFIX + "/" + CodePushConstants.BUNDLE_JWT_FILE;

    // Note: The hashing logic here must mirror the hashing logic in other native SDK's, as well as in the
    // CLI. Ensure that any changes here are propagated to these other locations.
    public static boolean isHashIgnored(String relativeFilePath) {
        final String __MACOSX = "__MACOSX/";
        final String DS_STORE = ".DS_Store";
        final String CODEPUSH_METADATA = ".codepushrelease";

        return relativeFilePath.startsWith(__MACOSX)
                || relativeFilePath.equals(DS_STORE)
                || relativeFilePath.endsWith("/" + DS_STORE)
                || relativeFilePath.equals(CODEPUSH_METADATA)
                || relativeFilePath.endsWith("/" + CODEPUSH_METADATA);
    }

    private static void addContentsOfFolderToManifest(String folderPath, String pathPrefix, ArrayList<String> manifest) {
        File folder = new File(folderPath);
        File[] folderFiles = folder.listFiles();
        for (File file : folderFiles) {
            String fileName = file.getName();
            String fullFilePath = file.getAbsolutePath();
            String relativePath = (pathPrefix.isEmpty() ? "" : (pathPrefix + "/")) + fileName;

            if (CodePushUpdateUtils.isHashIgnored(relativePath)) {
                continue;
            }

            if (file.isDirectory()) {
                addContentsOfFolderToManifest(fullFilePath, relativePath, manifest);
            } else {
                try {
                    manifest.add(relativePath + ":" + computeHash(new FileInputStream(file)));
                } catch (FileNotFoundException e) {
                    // Should not happen.
                    throw new CodePushUnknownException("Unable to compute hash of update contents.", e);
                }
            }
        }
    }

    private static String computeHash(InputStream dataStream) {
        MessageDigest messageDigest = null;
        DigestInputStream digestInputStream = null;
        try {
            messageDigest = MessageDigest.getInstance("SHA-256");
            digestInputStream = new DigestInputStream(dataStream, messageDigest);
            byte[] byteBuffer = new byte[1024 * 8];
            while (digestInputStream.read(byteBuffer) != -1) ;
        } catch (NoSuchAlgorithmException | IOException e) {
            // Should not happen.
            throw new CodePushUnknownException("Unable to compute hash of update contents.", e);
        } finally {
            try {
                if (digestInputStream != null) {
                    digestInputStream.close();
                }
                if (dataStream != null) {
                    dataStream.close();
                }
            } catch (IOException e) {
                e.printStackTrace();
            }
        }

        byte[] hash = messageDigest.digest();
        return String.format("%064x", new java.math.BigInteger(1, hash));
    }

    public static boolean isValidPackageHash(String packageHash) {
        if (packageHash == null || packageHash.length() != PACKAGE_HASH_LENGTH) {
            return false;
        }
        for (int i = 0; i < packageHash.length(); i++) {
            char character = packageHash.charAt(i);
            boolean isLowercaseHexDigit = (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f');
            if (!isLowercaseHexDigit) {
                return false;
            }
        }
        return true;
    }

    public static String computeFileHash(File file) throws IOException {
        return computeHash(new FileInputStream(file));
    }

    public static void copyNecessaryFilesFromCurrentPackage(String diffManifestFilePath, String currentPackageFolderPath, String newPackageFolderPath) throws IOException {
        List<String> deletedFiles = readDeletedFiles(diffManifestFilePath);
        if (currentPackageFolderPath == null || !new File(currentPackageFolderPath).exists()) {
            CodePushUtils.log("Unable to copy files from current package during diff update, because currentPackageFolderPath is invalid.");
            return;
        }
        FileUtils.copyDirectoryContents(currentPackageFolderPath, newPackageFolderPath);
        new File(newPackageFolderPath, CodePushConstants.PACKAGE_FILE_NAME).delete();
        deleteFilesConfinedToFolder(new File(newPackageFolderPath), deletedFiles);
    }

    private static List<String> readDeletedFiles(String diffManifestFilePath) throws IOException {
        Object deletedFiles;
        try {
            deletedFiles = CodePushUtils.getJsonObjectFromFile(diffManifestFilePath).opt("deletedFiles");
        } catch (CodePushMalformedDataException | StackOverflowError e) {
            throw new CodePushInvalidUpdateException("Update is invalid - the diff manifest is not a JSON object.", false);
        }
        if (!(deletedFiles instanceof JSONArray)) {
            throw new CodePushInvalidUpdateException("Update is invalid - the diff manifest has no deletedFiles array.", false);
        }

        JSONArray deletedFilesArray = (JSONArray) deletedFiles;
        List<String> deletedFilePaths = new ArrayList<>();
        for (int i = 0; i < deletedFilesArray.length(); i++) {
            Object deletedFile = deletedFilesArray.opt(i);
            if (!(deletedFile instanceof String)) {
                throw new CodePushInvalidUpdateException("Update is invalid - the diff manifest lists a deleted file that is not a string.", false);
            }
            deletedFilePaths.add((String) deletedFile);
        }
        return deletedFilePaths;
    }

    private static void deleteFilesConfinedToFolder(File folder, List<String> relativePaths) throws IOException {
        String folderCanonicalPrefix = folder.getCanonicalPath() + File.separator;
        for (String relativePath : relativePaths) {
            if (!isConfinedRelativePath(relativePath)) {
                CodePushUtils.log("Skipping deletedFiles entry outside the update folder: " + relativePath);
                continue;
            }

            File fileToDelete = new File(folder, relativePath);
            if (!fileToDelete.getCanonicalPath().startsWith(folderCanonicalPrefix)) {
                CodePushUtils.log("Skipping deletedFiles entry outside the update folder: " + relativePath);
                continue;
            }

            if (fileToDelete.exists()) {
                fileToDelete.delete();
            }
        }
    }

    private static boolean isConfinedRelativePath(String relativePath) {
        if (relativePath.isEmpty() || relativePath.startsWith("/") || relativePath.indexOf('\0') >= 0 || relativePath.indexOf('\\') >= 0) {
            return false;
        }
        for (String segment : relativePath.split("/", -1)) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) {
                return false;
            }
        }
        return true;
    }

    public static void deleteHashIgnoredEntries(File packageFolder) {
        deleteHashIgnoredEntries(packageFolder, "");
    }

    private static void deleteHashIgnoredEntries(File folder, String pathPrefix) {
        File[] entries = folder.listFiles();
        if (entries == null) {
            return;
        }

        for (File entry : entries) {
            String relativePath = (pathPrefix.isEmpty() ? "" : (pathPrefix + "/")) + entry.getName();
            boolean isDirectory = entry.isDirectory();
            boolean isIgnored = isHashIgnored(relativePath) || (isDirectory && isHashIgnored(relativePath + "/"));
            boolean isSignatureFile = !isDirectory && relativePath.equals(SIGNATURE_FILE_RELATIVE_PATH);
            if (isIgnored && !isSignatureFile) {
                CodePushUtils.log("Deleting an entry the package hash ignores: " + relativePath);
                FileUtils.deleteFileOrFolderSilently(entry);
            } else if (isDirectory) {
                deleteHashIgnoredEntries(entry, relativePath);
            }
        }
    }

    public static String findJSBundleInUpdateContents(String folderPath, String expectedFileName) {
        File folder = new File(folderPath);
        File[] folderFiles = folder.listFiles();
        for (File file : folderFiles) {
            String fullFilePath = CodePushUtils.appendPathComponent(folderPath, file.getName());
            if (file.isDirectory()) {
                String mainBundlePathInSubFolder = findJSBundleInUpdateContents(fullFilePath, expectedFileName);
                if (mainBundlePathInSubFolder != null) {
                    return CodePushUtils.appendPathComponent(file.getName(), mainBundlePathInSubFolder);
                }
            } else {
                String fileName = file.getName();
                if (fileName.equals(expectedFileName)) {
                    return fileName;
                }
            }
        }

        return null;
    }

    public static String getHashForBinaryContents(Context context, boolean isDebugMode) {
        try {
            return CodePushUtils.getStringFromInputStream(context.getAssets().open(CodePushConstants.CODE_PUSH_HASH_FILE_NAME));
        } catch (IOException e) {
            try {
                return CodePushUtils.getStringFromInputStream(context.getAssets().open(CodePushConstants.CODE_PUSH_OLD_HASH_FILE_NAME));
            } catch (IOException ex) {
                if (!isDebugMode) {
                    // Only print this message in "Release" mode. In "Debug", we may not have the
                    // hash if the build skips bundling the files.
                    CodePushUtils.log("Unable to get the hash of the binary's bundled resources - \"codepush.gradle\" may have not been added to the build definition.");
                }
            }
            return null;
        }
    }

    public static String computeFolderHash(String folderPath) {
        CodePushUtils.log("Computing hash for folder path: " + folderPath);
        ArrayList<String> updateContentsManifest = new ArrayList<>();
        addContentsOfFolderToManifest(folderPath, "", updateContentsManifest);
        Collections.sort(updateContentsManifest);
        JSONArray updateContentsJSONArray = new JSONArray();
        for (String manifestEntry : updateContentsManifest) {
            updateContentsJSONArray.put(manifestEntry);
        }

        String updateContentsManifestString = updateContentsJSONArray.toString().replace("\\/", "/");
        CodePushUtils.log("Manifest string: " + updateContentsManifestString);

        return computeHash(new ByteArrayInputStream(updateContentsManifestString.getBytes()));
    }

    public static void verifyFolderHash(String folderPath, String expectedHash) {
        String updateContentsManifestHash = computeFolderHash(folderPath);

        CodePushUtils.log("Expected hash: " + expectedHash + ", actual hash: " + updateContentsManifestHash);
        if (!expectedHash.equals(updateContentsManifestHash)) {
            throw new CodePushInvalidUpdateException("The update contents failed the data integrity check.");
        }

        CodePushUtils.log("The update contents succeeded the data integrity check.");
    }

    public static String getSignatureFilePath(String updateFolderPath) {
        return CodePushUtils.appendPathComponent(
                CodePushUtils.appendPathComponent(updateFolderPath, CodePushConstants.CODE_PUSH_FOLDER_PREFIX),
                CodePushConstants.BUNDLE_JWT_FILE
        );
    }
}
