#import "CodePush.h"
#import <Security/Security.h>

#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "../../native/aether-mldsa65/aether_mldsa65.h"

static NSString *const CodePushPublicKeyInfoKey = @"CodePushPublicKey";
static NSString *const AetherPublicKeyInfoKey = @"AetherPublicKey";
static NSString *const AetherAdditionalPublicKeysInfoKey = @"AetherAdditionalPublicKeys";
static NSString *const RS256AlgorithmName = @"RS256";
static NSString *const MLDSA65AlgorithmName = @"ML-DSA-65";
static NSString *const AlgorithmHeaderKey = @"alg";
static NSString *const CriticalHeaderKey = @"crit";
static NSString *const ContentHashClaimKey = @"contentHash";
static NSString *const ClaimVersionClaimKey = @"claimVersion";
static NSString *const NestedSignaturesClaimKey = @"sigs";
static NSString *const SupportedClaimVersionMajor = @"1";

static const unsigned long long MaximumSignatureFileLength = 64 * 1024;
static const NSUInteger MaximumNestedSignatureCount = 8;
static const NSUInteger MaximumNestedSignatureLength = 16 * 1024;
static const NSUInteger MinimumRecommendedRSAKeyBits = 2048;
static const NSUInteger MLDSA65SubjectPublicKeyInfoLength = 1974;

static const uint8_t RSAEncryptionObjectIdentifier[] = {0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01};
static const uint8_t MLDSA65ObjectIdentifier[] = {0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12};
static const uint8_t MLDSA65SubjectPublicKeyInfoPrefix[] = {0x30, 0x82, 0x07, 0xb2, 0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12, 0x03, 0x82, 0x07, 0xa1, 0x00};

static const uint8_t DERSequenceTag = 0x30;
static const uint8_t DERIntegerTag = 0x02;
static const uint8_t DERBitStringTag = 0x03;
static const uint8_t DERNullTag = 0x05;
static const uint8_t DERObjectIdentifierTag = 0x06;

typedef NS_ENUM(NSInteger, CodePushPublicKeyAlgorithm) {
    CodePushPublicKeyAlgorithmUnsupported,
    CodePushPublicKeyAlgorithmRS256,
    CodePushPublicKeyAlgorithmMLDSA65
};

typedef struct {
    uint8_t tag;
    NSUInteger contentOffset;
    NSUInteger contentLength;
    NSUInteger endOffset;
} CodePushDERElement;

static BOOL CodePushReadDERElement(const uint8_t *bytes, NSUInteger limit, NSUInteger offset, CodePushDERElement *element)
{
    if (offset >= limit || limit - offset < 2) {
        return NO;
    }

    NSUInteger cursor = offset;
    uint8_t tag = bytes[cursor++];
    uint8_t firstLengthByte = bytes[cursor++];
    NSUInteger contentLength = 0;
    if (firstLengthByte < 0x80) {
        contentLength = firstLengthByte;
    } else {
        NSUInteger lengthByteCount = firstLengthByte & 0x7f;
        if (lengthByteCount == 0 || lengthByteCount > 4 || limit - cursor < lengthByteCount) {
            return NO;
        }
        for (NSUInteger index = 0; index < lengthByteCount; index++) {
            contentLength = (contentLength << 8) | bytes[cursor++];
        }
    }

    if (contentLength > limit - cursor) {
        return NO;
    }

    element->tag = tag;
    element->contentOffset = cursor;
    element->contentLength = contentLength;
    element->endOffset = cursor + contentLength;
    return YES;
}

static NSUInteger CodePushPositiveIntegerBitLength(const uint8_t *bytes, NSUInteger offset, NSUInteger length)
{
    NSUInteger cursor = offset;
    NSUInteger end = offset + length;
    while (cursor < end && bytes[cursor] == 0) {
        cursor++;
    }
    if (cursor == end) {
        return 0;
    }

    NSUInteger bitLength = (end - cursor) * 8;
    uint8_t leadingByte = bytes[cursor];
    while ((leadingByte & 0x80) == 0) {
        leadingByte <<= 1;
        bitLength--;
    }
    return bitLength;
}

static BOOL CodePushParseRSAPublicKey(const uint8_t *bytes, NSUInteger offset, NSUInteger length, NSUInteger *modulusBitLength)
{
    NSUInteger limit = offset + length;
    CodePushDERElement sequence;
    if (!CodePushReadDERElement(bytes, limit, offset, &sequence) || sequence.tag != DERSequenceTag || sequence.endOffset != limit) {
        return NO;
    }

    CodePushDERElement modulus;
    if (!CodePushReadDERElement(bytes, sequence.endOffset, sequence.contentOffset, &modulus) || modulus.tag != DERIntegerTag || modulus.contentLength == 0) {
        return NO;
    }

    CodePushDERElement exponent;
    if (!CodePushReadDERElement(bytes, sequence.endOffset, modulus.endOffset, &exponent) || exponent.tag != DERIntegerTag || exponent.contentLength == 0 || exponent.endOffset != sequence.endOffset) {
        return NO;
    }

    NSUInteger bitLength = CodePushPositiveIntegerBitLength(bytes, modulus.contentOffset, modulus.contentLength);
    if (bitLength == 0 || CodePushPositiveIntegerBitLength(bytes, exponent.contentOffset, exponent.contentLength) == 0) {
        return NO;
    }

    *modulusBitLength = bitLength;
    return YES;
}

static BOOL CodePushBytesEqual(const uint8_t *bytes, NSUInteger offset, NSUInteger length, const uint8_t *expected, NSUInteger expectedLength)
{
    return length == expectedLength && memcmp(bytes + offset, expected, expectedLength) == 0;
}

static CodePushPublicKeyAlgorithm CodePushParsePublicKeyDER(NSData *der, NSData **rsaPublicKey, NSData **mlDsa65PublicKey, NSUInteger *modulusBitLength)
{
    const uint8_t *bytes = der.bytes;
    NSUInteger length = der.length;

    CodePushDERElement outer;
    if (!CodePushReadDERElement(bytes, length, 0, &outer) || outer.tag != DERSequenceTag || outer.endOffset != length) {
        return CodePushPublicKeyAlgorithmUnsupported;
    }

    CodePushDERElement firstChild;
    if (!CodePushReadDERElement(bytes, outer.endOffset, outer.contentOffset, &firstChild)) {
        return CodePushPublicKeyAlgorithmUnsupported;
    }

    if (firstChild.tag == DERIntegerTag) {
        if (!CodePushParseRSAPublicKey(bytes, 0, length, modulusBitLength)) {
            return CodePushPublicKeyAlgorithmUnsupported;
        }
        *rsaPublicKey = der;
        return CodePushPublicKeyAlgorithmRS256;
    }

    if (firstChild.tag != DERSequenceTag) {
        return CodePushPublicKeyAlgorithmUnsupported;
    }

    CodePushDERElement algorithmIdentifier;
    if (!CodePushReadDERElement(bytes, firstChild.endOffset, firstChild.contentOffset, &algorithmIdentifier) || algorithmIdentifier.tag != DERObjectIdentifierTag) {
        return CodePushPublicKeyAlgorithmUnsupported;
    }

    CodePushDERElement subjectPublicKey;
    if (!CodePushReadDERElement(bytes, outer.endOffset, firstChild.endOffset, &subjectPublicKey) || subjectPublicKey.tag != DERBitStringTag || subjectPublicKey.endOffset != outer.endOffset || subjectPublicKey.contentLength < 2 || bytes[subjectPublicKey.contentOffset] != 0) {
        return CodePushPublicKeyAlgorithmUnsupported;
    }

    if (CodePushBytesEqual(bytes, algorithmIdentifier.contentOffset, algorithmIdentifier.contentLength, RSAEncryptionObjectIdentifier, sizeof(RSAEncryptionObjectIdentifier))) {
        if (algorithmIdentifier.endOffset != firstChild.endOffset) {
            CodePushDERElement parameters;
            if (!CodePushReadDERElement(bytes, firstChild.endOffset, algorithmIdentifier.endOffset, &parameters) || parameters.tag != DERNullTag || parameters.contentLength != 0 || parameters.endOffset != firstChild.endOffset) {
                return CodePushPublicKeyAlgorithmUnsupported;
            }
        }

        NSUInteger keyOffset = subjectPublicKey.contentOffset + 1;
        NSUInteger keyLength = subjectPublicKey.contentLength - 1;
        if (!CodePushParseRSAPublicKey(bytes, keyOffset, keyLength, modulusBitLength)) {
            return CodePushPublicKeyAlgorithmUnsupported;
        }
        *rsaPublicKey = [der subdataWithRange:NSMakeRange(keyOffset, keyLength)];
        return CodePushPublicKeyAlgorithmRS256;
    }

    if (CodePushBytesEqual(bytes, algorithmIdentifier.contentOffset, algorithmIdentifier.contentLength, MLDSA65ObjectIdentifier, sizeof(MLDSA65ObjectIdentifier))) {
        if (algorithmIdentifier.endOffset == firstChild.endOffset
            && length == MLDSA65SubjectPublicKeyInfoLength
            && CodePushBytesEqual(bytes, 0, sizeof(MLDSA65SubjectPublicKeyInfoPrefix), MLDSA65SubjectPublicKeyInfoPrefix, sizeof(MLDSA65SubjectPublicKeyInfoPrefix))) {
            *mlDsa65PublicKey = [der subdataWithRange:NSMakeRange(sizeof(MLDSA65SubjectPublicKeyInfoPrefix), AETHERPUSH_MLDSA65_PUBLIC_KEY_BYTES)];
            return CodePushPublicKeyAlgorithmMLDSA65;
        }
    }

    return CodePushPublicKeyAlgorithmUnsupported;
}

static NSRegularExpression *CodePushPEMArmorExpression(void)
{
    static NSRegularExpression *expression;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        expression = [NSRegularExpression regularExpressionWithPattern:@"-----(BEGIN|END)[^-]*-----" options:0 error:nil];
    });
    return expression;
}

static NSData *CodePushDecodeBase64Body(NSString *body)
{
    NSMutableString *filtered = [NSMutableString stringWithCapacity:body.length];
    for (NSUInteger index = 0; index < body.length; index++) {
        unichar character = [body characterAtIndex:index];
        if (character == '-') {
            character = '+';
        } else if (character == '_') {
            character = '/';
        }
        BOOL isBase64Character = (character >= 'A' && character <= 'Z')
            || (character >= 'a' && character <= 'z')
            || (character >= '0' && character <= '9')
            || character == '+'
            || character == '/';
        if (isBase64Character) {
            [filtered appendFormat:@"%C", character];
        }
    }

    NSUInteger remainder = filtered.length % 4;
    if (filtered.length == 0 || remainder == 1) {
        return nil;
    }
    if (remainder > 0) {
        [filtered appendString:[@"==" substringToIndex:4 - remainder]];
    }
    return [[NSData alloc] initWithBase64EncodedString:filtered options:0];
}

static NSData *CodePushDecodeBase64URL(NSString *part)
{
    NSMutableString *standard = [NSMutableString stringWithCapacity:part.length + 2];
    for (NSUInteger index = 0; index < part.length; index++) {
        unichar character = [part characterAtIndex:index];
        if (character == '-') {
            character = '+';
        } else if (character == '_') {
            character = '/';
        } else if (!((character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z') || (character >= '0' && character <= '9'))) {
            return nil;
        }
        [standard appendFormat:@"%C", character];
    }

    NSUInteger remainder = standard.length % 4;
    if (remainder == 1) {
        return nil;
    }
    if (remainder > 0) {
        [standard appendString:[@"==" substringToIndex:4 - remainder]];
    }
    return [[NSData alloc] initWithBase64EncodedString:standard options:0];
}

static NSDictionary *CodePushDecodeJSONObjectPart(NSString *part)
{
    NSData *data = CodePushDecodeBase64URL(part);
    if (data.length == 0) {
        return nil;
    }
    id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    return [object isKindOfClass:[NSDictionary class]] ? object : nil;
}

static BOOL CodePushIsSupportedClaimVersion(id claimVersion)
{
    if (claimVersion == nil) {
        return YES;
    }
    if (![claimVersion isKindOfClass:[NSString class]]) {
        return NO;
    }

    static NSRegularExpression *expression;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        expression = [NSRegularExpression regularExpressionWithPattern:@"^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*)?(\\+[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*)?$" options:0 error:nil];
    });
    NSTextCheckingResult *match = [expression firstMatchInString:claimVersion options:0 range:NSMakeRange(0, [claimVersion length])];
    if (!match) {
        return NO;
    }
    return [[claimVersion substringWithRange:[match rangeAtIndex:1]] isEqualToString:SupportedClaimVersionMajor];
}

static BOOL CodePushIsASCIIWhitespace(uint8_t byte)
{
    return byte == ' ' || byte == '\t' || byte == '\n' || byte == '\r' || byte == '\f' || byte == '\v';
}

static NSString *CodePushCompactTokenFromData(NSData *data)
{
    const uint8_t *bytes = data.bytes;
    NSUInteger start = 0;
    NSUInteger end = data.length;
    while (start < end && CodePushIsASCIIWhitespace(bytes[start])) {
        start++;
    }
    while (end > start && CodePushIsASCIIWhitespace(bytes[end - 1])) {
        end--;
    }
    if (start == end) {
        return nil;
    }

    for (NSUInteger index = start; index < end; index++) {
        uint8_t byte = bytes[index];
        BOOL isTokenByte = (byte >= 'A' && byte <= 'Z')
            || (byte >= 'a' && byte <= 'z')
            || (byte >= '0' && byte <= '9')
            || byte == '-'
            || byte == '_'
            || byte == '.';
        if (!isTokenByte) {
            return nil;
        }
    }
    return [[NSString alloc] initWithBytes:bytes + start length:end - start encoding:NSASCIIStringEncoding];
}

@implementation CodePushReleaseVerifier {
    NSArray *_rsaPublicKeys;
    NSArray<NSData *> *_mlDsa65PublicKeys;
    NSArray<NSString *> *_configurationErrors;
}

+ (instancetype)verifierWithInfoDictionary:(NSDictionary *)infoDictionary
{
    return [[self alloc] initWithInfoDictionary:infoDictionary];
}

- (instancetype)initWithInfoDictionary:(NSDictionary *)infoDictionary
{
    self = [super init];
    if (!self) {
        return nil;
    }

    NSMutableArray *rsaPublicKeys = [NSMutableArray array];
    NSMutableArray<NSData *> *mlDsa65PublicKeys = [NSMutableArray array];
    NSMutableArray<NSString *> *configurationErrors = [NSMutableArray array];
    BOOL verificationEnabled = NO;

    NSString *legacyPublicKey = nil;
    NSString *legacyPublicKeyName = nil;
    for (NSString *entryName in @[CodePushPublicKeyInfoKey, AetherPublicKeyInfoKey]) {
        id entryValue = infoDictionary[entryName];
        if (entryValue == nil) {
            continue;
        }

        verificationEnabled = YES;
        if (![entryValue isKindOfClass:[NSString class]]) {
            [configurationErrors addObject:[NSString stringWithFormat:@"%@ is not a string.", entryName]];
        } else if (legacyPublicKey == nil && [entryValue length] > 0) {
            legacyPublicKey = entryValue;
            legacyPublicKeyName = entryName;
        }
    }

    NSMutableArray<NSString *> *keyTexts = [NSMutableArray array];
    NSMutableArray<NSString *> *keyNames = [NSMutableArray array];
    if (legacyPublicKey) {
        [keyTexts addObject:legacyPublicKey];
        [keyNames addObject:legacyPublicKeyName];
    }

    id additionalPublicKeys = infoDictionary[AetherAdditionalPublicKeysInfoKey];
    if (additionalPublicKeys != nil) {
        if (![additionalPublicKeys isKindOfClass:[NSArray class]]) {
            verificationEnabled = YES;
            [configurationErrors addObject:[NSString stringWithFormat:@"%@ is not an array of strings.", AetherAdditionalPublicKeysInfoKey]];
        } else if ([additionalPublicKeys count] > 0) {
            verificationEnabled = YES;
            [additionalPublicKeys enumerateObjectsUsingBlock:^(id element, NSUInteger index, BOOL *stop) {
                NSString *elementName = [NSString stringWithFormat:@"%@[%lu]", AetherAdditionalPublicKeysInfoKey, (unsigned long)index];
                if (![element isKindOfClass:[NSString class]] || [element length] == 0) {
                    [configurationErrors addObject:[NSString stringWithFormat:@"%@ is empty or not a string.", elementName]];
                } else {
                    [keyTexts addObject:element];
                    [keyNames addObject:elementName];
                }
            }];
        }
    }

    [keyTexts enumerateObjectsUsingBlock:^(NSString *keyText, NSUInteger index, BOOL *stop) {
        NSString *keyName = keyNames[index];
        NSData *rsaPublicKey = nil;
        NSData *mlDsa65PublicKey = nil;
        NSUInteger modulusBitLength = 0;
        BOOL ignoredTrailingData = NO;
        CodePushPublicKeyAlgorithm algorithm = [CodePushReleaseVerifier parsePublicKeyText:keyText
                                                                        allowsTrailingData:(legacyPublicKey != nil && index == 0)
                                                                       ignoredTrailingData:&ignoredTrailingData
                                                                              rsaPublicKey:&rsaPublicKey
                                                                          mlDsa65PublicKey:&mlDsa65PublicKey
                                                                          modulusBitLength:&modulusBitLength];
        if (ignoredTrailingData && algorithm != CodePushPublicKeyAlgorithmUnsupported) {
            CPLog(@"Data after the first public key in %@ is ignored. Only the first key is trusted.", keyName);
        }
        if (algorithm == CodePushPublicKeyAlgorithmMLDSA65) {
            [mlDsa65PublicKeys addObject:mlDsa65PublicKey];
            return;
        }

        SecKeyRef secKey = NULL;
        if (algorithm == CodePushPublicKeyAlgorithmRS256) {
            NSDictionary *attributes = @{
                (__bridge id)kSecAttrKeyType: (__bridge id)kSecAttrKeyTypeRSA,
                (__bridge id)kSecAttrKeyClass: (__bridge id)kSecAttrKeyClassPublic
            };
            CFErrorRef keyError = NULL;
            secKey = SecKeyCreateWithData((__bridge CFDataRef)rsaPublicKey, (__bridge CFDictionaryRef)attributes, &keyError);
            if (keyError) {
                CFRelease(keyError);
            }
        }

        if (secKey == NULL) {
            [configurationErrors addObject:[NSString stringWithFormat:@"%@ is not a supported public key.", keyName]];
            return;
        }

        if (modulusBitLength < MinimumRecommendedRSAKeyBits) {
            CPLog(@"Warning! The RSA public key in %@ has %lu bits. Keys under %lu bits will be rejected by the next major version of the SDK.", keyName, (unsigned long)modulusBitLength, (unsigned long)MinimumRecommendedRSAKeyBits);
        }
        [rsaPublicKeys addObject:CFBridgingRelease(secKey)];
    }];

    _verificationEnabled = verificationEnabled;
    _rsaPublicKeys = [rsaPublicKeys copy];
    _mlDsa65PublicKeys = [mlDsa65PublicKeys copy];
    _configurationErrors = [configurationErrors copy];
    _canVerify = verificationEnabled && configurationErrors.count == 0 && (rsaPublicKeys.count > 0 || mlDsa65PublicKeys.count > 0);

    if (verificationEnabled && !_canVerify) {
        CPLog(@"Release signature verification is on but cannot verify any update, so every update is rejected: %@", [self unverifiableReason]);
    }

    return self;
}

+ (CodePushPublicKeyAlgorithm)parsePublicKeyText:(NSString *)keyText
                              allowsTrailingData:(BOOL)allowsTrailingData
                             ignoredTrailingData:(BOOL *)ignoredTrailingData
                                    rsaPublicKey:(NSData **)rsaPublicKey
                                mlDsa65PublicKey:(NSData **)mlDsa65PublicKey
                                modulusBitLength:(NSUInteger *)modulusBitLength
{
    *ignoredTrailingData = NO;
    NSRegularExpression *armorExpression = CodePushPEMArmorExpression();
    NSUInteger beginMarkerCount = 0;
    NSUInteger endMarkerCount = 0;
    NSRange firstEndMarkerRange = NSMakeRange(NSNotFound, 0);
    for (NSTextCheckingResult *match in [armorExpression matchesInString:keyText options:0 range:NSMakeRange(0, keyText.length)]) {
        if ([[keyText substringWithRange:[match rangeAtIndex:1]] isEqualToString:@"BEGIN"]) {
            beginMarkerCount++;
        } else {
            endMarkerCount++;
            if (firstEndMarkerRange.location == NSNotFound) {
                firstEndMarkerRange = match.range;
            }
        }
    }

    NSString *firstKeyText = keyText;
    if (beginMarkerCount > 1 || endMarkerCount > 1) {
        if (!allowsTrailingData) {
            return CodePushPublicKeyAlgorithmUnsupported;
        }
        if (firstEndMarkerRange.location != NSNotFound) {
            NSUInteger firstKeyTextLength = NSMaxRange(firstEndMarkerRange);
            firstKeyText = [keyText substringToIndex:firstKeyTextLength];
            NSString *trailingText = [[keyText substringFromIndex:firstKeyTextLength] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            *ignoredTrailingData = trailingText.length > 0;
        }
    }

    NSString *body = [armorExpression stringByReplacingMatchesInString:firstKeyText options:0 range:NSMakeRange(0, firstKeyText.length) withTemplate:@""];
    NSData *der = CodePushDecodeBase64Body(body);
    if (der.length == 0) {
        return CodePushPublicKeyAlgorithmUnsupported;
    }

    if (allowsTrailingData) {
        CodePushDERElement firstElement;
        if (CodePushReadDERElement(der.bytes, der.length, 0, &firstElement) && firstElement.endOffset < der.length) {
            der = [der subdataWithRange:NSMakeRange(0, firstElement.endOffset)];
            *ignoredTrailingData = YES;
        }
    }

    return CodePushParsePublicKeyDER(der, rsaPublicKey, mlDsa65PublicKey, modulusBitLength);
}

- (NSString *)unverifiableReason
{
    if (!_verificationEnabled) {
        return @"Release signature verification is off.";
    }
    if (_configurationErrors.count > 0) {
        return [@"Release signature configuration error: " stringByAppendingString:[_configurationErrors componentsJoinedByString:@" "]];
    }
    if (_rsaPublicKeys.count == 0 && _mlDsa65PublicKeys.count == 0) {
        return @"Release signature verification is on but no public key is configured.";
    }
    return nil;
}

- (BOOL)verifyReleaseInFolder:(NSString *)folderPath
                  contentHash:(NSString *)contentHash
                        error:(NSError **)error
{
    if (!_canVerify) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:[self unverifiableReason]];
        return NO;
    }

    NSData *signatureFileData = [self signatureFileDataAtPath:[CodePushUpdateUtils getSignatureFilePath:folderPath] error:error];
    if (!signatureFileData) {
        return NO;
    }

    NSString *outerToken = CodePushCompactTokenFromData(signatureFileData);
    if (!outerToken) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature file is not a compact JWS."];
        return NO;
    }

    NSMutableArray<NSString *> *candidates = [NSMutableArray arrayWithObject:outerToken];
    NSArray<NSString *> *outerParts = [outerToken componentsSeparatedByString:@"."];
    if (outerParts.count == 3) {
        NSDictionary *outerPayload = CodePushDecodeJSONObjectPart(outerParts[1]);
        id nestedSignatures = outerPayload[NestedSignaturesClaimKey];
        if (nestedSignatures != nil) {
            if (![nestedSignatures isKindOfClass:[NSArray class]] || [nestedSignatures count] > MaximumNestedSignatureCount) {
                *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature holds an out-of-bounds sigs claim."];
                return NO;
            }
            for (id nestedSignature in nestedSignatures) {
                if (![nestedSignature isKindOfClass:[NSString class]] || [nestedSignature length] > MaximumNestedSignatureLength) {
                    *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature holds an out-of-bounds sigs claim."];
                    return NO;
                }
                [candidates addObject:nestedSignature];
            }
        }
    }

    if (_rsaPublicKeys.count > 0 && ![self anyCandidate:candidates satisfiesAlgorithm:RS256AlgorithmName forContentHash:contentHash]) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The update contents failed the code signing check: no RS256 signature from a configured key covers them."];
        return NO;
    }
    if (_mlDsa65PublicKeys.count > 0 && ![self anyCandidate:candidates satisfiesAlgorithm:MLDSA65AlgorithmName forContentHash:contentHash]) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The update contents failed the code signing check: no ML-DSA-65 signature from a configured key covers them."];
        return NO;
    }

    CPLog(@"The update contents succeeded the code signing check.");
    return YES;
}

- (BOOL)anyCandidate:(NSArray<NSString *> *)candidates satisfiesAlgorithm:(NSString *)algorithmName forContentHash:(NSString *)contentHash
{
    for (NSString *candidate in candidates) {
        if ([self candidate:candidate satisfiesAlgorithm:algorithmName forContentHash:contentHash]) {
            return YES;
        }
    }
    return NO;
}

- (NSData *)signatureFileDataAtPath:(NSString *)signatureFilePath
                              error:(NSError **)error
{
    int fileDescriptor = open(signatureFilePath.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (fileDescriptor < 0) {
        int openErrorNumber = errno;
        if (openErrorNumber == ENOENT || openErrorNumber == ENOTDIR) {
            *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The update has no release signature file."];
        } else if (openErrorNumber == ELOOP) {
            *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature file is not a regular file."];
        } else {
            *error = [CodePushErrorUtils transientErrorWithMessage:[NSString stringWithFormat:@"The release signature file could not be opened: %s", strerror(openErrorNumber)]];
        }
        return nil;
    }

    NSData *signatureFileData = nil;
    struct stat fileStatus;
    if (fstat(fileDescriptor, &fileStatus) != 0) {
        *error = [CodePushErrorUtils transientErrorWithMessage:[NSString stringWithFormat:@"The release signature file could not be inspected: %s", strerror(errno)]];
    } else if (!S_ISREG(fileStatus.st_mode)) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature file is not a regular file."];
    } else if ((unsigned long long)fileStatus.st_size > MaximumSignatureFileLength) {
        *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature file is larger than 64 KiB."];
    } else {
        NSUInteger readLimit = (NSUInteger)MaximumSignatureFileLength + 1;
        NSMutableData *buffer = [NSMutableData dataWithLength:readLimit];
        NSUInteger totalLength = 0;
        BOOL readFailed = NO;
        while (totalLength < readLimit) {
            ssize_t readLength = read(fileDescriptor, (uint8_t *)buffer.mutableBytes + totalLength, readLimit - totalLength);
            if (readLength < 0) {
                if (errno == EINTR) {
                    continue;
                }
                *error = [CodePushErrorUtils transientErrorWithMessage:[NSString stringWithFormat:@"The release signature file could not be read: %s", strerror(errno)]];
                readFailed = YES;
                break;
            }
            if (readLength == 0) {
                break;
            }
            totalLength += (NSUInteger)readLength;
        }

        if (!readFailed && totalLength > MaximumSignatureFileLength) {
            *error = [CodePushErrorUtils signatureRejectedErrorWithMessage:@"The release signature file is larger than 64 KiB."];
        } else if (!readFailed) {
            buffer.length = totalLength;
            signatureFileData = buffer;
        }
    }

    close(fileDescriptor);
    return signatureFileData;
}

- (BOOL)candidate:(NSString *)candidate satisfiesAlgorithm:(NSString *)algorithmName forContentHash:(NSString *)contentHash
{
    NSArray<NSString *> *parts = [candidate componentsSeparatedByString:@"."];
    if (parts.count != 3) {
        return NO;
    }

    NSDictionary *header = CodePushDecodeJSONObjectPart(parts[0]);
    id algorithm = header[AlgorithmHeaderKey];
    if (![algorithm isKindOfClass:[NSString class]] || header[CriticalHeaderKey] != nil || ![algorithm isEqualToString:algorithmName]) {
        return NO;
    }

    NSData *signature = CodePushDecodeBase64URL(parts[2]);
    NSData *signingInput = [[NSString stringWithFormat:@"%@.%@", parts[0], parts[1]] dataUsingEncoding:NSASCIIStringEncoding];
    if (signature.length == 0 || !signingInput) {
        return NO;
    }

    BOOL signatureVerified = [algorithmName isEqualToString:RS256AlgorithmName]
        ? [self signature:signature verifiesRS256SigningInput:signingInput]
        : [algorithmName isEqualToString:MLDSA65AlgorithmName] && [self signature:signature verifiesMLDSA65SigningInput:signingInput];
    if (!signatureVerified) {
        return NO;
    }

    NSDictionary *payload = CodePushDecodeJSONObjectPart(parts[1]);
    id signedContentHash = payload[ContentHashClaimKey];
    return [signedContentHash isKindOfClass:[NSString class]]
        && [signedContentHash isEqualToString:contentHash]
        && CodePushIsSupportedClaimVersion(payload[ClaimVersionClaimKey]);
}

- (BOOL)signature:(NSData *)signature verifiesRS256SigningInput:(NSData *)signingInput
{
    for (id publicKey in _rsaPublicKeys) {
        CFErrorRef verificationError = NULL;
        Boolean verified = SecKeyVerifySignature((__bridge SecKeyRef)publicKey,
                                                 kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256,
                                                 (__bridge CFDataRef)signingInput,
                                                 (__bridge CFDataRef)signature,
                                                 &verificationError);
        if (verificationError) {
            CFRelease(verificationError);
        }
        if (verified) {
            return YES;
        }
    }
    return NO;
}

- (BOOL)signature:(NSData *)signature verifiesMLDSA65SigningInput:(NSData *)signingInput
{
    if (signature.length != AETHERPUSH_MLDSA65_SIGNATURE_BYTES || signingInput.length > AETHERPUSH_MLDSA65_MAXIMUM_MESSAGE_BYTES) {
        return NO;
    }
    for (NSData *publicKey in _mlDsa65PublicKeys) {
        int result = AetherPushMLDSA65Verify(signature.bytes, signature.length,
                                             signingInput.bytes, signingInput.length,
                                             publicKey.bytes, publicKey.length);
        if (result == AETHERPUSH_MLDSA65_VALID) {
            return YES;
        }
    }
    return NO;
}

@end
