#import <React/RCTBridgeModule.h>
#import <React/RCTBundleManager.h>
#import <React/RCTReloadCommand.h>

static NSInteger TestReloadCount = 0;
static BOOL TestFixedBundleURLEnabled = NO;
static NSInteger TestFixedBundleURLHandOutCount = 0;

@interface TestReload : NSObject <RCTBridgeModule>
@end

@implementation TestReload

@synthesize bundleManager = _bundleManager;

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
    return NO;
}

+ (NSNumber *)claimFixedBundleURLHandOut
{
    @synchronized (self) {
        if (!TestFixedBundleURLEnabled) {
            return @NO;
        }
        TestFixedBundleURLHandOutCount += 1;
        return @YES;
    }
}

- (void)initialize
{
    NSLog(@"TestReload: this JavaScript instance loads bundle %@", self.bundleManager.bundleURL.path);
}

RCT_EXPORT_METHOD(getReloadCount:(RCTPromiseResolveBlock)resolve
                          reject:(RCTPromiseRejectBlock)reject)
{
    resolve(@(TestReloadCount));
}

RCT_EXPORT_METHOD(reload)
{
    TestReloadCount += 1;
    dispatch_async(dispatch_get_main_queue(), ^{
        RCTTriggerReloadCommandListeners(@"TestReload");
    });
}

RCT_EXPORT_METHOD(useFixedBundleURL)
{
    @synchronized ([TestReload class]) {
        TestFixedBundleURLEnabled = YES;
    }
}

RCT_EXPORT_METHOD(getFixedBundleURLHandOutCount:(RCTPromiseResolveBlock)resolve
                                         reject:(RCTPromiseRejectBlock)reject)
{
    @synchronized ([TestReload class]) {
        resolve(@(TestFixedBundleURLHandOutCount));
    }
}

@end
