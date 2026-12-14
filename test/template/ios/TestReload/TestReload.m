#import <React/RCTBridgeModule.h>
#import <React/RCTReloadCommand.h>

static NSInteger TestReloadCount = 0;

@interface TestReload : NSObject <RCTBridgeModule>
@end

@implementation TestReload

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
    return NO;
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

@end
