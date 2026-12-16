#if __has_include(<React/RCTEventEmitter.h>)
#import <React/RCTEventEmitter.h>
#elif __has_include("RCTEventEmitter.h")
#import "RCTEventEmitter.h"
#else
#import "React/RCTEventEmitter.h"
#endif

#import <Foundation/Foundation.h>

@interface CodePush : RCTEventEmitter

+ (NSURL *)binaryBundleURL;
+ (NSURL *)bundleURL;

+ (NSURL *)bundleURLForResource:(NSString *)resourceName;

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
                  withExtension:(NSString *)resourceExtension;

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
                  withExtension:(NSString *)resourceExtension
                   subdirectory:(NSString *)resourceSubdirectory;

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
                  withExtension:(NSString *)resourceExtension
                   subdirectory:(NSString *)resourceSubdirectory
                         bundle:(NSBundle *)resourceBundle;

+ (NSString *)getApplicationSupportDirectory;

+ (NSString *)bundleAssetsPath;

+ (void)overrideAppVersion:(NSString *)appVersion;

+ (void)setDeploymentKey:(NSString *)deploymentKey;

+ (BOOL)isFailedHash:(NSString*)packageHash;


+ (NSDictionary*)getRollbackInfo;
+ (void)setLatestRollbackInfo:(NSString*)packageHash;
+ (int)getRollbackCountForPackage:(NSString*) packageHash fromLatestRollbackInfo:(NSMutableDictionary*) latestRollbackInfo;

+ (BOOL)isPendingUpdate:(NSString*)packageHash;

+ (BOOL)isUsingTestConfiguration;
+ (void)setUsingTestConfiguration:(BOOL)shouldUseTestConfiguration;
+ (void)clearUpdates;

@end

@interface CodePushReleaseVerifier : NSObject

@property (readonly) BOOL verificationEnabled;
@property (readonly) BOOL canVerify;
@property (readonly, copy) NSString *unverifiableReason;

+ (instancetype)verifierWithInfoDictionary:(NSDictionary *)infoDictionary;

- (BOOL)verifyReleaseInFolder:(NSString *)folderPath
                  contentHash:(NSString *)contentHash
                        error:(NSError **)error;

@end

@interface CodePushConfig : NSObject

@property (copy) NSString *appVersion;
@property (readonly) NSString *buildVersion;
@property (readonly) NSDictionary *configuration;
@property (copy) NSString *deploymentKey;
@property (copy) NSString *serverURL;
@property (copy) NSString *publicKey;
@property (readonly) CodePushReleaseVerifier *releaseVerifier;

+ (instancetype)current;

@end

@interface CodePushDownloadHandler : NSObject <NSURLConnectionDelegate>

@property (strong) NSOutputStream *outputFileStream;
@property long long expectedContentLength;
@property long long receivedContentLength;
@property dispatch_queue_t operationQueue;
@property (copy) void (^progressCallback)(long long, long long);
@property (copy) void (^doneCallback)(BOOL);
@property (copy) void (^failCallback)(NSError *err);
@property NSString *downloadUrl;

- (id)init:(NSString *)downloadFilePath
operationQueue:(dispatch_queue_t)operationQueue
progressCallback:(void (^)(long long, long long))progressCallback
doneCallback:(void (^)(BOOL))doneCallback
failCallback:(void (^)(NSError *err))failCallback;

- (void)download:(NSString*)url;

@end

@interface CodePushErrorUtils : NSObject

+ (NSError *)errorWithMessage:(NSString *)errorMessage;
+ (NSError *)unrecordedInvalidUpdateErrorWithMessage:(NSString *)errorMessage;
+ (NSError *)signatureRejectedErrorWithMessage:(NSString *)errorMessage;
+ (NSError *)transientErrorWithMessage:(NSString *)errorMessage;
+ (BOOL)isCodePushError:(NSError *)error;
+ (BOOL)isRecordedInvalidUpdateError:(NSError *)error;
+ (BOOL)isInvalidUpdateError:(NSError *)error;
+ (BOOL)isSignatureRejectedError:(NSError *)error;

@end

typedef NS_ENUM(NSInteger, CodePushRollbackOutcome) {
    CodePushRollbackOutcomeNone,
    CodePushRollbackOutcomeCollapsed,
    CodePushRollbackOutcomeRolledBack,
    CodePushRollbackOutcomeStatusWriteFailed
};

@interface CodePushPackage : NSObject

+ (NSRecursiveLock *)updateLock;
+ (dispatch_queue_t)updateQueue;
+ (void)scheduleStagingSweep;
+ (void)disableUpdatesForProcess;
+ (BOOL)updatesDisabledForProcess;
+ (void)setLoadedPackageHash:(NSString *)packageHash;
+ (NSString *)loadedPackageHash;
+ (BOOL)removeCodePushRoot;
+ (NSString *)bundleFilePathInPackageFolder:(NSString *)packageFolderPath
                                   metadata:(NSDictionary *)metadata;
+ (BOOL)writeData:(NSData *)data
  toNewFileAtPath:(NSString *)filePath
            error:(NSError **)error;

+ (void)downloadPackage:(NSDictionary *)updatePackage
 expectedBundleFileName:(NSString *)expectedBundleFileName
         operationQueue:(dispatch_queue_t)operationQueue
       progressCallback:(void (^)(long long, long long))progressCallback
           doneCallback:(void (^)())doneCallback
           failCallback:(void (^)(NSError *err))failCallback;

+ (NSDictionary *)getCurrentPackage:(NSError **)error;
+ (NSDictionary *)getPreviousPackage:(NSError **)error;
+ (NSString *)getCurrentPackageFolderPath:(NSError **)error;
+ (NSString *)getCurrentPackageBundlePath:(NSError **)error;
+ (NSString *)getCurrentPackageHash:(NSError **)error;

+ (NSDictionary *)getPackage:(NSString *)packageHash
                       error:(NSError **)error;

+ (NSString *)getPackageFolderPath:(NSString *)packageHash;

+ (BOOL)installPackage:(NSDictionary *)updatePackage
      currentIsPending:(BOOL)currentIsPending
 obsoletePackageHashes:(NSArray<NSString *> **)obsoletePackageHashes
                 error:(NSError **)error;

+ (void)removePackageFoldersNamed:(NSArray<NSString *> *)packageHashes;

+ (CodePushRollbackOutcome)rollbackPackageReturningObsoleteHash:(NSString **)obsoletePackageHash;

+ (void)clearUpdates;
+ (void)downloadAndReplaceCurrentBundle:(NSString *)remoteBundleUrl;

@end

@interface CodePushTelemetryManager : NSObject

+ (NSDictionary *)getBinaryUpdateReport:(NSString *)appVersion;
+ (NSDictionary *)getRetryStatusReport;
+ (NSDictionary *)getRetryRollbackReport;
+ (void)clearRetryStatusReport;
+ (NSDictionary *)getRollbackReport:(NSDictionary *)lastFailedPackage;
+ (NSDictionary *)getUpdateReport:(NSDictionary *)currentPackage;
+ (void)recordStatusReported:(NSDictionary *)statusReport;
+ (void)saveStatusReportForRetry:(NSDictionary *)statusReport;

@end

@interface CodePushUpdateUtils : NSObject

+ (BOOL)copyEntriesInFolder:(NSString *)sourceFolder
                 destFolder:(NSString *)destFolder
                      error:(NSError **)error;

+ (NSString *)findMainBundleInFolder:(NSString *)folderPath
                    expectedFileName:(NSString *)expectedFileName
                               error:(NSError **)error;

+ (NSString *)assetsFolderName;
+ (NSString *)getHashForBinaryContents:(NSURL *)binaryBundleUrl
                                 error:(NSError **)error;

+ (NSString *)manifestFolderPrefix;
+ (NSString *)modifiedDateStringOfFileAtURL:(NSURL *)fileURL;

+ (BOOL)isHashIgnoredFor:(NSString *) relativePath;

+ (BOOL)isValidPackageHash:(id)packageHash;

+ (NSString *)computeFolderHash:(NSString *)folderPath
                          error:(NSError **)error;

+ (NSString *)computeHashForFileAtPath:(NSString *)filePath
                                 error:(NSError **)error;

+ (BOOL)removeHashIgnoredEntriesInFolder:(NSString *)folderPath
                                   error:(NSError **)error;

+ (BOOL)verifyFolderHash:(NSString *)finalUpdateFolder
                   expectedHash:(NSString *)expectedHash
                          error:(NSError **)error;

+ (NSString *)getSignatureFilePath:(NSString *)updateFolderPath;

@end

#ifdef __cplusplus
extern "C" {
#endif
void CPLog(NSString *formatString, ...);
#ifdef __cplusplus
}
#endif

typedef NS_ENUM(NSInteger, CodePushInstallMode) {
    CodePushInstallModeImmediate,
    CodePushInstallModeOnNextRestart,
    CodePushInstallModeOnNextResume,
    CodePushInstallModeOnNextSuspend
};

typedef NS_ENUM(NSInteger, CodePushUpdateState) {
    CodePushUpdateStateRunning,
    CodePushUpdateStatePending,
    CodePushUpdateStateLatest
};
