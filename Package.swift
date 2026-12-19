// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CodePush",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "CodePush", targets: ["CodePush"]),
    ],
    dependencies: [
        .package(name: "ReactNative", path: "../../../../xcframeworks"),
        .package(name: "React-GeneratedCode", path: "../../../ios"),
    ],
    targets: [
        .target(
            name: "CodePush",
            dependencies: [
                "CodePushZipArchive",
                .product(name: "ReactHeaders", package: "ReactNative"),
                .product(name: "ReactNativeHeaders", package: "ReactNative"),
                .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
                .product(name: "ReactAppHeaders", package: "React-GeneratedCode"),
            ],
            path: "ios",
            exclude: [
                "CodePush/Base64",
                "CodePush/JWT",
                "CodePush/SSZipArchive",
            ],
            sources: ["CodePush", "SwiftPackage"],
            resources: [.process("PrivacyInfo.xcprivacy")],
            publicHeadersPath: "SwiftPackage/include",
            cSettings: [
                .define("RCT_NEW_ARCH_ENABLED", to: "1"),
                .define("DEBUG", .when(configuration: .debug)),
                .define("NDEBUG", .when(configuration: .release)),
                .headerSearchPath("CodePush/SSZipArchive"),
                .headerSearchPath("../native/mldsa-native/mldsa"),
            ],
            cxxSettings: [
                .define("RCT_NEW_ARCH_ENABLED", to: "1"),
                .define("DEBUG", .when(configuration: .debug)),
                .define("NDEBUG", .when(configuration: .release)),
            ],
            linkerSettings: [
                .linkedFramework("Foundation"),
                .linkedFramework("Security"),
                .linkedFramework("UIKit"),
            ]
        ),
        .target(
            name: "CodePushZipArchive",
            path: "ios/CodePush/SSZipArchive",
            exclude: ["Info.plist", "LICENSE.txt", "README.md", "minizip/LICENSE"],
            resources: [.process("Supporting Files/PrivacyInfo.xcprivacy")],
            publicHeadersPath: "include",
            cSettings: [
                .define("HAVE_INTTYPES_H"),
                .define("HAVE_PKCRYPT"),
                .define("HAVE_STDINT_H"),
                .define("HAVE_WZAES"),
                .define("HAVE_ZLIB"),
                .define("ZLIB_COMPAT"),
            ],
            linkerSettings: [
                .linkedFramework("Security"),
                .linkedLibrary("iconv"),
                .linkedLibrary("z"),
            ]
        ),
    ],
    cxxLanguageStandard: .cxx20
)
