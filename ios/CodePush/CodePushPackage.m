#import "CodePush.h"
#if __has_include(<SSZipArchive/SSZipArchive.h>)
#import <SSZipArchive/SSZipArchive.h>
#else
#import "SSZipArchive.h"
#endif
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

@interface CodePushUnzipDelegate : NSObject <SSZipArchiveDelegate>

@property (readonly) BOOL refusedSymbolicLink;

@end

@implementation CodePushUnzipDelegate

- (BOOL)zipArchiveShouldUnzipFileAtIndex:(NSInteger)fileIndex
                              totalFiles:(NSInteger)totalFiles
                             archivePath:(NSString *)archivePath
                                fileInfo:(unz_file_info)fileInfo
{
    if (((fileInfo.external_fa >> 16) & 0170000) == 0120000) {
        _refusedSymbolicLink = YES;
        return NO;
    }
    return YES;
}

@end

static void CodePushDeliver(dispatch_queue_t queue, dispatch_block_t block)
{
    if (queue) {
        dispatch_async(queue, block);
    } else {
        block();
    }
}

static NSError *CodePushPOSIXError(NSString *operation, NSString *path)
{
    int errorNumber = errno;
    return [NSError errorWithDomain:NSPOSIXErrorDomain
                               code:errorNumber
                           userInfo:@{ NSLocalizedDescriptionKey: [NSString stringWithFormat:@"%@ failed for %@: %s", operation, path, strerror(errorNumber)] }];
}

static NSString *CodePushRealPath(NSString *path)
{
    char *resolvedPath = realpath(path.fileSystemRepresentation, NULL);
    if (!resolvedPath) {
        return nil;
    }
    NSString *result = [[NSFileManager defaultManager] stringWithFileSystemRepresentation:resolvedPath length:strlen(resolvedPath)];
    free(resolvedPath);
    return result;
}

@implementation CodePushPackage

#pragma mark - Private constants

static NSString *const CodePushFolderName = @"CodePush";
static NSString *const CurrentPackageKey = @"currentPackage";
static NSString *const DeletedFilesKey = @"deletedFiles";
static NSString *const DiffManifestFileName = @"hotcodepush.json";
static NSString *const DownloadFileName = @"download";
static NSString *const DownloadUrlKey = @"downloadUrl";
static NSString *const PackageFolderName = @"package";
static NSString *const PackageHashKey = @"packageHash";
static NSString *const PreviousPackageKey = @"previousPackage";
static NSString *const RelativeBundlePathKey = @"bundlePath";
static NSString *const StagingFolderName = @"staging";
static NSString *const StatusFile = @"codepush.json";
static NSString *const TemporaryFilePrefix = @"tmp-";
static NSString *const TestPackagesFolderName = @"TestPackages";
static NSString *const TrashFolderPrefix = @"trash-";
static NSString *const UpdateBundleFileName = @"app.jsbundle";
static NSString *const UpdateMetadataFileName = @"app.json";
static NSString *const UnzippedFolderName = @"unzipped";

#pragma mark - Process state

static NSUInteger updateEpoch = 0;
static BOOL updatesDisabled = NO;
static NSString *loadedPackageHash = nil;
static NSMutableSet<NSString *> *stagingEntriesOwnedByProcess = nil;

+ (NSRecursiveLock *)updateLock
{
    static NSRecursiveLock *lock;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        lock = [[NSRecursiveLock alloc] init];
        stagingEntriesOwnedByProcess = [NSMutableSet set];
    });
    return lock;
}

+ (dispatch_queue_t)updateQueue
{
    static dispatch_queue_t queue;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        queue = dispatch_queue_create("com.aetherpush.codepush.update", DISPATCH_QUEUE_SERIAL);
    });
    return queue;
}

+ (void)disableUpdatesForProcess
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    updatesDisabled = YES;
    [lock unlock];
}

+ (BOOL)updatesDisabledForProcess
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    BOOL disabled = updatesDisabled;
    [lock unlock];
    return disabled;
}

+ (void)setLoadedPackageHash:(NSString *)packageHash
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        NSString *previouslyLoadedPackageHash = loadedPackageHash;
        loadedPackageHash = [packageHash copy];
        if (previouslyLoadedPackageHash && ![previouslyLoadedPackageHash isEqualToString:loadedPackageHash]) {
            [self removePackageFoldersNamed:@[previouslyLoadedPackageHash]];
        }
    } @finally {
        [lock unlock];
    }
}

+ (NSString *)loadedPackageHash
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    NSString *packageHash = loadedPackageHash;
    [lock unlock];
    return packageHash;
}

+ (NSError *)updatesDisabledError
{
    return [CodePushErrorUtils transientErrorWithMessage:@"Updates are unavailable in this process because the stored update state could not be checked. They resume on the next launch."];
}

+ (NSError *)invalidPackageHashError
{
    return [CodePushErrorUtils unrecordedInvalidUpdateErrorWithMessage:@"Update is invalid - the package hash is not 64 lowercase hexadecimal characters."];
}

#pragma mark - Staging

+ (NSString *)getStagingPath
{
    return [[self getCodePushRootPath] stringByAppendingPathComponent:StagingFolderName];
}

+ (BOOL)ensureStagingFolderExists:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSString *rootPath = [self getCodePushRootPath];
    BOOL rootExisted = [fileManager fileExistsAtPath:rootPath];
    if (![fileManager createDirectoryAtPath:[self getStagingPath]
                withIntermediateDirectories:YES
                                 attributes:nil
                                      error:error]) {
        return NO;
    }

    if (!rootExisted) {
        [[NSURL fileURLWithPath:rootPath] setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
    }
    return YES;
}

+ (NSString *)reserveStagingEntryWithPrefix:(NSString *)prefix
{
    NSString *entryName = [prefix stringByAppendingString:[[NSUUID UUID] UUIDString]];
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    [stagingEntriesOwnedByProcess addObject:entryName];
    [lock unlock];
    return [[self getStagingPath] stringByAppendingPathComponent:entryName];
}

+ (void)releaseStagingEntry:(NSString *)entryPath
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    [stagingEntriesOwnedByProcess removeObject:[entryPath lastPathComponent]];
    [lock unlock];
}

+ (void)discardStagingEntry:(NSString *)entryPath
{
    [[NSFileManager defaultManager] removeItemAtPath:entryPath error:nil];
    [self releaseStagingEntry:entryPath];
}

+ (void)scheduleStagingSweep
{
    dispatch_async([self updateQueue], ^{
        [self sweepStaging];
    });
}

+ (void)sweepStaging
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSMutableArray<NSString *> *leftoverPaths = [NSMutableArray array];
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    NSString *stagingPath = [self getStagingPath];
    for (NSString *entryName in [fileManager contentsOfDirectoryAtPath:stagingPath error:nil]) {
        if (![stagingEntriesOwnedByProcess containsObject:entryName]) {
            [leftoverPaths addObject:[stagingPath stringByAppendingPathComponent:entryName]];
        }
    }
    [lock unlock];

    for (NSString *leftoverPath in leftoverPaths) {
        [fileManager removeItemAtPath:leftoverPath error:nil];
    }

    [self sweepOrphanedPackageFolders];
}

+ (void)sweepOrphanedPackageFolders
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        if (updatesDisabled) {
            return;
        }

        NSDictionary *info = [self getCurrentPackageInfo:nil];
        if (!info) {
            return;
        }

        for (NSString *entryName in [fileManager contentsOfDirectoryAtPath:[self getCodePushPath] error:nil]) {
            if (![CodePushUpdateUtils isValidPackageHash:entryName]
                || [entryName isEqualToString:info[CurrentPackageKey]]
                || [entryName isEqualToString:info[PreviousPackageKey]]
                || [entryName isEqualToString:loadedPackageHash]) {
                continue;
            }

            NSError *removeError = nil;
            if (![self removeItemThroughStaging:[self getPackageFolderPath:entryName] error:&removeError]) {
                CPLog(@"Error deleting an orphaned package folder: %@", removeError);
            }
        }
    } @finally {
        [lock unlock];
    }
}

+ (BOOL)removeItemThroughStaging:(NSString *)itemPath
                           error:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSRecursiveLock *lock = [self updateLock];
    NSString *trashPath = nil;
    [lock lock];
    @try {
        if (![fileManager attributesOfItemAtPath:itemPath error:nil]) {
            return YES;
        }
        if (![self ensureStagingFolderExists:error]) {
            return NO;
        }

        trashPath = [self reserveStagingEntryWithPrefix:TrashFolderPrefix];
        if (![fileManager moveItemAtPath:itemPath toPath:trashPath error:error]) {
            [self releaseStagingEntry:trashPath];
            return NO;
        }
    } @finally {
        [lock unlock];
    }

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        [self discardStagingEntry:trashPath];
    });
    return YES;
}

+ (BOOL)writeData:(NSData *)data
atomicallyToPath:(NSString *)filePath
            error:(NSError **)error
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        if (![self ensureStagingFolderExists:error]) {
            return NO;
        }

        NSString *temporaryPath = [self reserveStagingEntryWithPrefix:TemporaryFilePrefix];
        BOOL written = [self writeData:data toNewFileAtPath:temporaryPath error:error];
        if (written && rename(temporaryPath.fileSystemRepresentation, filePath.fileSystemRepresentation) != 0) {
            *error = CodePushPOSIXError(@"rename", filePath);
            written = NO;
        }
        if (!written) {
            unlink(temporaryPath.fileSystemRepresentation);
        }
        [self releaseStagingEntry:temporaryPath];
        return written;
    } @finally {
        [lock unlock];
    }
}

+ (BOOL)writeData:(NSData *)data
  toNewFileAtPath:(NSString *)filePath
            error:(NSError **)error
{
    int fileDescriptor = open(filePath.fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL, 0644);
    if (fileDescriptor < 0) {
        *error = CodePushPOSIXError(@"open", filePath);
        return NO;
    }

    const uint8_t *bytes = data.bytes;
    NSUInteger remainingLength = data.length;
    while (remainingLength > 0) {
        ssize_t writtenLength = write(fileDescriptor, bytes, remainingLength);
        if (writtenLength < 0) {
            if (errno == EINTR) {
                continue;
            }
            *error = CodePushPOSIXError(@"write", filePath);
            close(fileDescriptor);
            return NO;
        }
        bytes += writtenLength;
        remainingLength -= (NSUInteger)writtenLength;
    }

    if (fsync(fileDescriptor) != 0) {
        *error = CodePushPOSIXError(@"fsync", filePath);
        close(fileDescriptor);
        return NO;
    }
    if (close(fileDescriptor) != 0) {
        *error = CodePushPOSIXError(@"close", filePath);
        return NO;
    }
    return YES;
}

#pragma mark - Public methods

+ (void)clearUpdates
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    updateEpoch++;
    [[NSFileManager defaultManager] removeItemAtPath:[self getCodePushPath] error:nil];
    [lock unlock];
}

+ (BOOL)removeCodePushRoot
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    updateEpoch++;
    NSString *rootPath = [self getCodePushRootPath];
    NSError *removeError = nil;
    BOOL removed = ![fileManager attributesOfItemAtPath:rootPath error:nil] || [fileManager removeItemAtPath:rootPath error:&removeError];
    [lock unlock];

    if (!removed) {
        CPLog(@"Error deleting the CodePush folder: %@", removeError);
    }
    return removed;
}

+ (void)downloadAndReplaceCurrentBundle:(NSString *)remoteBundleUrl
{
    NSURL *urlRequest = [NSURL URLWithString:remoteBundleUrl];
    NSError *error = nil;
    NSString *downloadedBundle = [NSString stringWithContentsOfURL:urlRequest
                                                          encoding:NSUTF8StringEncoding
                                                             error:&error];

    if (error) {
        CPLog(@"Error downloading from URL %@", remoteBundleUrl);
    } else {
        NSString *currentPackageBundlePath = [self getCurrentPackageBundlePath:&error];
        [downloadedBundle writeToFile:currentPackageBundlePath
                           atomically:YES
                             encoding:NSUTF8StringEncoding
                                error:&error];
    }
}

+ (void)downloadPackage:(NSDictionary *)updatePackage
 expectedBundleFileName:(NSString *)expectedBundleFileName
         operationQueue:(dispatch_queue_t)operationQueue
       progressCallback:(void (^)(long long, long long))progressCallback
           doneCallback:(void (^)())doneCallback
           failCallback:(void (^)(NSError *err))failCallback
{
    NSString *packageHash = updatePackage[PackageHashKey];
    if (![CodePushUpdateUtils isValidPackageHash:packageHash]) {
        return failCallback([self invalidPackageHashError]);
    }

    if ([self updatesDisabledForProcess]) {
        return failCallback([self updatesDisabledError]);
    }

    CodePushReleaseVerifier *releaseVerifier = [[CodePushConfig current] releaseVerifier];
    if (releaseVerifier.verificationEnabled && !releaseVerifier.canVerify) {
        return failCallback([CodePushErrorUtils signatureRejectedErrorWithMessage:releaseVerifier.unverifiableReason]);
    }

    NSError *error = nil;
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    NSUInteger epoch = updateEpoch;
    NSString *stagingFolderPath = [self reserveStagingEntryWithPrefix:@""];
    BOOL stagingFolderCreated = [self ensureStagingFolderExists:&error]
        && [[NSFileManager defaultManager] createDirectoryAtPath:stagingFolderPath
                                     withIntermediateDirectories:NO
                                                      attributes:nil
                                                           error:&error];
    [lock unlock];

    if (!stagingFolderCreated) {
        [self releaseStagingEntry:stagingFolderPath];
        return failCallback(error);
    }

    NSString *downloadFilePath = [stagingFolderPath stringByAppendingPathComponent:DownloadFileName];
    CodePushDownloadHandler *downloadHandler = [[CodePushDownloadHandler alloc]
                                                init:downloadFilePath
                                                operationQueue:operationQueue
                                                progressCallback:progressCallback
                                                doneCallback:^(BOOL isZip) {
                                                    dispatch_async([self updateQueue], ^{
                                                        NSError *pipelineError = nil;
                                                        BOOL installed = NO;
                                                        @try {
                                                            installed = [self buildPackageInStagingFolder:stagingFolderPath
                                                                                            updatePackage:updatePackage
                                                                                              packageHash:packageHash
                                                                                                    isZip:isZip
                                                                                   expectedBundleFileName:expectedBundleFileName
                                                                                          releaseVerifier:releaseVerifier
                                                                                                    epoch:epoch
                                                                                                    error:&pipelineError];
                                                        } @catch (NSException *exception) {
                                                            installed = NO;
                                                            pipelineError = [CodePushErrorUtils transientErrorWithMessage:[NSString stringWithFormat:@"Unexpected error while installing the update: %@", exception.reason]];
                                                        }

                                                        [self discardStagingEntry:stagingFolderPath];
                                                        NSError *failure = pipelineError ?: [CodePushErrorUtils transientErrorWithMessage:@"The update could not be installed."];
                                                        CodePushDeliver(operationQueue, ^{
                                                            if (installed) {
                                                                doneCallback();
                                                            } else {
                                                                [self deliverFailure:failure epoch:epoch failCallback:failCallback];
                                                            }
                                                        });
                                                    });
                                                }
                                                failCallback:^(NSError *err) {
                                                    [self discardStagingEntry:stagingFolderPath];
                                                    [self deliverFailure:(err ?: [CodePushErrorUtils transientErrorWithMessage:@"The update download failed."])
                                                                   epoch:epoch
                                                            failCallback:failCallback];
                                                }];

    [downloadHandler download:updatePackage[DownloadUrlKey]];
}

+ (void)deliverFailure:(NSError *)failure
                 epoch:(NSUInteger)epoch
          failCallback:(void (^)(NSError *err))failCallback
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        BOOL isRecordable = [CodePushErrorUtils isRecordedInvalidUpdateError:failure] || [CodePushErrorUtils isSignatureRejectedError:failure];
        if (isRecordable && epoch != updateEpoch) {
            failCallback([CodePushErrorUtils transientErrorWithMessage:@"The stored updates were cleared while the update was being checked."]);
        } else {
            failCallback(failure);
        }
    } @finally {
        [lock unlock];
    }
}

#pragma mark - Download pipeline

+ (BOOL)buildPackageInStagingFolder:(NSString *)stagingFolderPath
                      updatePackage:(NSDictionary *)updatePackage
                        packageHash:(NSString *)packageHash
                              isZip:(BOOL)isZip
             expectedBundleFileName:(NSString *)expectedBundleFileName
                    releaseVerifier:(CodePushReleaseVerifier *)releaseVerifier
                              epoch:(NSUInteger)epoch
                              error:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    if (![fileManager fileExistsAtPath:stagingFolderPath]) {
        *error = [CodePushErrorUtils transientErrorWithMessage:@"The update staging folder was removed during the download."];
        return NO;
    }

    NSString *downloadFilePath = [stagingFolderPath stringByAppendingPathComponent:DownloadFileName];
    NSString *packageFolderPath = [stagingFolderPath stringByAppendingPathComponent:PackageFolderName];
    NSMutableDictionary *packageMetadata = [updatePackage mutableCopy];

    if (isZip) {
        BOOL isDiffUpdate = NO;
        if (![self assembleZipUpdateInStagingFolder:stagingFolderPath isDiffUpdate:&isDiffUpdate error:error]) {
            return NO;
        }

        if (![self checkContentsOfPackageFolder:packageFolderPath
                                    packageHash:packageHash
                                   isDiffUpdate:isDiffUpdate
                                releaseVerifier:releaseVerifier
                                          error:error]) {
            return NO;
        }

        NSError *locatorError = nil;
        NSString *relativeBundlePath = [CodePushUpdateUtils findMainBundleInFolder:packageFolderPath
                                                                  expectedFileName:expectedBundleFileName
                                                                             error:&locatorError];
        if (locatorError) {
            *error = locatorError;
            return NO;
        }
        if (!relativeBundlePath) {
            NSString *errorMessage = [NSString stringWithFormat:@"Update is invalid - A JS bundle file named \"%@\" could not be found within the downloaded contents. Please ensure that your app is syncing with the correct deployment and that you are releasing your CodePush updates using the exact same JS bundle file name that was shipped with your app's binary.", expectedBundleFileName];
            *error = [CodePushErrorUtils errorWithMessage:errorMessage];
            return NO;
        }

        [packageMetadata setValue:relativeBundlePath forKey:RelativeBundlePathKey];
        CPLog(isDiffUpdate ? @"Applying diff update." : @"Applying full update.");
    } else {
        if (releaseVerifier.verificationEnabled) {
            return [self rejectSingleFileDownloadAtPath:downloadFilePath packageHash:packageHash error:error];
        }

        if (![fileManager createDirectoryAtPath:packageFolderPath withIntermediateDirectories:NO attributes:nil error:error]
            || ![fileManager moveItemAtPath:downloadFilePath
                                     toPath:[packageFolderPath stringByAppendingPathComponent:UpdateBundleFileName]
                                      error:error]) {
            return NO;
        }
    }

    NSData *metadataData = [NSJSONSerialization dataWithJSONObject:packageMetadata options:0 error:error];
    if (!metadataData || ![metadataData writeToFile:[packageFolderPath stringByAppendingPathComponent:UpdateMetadataFileName]
                                            options:NSDataWritingAtomic
                                              error:error]) {
        return NO;
    }

    return [self commitPackageFolder:packageFolderPath
                         packageHash:packageHash
                            metadata:packageMetadata
                               epoch:epoch
                               error:error];
}

+ (BOOL)rejectSingleFileDownloadAtPath:(NSString *)downloadFilePath
                           packageHash:(NSString *)packageHash
                                 error:(NSError **)error
{
    NSString *downloadHash = [CodePushUpdateUtils computeHashForFileAtPath:downloadFilePath error:error];
    if (!downloadHash) {
        return NO;
    }

    if ([downloadHash isEqualToString:packageHash]) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The update is not a zip archive, so it carries no release signature."];
    } else {
        *error = [CodePushErrorUtils unrecordedInvalidUpdateErrorWithMessage:@"Update is invalid - the downloaded file is not the announced release."];
    }
    return NO;
}

+ (BOOL)assembleZipUpdateInStagingFolder:(NSString *)stagingFolderPath
                            isDiffUpdate:(BOOL *)isDiffUpdate
                                   error:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSString *downloadFilePath = [stagingFolderPath stringByAppendingPathComponent:DownloadFileName];
    NSString *unzippedFolderPath = [stagingFolderPath stringByAppendingPathComponent:UnzippedFolderName];
    NSString *packageFolderPath = [stagingFolderPath stringByAppendingPathComponent:PackageFolderName];

    if (![fileManager createDirectoryAtPath:unzippedFolderPath withIntermediateDirectories:NO attributes:nil error:error]) {
        return NO;
    }

    CodePushUnzipDelegate *unzipDelegate = [[CodePushUnzipDelegate alloc] init];
    NSError *unzipError = nil;
    BOOL unzipped = [SSZipArchive unzipFileAtPath:downloadFilePath
                                    toDestination:unzippedFolderPath
                               preserveAttributes:NO
                                        overwrite:YES
                                   nestedZipLevel:0
                                         password:nil
                                            error:&unzipError
                                         delegate:unzipDelegate
                                  progressHandler:nil
                                completionHandler:nil];
    if (!unzipped) {
        if (unzipDelegate.refusedSymbolicLink) {
            *error = [CodePushErrorUtils errorWithMessage:@"Update is invalid - the downloaded archive holds a symbolic link entry."];
        } else {
            *error = [CodePushErrorUtils transientErrorWithMessage:[NSString stringWithFormat:@"The downloaded archive could not be extracted: %@", unzipError.localizedDescription ?: @"unknown error"]];
        }
        return NO;
    }

    NSError *nonFailingError = nil;
    if (![fileManager removeItemAtPath:downloadFilePath error:&nonFailingError]) {
        CPLog(@"Error deleting downloaded file: %@", nonFailingError);
    }

    NSString *diffManifestFilePath = [unzippedFolderPath stringByAppendingPathComponent:DiffManifestFileName];
    *isDiffUpdate = [fileManager fileExistsAtPath:diffManifestFilePath];
    if (*isDiffUpdate) {
        if (![self copyCurrentPackageIntoFolder:packageFolderPath error:error]
            || ![self removeItemIfPresentAtPath:[packageFolderPath stringByAppendingPathComponent:UpdateMetadataFileName] error:error]
            || ![self applyDiffManifestAtPath:diffManifestFilePath toPackageFolder:packageFolderPath error:error]
            || ![fileManager removeItemAtPath:diffManifestFilePath error:error]
            || ![CodePushUpdateUtils copyEntriesInFolder:unzippedFolderPath destFolder:packageFolderPath error:error]) {
            return NO;
        }
    } else if (![fileManager moveItemAtPath:unzippedFolderPath toPath:packageFolderPath error:error]) {
        return NO;
    }

    return [self removeItemIfPresentAtPath:[packageFolderPath stringByAppendingPathComponent:UpdateMetadataFileName] error:error];
}

+ (BOOL)removeItemIfPresentAtPath:(NSString *)itemPath
                            error:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    return ![fileManager attributesOfItemAtPath:itemPath error:nil] || [fileManager removeItemAtPath:itemPath error:error];
}

+ (BOOL)copyCurrentPackageIntoFolder:(NSString *)packageFolderPath
                               error:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSError *currentPackageError = nil;
    NSString *currentPackageFolderPath = [self getCurrentPackageFolderPath:&currentPackageError];
    if (currentPackageError) {
        *error = currentPackageError;
        return NO;
    }

    if (currentPackageFolderPath) {
        return [fileManager copyItemAtPath:currentPackageFolderPath toPath:packageFolderPath error:error];
    }

    NSString *packageCodePushPath = [packageFolderPath stringByAppendingPathComponent:[CodePushUpdateUtils manifestFolderPrefix]];
    NSURL *binaryBundleURL = [CodePush binaryBundleURL];
    return [fileManager createDirectoryAtPath:packageCodePushPath withIntermediateDirectories:YES attributes:nil error:error]
        && [fileManager copyItemAtPath:[CodePush bundleAssetsPath]
                                toPath:[packageCodePushPath stringByAppendingPathComponent:[CodePushUpdateUtils assetsFolderName]]
                                 error:error]
        && [fileManager copyItemAtPath:[binaryBundleURL path]
                                toPath:[packageCodePushPath stringByAppendingPathComponent:[binaryBundleURL lastPathComponent]]
                                 error:error];
}

+ (BOOL)applyDiffManifestAtPath:(NSString *)diffManifestFilePath
                toPackageFolder:(NSString *)packageFolderPath
                          error:(NSError **)error
{
    NSData *manifestData = [NSData dataWithContentsOfFile:diffManifestFilePath options:0 error:nil];
    id manifest = manifestData ? [NSJSONSerialization JSONObjectWithData:manifestData options:kNilOptions error:nil] : nil;
    id deletedFiles = [manifest isKindOfClass:[NSDictionary class]] ? manifest[DeletedFilesKey] : nil;
    BOOL isValidManifest = [manifest isKindOfClass:[NSDictionary class]] && (deletedFiles == nil || [deletedFiles isKindOfClass:[NSArray class]]);
    if (isValidManifest) {
        for (id deletedFileName in deletedFiles) {
            isValidManifest = isValidManifest && [deletedFileName isKindOfClass:[NSString class]];
        }
    }
    if (!isValidManifest) {
        *error = [CodePushErrorUtils unrecordedInvalidUpdateErrorWithMessage:@"Update is invalid - the diff manifest is malformed."];
        return NO;
    }

    NSFileManager *fileManager = [NSFileManager defaultManager];
    for (NSString *deletedFileName in deletedFiles) {
        if (![self isSafeRelativePath:deletedFileName]) {
            CPLog(@"Skipping a diff manifest entry that is not a plain relative path: %@", deletedFileName);
            continue;
        }

        NSString *absoluteDeletedFilePath = [packageFolderPath stringByAppendingPathComponent:deletedFileName];
        if (![fileManager attributesOfItemAtPath:absoluteDeletedFilePath error:nil]) {
            continue;
        }

        if (![self isPath:absoluteDeletedFilePath strictlyInsideFolder:packageFolderPath]) {
            CPLog(@"Skipping a diff manifest entry outside the update folder: %@", deletedFileName);
            continue;
        }

        if (![fileManager removeItemAtPath:absoluteDeletedFilePath error:error]) {
            return NO;
        }
    }
    return YES;
}

+ (BOOL)isSafeRelativePath:(NSString *)relativePath
{
    NSMutableCharacterSet *forbiddenCharacters = [NSMutableCharacterSet characterSetWithRange:NSMakeRange(0, 1)];
    [forbiddenCharacters addCharactersInString:@"\\"];
    if (relativePath.length == 0
        || [relativePath hasPrefix:@"/"]
        || [relativePath rangeOfCharacterFromSet:forbiddenCharacters].location != NSNotFound) {
        return NO;
    }

    for (NSString *segment in [relativePath componentsSeparatedByString:@"/"]) {
        if (segment.length == 0 || [segment isEqualToString:@"."] || [segment isEqualToString:@".."]) {
            return NO;
        }
    }
    return YES;
}

+ (BOOL)isPath:(NSString *)path strictlyInsideFolder:(NSString *)folderPath
{
    NSString *resolvedFolderPath = CodePushRealPath(folderPath);
    NSString *resolvedPath = CodePushRealPath(path);
    if (!resolvedFolderPath || !resolvedPath) {
        return NO;
    }
    return [[resolvedPath stringByStandardizingPath] hasPrefix:[[resolvedFolderPath stringByStandardizingPath] stringByAppendingString:@"/"]];
}

+ (BOOL)checkContentsOfPackageFolder:(NSString *)packageFolderPath
                         packageHash:(NSString *)packageHash
                        isDiffUpdate:(BOOL)isDiffUpdate
                     releaseVerifier:(CodePushReleaseVerifier *)releaseVerifier
                               error:(NSError **)error
{
    if (releaseVerifier.verificationEnabled) {
        if (![CodePushUpdateUtils removeHashIgnoredEntriesInFolder:packageFolderPath error:error]) {
            return NO;
        }

        NSString *contentHash = [CodePushUpdateUtils computeFolderHash:packageFolderPath error:error];
        if (!contentHash) {
            return NO;
        }
        CPLog(@"Expected hash: %@, actual hash: %@", packageHash, contentHash);
        if (![contentHash isEqualToString:packageHash]) {
            *error = [CodePushErrorUtils unrecordedInvalidUpdateErrorWithMessage:@"Update is invalid - the downloaded contents are not the announced release."];
            return NO;
        }

        return [releaseVerifier verifyReleaseInFolder:packageFolderPath contentHash:contentHash error:error];
    }

    BOOL hasSignatureFile = [[NSFileManager defaultManager] fileExistsAtPath:[CodePushUpdateUtils getSignatureFilePath:packageFolderPath]];
    if (hasSignatureFile) {
        CPLog(@"Warning! JWT signature exists in codepush update but code integrity check couldn't be performed" \
              " because there is no public key configured. " \
              "Please ensure that public key is properly configured within your application.");
    }
    if (!hasSignatureFile && !isDiffUpdate) {
        return YES;
    }

    NSError *hashError = nil;
    if ([CodePushUpdateUtils verifyFolderHash:packageFolderPath expectedHash:packageHash error:&hashError]) {
        CPLog(@"The update contents succeeded the data integrity check.");
        return YES;
    }

    CPLog(@"The update contents failed the data integrity check.");
    *error = hashError ?: [CodePushErrorUtils errorWithMessage:@"The update contents failed the data integrity check."];
    return NO;
}

+ (BOOL)commitPackageFolder:(NSString *)packageFolderPath
                packageHash:(NSString *)packageHash
                   metadata:(NSDictionary *)packageMetadata
                      epoch:(NSUInteger)epoch
                      error:(NSError **)error
{
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        if (epoch != updateEpoch || updatesDisabled) {
            *error = [CodePushErrorUtils transientErrorWithMessage:@"The stored updates were cleared during the download."];
            return NO;
        }

        NSMutableDictionary *info = [self getCurrentPackageInfo:error];
        if (!info) {
            return NO;
        }

        if (![self ensureStagingFolderExists:error]
            || ![fileManager createDirectoryAtPath:[self getCodePushPath] withIntermediateDirectories:YES attributes:nil error:error]) {
            return NO;
        }

        NSString *targetFolderPath = [self getPackageFolderPath:packageHash];
        if ([fileManager attributesOfItemAtPath:targetFolderPath error:nil]) {
            BOOL isNamed = [packageHash isEqualToString:info[CurrentPackageKey]] || [packageHash isEqualToString:info[PreviousPackageKey]];
            BOOL isLoaded = [packageHash isEqualToString:loadedPackageHash];
            NSDictionary *existingMetadata = (isNamed || isLoaded) ? [self adoptableMetadataForPackageFolder:targetFolderPath packageHash:packageHash] : nil;
            if (existingMetadata) {
                NSMutableDictionary *adoptedMetadata = [packageMetadata mutableCopy];
                [adoptedMetadata setValue:existingMetadata[RelativeBundlePathKey] forKey:RelativeBundlePathKey];
                NSData *adoptedMetadataData = [NSJSONSerialization dataWithJSONObject:adoptedMetadata options:0 error:error];
                return adoptedMetadataData && [self writeData:adoptedMetadataData
                                             atomicallyToPath:[targetFolderPath stringByAppendingPathComponent:UpdateMetadataFileName]
                                                        error:error];
            }

            if (isLoaded) {
                *error = [CodePushErrorUtils transientErrorWithMessage:@"The folder of the running update cannot be replaced."];
                return NO;
            }

            if (![self removeItemThroughStaging:targetFolderPath error:error]) {
                return NO;
            }
        }

        return [fileManager moveItemAtPath:packageFolderPath toPath:targetFolderPath error:error];
    } @finally {
        [lock unlock];
    }
}

+ (NSDictionary *)adoptableMetadataForPackageFolder:(NSString *)packageFolderPath
                                        packageHash:(NSString *)packageHash
{
    NSDictionary *metadata = [self getPackage:packageHash error:nil];
    if (!metadata) {
        return nil;
    }

    NSString *bundleFilePath = [self bundleFilePathInPackageFolder:packageFolderPath metadata:metadata];
    NSDictionary *bundleFileAttributes = bundleFilePath ? [[NSFileManager defaultManager] attributesOfItemAtPath:bundleFilePath error:nil] : nil;
    return [[bundleFileAttributes fileType] isEqualToString:NSFileTypeRegular] ? metadata : nil;
}

+ (NSString *)bundleFilePathInPackageFolder:(NSString *)packageFolderPath
                                   metadata:(NSDictionary *)metadata
{
    id relativeBundlePath = metadata[RelativeBundlePathKey];
    if (relativeBundlePath == nil) {
        return [packageFolderPath stringByAppendingPathComponent:UpdateBundleFileName];
    }
    if (![relativeBundlePath isKindOfClass:[NSString class]] || [relativeBundlePath length] == 0) {
        return nil;
    }
    return [packageFolderPath stringByAppendingPathComponent:relativeBundlePath];
}

#pragma mark - Stored state

+ (NSString *)getCodePushRootPath
{
    return [[CodePush getApplicationSupportDirectory] stringByAppendingPathComponent:CodePushFolderName];
}

+ (NSString *)getCodePushPath
{
    NSString *codePushPath = [self getCodePushRootPath];
    if ([CodePush isUsingTestConfiguration]) {
        codePushPath = [codePushPath stringByAppendingPathComponent:TestPackagesFolderName];
    }

    return codePushPath;
}

+ (NSDictionary *)getCurrentPackage:(NSError **)error
{
    NSString *packageHash = [CodePushPackage getCurrentPackageHash:error];
    if (!packageHash) {
        return nil;
    }

    return [CodePushPackage getPackage:packageHash error:error];
}

+ (NSString *)getCurrentPackageBundlePath:(NSError **)error
{
    NSString *packageFolder = [self getCurrentPackageFolderPath:error];
    if (!packageFolder) {
        return nil;
    }

    NSDictionary *currentPackage = [self getCurrentPackage:error];
    if (!currentPackage) {
        return nil;
    }

    return [self bundleFilePathInPackageFolder:packageFolder metadata:currentPackage];
}

+ (NSString *)getCurrentPackageHash:(NSError **)error
{
    NSDictionary *info = [self getCurrentPackageInfo:error];
    if (!info) {
        return nil;
    }

    return info[CurrentPackageKey];
}

+ (NSString *)getCurrentPackageFolderPath:(NSError **)error
{
    NSString *packageHash = [self getCurrentPackageHash:error];
    if (!packageHash) {
        return nil;
    }

    return [self getPackageFolderPath:packageHash];
}

+ (NSMutableDictionary *)getCurrentPackageInfo:(NSError **)error
{
    NSString *statusFilePath = [self getStatusFilePath];
    if (![[NSFileManager defaultManager] fileExistsAtPath:statusFilePath]) {
        return [NSMutableDictionary dictionary];
    }

    NSData *data = [NSData dataWithContentsOfFile:statusFilePath options:0 error:error];
    if (!data) {
        return nil;
    }

    id json = [NSJSONSerialization JSONObjectWithData:data options:kNilOptions error:error];
    if (!json) {
        return nil;
    }

    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    if ([json isKindOfClass:[NSDictionary class]]) {
        for (NSString *key in @[CurrentPackageKey, PreviousPackageKey]) {
            id packageHash = json[key];
            if ([CodePushUpdateUtils isValidPackageHash:packageHash]) {
                info[key] = packageHash;
            }
        }
    }
    return info;
}

+ (NSDictionary *)getPackage:(NSString *)packageHash
                       error:(NSError **)error
{
    NSString *updateDirectoryPath = [self getPackageFolderPath:packageHash];
    if (!updateDirectoryPath) {
        return nil;
    }

    NSString *updateMetadataFilePath = [updateDirectoryPath stringByAppendingPathComponent:UpdateMetadataFileName];
    if (![[NSFileManager defaultManager] fileExistsAtPath:updateMetadataFilePath]) {
        return nil;
    }

    NSData *updateMetadata = [NSData dataWithContentsOfFile:updateMetadataFilePath options:0 error:error];
    if (!updateMetadata) {
        return nil;
    }

    id metadata = [NSJSONSerialization JSONObjectWithData:updateMetadata options:kNilOptions error:error];
    return [metadata isKindOfClass:[NSDictionary class]] ? metadata : nil;
}

+ (NSString *)getPackageFolderPath:(NSString *)packageHash
{
    if (![CodePushUpdateUtils isValidPackageHash:packageHash]) {
        return nil;
    }
    return [[self getCodePushPath] stringByAppendingPathComponent:packageHash];
}

+ (NSDictionary *)getPreviousPackage:(NSError **)error
{
    NSString *packageHash = [self getPreviousPackageHash:error];
    if (!packageHash) {
        return nil;
    }

    return [CodePushPackage getPackage:packageHash error:error];
}

+ (NSString *)getPreviousPackageHash:(NSError **)error
{
    NSDictionary *info = [self getCurrentPackageInfo:error];
    if (!info) {
        return nil;
    }

    return info[PreviousPackageKey];
}

+ (NSString *)getStatusFilePath
{
    return [[self getCodePushPath] stringByAppendingPathComponent:StatusFile];
}

#pragma mark - Bookkeeping

+ (BOOL)installPackage:(NSDictionary *)updatePackage
      currentIsPending:(BOOL)currentIsPending
 obsoletePackageHashes:(NSArray<NSString *> **)obsoletePackageHashes
                 error:(NSError **)error
{
    *obsoletePackageHashes = @[];
    NSString *packageHash = updatePackage[PackageHashKey];
    if (![CodePushUpdateUtils isValidPackageHash:packageHash]) {
        *error = [self invalidPackageHashError];
        return NO;
    }

    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        if (updatesDisabled) {
            *error = [self updatesDisabledError];
            return NO;
        }

        NSMutableDictionary *info = [self getCurrentPackageInfo:error];
        if (!info) {
            return NO;
        }

        NSString *currentPackageHash = info[CurrentPackageKey];
        NSString *previousPackageHash = info[PreviousPackageKey];
        if ([packageHash isEqualToString:currentPackageHash]) {
            return YES;
        }

        NSString *runningPackageHash = currentIsPending ? previousPackageHash : currentPackageHash;
        NSMutableDictionary *newInfo = [NSMutableDictionary dictionaryWithObject:packageHash forKey:CurrentPackageKey];
        [newInfo setValue:runningPackageHash forKey:PreviousPackageKey];
        if (![self updateCurrentPackageInfo:newInfo error:error]) {
            return NO;
        }

        NSMutableOrderedSet<NSString *> *obsoleteHashes = [NSMutableOrderedSet orderedSet];
        if (currentPackageHash) {
            [obsoleteHashes addObject:currentPackageHash];
        }
        if (previousPackageHash) {
            [obsoleteHashes addObject:previousPackageHash];
        }
        [obsoleteHashes removeObject:packageHash];
        if (runningPackageHash) {
            [obsoleteHashes removeObject:runningPackageHash];
        }
        *obsoletePackageHashes = obsoleteHashes.array;
        return YES;
    } @finally {
        [lock unlock];
    }
}

+ (void)removePackageFoldersNamed:(NSArray<NSString *> *)packageHashes
{
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        NSDictionary *info = [self getCurrentPackageInfo:nil];
        if (!info) {
            return;
        }

        for (NSString *packageHash in packageHashes) {
            if (![CodePushUpdateUtils isValidPackageHash:packageHash]
                || [packageHash isEqualToString:loadedPackageHash]
                || [packageHash isEqualToString:info[CurrentPackageKey]]
                || [packageHash isEqualToString:info[PreviousPackageKey]]) {
                continue;
            }

            NSError *deleteError = nil;
            if (![self removeItemThroughStaging:[self getPackageFolderPath:packageHash] error:&deleteError]) {
                CPLog(@"Error deleting old package: %@", deleteError);
            }
        }
    } @finally {
        [lock unlock];
    }
}

+ (CodePushRollbackOutcome)rollbackPackageReturningObsoleteHash:(NSString **)obsoletePackageHash
{
    *obsoletePackageHash = nil;
    NSRecursiveLock *lock = [self updateLock];
    [lock lock];
    @try {
        NSError *error = nil;
        NSMutableDictionary *info = [self getCurrentPackageInfo:&error];
        if (!info) {
            CPLog(@"Error getting current package info: %@", error);
            return CodePushRollbackOutcomeNone;
        }

        NSString *currentPackageHash = info[CurrentPackageKey];
        NSString *previousPackageHash = info[PreviousPackageKey];
        if (!currentPackageHash) {
            CPLog(@"Attempted to perform a rollback when there is no current update");
            return CodePushRollbackOutcomeNone;
        }

        BOOL collapses = [currentPackageHash isEqualToString:previousPackageHash];
        NSMutableDictionary *newInfo = [NSMutableDictionary dictionary];
        [newInfo setValue:(collapses ? currentPackageHash : previousPackageHash) forKey:CurrentPackageKey];
        if (![self updateCurrentPackageInfo:newInfo error:&error]) {
            CPLog(@"Error writing package info during rollback: %@", error);
            return CodePushRollbackOutcomeStatusWriteFailed;
        }

        if (collapses) {
            return CodePushRollbackOutcomeCollapsed;
        }

        *obsoletePackageHash = currentPackageHash;
        return CodePushRollbackOutcomeRolledBack;
    } @finally {
        [lock unlock];
    }
}

+ (BOOL)updateCurrentPackageInfo:(NSDictionary *)packageInfo
                           error:(NSError **)error
{
    NSData *packageInfoData = [NSJSONSerialization dataWithJSONObject:packageInfo
                                                              options:0
                                                                error:error];
    if (!packageInfoData) {
        return NO;
    }

    if (![[NSFileManager defaultManager] createDirectoryAtPath:[self getCodePushPath]
                                   withIntermediateDirectories:YES
                                                    attributes:nil
                                                         error:error]) {
        return NO;
    }

    return [self writeData:packageInfoData atomicallyToPath:[self getStatusFilePath] error:error];
}

@end
