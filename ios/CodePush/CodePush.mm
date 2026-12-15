#if __has_include(<React/RCTAssert.h>)
#import <React/RCTAssert.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTBundleManager.h>
#import <React/RCTConvert.h>
#import <React/RCTEventDispatcher.h>
#import <React/RCTRootView.h>
#import <React/RCTUtils.h>
#import <React/RCTReloadCommand.h>
#else // back compatibility for RN version < 0.40
#import "RCTAssert.h"
#import "RCTBridgeModule.h"
#import "RCTConvert.h"
#import "RCTEventDispatcher.h"
#import "RCTRootView.h"
#import "RCTUtils.h"
#endif

#import "CodePush.h"

#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#ifdef RCT_NEW_ARCH_ENABLED
// The generated spec header is Objective-C++, so it can only be imported from
// this .mm. Conform to the protocol via a class extension here rather than in
// CodePush.h, which is imported by plain .m files in the pod.
#import <RNAetherCodePushSpec/RNAetherCodePushSpec.h>

@interface CodePush () <NativeCodePushSpec>
@end
#endif

@interface CodePush () <RCTBridgeModule, RCTFrameUpdateObserver>
@end

@implementation CodePush {
    BOOL _hasResumeListener;
    BOOL _isFirstRunAfterUpdate;
    int _minimumBackgroundDuration;
    NSDate *_lastResignedDate;
    CodePushInstallMode _installMode;
    NSTimer *_appSuspendTimer;

    // Used to coordinate the dispatching of download progress events to JS.
    long long _latestExpectedContentLength;
    long long _latestReceivedConentLength;
    BOOL _didUpdateProgress;
    
    BOOL _allowed;
    BOOL _restartInProgress;
    NSMutableArray *_restartQueue;
    NSString *_restartLoadsPendingHash;
    BOOL _updateStateInitialized;
    BOOL _rollbackReloadStarted;
}

RCT_EXPORT_MODULE()

#ifdef RCT_NEW_ARCH_ENABLED
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
    return std::make_shared<facebook::react::NativeCodePushSpecJSI>(params);
}
#endif

#pragma mark - Private constants

// These constants represent emitted events
static NSString *const DownloadProgressEvent = @"CodePushDownloadProgress";

// These constants represent valid deployment statuses
static NSString *const DeploymentFailed = @"DeploymentFailed";
static NSString *const DeploymentSucceeded = @"DeploymentSucceeded";

// These keys represent the names we use to store data in NSUserDefaults
static NSString *const FailedUpdatesKey = @"CODE_PUSH_FAILED_UPDATES";
static NSString *const PendingUpdateKey = @"CODE_PUSH_PENDING_UPDATE";

// These keys are already "namespaced" by the PendingUpdateKey, so
// their values don't need to be obfuscated to prevent collision with app data
static NSString *const PendingUpdateHashKey = @"hash";
static NSString *const PendingUpdateIsLoadingKey = @"isLoading";
static NSString *const PendingUpdateReplacesKey = @"replaces";
static NSString *const PendingUpdateConfirmedBeforeLoadingKey = @"confirmedBeforeLoading";

// These keys are used to inspect/augment the metadata
// that is associated with an update's package.
static NSString *const AppVersionKey = @"appVersion";
static NSString *const BinaryBundleDateKey = @"binaryDate";
static NSString *const PackageHashKey = @"packageHash";
static NSString *const PackageIsPendingKey = @"isPending";

#pragma mark - Static variables

static BOOL isRunningBinaryVersion = NO;
static BOOL needToReportRollback = NO;
static BOOL testConfigurationFlag = NO;
static NSString *loadingMarkedHash = nil;
static BOOL loadingMarkAwaitsModule = NO;
static BOOL moduleCreatedInProcess = NO;
static BOOL resolvingBundleForReload = NO;
static BOOL loadingMarkFromReload = NO;
static NSDictionary *pendingUpdateBeforeLoadingMark = nil;
static BOOL runningBinaryBeforeReloadResolve = NO;
static NSString *loadedPackageHashBeforeReloadResolve = nil;
static NSHashTable *hostsThatReloadTheirLaunchBundle = nil;

// These values are used to save the NS bundle, name, extension and subdirectory
// for the JS bundle in the binary.
static NSBundle *bundleResourceBundle = nil;
static NSString *bundleResourceExtension = @"jsbundle";
static NSString *bundleResourceName = @"main";
static NSString *bundleResourceSubdirectory = nil;

// These keys represent the names we use to store information about the latest rollback
static NSString *const LatestRollbackInfoKey = @"LATEST_ROLLBACK_INFO";
static NSString *const LatestRollbackPackageHashKey = @"packageHash";
static NSString *const LatestRollbackTimeKey = @"time";
static NSString *const LatestRollbackCountKey = @"count";

static NSString *const BinaryHashKey = @"CodePushBinaryHash";
static NSString *const BinaryIdentityKey = @"CodePushBinaryIdentity";
static NSString *const BinaryIdentityFileName = @"CodePushBinaryIdentity";
static const NSUInteger MaximumBinaryIdentityLength = 1024;
static NSString *const RollbackReportKey = @"CodePushRollbackReport";
static NSString *const DeploymentKeyKey = @"deploymentKey";
static NSString *const LabelKey = @"label";
static NSString *const SignatureRejectedRejectionCode = @"CodePushSignatureRejected";
static NSString *const InvalidUpdateRejectionCode = @"CodePushInvalidUpdate";
static const NSUInteger MaximumFailedUpdatesCount = 32;
static const NSUInteger MaximumUpdateRecordFieldLength = 128;

static BOOL binaryIdentityChecked = NO;

+ (void)initialize
{
    [super initialize];
    if (self == [CodePush class]) {
        // Use the mainBundle by default.
        bundleResourceBundle = [NSBundle mainBundle];
    }
}

#pragma mark - Public Obj-C API

+ (NSURL *)binaryBundleURL
{
    return [bundleResourceBundle URLForResource:bundleResourceName
                                  withExtension:bundleResourceExtension
                                   subdirectory:bundleResourceSubdirectory];
}

+ (NSString *)bundleAssetsPath
{
    NSString *resourcePath = [bundleResourceBundle resourcePath];
    if (bundleResourceSubdirectory) {
        resourcePath = [resourcePath stringByAppendingPathComponent:bundleResourceSubdirectory];
    }

    return [resourcePath stringByAppendingPathComponent:[CodePushUpdateUtils assetsFolderName]];
}

+ (NSURL *)bundleURL
{
    return [self bundleURLForResource:bundleResourceName
                        withExtension:bundleResourceExtension
                         subdirectory:bundleResourceSubdirectory
                               bundle:bundleResourceBundle];
}

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
{
    return [self bundleURLForResource:resourceName
                        withExtension:bundleResourceExtension
                         subdirectory:bundleResourceSubdirectory
                               bundle:bundleResourceBundle];
}

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
                  withExtension:(NSString *)resourceExtension
{
    return [self bundleURLForResource:resourceName
                        withExtension:resourceExtension
                         subdirectory:bundleResourceSubdirectory
                               bundle:bundleResourceBundle];
}

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
                  withExtension:(NSString *)resourceExtension
                   subdirectory:(NSString *)resourceSubdirectory
{
    return [self bundleURLForResource:resourceName
                        withExtension:resourceExtension
                         subdirectory:resourceSubdirectory
                               bundle:bundleResourceBundle];
}

+ (NSURL *)bundleURLForResource:(NSString *)resourceName
                  withExtension:(NSString *)resourceExtension
                   subdirectory:(NSString *)resourceSubdirectory
                         bundle:(NSBundle *)resourceBundle
{
    [self ensureBinaryIdentityChecked];

    bundleResourceName = resourceName;
    bundleResourceExtension = resourceExtension;
    bundleResourceSubdirectory = resourceSubdirectory;
    bundleResourceBundle = resourceBundle;

    [self ensureBinaryBundleExists];

    NSString *logMessageFormat = @"Loading JS bundle from %@";
    NSURL *binaryBundleURL = [self binaryBundleURL];

    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        BOOL resolvesBundleToLoad = !moduleCreatedInProcess || resolvingBundleForReload;
        if (resolvesBundleToLoad && ![CodePushPackage updatesDisabledForProcess]) {
            [self rollBackUpdateLeftLoadingByEarlierProcess];
        }

        NSError *error = nil;
        NSString *packageHash = [CodePushPackage updatesDisabledForProcess] ? nil : [CodePushPackage getCurrentPackageHash:&error];
        NSDictionary *currentPackageMetadata = packageHash ? [CodePushPackage getPackage:packageHash error:&error] : nil;
        NSString *packageFile = currentPackageMetadata ? [CodePushPackage bundleFilePathInPackageFolder:[CodePushPackage getPackageFolderPath:packageHash]
                                                                                              metadata:currentPackageMetadata] : nil;

        if (error || !packageFile) {
            CPLog(logMessageFormat, binaryBundleURL);
            isRunningBinaryVersion = YES;
            [CodePushPackage setLoadedPackageHash:nil];
            return binaryBundleURL;
        }

        NSString *binaryAppVersion = [[CodePushConfig current] appVersion];
        NSString *packageDate = [currentPackageMetadata objectForKey:BinaryBundleDateKey];
        NSString *packageAppVersion = [currentPackageMetadata objectForKey:AppVersionKey];

        if ([[CodePushUpdateUtils modifiedDateStringOfFileAtURL:binaryBundleURL] isEqualToString:packageDate] && ([CodePush isUsingTestConfiguration] ||[binaryAppVersion isEqualToString:packageAppVersion])) {
            NSURL *packageUrl = [[NSURL alloc] initFileURLWithPath:packageFile];
            CPLog(logMessageFormat, packageUrl);
            isRunningBinaryVersion = NO;
            [CodePushPackage setLoadedPackageHash:packageHash];
            if (resolvesBundleToLoad) {
                [self markPendingUpdateLoading:packageHash];
            }
            return packageUrl;
        }

        BOOL isRelease = NO;
#ifndef DEBUG
        isRelease = YES;
#endif

        if (isRelease || ![binaryAppVersion isEqualToString:packageAppVersion]) {
            [CodePush clearUpdates];
        }

        CPLog(logMessageFormat, binaryBundleURL);
        isRunningBinaryVersion = YES;
        [CodePushPackage setLoadedPackageHash:nil];
        return binaryBundleURL;
    } @finally {
        [lock unlock];
    }
}

+ (void)ensureBinaryIdentityChecked
{
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        if ([self checkBinaryIdentity]) {
            [CodePushPackage scheduleStagingSweep];
        }
    });
}

+ (BOOL)checkBinaryIdentity
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        NSString *binaryIdentity = [self currentBinaryIdentity];
        BOOL storedBinaryIdentityUnreadable = NO;
        NSString *storedBinaryIdentity = [self storedBinaryIdentityUnreadable:&storedBinaryIdentityUnreadable];
        if (binaryIdentity && [binaryIdentity isEqualToString:storedBinaryIdentity]) {
            binaryIdentityChecked = YES;
            return YES;
        }

        if (storedBinaryIdentityUnreadable || [self isProtectedFileUnreadableAtPath:[self preferencesFilePath]]) {
            CPLog(@"Protected data is unavailable, so the stored update state cannot be checked. Running the binary bundle and refusing updates until the next launch.");
            [CodePushPackage disableUpdatesForProcess];
            return NO;
        }

#ifdef DEBUG
        if (binaryIdentity && storedBinaryIdentity && [self binaryIdentity:binaryIdentity hasSameAppVersionAs:storedBinaryIdentity]) {
            [self storeBinaryIdentity:binaryIdentity];
            binaryIdentityChecked = YES;
            return YES;
        }
#endif

        CPLog(@"A new app binary was installed. Clearing every stored update.");
        if (![self wipeStoredUpdateState]) {
            CPLog(@"The stored updates could not be cleared. Running the binary bundle and refusing updates until the next launch.");
            [CodePushPackage disableUpdatesForProcess];
            return YES;
        }

        if (binaryIdentity) {
            [self storeBinaryIdentity:binaryIdentity];
        } else {
            CPLog(@"The app binary identity could not be read, so it was not recorded.");
        }
        binaryIdentityChecked = YES;
        return YES;
    } @finally {
        [lock unlock];
    }
}

+ (NSString *)currentBinaryIdentity
{
    NSBundle *mainBundle = [NSBundle mainBundle];
    NSString *bundlePath = [mainBundle bundlePath];
    NSString *containerName = [[bundlePath stringByDeletingLastPathComponent] lastPathComponent];
    id fileNumber = [[[NSFileManager defaultManager] attributesOfItemAtPath:bundlePath error:nil] objectForKey:NSFileSystemFileNumber];
    if (containerName.length == 0 || ![fileNumber isKindOfClass:[NSNumber class]]) {
        return nil;
    }

    NSDictionary *infoDictionary = [mainBundle infoDictionary];
    id shortVersion = infoDictionary[@"CFBundleShortVersionString"];
    id bundleVersion = infoDictionary[(NSString *)kCFBundleVersionKey];
    return [NSString stringWithFormat:@"%@|%llu|%@|%@",
            containerName,
            [fileNumber unsignedLongLongValue],
            [shortVersion isKindOfClass:[NSString class]] ? shortVersion : @"",
            [bundleVersion isKindOfClass:[NSString class]] ? bundleVersion : @""];
}

+ (BOOL)binaryIdentity:(NSString *)binaryIdentity hasSameAppVersionAs:(NSString *)otherBinaryIdentity
{
    NSArray<NSString *> *components = [binaryIdentity componentsSeparatedByString:@"|"];
    NSArray<NSString *> *otherComponents = [otherBinaryIdentity componentsSeparatedByString:@"|"];
    return components.count == 4
        && otherComponents.count == 4
        && [components[2] isEqualToString:otherComponents[2]]
        && [components[3] isEqualToString:otherComponents[3]];
}

+ (NSString *)binaryIdentityFilePath
{
    return [[self getApplicationSupportDirectory] stringByAppendingPathComponent:BinaryIdentityFileName];
}

+ (NSString *)preferencesFilePath
{
    NSString *bundleIdentifier = [[NSBundle mainBundle] bundleIdentifier];
    NSString *libraryDirectory = [NSSearchPathForDirectoriesInDomains(NSLibraryDirectory, NSUserDomainMask, YES) firstObject];
    if (bundleIdentifier.length == 0 || libraryDirectory.length == 0) {
        return nil;
    }
    return [[[libraryDirectory stringByAppendingPathComponent:@"Preferences"] stringByAppendingPathComponent:bundleIdentifier] stringByAppendingPathExtension:@"plist"];
}

+ (BOOL)isProtectedDataErrorNumber:(int)errorNumber
{
    return errorNumber == EPERM || errorNumber == EACCES;
}

+ (BOOL)isProtectedFileUnreadableAtPath:(NSString *)filePath
{
    if (!filePath) {
        return NO;
    }

    int fileDescriptor = open(filePath.fileSystemRepresentation, O_RDONLY | O_NONBLOCK);
    if (fileDescriptor < 0) {
        return [self isProtectedDataErrorNumber:errno];
    }
    close(fileDescriptor);
    return NO;
}

+ (NSString *)storedBinaryIdentityUnreadable:(BOOL *)unreadable
{
    *unreadable = NO;
    int fileDescriptor = open([self binaryIdentityFilePath].fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (fileDescriptor < 0) {
        *unreadable = [self isProtectedDataErrorNumber:errno];
        return nil;
    }

    NSString *storedBinaryIdentity = nil;
    struct stat fileStatus;
    if (fstat(fileDescriptor, &fileStatus) == 0
        && S_ISREG(fileStatus.st_mode)
        && fileStatus.st_size > 0
        && (unsigned long long)fileStatus.st_size <= MaximumBinaryIdentityLength) {
        NSMutableData *buffer = [NSMutableData dataWithLength:MaximumBinaryIdentityLength + 1];
        NSUInteger totalLength = 0;
        BOOL readFailed = NO;
        while (totalLength <= MaximumBinaryIdentityLength) {
            ssize_t readLength = read(fileDescriptor, (uint8_t *)buffer.mutableBytes + totalLength, MaximumBinaryIdentityLength + 1 - totalLength);
            if (readLength < 0) {
                if (errno == EINTR) {
                    continue;
                }
                *unreadable = [self isProtectedDataErrorNumber:errno];
                readFailed = YES;
                break;
            }
            if (readLength == 0) {
                break;
            }
            totalLength += (NSUInteger)readLength;
        }

        if (!readFailed && totalLength > 0 && totalLength <= MaximumBinaryIdentityLength) {
            buffer.length = totalLength;
            storedBinaryIdentity = [[NSString alloc] initWithData:buffer encoding:NSUTF8StringEncoding];
        }
    }

    close(fileDescriptor);
    return storedBinaryIdentity;
}

+ (void)storeBinaryIdentity:(NSString *)binaryIdentity
{
    NSData *binaryIdentityData = [binaryIdentity dataUsingEncoding:NSUTF8StringEncoding];
    if (binaryIdentityData.length == 0 || binaryIdentityData.length > MaximumBinaryIdentityLength) {
        CPLog(@"The app binary identity is too long to record.");
        return;
    }

    NSError *error = nil;
    NSString *directoryPath = [self getApplicationSupportDirectory];
    if (![[NSFileManager defaultManager] createDirectoryAtPath:directoryPath withIntermediateDirectories:YES attributes:nil error:&error]) {
        CPLog(@"The app binary identity could not be recorded: %@", error);
        return;
    }

    NSString *identityFilePath = [self binaryIdentityFilePath];
    NSString *temporaryFilePath = [directoryPath stringByAppendingPathComponent:[NSString stringWithFormat:@".%@-%@", BinaryIdentityFileName, [[NSUUID UUID] UUIDString]]];
    BOOL written = [CodePushPackage writeData:binaryIdentityData toNewFileAtPath:temporaryFilePath error:&error];
    if (written && rename(temporaryFilePath.fileSystemRepresentation, identityFilePath.fileSystemRepresentation) != 0) {
        CPLog(@"The app binary identity could not be recorded: %s", strerror(errno));
        written = NO;
    } else if (!written) {
        CPLog(@"The app binary identity could not be recorded: %@", error);
    }

    if (!written) {
        unlink(temporaryFilePath.fileSystemRepresentation);
    }
}

+ (BOOL)wipeStoredUpdateState
{
    BOOL removedCodePushFolder = [CodePushPackage removeCodePushRoot];
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    for (NSString *key in @[PendingUpdateKey, FailedUpdatesKey, RollbackReportKey, LatestRollbackInfoKey, BinaryHashKey, BinaryIdentityKey]) {
        [preferences removeObjectForKey:key];
    }
    [preferences synchronize];
    return removedCodePushFolder;
}

+ (NSString *)getApplicationSupportDirectory
{
    NSString *applicationSupportDirectory = [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES) objectAtIndex:0];
    return applicationSupportDirectory;
}

+ (void)overrideAppVersion:(NSString *)appVersion
{
    [CodePushConfig current].appVersion = appVersion;
}

+ (void)setDeploymentKey:(NSString *)deploymentKey
{
    [CodePushConfig current].deploymentKey = deploymentKey;
}

+ (void)clearUpdates
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        [CodePushPackage clearUpdates];
        [self removePendingUpdate];
        [self removeFailedUpdates];

        NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
        [preferences removeObjectForKey:RollbackReportKey];
        [preferences removeObjectForKey:BinaryIdentityKey];
        [preferences synchronize];

        NSString *binaryIdentity = binaryIdentityChecked ? [self currentBinaryIdentity] : nil;
        if (binaryIdentity) {
            [self storeBinaryIdentity:binaryIdentity];
        }
    } @finally {
        [lock unlock];
    }
}

#pragma mark - Test-only methods

/*
 * This returns a boolean value indicating whether CodePush has
 * been set to run under a test configuration.
 */
+ (BOOL)isUsingTestConfiguration
{
    return testConfigurationFlag;
}

/*
 * This is used to enable an environment in which tests can be run.
 * Specifically, it flips a boolean flag that causes bundles to be
 * saved to a test folder and enables the ability to modify
 * installed bundles on the fly from JavaScript.
 */
+ (void)setUsingTestConfiguration:(BOOL)shouldUseTestConfiguration
{
    testConfigurationFlag = shouldUseTestConfiguration;
}

#pragma mark - Private API methods

@synthesize bundleManager = _bundleManager;
@synthesize methodQueue = _methodQueue;
@synthesize pauseCallback = _pauseCallback;
@synthesize paused = _paused;

- (void)setPaused:(BOOL)paused
{
    if (_paused != paused) {
        _paused = paused;
        if (_pauseCallback) {
            _pauseCallback();
        }
    }
}

/*
 * This method is used to clear updates that are installed
 * under a different app version and hence don't apply anymore,
 * during a debug run configuration and when the bridge is
 * running the JS bundle from the dev server.
 */
- (void)clearDebugUpdates
{
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([super.bridge.bundleURL.scheme hasPrefix:@"http"]) {
            NSError *error;
            NSString *binaryAppVersion = [[CodePushConfig current] appVersion];
            NSDictionary *currentPackageMetadata = [CodePushPackage getCurrentPackage:&error];
            if (currentPackageMetadata) {
                NSString *packageAppVersion = [currentPackageMetadata objectForKey:AppVersionKey];
                if (![binaryAppVersion isEqualToString:packageAppVersion]) {
                    [CodePush clearUpdates];
                }
            }
        }
    });
}

/*
 * This method is used by the React Native bridge to allow
 * our plugin to expose constants to the JS-side. In our case
 * we're simply exporting enum values so that the JS and Native
 * sides of the plugin can be in sync.
 */
- (NSDictionary *)constantsToExport
{
    // Export the values of the CodePushInstallMode and CodePushUpdateState
    // enums so that the script-side can easily stay in sync
    return @{
             @"codePushInstallModeOnNextRestart":@(CodePushInstallModeOnNextRestart),
             @"codePushInstallModeImmediate": @(CodePushInstallModeImmediate),
             @"codePushInstallModeOnNextResume": @(CodePushInstallModeOnNextResume),
             @"codePushInstallModeOnNextSuspend": @(CodePushInstallModeOnNextSuspend),

             @"codePushUpdateStateRunning": @(CodePushUpdateStateRunning),
             @"codePushUpdateStatePending": @(CodePushUpdateStatePending),
             @"codePushUpdateStateLatest": @(CodePushUpdateStateLatest)
            };
};

// The New Architecture spec calls getConstants; the bridge path uses
// constantsToExport. Both return the same enum map.
- (NSDictionary *)getConstants
{
    return [self constantsToExport];
}

+ (BOOL)requiresMainQueueSetup
{
    return YES;
}

- (void)dealloc
{
    // Ensure the global resume handler is cleared, so that
    // this object isn't kept alive unnecessarily
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)dispatchDownloadProgressEvent {
  // Notify the script-side about the progress
  [self sendEventWithName:DownloadProgressEvent
                     body:@{
                       @"totalBytes" : [NSNumber
                           numberWithLongLong:_latestExpectedContentLength],
                       @"receivedBytes" : [NSNumber
                           numberWithLongLong:_latestReceivedConentLength]
                     }];
}

/*
 * This method ensures that the app was packaged with a JS bundle
 * file, and if not, it throws the appropriate exception.
 */
+ (void)ensureBinaryBundleExists
{
    if (![self binaryBundleURL]) {
        NSString *errorMessage;

    #ifdef DEBUG
        #if TARGET_IPHONE_SIMULATOR
            errorMessage = @"React Native doesn't generate your app's JS bundle by default when deploying to the simulator. "
            "If you'd like to test CodePush using the simulator, you can do one of the following depending on your "
            "React Native version and/or preferred workflow:\n\n"

            "1. Update your AppDelegate.m file to load the JS bundle from the packager instead of from CodePush. "
            "You can still test your CodePush update experience using this workflow (Debug builds only).\n\n"

            "2. Force the JS bundle to be generated in simulator builds by adding 'export FORCE_BUNDLING=true' to the script under "
            "\"Build Phases\" > \"Bundle React Native code and images\" (React Native >=0.48 only).\n\n"

            "3. Force the JS bundle to be generated in simulator builds by removing the if block that echoes "
            "\"Skipping bundling for Simulator platform\" in the \"node_modules/react-native/packager/react-native-xcode.sh\" file (React Native <=0.47 only)\n\n"

            "4. Deploy a Release build to the simulator, which unlike Debug builds, will generate the JS bundle (React Native >=0.22.0 only).";
        #else
            errorMessage = [NSString stringWithFormat:@"The specified JS bundle file wasn't found within the app's binary. Is \"%@\" the correct file name?", [bundleResourceName stringByAppendingPathExtension:bundleResourceExtension]];
        #endif
    #else
        errorMessage = @"Something went wrong. Please verify if generated JS bundle is correct. ";
    #endif

        RCTFatal([CodePushErrorUtils errorWithMessage:errorMessage]);
    }
}

- (instancetype)init
{
    [CodePush ensureBinaryIdentityChecked];

    _allowed = YES;
    _restartInProgress = NO;
    _restartQueue = [NSMutableArray arrayWithCapacity:1];
    
    self = [super init];
    if (self) {
        NSRecursiveLock *lock = [CodePushPackage updateLock];
        [lock lock];
        moduleCreatedInProcess = YES;
        [lock unlock];
        self.paused = YES;
    }

    return self;
}

- (void)initialize
{
    if (_updateStateInitialized) {
        return;
    }
    _updateStateInitialized = YES;
    [self initializeUpdateAfterRestart];
}

- (void)initializeUpdateAfterRestart
{
#ifdef DEBUG
    [self clearDebugUpdates];
#endif
    if ([CodePushPackage updatesDisabledForProcess]) {
        return;
    }

    RCTBundleManager *bundleManager = self.bundleManager;
    NSURL *loadedBundleURL = bundleManager.bundleURL;
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        NSDictionary *pendingUpdate = [CodePush pendingUpdateForCurrentPackage];
        if (!pendingUpdate) {
            return;
        }

        NSString *pendingPackageHash = pendingUpdate[PendingUpdateHashKey];
        BOOL loadsAnotherBundle = [CodePush bundleURL:loadedBundleURL loadsAnotherBundleThanPackage:pendingPackageHash];
        if (!loadsAnotherBundle) {
            [CodePush forgetHostReloadingItsLaunchBundle:bundleManager];
        }

        if (![pendingUpdate[PendingUpdateIsLoadingKey] boolValue]) {
            if (loadsAnotherBundle) {
                CPLog(@"Keeping the pending update unloaded, because this JavaScript context runs another bundle.");
                return;
            }
            _isFirstRunAfterUpdate = YES;
            [CodePush savePendingUpdate:pendingPackageHash
                              isLoading:YES];
            loadingMarkedHash = pendingPackageHash;
            loadingMarkAwaitsModule = NO;
            loadingMarkFromReload = NO;
            pendingUpdateBeforeLoadingMark = nil;
        } else if (loadingMarkAwaitsModule && [pendingPackageHash isEqualToString:loadingMarkedHash]) {
            if (loadsAnotherBundle && loadingMarkFromReload) {
                CPLog(@"Putting the pending update back to unloaded, because the React host reloaded its launch bundle instead.");
                [CodePush undoReloadLoadingMarkTheHostDidNotLoad];
                [CodePush rememberHostReloadingItsLaunchBundle:bundleManager];
                return;
            }
            _isFirstRunAfterUpdate = YES;
            loadingMarkAwaitsModule = NO;
            loadingMarkFromReload = NO;
            pendingUpdateBeforeLoadingMark = nil;
        } else {
            _isFirstRunAfterUpdate = YES;
            CPLog(@"Update did not finish loading the last time, rolling back to a previous version.");
            needToReportRollback = [self rollbackPackage];
        }
    } @finally {
        [lock unlock];
    }
}

+ (void)rememberHostReloadingItsLaunchBundle:(RCTBundleManager *)bundleManager
{
    if (!bundleManager) {
        return;
    }
    if (!hostsThatReloadTheirLaunchBundle) {
        hostsThatReloadTheirLaunchBundle = [NSHashTable weakObjectsHashTable];
    }
    [hostsThatReloadTheirLaunchBundle addObject:bundleManager];
}

+ (void)forgetHostReloadingItsLaunchBundle:(RCTBundleManager *)bundleManager
{
    if (bundleManager) {
        [hostsThatReloadTheirLaunchBundle removeObject:bundleManager];
    }
}

+ (BOOL)hostReloadsItsLaunchBundle:(RCTBundleManager *)bundleManager
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    BOOL reloadsLaunchBundle = bundleManager && [hostsThatReloadTheirLaunchBundle containsObject:bundleManager];
    [lock unlock];
    return reloadsLaunchBundle;
}

+ (NSDictionary *)storedPendingUpdate
{
    id pendingUpdate = [[NSUserDefaults standardUserDefaults] objectForKey:PendingUpdateKey];
    if (![pendingUpdate isKindOfClass:[NSDictionary class]]
        || ![CodePushUpdateUtils isValidPackageHash:pendingUpdate[PendingUpdateHashKey]]
        || ![pendingUpdate[PendingUpdateIsLoadingKey] isKindOfClass:[NSNumber class]]) {
        return nil;
    }
    return pendingUpdate;
}

+ (NSDictionary *)pendingUpdateForCurrentPackage
{
    NSDictionary *pendingUpdate = [self storedPendingUpdate];
    if (!pendingUpdate) {
        if ([[NSUserDefaults standardUserDefaults] objectForKey:PendingUpdateKey]) {
            [self removePendingUpdate];
        }
        return nil;
    }

    NSString *currentPackageHash = [CodePushPackage getCurrentPackageHash:nil];
    NSString *pendingPackageHash = pendingUpdate[PendingUpdateHashKey];
    if ([pendingPackageHash isEqualToString:currentPackageHash]) {
        return pendingUpdate;
    }

    id replacedPackageHash = pendingUpdate[PendingUpdateReplacesKey];
    if ([pendingUpdate[PendingUpdateIsLoadingKey] boolValue]
        || ![CodePushUpdateUtils isValidPackageHash:replacedPackageHash]
        || ![replacedPackageHash isEqualToString:currentPackageHash]) {
        CPLog(@"Discarding a pending update that is not the current package.");
        [self removePendingUpdate];
        return nil;
    }

    CPLog(@"Restoring the pending update that an interrupted install replaced.");
    [self savePendingUpdate:replacedPackageHash
                  isLoading:NO];
    return @{PendingUpdateHashKey: replacedPackageHash, PendingUpdateIsLoadingKey: @NO};
}

+ (void)rollBackUpdateLeftLoadingByEarlierProcess
{
    NSDictionary *pendingUpdate = [self pendingUpdateForCurrentPackage];
    if (![pendingUpdate[PendingUpdateIsLoadingKey] boolValue]
        || [pendingUpdate[PendingUpdateHashKey] isEqualToString:loadingMarkedHash]) {
        return;
    }

    CPLog(@"Update did not finish loading the last time, rolling back to a previous version.");
    BOOL recorded = NO;
    [self rollBackCurrentPackageRecordingFailure:&recorded];
    needToReportRollback = recorded;
}

+ (void)markPendingUpdateLoading:(NSString *)packageHash
{
    NSDictionary *pendingUpdate = [self storedPendingUpdate];
    if (![pendingUpdate[PendingUpdateHashKey] isEqualToString:packageHash]
        || [pendingUpdate[PendingUpdateIsLoadingKey] boolValue]) {
        return;
    }

    pendingUpdateBeforeLoadingMark = [pendingUpdate copy];
    loadingMarkFromReload = resolvingBundleForReload;
    [self savePendingUpdate:packageHash
                  isLoading:YES];
    loadingMarkedHash = packageHash;
    loadingMarkAwaitsModule = YES;
}

+ (void)undoReloadLoadingMarkTheHostDidNotLoad
{
    [self restorePendingUpdate:pendingUpdateBeforeLoadingMark];
    isRunningBinaryVersion = runningBinaryBeforeReloadResolve;
    [CodePushPackage setLoadedPackageHash:loadedPackageHashBeforeReloadResolve];
    loadingMarkedHash = nil;
    loadingMarkAwaitsModule = NO;
    loadingMarkFromReload = NO;
    pendingUpdateBeforeLoadingMark = nil;
}

+ (BOOL)bundleURL:(NSURL *)bundleURL loadsAnotherBundleThanPackage:(NSString *)packageHash
{
    if (![bundleURL isFileURL]) {
        return NO;
    }

    NSDictionary *packageMetadata = [CodePushPackage getPackage:packageHash error:nil];
    NSString *packageBundlePath = packageMetadata ? [CodePushPackage bundleFilePathInPackageFolder:[CodePushPackage getPackageFolderPath:packageHash]
                                                                                           metadata:packageMetadata] : nil;
    if (!packageBundlePath) {
        return NO;
    }

    id loadedFile = [self fileIdentifierAtURL:bundleURL];
    id packageFile = [self fileIdentifierAtURL:[NSURL fileURLWithPath:packageBundlePath]];
    if (!loadedFile || !packageFile || [loadedFile isEqual:packageFile]) {
        return NO;
    }

    CPLog(@"This JavaScript context runs another bundle than the pending update: %@ instead of %@.", bundleURL.path, packageBundlePath);
    return YES;
}

+ (id)fileIdentifierAtURL:(NSURL *)fileURL
{
    NSURL *uncachedURL = [NSURL fileURLWithPath:fileURL.path];
    id fileIdentifier = nil;
    if (![uncachedURL getResourceValue:&fileIdentifier forKey:NSURLFileResourceIdentifierKey error:nil]) {
        return nil;
    }
    return fileIdentifier;
}

+ (NSDictionary *)updateRecordForPackage:(NSDictionary *)package
{
    if (![package isKindOfClass:[NSDictionary class]] || ![CodePushUpdateUtils isValidPackageHash:package[PackageHashKey]]) {
        return nil;
    }

    NSMutableDictionary *record = [NSMutableDictionary dictionaryWithObject:package[PackageHashKey] forKey:PackageHashKey];
    for (NSString *key in @[LabelKey, AppVersionKey, DeploymentKeyKey]) {
        id value = package[key];
        if ([value isKindOfClass:[NSString class]]) {
            record[key] = [self boundedRecordField:value];
        }
    }
    return record;
}

+ (NSString *)boundedRecordField:(NSString *)value
{
    NSUInteger length = MIN([value length], MaximumUpdateRecordFieldLength);
    if (length > 0 && length < [value length] && CFStringIsSurrogateHighCharacter([value characterAtIndex:length - 1])) {
        length--;
    }
    return [value substringToIndex:length];
}

+ (void)saveRollbackReport:(NSDictionary *)rolledBackPackage
{
    NSDictionary *record = [self updateRecordForPackage:rolledBackPackage];
    if (!record) {
        return;
    }

    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    [preferences setObject:record forKey:RollbackReportKey];
    [preferences synchronize];
}

+ (NSDictionary *)consumeRollbackReport
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    id rollbackReport = [preferences objectForKey:RollbackReportKey];
    if (rollbackReport) {
        [preferences removeObjectForKey:RollbackReportKey];
        [preferences synchronize];
    }
    [lock unlock];
    return [rollbackReport isKindOfClass:[NSDictionary class]] ? rollbackReport : nil;
}

+ (NSDictionary *)getLatestRollbackInfo
{
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    id latestRollbackInfo = [preferences objectForKey:LatestRollbackInfoKey];
    return [latestRollbackInfo isKindOfClass:[NSDictionary class]] ? latestRollbackInfo : nil;
}

+ (void)setLatestRollbackInfo:(NSString*)packageHash
{
    if (packageHash == nil) {
        return;
    }

    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    NSDictionary *storedRollbackInfo = [self getLatestRollbackInfo];
    NSMutableDictionary *latestRollbackInfo = storedRollbackInfo ? [storedRollbackInfo mutableCopy] : [[NSMutableDictionary alloc] init];

    int initialRollbackCount = [self getRollbackCountForPackage: packageHash fromLatestRollbackInfo: latestRollbackInfo];
    NSNumber *count = [NSNumber numberWithInt: initialRollbackCount + 1];
    NSNumber *currentTimeMillis = [NSNumber numberWithDouble: [[NSDate date] timeIntervalSince1970] * 1000];

    [latestRollbackInfo setValue:count forKey:LatestRollbackCountKey];
    [latestRollbackInfo setValue:currentTimeMillis forKey:LatestRollbackTimeKey];
    [latestRollbackInfo setValue:packageHash forKey:LatestRollbackPackageHashKey];

    [preferences setObject:latestRollbackInfo forKey:LatestRollbackInfoKey];
    [preferences synchronize];
}

+ (int)getRollbackCountForPackage:(NSString*) packageHash fromLatestRollbackInfo:(NSMutableDictionary*) latestRollbackInfo
{
    id oldPackageHash = [latestRollbackInfo objectForKey:LatestRollbackPackageHashKey];
    id oldCount = [latestRollbackInfo objectForKey:LatestRollbackCountKey];
    if ([oldPackageHash isKindOfClass:[NSString class]] && [packageHash isEqualToString:oldPackageHash] && [oldCount isKindOfClass:[NSNumber class]]) {
        return [oldCount intValue];
    } else {
        return 0;
    }
}

+ (NSArray *)storedFailedUpdates
{
    id failedUpdates = [[NSUserDefaults standardUserDefaults] objectForKey:FailedUpdatesKey];
    return [failedUpdates isKindOfClass:[NSArray class]] ? failedUpdates : @[];
}

+ (BOOL)isFailedHash:(NSString*)packageHash
{
    if (![CodePushUpdateUtils isValidPackageHash:packageHash]) {
        return NO;
    }

    for (id failedPackage in [self storedFailedUpdates]) {
        if ([failedPackage isKindOfClass:[NSDictionary class]]) {
            id failedPackageHash = [failedPackage objectForKey:PackageHashKey];
            if ([CodePushUpdateUtils isValidPackageHash:failedPackageHash] && [packageHash isEqualToString:failedPackageHash]) {
                return YES;
            }
        }
    }

    return NO;
}

+ (BOOL)isPendingUpdate:(NSString*)packageHash
{
    if ([CodePushPackage updatesDisabledForProcess]) {
        return NO;
    }

    NSDictionary *pendingUpdate = [self storedPendingUpdate];
    return pendingUpdate &&
           [pendingUpdate[PendingUpdateIsLoadingKey] boolValue] == NO &&
           (!packageHash || [pendingUpdate[PendingUpdateHashKey] isEqualToString:packageHash]);
}

+ (BOOL)isPendingUpdateShownToJavaScript:(NSString *)packageHash
{
    return [self isPendingUpdate:packageHash]
        && ![[self storedPendingUpdate][PendingUpdateConfirmedBeforeLoadingKey] boolValue];
}

+ (NSString *)unloadedPendingHash
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        return [self isPendingUpdate:nil] ? [self storedPendingUpdate][PendingUpdateHashKey] : nil;
    } @finally {
        [lock unlock];
    }
}

- (void)loadBundle
{
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([CodePush isUsingTestConfiguration] || ![super.bridge.bundleURL.scheme hasPrefix:@"http"]) {
            [super.bridge setValue:[CodePush bundleURLForReload] forKey:@"bundleURL"];
        }

        RCTTriggerReloadCommandListeners(@"react-native-code-push: Restart");
    });
}

+ (NSURL *)bundleURLForReload
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    resolvingBundleForReload = YES;
    runningBinaryBeforeReloadResolve = isRunningBinaryVersion;
    loadedPackageHashBeforeReloadResolve = [CodePushPackage loadedPackageHash];
    @try {
        return [self bundleURL];
    } @finally {
        resolvingBundleForReload = NO;
        [lock unlock];
    }
}

- (BOOL)rollbackPackage
{
    BOOL recorded = NO;
    CodePushRollbackOutcome outcome = [CodePush rollBackCurrentPackageRecordingFailure:&recorded];
    if (outcome == CodePushRollbackOutcomeStatusWriteFailed || outcome == CodePushRollbackOutcomeCollapsed) {
        _isFirstRunAfterUpdate = NO;
    }
    if (outcome != CodePushRollbackOutcomeCollapsed) {
        _rollbackReloadStarted = YES;
        [self loadBundle];
    }
    return recorded;
}

+ (CodePushRollbackOutcome)rollBackCurrentPackageRecordingFailure:(BOOL *)recorded
{
    *recorded = NO;
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        NSError *error;
        NSDictionary *failedPackage = [CodePushPackage getCurrentPackage:&error];
        NSString *obsoletePackageHash = nil;
        CodePushRollbackOutcome outcome = [CodePushPackage rollbackPackageReturningObsoleteHash:&obsoletePackageHash];
        if (outcome == CodePushRollbackOutcomeStatusWriteFailed) {
            CPLog(@"The rollback could not be written. Running the binary bundle and refusing updates until the next launch.");
            [CodePushPackage disableUpdatesForProcess];
            return outcome;
        }

        if (outcome == CodePushRollbackOutcomeRolledBack) {
            if (failedPackage) {
                [self saveFailedUpdate:failedPackage];
                [self saveRollbackReport:failedPackage];
                *recorded = YES;
            } else {
                CPLog(@"Error getting current update metadata during rollback: %@", error);
            }
        }

        [self removePendingUpdate];
        if (obsoletePackageHash) {
            [CodePushPackage removePackageFoldersNamed:@[obsoletePackageHash]];
        }
        return outcome;
    } @finally {
        [lock unlock];
    }
}

+ (void)saveFailedUpdate:(NSDictionary *)failedPackage
{
    NSDictionary *failedUpdateRecord = [CodePush updateRecordForPackage:failedPackage];
    if (!failedUpdateRecord) {
        return;
    }

    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        if ([[self class] isFailedHash:failedUpdateRecord[PackageHashKey]]) {
            return;
        }

        NSMutableArray *failedUpdates = [[CodePush storedFailedUpdates] mutableCopy];
        [failedUpdates addObject:failedUpdateRecord];
        while (failedUpdates.count > MaximumFailedUpdatesCount) {
            [failedUpdates removeObjectAtIndex:0];
        }

        NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
        [preferences setObject:failedUpdates forKey:FailedUpdatesKey];
        [preferences synchronize];
    } @finally {
        [lock unlock];
    }
}

+ (void)removeFailedUpdates
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    [preferences removeObjectForKey:FailedUpdatesKey];
    [preferences synchronize];
    [lock unlock];
}

+ (void)removePendingUpdate
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    [preferences removeObjectForKey:PendingUpdateKey];
    [preferences synchronize];
    [lock unlock];
}

+ (void)restorePendingUpdate:(id)pendingUpdate
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    if (pendingUpdate) {
        [preferences setObject:pendingUpdate forKey:PendingUpdateKey];
    } else {
        [preferences removeObjectForKey:PendingUpdateKey];
    }
    [preferences synchronize];
    [lock unlock];
}

+ (void)savePendingUpdate:(NSString *)packageHash
                isLoading:(BOOL)isLoading
{
    [self savePendingUpdate:packageHash isLoading:isLoading replacing:nil];
}

+ (void)savePendingUpdate:(NSString *)packageHash
                isLoading:(BOOL)isLoading
                replacing:(NSString *)replacedPackageHash
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    NSUserDefaults *preferences = [NSUserDefaults standardUserDefaults];
    NSMutableDictionary *pendingUpdate = [NSMutableDictionary dictionary];
    [pendingUpdate setValue:packageHash forKey:PendingUpdateHashKey];
    [pendingUpdate setValue:[NSNumber numberWithBool:isLoading] forKey:PendingUpdateIsLoadingKey];
    [pendingUpdate setValue:replacedPackageHash forKey:PendingUpdateReplacesKey];

    [preferences setObject:pendingUpdate forKey:PendingUpdateKey];
    [preferences synchronize];
    [lock unlock];
}

- (NSArray<NSString *> *)supportedEvents {
    return @[DownloadProgressEvent];
}

// Determine how long the app was in the background
- (int)getDurationInBackground
{
    int duration = 0;
    if (_lastResignedDate) {
        duration = [[NSDate date] timeIntervalSinceDate:_lastResignedDate];
    }

    return duration;
}

#pragma mark - Application lifecycle event handlers

// These three handlers will only be registered when there is
// a resume-based update still pending installation.
- (void)applicationDidBecomeActive
{
    if (_installMode == CodePushInstallModeOnNextSuspend) {
        int durationInBackground = [self getDurationInBackground];
        // We shouldn't use loadBundle in this case, because _appSuspendTimer will call loadBundleOnTick.
        // We should cancel timer for _appSuspendTimer because otherwise, we would call loadBundle two times.
        if (durationInBackground < _minimumBackgroundDuration) {
            [_appSuspendTimer invalidate];
            _appSuspendTimer = nil;
        }
    }
}

- (void)applicationWillEnterForeground
{
    if (_installMode == CodePushInstallModeOnNextResume) {
        int durationInBackground = [self getDurationInBackground];
        if (durationInBackground >= _minimumBackgroundDuration) {
            [self restartAppInternal:NO];
        }
    }
}

- (void)applicationWillResignActive
{
    // Save the current time so that when the app is later
    // resumed, we can detect how long it was in the background.
    _lastResignedDate = [NSDate date];

    if (_installMode == CodePushInstallModeOnNextSuspend && [[self class] isPendingUpdate:nil]) {
        _appSuspendTimer = [NSTimer scheduledTimerWithTimeInterval:_minimumBackgroundDuration
                                                         target:self
                                                       selector:@selector(loadBundleOnTick:)
                                                       userInfo:nil
                                                        repeats:NO];
    }
}

-(void)loadBundleOnTick:(NSTimer *)timer {
    [self restartAppInternal:NO];
}

#pragma mark - JavaScript-exported module methods (Public)

/*
 * This is native-side of the RemotePackage.download method
 */
RCT_EXPORT_METHOD(downloadUpdate:(NSDictionary*)updatePackage
                  notifyProgress:(BOOL)notifyProgress
                        resolve:(RCTPromiseResolveBlock)resolve
                        reject:(RCTPromiseRejectBlock)reject)
{
    NSDictionary *mutableUpdatePackage = [updatePackage mutableCopy];
    NSURL *binaryBundleURL = [CodePush binaryBundleURL];
    if (binaryBundleURL != nil) {
        [mutableUpdatePackage setValue:[CodePushUpdateUtils modifiedDateStringOfFileAtURL:binaryBundleURL]
                                forKey:BinaryBundleDateKey];
    }

    if (notifyProgress) {
        _didUpdateProgress = NO;
        self.paused = NO;
    }

    [CodePushPackage
        downloadPackage:mutableUpdatePackage
        expectedBundleFileName:[bundleResourceName stringByAppendingPathExtension:bundleResourceExtension]
        operationQueue:_methodQueue
        progressCallback:^(long long expectedContentLength, long long receivedContentLength) {
            _latestExpectedContentLength = expectedContentLength;
            _latestReceivedConentLength = receivedContentLength;
            _didUpdateProgress = YES;

            if (expectedContentLength == receivedContentLength) {
                _didUpdateProgress = NO;
                self.paused = YES;
                [self dispatchDownloadProgressEvent];
            }
        }
        doneCallback:^{
            NSError *err;
            NSDictionary *newPackage = [CodePushPackage getPackage:mutableUpdatePackage[PackageHashKey] error:&err];

            if (err) {
                return reject([NSString stringWithFormat: @"%lu", (long)err.code], err.localizedDescription, err);
            }
            resolve(newPackage);
        }
        failCallback:^(NSError *err) {
            NSString *rejectionCode = [self recordDownloadFailure:err forPackage:mutableUpdatePackage];
            _didUpdateProgress = NO;
            self.paused = YES;
            reject(rejectionCode, err.localizedDescription, err);
        }];
}

- (NSString *)recordDownloadFailure:(NSError *)error
                         forPackage:(NSDictionary *)updatePackage
{
    if ([CodePushErrorUtils isSignatureRejectedError:error]) {
        NSRecursiveLock *lock = [CodePushPackage updateLock];
        [lock lock];
        @try {
            if ([[self class] isFailedHash:updatePackage[PackageHashKey]]) {
                return InvalidUpdateRejectionCode;
            }
            [CodePush saveFailedUpdate:updatePackage];
            return SignatureRejectedRejectionCode;
        } @finally {
            [lock unlock];
        }
    }

    if ([CodePushErrorUtils isInvalidUpdateError:error]) {
        if ([CodePushErrorUtils isRecordedInvalidUpdateError:error]) {
            [CodePush saveFailedUpdate:updatePackage];
        }
        return InvalidUpdateRejectionCode;
    }

    return [NSString stringWithFormat: @"%lu", (long)error.code];
}

- (void)restartAppInternal:(BOOL)onlyIfUpdateIsPending
{
    if (_restartInProgress) {
        CPLog(@"Restart request queued until the current restart is completed.");
        [_restartQueue addObject:@(onlyIfUpdateIsPending)];
        return;
    } else if (!_allowed) {
        CPLog(@"Restart request queued until restarts are re-allowed.");
        [_restartQueue addObject:@(onlyIfUpdateIsPending)];
        return;
    }

    _restartInProgress = YES;
    if ([CodePush hostReloadsItsLaunchBundle:self.bundleManager] && [[self class] isPendingUpdate:nil]) {
        CPLog(@"Not reloading: this React host reloads its launch bundle, so the pending update waits for the next cold start.");
    } else if (!onlyIfUpdateIsPending || [[self class] isPendingUpdate:nil]) {
        _restartLoadsPendingHash = [CodePush unloadedPendingHash];
        [self loadBundle];
        CPLog(@"Restarting app.");
        return;
    }

    _restartInProgress = NO;
    if ([_restartQueue count] > 0) {
        BOOL buf = [[_restartQueue firstObject] boolValue];
        [_restartQueue removeObjectAtIndex:0];
        [self restartAppInternal:buf];
    }
}

/*
 * This is the native side of the CodePush.getConfiguration method. It isn't
 * currently exposed via the "react-native-code-push" module, and is used
 * internally only by the CodePush.checkForUpdate method in order to get the
 * app version, as well as the deployment key that was configured in the Info.plist file.
 */
RCT_EXPORT_METHOD(getConfiguration:(RCTPromiseResolveBlock)resolve
                          reject:(RCTPromiseRejectBlock)reject)
{
    NSDictionary *configuration = [[CodePushConfig current] configuration];
    NSError *error;
    if (isRunningBinaryVersion) {
        // isRunningBinaryVersion will not get set to "YES" if running against the packager.
        NSString *binaryHash = [CodePushUpdateUtils getHashForBinaryContents:[CodePush binaryBundleURL] error:&error];
        if (error) {
            CPLog(@"Error obtaining hash for binary contents: %@", error);
            resolve(configuration);
            return;
        }

        if (binaryHash == nil) {
            // The hash was not generated either due to a previous unknown error or the fact that
            // the React Native assets were not bundled in the binary (e.g. during dev/simulator)
            // builds.
            resolve(configuration);
            return;
        }

        NSMutableDictionary *mutableConfiguration = [configuration mutableCopy];
        [mutableConfiguration setObject:binaryHash forKey:PackageHashKey];
        resolve(mutableConfiguration);
        return;
    }

    resolve(configuration);
}

RCT_EXPORT_METHOD(getUpdateMetadata:(double)updateState
                           resolve:(RCTPromiseResolveBlock)resolve
                           reject:(RCTPromiseRejectBlock)reject)
{
    NSError *error;
    NSMutableDictionary *package = [[CodePushPackage getCurrentPackage:&error] mutableCopy];

    if (error) {
        return reject([NSString stringWithFormat: @"%lu", (long)error.code], error.localizedDescription, error);
    } else if (package == nil) {
        return resolve(nil);
    }

    BOOL currentUpdateIsPending = [[self class] isPendingUpdateShownToJavaScript:[package objectForKey:PackageHashKey]];

    if (updateState == CodePushUpdateStatePending && !currentUpdateIsPending) {
        resolve(nil);
    } else if (updateState == CodePushUpdateStateRunning && currentUpdateIsPending) {
        resolve([CodePushPackage getPreviousPackage:&error]);
    } else {
        if (isRunningBinaryVersion) {
            [package setObject:@(YES) forKey:@"_isDebugOnly"];
        }

        [package setObject:@(currentUpdateIsPending) forKey:PackageIsPendingKey];
        resolve(package);
    }
}

/*
 * This method is the native side of the LocalPackage.install method.
 */
RCT_EXPORT_METHOD(installUpdate:(NSDictionary*)updatePackage
                    installMode:(double)installMode
      minimumBackgroundDuration:(double)minimumBackgroundDuration
                       resolve:(RCTPromiseResolveBlock)resolve
                       reject:(RCTPromiseRejectBlock)reject)
{
    NSError *error = nil;
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    BOOL installed = NO;
    @try {
        NSString *packageHash = updatePackage[PackageHashKey];
        if ([CodePushPackage updatesDisabledForProcess]) {
            error = [CodePushErrorUtils transientErrorWithMessage:@"Updates are unavailable in this process because the stored update state could not be checked. They resume on the next launch."];
        } else if (![CodePushUpdateUtils isValidPackageHash:packageHash]) {
            error = [CodePushErrorUtils unrecordedInvalidUpdateErrorWithMessage:@"Update is invalid - the package hash is not 64 lowercase hexadecimal characters."];
        } else {
            BOOL currentIsPending = [[self class] isPendingUpdate:nil];
            NSString *currentPackageHash = [CodePushPackage getCurrentPackageHash:nil];
            NSString *pendingPackageHash = [CodePush storedPendingUpdate][PendingUpdateHashKey];
            BOOL replacesUnloadedPendingUpdate = currentIsPending
                && [pendingPackageHash isEqualToString:currentPackageHash]
                && ![pendingPackageHash isEqualToString:packageHash];
            id previousPendingUpdate = [[NSUserDefaults standardUserDefaults] objectForKey:PendingUpdateKey];
            [CodePush savePendingUpdate:packageHash
                              isLoading:NO
                              replacing:(replacesUnloadedPendingUpdate ? pendingPackageHash : nil)];

            NSArray<NSString *> *obsoletePackageHashes = nil;
            installed = [CodePushPackage installPackage:updatePackage
                                       currentIsPending:currentIsPending
                                  obsoletePackageHashes:&obsoletePackageHashes
                                                  error:&error];
            if (installed) {
                [CodePushPackage removePackageFoldersNamed:obsoletePackageHashes];
            } else {
                [CodePush restorePendingUpdate:previousPendingUpdate];
            }
        }
    } @finally {
        [lock unlock];
    }

    if (!installed) {
        error = error ?: [CodePushErrorUtils transientErrorWithMessage:@"The update could not be installed."];
        reject([NSString stringWithFormat: @"%lu", (long)error.code], error.localizedDescription, error);
    } else {
        _installMode = (CodePushInstallMode)installMode;
        if (_installMode == CodePushInstallModeOnNextResume || _installMode == CodePushInstallModeOnNextSuspend) {
            _minimumBackgroundDuration = (int)minimumBackgroundDuration;

            if (!_hasResumeListener) {
                [[NSNotificationCenter defaultCenter] addObserver:self
                                                         selector:@selector(applicationDidBecomeActive)
                                                             name:UIApplicationDidBecomeActiveNotification
                                                           object:RCTSharedApplication()];
                                                           
                [[NSNotificationCenter defaultCenter] addObserver:self
                                                         selector:@selector(applicationWillEnterForeground)
                                                             name:UIApplicationWillEnterForegroundNotification
                                                           object:RCTSharedApplication()];

                [[NSNotificationCenter defaultCenter] addObserver:self
                                                         selector:@selector(applicationWillResignActive)
                                                             name:UIApplicationWillResignActiveNotification
                                                           object:RCTSharedApplication()];

                _hasResumeListener = YES;
            }
        }

        resolve(nil);
    }
}

/*
 * This method isn't publicly exposed via the "react-native-code-push"
 * module, and is only used internally to populate the RemotePackage.failedInstall property.
 */
RCT_EXPORT_METHOD(isFailedUpdate:(NSString *)packageHash
                         resolve:(RCTPromiseResolveBlock)resolve
                          reject:(RCTPromiseRejectBlock)reject)
{
    BOOL isFailedHash = [[self class] isFailedHash:packageHash];
    resolve(@(isFailedHash));
}

RCT_EXPORT_METHOD(setLatestRollbackInfo:(NSString *)packageHash
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
    [[self class] setLatestRollbackInfo:packageHash];
    resolve(nil);
}


RCT_EXPORT_METHOD(getLatestRollbackInfo:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
    NSDictionary *latestRollbackInfo = [[self class] getLatestRollbackInfo];
    resolve(latestRollbackInfo);
}

/*
 * This method isn't publicly exposed via the "react-native-code-push"
 * module, and is only used internally to populate the LocalPackage.isFirstRun property.
 */
RCT_EXPORT_METHOD(isFirstRun:(NSString *)packageHash
                     resolve:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject)
{
    NSError *error;
    BOOL isFirstRun = _isFirstRunAfterUpdate
                        && nil != packageHash
                        && [packageHash length] > 0
                        && [packageHash isEqualToString:[CodePushPackage getCurrentPackageHash:&error]];

    resolve(@(isFirstRun));
}

RCT_EXPORT_METHOD(notifyApplicationReady:(RCTPromiseResolveBlock)resolve
                                reject:(RCTPromiseRejectBlock)reject)
{
    if (![CodePushPackage updatesDisabledForProcess]) {
        [self settlePendingUpdateOnReady];
    }
    resolve(nil);
}

- (void)settlePendingUpdateOnReady
{
    NSRecursiveLock *lock = [CodePushPackage updateLock];
    [lock lock];
    @try {
        NSDictionary *pendingUpdate = [CodePush storedPendingUpdate];
        if (!pendingUpdate) {
            [CodePush removePendingUpdate];
        } else if ([pendingUpdate[PendingUpdateHashKey] isEqualToString:_restartLoadsPendingHash]) {
            CPLog(@"Leaving the pending update to the restart this JavaScript context started.");
            _isFirstRunAfterUpdate = NO;
        } else if ([pendingUpdate[PendingUpdateIsLoadingKey] boolValue]) {
            [CodePush removePendingUpdate];
        } else {
            CPLog(@"Keeping the pending update, which has not run yet, for the next restart.");
            NSMutableDictionary *keptUpdate = [pendingUpdate mutableCopy];
            keptUpdate[PendingUpdateConfirmedBeforeLoadingKey] = @YES;
            [CodePush restorePendingUpdate:keptUpdate];
            _isFirstRunAfterUpdate = NO;
        }
    } @finally {
        [lock unlock];
    }
}

RCT_EXPORT_METHOD(allow:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject)
{
    CPLog(@"Re-allowing restarts.");
    _allowed = YES;

    if ([_restartQueue count] > 0) {
        CPLog(@"Executing pending restart.");
        BOOL buf = [[_restartQueue firstObject] boolValue];
        [_restartQueue removeObjectAtIndex:0];
        [self restartAppInternal:buf];
    }

    resolve(nil);
}

RCT_EXPORT_METHOD(clearPendingRestart:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject)
{
    [_restartQueue removeAllObjects];
    resolve(nil);
}

RCT_EXPORT_METHOD(disallow:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject)
{
    CPLog(@"Disallowing restarts.");
    _allowed = NO;
    resolve(nil);
}

/*
 * This method is the native side of the CodePush.restartApp() method.
 */
RCT_EXPORT_METHOD(restartApp:(BOOL)onlyIfUpdateIsPending
                     resolve:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject)
{
    [self restartAppInternal:onlyIfUpdateIsPending];
    resolve(nil);
}

/*
 * This method clears CodePush's downloaded updates.
 * It is needed to switch to a different deployment if the current deployment is more recent.
 * Note: we don’t recommend to use this method in scenarios other than that (CodePush will call this method
 * automatically when needed in other cases) as it could lead to unpredictable behavior.
 */
RCT_EXPORT_METHOD(clearUpdates) {
    CPLog(@"Clearing updates.");
    [CodePush clearUpdates];
}

#pragma mark - JavaScript-exported module methods (Private)

/*
 * This method is the native side of the CodePush.downloadAndReplaceCurrentBundle()
 * method, which replaces the current bundle with the one downloaded from
 * removeBundleUrl. It is only to be used during tests and no-ops if the test
 * configuration flag is not set.
 */
RCT_EXPORT_METHOD(downloadAndReplaceCurrentBundle:(NSString *)remoteBundleUrl)
{
    if ([CodePush isUsingTestConfiguration]) {
        [CodePushPackage downloadAndReplaceCurrentBundle:remoteBundleUrl];
    }
}

/*
 * This method is checks if a new status update exists (new version was installed,
 * or an update failed) and return its details (version label, status).
 */
RCT_EXPORT_METHOD(getNewStatusReport:(RCTPromiseResolveBlock)resolve
                            reject:(RCTPromiseRejectBlock)reject)
{
    if (_rollbackReloadStarted) {
        resolve(nil);
        return;
    }

    if (needToReportRollback) {
        needToReportRollback = NO;
        NSDictionary *rolledBackPackage = [CodePush consumeRollbackReport];
        if (rolledBackPackage) {
            resolve([CodePushTelemetryManager getRollbackReport:rolledBackPackage]);
            return;
        }
    } else if (_isFirstRunAfterUpdate) {
        NSError *error;
        NSDictionary *currentPackage = [CodePushPackage getCurrentPackage:&error];
        if (!error && currentPackage) {
            resolve([CodePushTelemetryManager getUpdateReport:currentPackage]);
            return;
        }
    } else {
        NSDictionary *unsentRollbackReport = [CodePush consumeRollbackReportLeftUnsent];
        if (unsentRollbackReport) {
            resolve(unsentRollbackReport);
            return;
        }
        if (isRunningBinaryVersion) {
            NSString *appVersion = [[CodePushConfig current] appVersion];
            resolve([CodePushTelemetryManager getBinaryUpdateReport:appVersion]);
            return;
        }
        NSDictionary *retryStatusReport = [CodePushTelemetryManager getRetryStatusReport];
        if (retryStatusReport) {
            resolve(retryStatusReport);
            return;
        }
    }

    resolve(nil);
}

+ (NSDictionary *)consumeRollbackReportLeftUnsent
{
    if ([CodePushPackage updatesDisabledForProcess]) {
        return nil;
    }
    NSDictionary *rolledBackPackage = [self consumeRollbackReport];
    return rolledBackPackage ? [CodePushTelemetryManager getRollbackReport:rolledBackPackage] : nil;
}

RCT_EXPORT_METHOD(recordStatusReported:(NSDictionary *)statusReport)
{
    [CodePushTelemetryManager recordStatusReported:statusReport];
}

RCT_EXPORT_METHOD(saveStatusReportForRetry:(NSDictionary *)statusReport)
{
    [CodePushTelemetryManager saveStatusReportForRetry:statusReport];
}

#pragma mark - RCTFrameUpdateObserver Methods

- (void)didUpdateFrame:(RCTFrameUpdate *)update
{
    if (!_didUpdateProgress) {
        return;
    }

    [self dispatchDownloadProgressEvent];
    _didUpdateProgress = NO;
}

@end
