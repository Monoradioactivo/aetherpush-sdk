#import "CodePush.h"

void CPLog(NSString *formatString, ...)
{
    va_list arguments;
    va_start(arguments, formatString);
    NSString *message = [[NSString alloc] initWithFormat:formatString arguments:arguments];
    va_end(arguments);
    fprintf(stderr, "[CodePush] %s\n", message.UTF8String);
}

@implementation CodePushErrorUtils

+ (NSError *)signatureRejectedErrorWithMessage:(NSString *)errorMessage
{
    return [NSError errorWithDomain:@"signature-rejected" code:1 userInfo:@{NSLocalizedDescriptionKey: errorMessage}];
}

+ (NSError *)transientErrorWithMessage:(NSString *)errorMessage
{
    return [NSError errorWithDomain:@"transient" code:2 userInfo:@{NSLocalizedDescriptionKey: errorMessage}];
}

@end

@implementation CodePushUpdateUtils

+ (NSString *)getSignatureFilePath:(NSString *)updateFolderPath
{
    return [NSString stringWithFormat:@"%@/%@/%@", updateFolderPath, @"CodePush", @".codepushrelease"];
}

@end

int main(int argumentCount, const char *arguments[])
{
    @autoreleasepool {
        if (argumentCount != 2) {
            fprintf(stderr, "usage: release-verifier-host <cases.json>\n");
            return 2;
        }
        NSData *casesData = [NSData dataWithContentsOfFile:@(arguments[1])];
        NSArray *cases = [NSJSONSerialization JSONObjectWithData:casesData options:0 error:nil];
        NSFileManager *fileManager = [NSFileManager defaultManager];
        NSUInteger failures = 0;
        NSUInteger index = 0;
        for (NSDictionary *testCase in cases) {
            NSString *folder = [NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"aether-mldsa65-%d-%lu", getpid(), (unsigned long)index++]];
            NSString *signatureFolder = [folder stringByAppendingPathComponent:@"CodePush"];
            [fileManager createDirectoryAtPath:signatureFolder withIntermediateDirectories:YES attributes:nil error:nil];
            id token = testCase[@"token"];
            if ([token isKindOfClass:[NSString class]]) {
                [[token dataUsingEncoding:NSASCIIStringEncoding] writeToFile:[signatureFolder stringByAppendingPathComponent:@".codepushrelease"] atomically:YES];
            }

            CodePushReleaseVerifier *verifier = [CodePushReleaseVerifier verifierWithInfoDictionary:testCase[@"info"]];
            NSError *error = nil;
            BOOL verified = verifier.verificationEnabled && [verifier verifyReleaseInFolder:folder contentHash:testCase[@"contentHash"] error:&error];
            NSString *outcome = verified ? @"installs" : @"rejected";
            BOOL rejectedAsSignature = verified || [error.domain isEqualToString:@"signature-rejected"];
            BOOL passed = [outcome isEqualToString:testCase[@"expected"]] && verifier.verificationEnabled && rejectedAsSignature;
            if (!passed) {
                failures++;
            }
            printf("%s %s -> %s%s%s\n", passed ? "PASS" : "FAIL", [testCase[@"name"] UTF8String], outcome.UTF8String,
                   error ? ": " : "", error ? error.localizedDescription.UTF8String : "");
            [fileManager removeItemAtPath:folder error:nil];
        }
        printf("cases=%lu failures=%lu\n", (unsigned long)cases.count, (unsigned long)failures);
        return failures == 0 && cases.count > 0 ? 0 : 1;
    }
}
