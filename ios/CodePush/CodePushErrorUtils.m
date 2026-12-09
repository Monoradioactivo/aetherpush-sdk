#import "CodePush.h"

@implementation CodePushErrorUtils

static NSString *const CodePushErrorDomain = @"CodePushError";
static NSString *const CodePushTransientErrorDomain = @"CodePushTransientError";
static const int CodePushErrorCode = -1;
static const int CodePushUnrecordedInvalidUpdateErrorCode = -2;
static const int CodePushSignatureRejectedErrorCode = -3;

+ (NSError *)errorWithDomain:(NSString *)domain code:(NSInteger)code message:(NSString *)errorMessage
{
    return [NSError errorWithDomain:domain
                               code:code
                           userInfo:@{ NSLocalizedDescriptionKey: NSLocalizedString(errorMessage, nil) }];
}

+ (NSError *)errorWithMessage:(NSString *)errorMessage
{
    return [self errorWithDomain:CodePushErrorDomain code:CodePushErrorCode message:errorMessage];
}

+ (NSError *)unrecordedInvalidUpdateErrorWithMessage:(NSString *)errorMessage
{
    return [self errorWithDomain:CodePushErrorDomain code:CodePushUnrecordedInvalidUpdateErrorCode message:errorMessage];
}

+ (NSError *)signatureRejectedErrorWithMessage:(NSString *)errorMessage
{
    return [self errorWithDomain:CodePushErrorDomain code:CodePushSignatureRejectedErrorCode message:errorMessage];
}

+ (NSError *)transientErrorWithMessage:(NSString *)errorMessage
{
    return [self errorWithDomain:CodePushTransientErrorDomain code:CodePushErrorCode message:errorMessage];
}

+ (BOOL)isCodePushError:(NSError *)err
{
    return err != nil && [CodePushErrorDomain isEqualToString:err.domain];
}

+ (BOOL)isRecordedInvalidUpdateError:(NSError *)err
{
    return [self isCodePushError:err] && err.code == CodePushErrorCode;
}

+ (BOOL)isInvalidUpdateError:(NSError *)err
{
    return [self isCodePushError:err] && (err.code == CodePushErrorCode || err.code == CodePushUnrecordedInvalidUpdateErrorCode);
}

+ (BOOL)isSignatureRejectedError:(NSError *)err
{
    return [self isCodePushError:err] && err.code == CodePushSignatureRejectedErrorCode;
}

@end
