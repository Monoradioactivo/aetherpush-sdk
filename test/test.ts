"use strict";

import assert = require("assert");
import fs = require("fs");
import mkdirp = require("mkdirp");
import path = require("path");
import slash = require("slash");

import { Platform, PluginTestingFramework, ProjectManager, setupTestRunScenario, setupUpdateScenario, ServerUtil, TestBuilder, TestConfig, TestUtil } from "code-push-plugin-testing-framework";

import Q = require("q");

import del = require("del");
import {isOldArchitecture} from "code-push-plugin-testing-framework/script/testConfig";

const ReactNativeVersion: string = process.env.REACT_NATIVE_VERSION || "0.89.1";
const AndroidLoopbackServerUrl: string = "http://127.0.0.1:3001";
const LoopbackServerUrl: RegExp = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)$/;

const CleartextTrafficAttribute: RegExp = /android:usesCleartextTraffic="[^"]*"/;
const CleartextTrafficAllowed: string = "android:usesCleartextTraffic=\"true\"";

function allowCleartextTraffic(manifestPath: string): void {
    const manifest: string = fs.readFileSync(manifestPath, "utf8");
    const allowed: string = CleartextTrafficAttribute.test(manifest)
        ? manifest.replace(CleartextTrafficAttribute, CleartextTrafficAllowed)
        : manifest.replace("android:allowBackup=\"false\"", "android:allowBackup=\"false\"\n\t" + CleartextTrafficAllowed);
    if (!allowed.includes(CleartextTrafficAllowed)) {
        throw new Error(manifestPath + " has neither a usesCleartextTraffic attribute nor android:allowBackup=\"false\"");
    }
    fs.writeFileSync(manifestPath, allowed);
}

const BridgeSourceURLOverride: string = "  override func sourceURL(for bridge: RCTBridge) -> URL? {\n    self.bundleURL()\n  }\n\n";

function removeBridgeSourceURLOverrideWhenUndeclared(appDelegatePath: string, bridgeDelegateHeaderPath: string): void {
    if (fs.readFileSync(bridgeDelegateHeaderPath, "utf8").includes("sourceURLForBridge")) {
        return;
    }
    const appDelegate: string = fs.readFileSync(appDelegatePath, "utf8");
    if (!appDelegate.includes(BridgeSourceURLOverride)) {
        throw new Error(appDelegatePath + " has no sourceURL(for:) override to remove");
    }
    fs.writeFileSync(appDelegatePath, appDelegate.replace(BridgeSourceURLOverride, ""));
}

function installPods(iOSProject: string): Q.Promise<string> {
    return TestUtil.copyFile(path.join(TestConfig.templatePath, "ios", "Podfile"), path.join(iOSProject, "Podfile"), true)
        .then(() => TestUtil.getProcessOutput(`RCT_NEW_ARCH_ENABLED=${TestConfig.isOldArchitecture ? 0 : 1} pod install`, { cwd: iOSProject }));
}

function installSwiftPackages(iOSProject: string): Q.Promise<string> {
    const appDirectory: string = path.dirname(iOSProject);
    const packageJsonPath: string = path.join(appDirectory, "package.json");
    const packageJson: { swiftpmConfig?: { modules: { name: string, path: string }[] } } = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
    packageJson.swiftpmConfig = { modules: [{ name: "TestReload", path: "ios/TestReload" }] };
    fs.writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2));
    del.sync([path.join(iOSProject, "Podfile")], { force: true });
    return TestUtil.getProcessOutput("npx react-native spm update --yes", { cwd: appDirectory });
}

interface RNPlatform {
    getBundleName(): string;

    isDiffsSupported(): boolean;

    getBinaryPath(projectDirectory: string): string;

    installPlatform(projectDirectory: string): Q.Promise<void>;

    installApp(projectDirectory: string): Q.Promise<void>;

    buildApp(projectDirectory: string): Q.Promise<void>;
}

class RNAndroid extends Platform.Android implements RNPlatform {
    constructor() {
        super(new Platform.AndroidEmulatorManager());
    }

    getBundleName(): string {
        return "index.android.bundle";
    }

    isDiffsSupported(): boolean {
        return false;
    }

    getBinaryPath(projectDirectory: string): string {
        return path.join(projectDirectory, TestConfig.TestAppName, "android", "app", "build", "outputs", "apk", "release", "app-release.apk");
    }

    installPlatform(projectDirectory: string): Q.Promise<void> {
        const innerprojectDirectory: string = path.join(projectDirectory, TestConfig.TestAppName);
        const gradleContent: string = slash(path.join(innerprojectDirectory, "node_modules", "@aetherpush/react-native-code-push", "android", "codepush.gradle"));

        const buildGradle = path.join(innerprojectDirectory, "android", "app", "build.gradle");

        TestUtil.replaceString(buildGradle,
            "apply plugin: \"com.facebook.react\"",
            "apply plugin: \"com.facebook.react\"\napply from: \"" + gradleContent + "\"");

        if (TestConfig.isOldArchitecture) {
            const gradleProperties = path.join(innerprojectDirectory, "android", "gradle.properties");
            TestUtil.replaceString(gradleProperties, "newArchEnabled=true", "newArchEnabled=false");
        }

        TestUtil.replaceString(buildGradle, "versionName \"1.0\"", "versionName \"1.0.0\"");
        TestUtil.replaceString(path.join(innerprojectDirectory, "android", "app", "src", "main", "AndroidManifest.xml"), "android:versionName=\"1.0\"", "android:versionName=\"1.0.0\"");

        const string = path.join(innerprojectDirectory, "android", "app", "src", "main", "res", "values", "strings.xml");
        const AndroidManifest = path.join(innerprojectDirectory, "android", "app", "src", "main", "AndroidManifest.xml");
        TestUtil.replaceString(string, TestUtil.SERVER_URL_PLACEHOLDER, this.getServerUrl());
        TestUtil.replaceString(string, TestUtil.ANDROID_KEY_PLACEHOLDER, this.getDefaultDeploymentKey());
        allowCleartextTraffic(AndroidManifest);


        return Q<void>(null);
    }

    getServerUrl(): string {
        return process.env.ANDROID_SERVER || AndroidLoopbackServerUrl;
    }

    installApp(projectDirectory: string): Q.Promise<void> {
        const androidDirectory: string = path.join(projectDirectory, TestConfig.TestAppName, "android");
        return this.reverseLoopbackServerPort()
            .then(() => TestUtil.getProcessOutput("adb install -r " + this.getBinaryPath(projectDirectory), { cwd: androidDirectory }))
            .then(() => { return null; });
    }

    private reverseLoopbackServerPort(): Q.Promise<void> {
        const loopback: RegExpMatchArray = this.getServerUrl().match(LoopbackServerUrl);
        if (!loopback) {
            return Q<void>(null);
        }
        return TestUtil.getProcessOutput("adb reverse tcp:" + loopback[1] + " tcp:" + loopback[1]).then(() => { return null; });
    }

    buildFunction(androidDirectory: string): Q.Promise<void> {
        const gradlewCommand = process.platform === "darwin" || process.platform === "linux" ? "./gradlew" : "gradlew";
        del.sync([path.join(androidDirectory, "app", "build")], { force: true });
        return TestUtil.getProcessOutput(`${gradlewCommand} assembleRelease --daemon`, { noLogStdOut: true, cwd: androidDirectory, timeout: 8 * 60 * 1000 })
            .then(() => { return null; });
    }

    buildApp(projectDirectory: string): Q.Promise<void> {
        const androidDirectory: string = path.join(projectDirectory, TestConfig.TestAppName, "android");
        return this.buildFunction(androidDirectory)
            .catch(() => this.buildFunction(androidDirectory));
    }
}

class RNIOS extends Platform.IOS implements RNPlatform {
    constructor() {
        super(new Platform.IOSEmulatorManager());
    }

    getBundleName(): string {
        return "main.jsbundle";
    }

    isDiffsSupported(): boolean {
        return true;
    }

    getBinaryPath(projectDirectory: string): string {
        return path.join(projectDirectory, TestConfig.TestAppName, "ios", "DerivedData", "Build", "Products", "Release-iphonesimulator", TestConfig.TestAppName + ".app");
    }

    installPlatform(projectDirectory: string): Q.Promise<void> {
        const iOSProject: string = path.join(projectDirectory, TestConfig.TestAppName, "ios");
        const infoPlistPath: string = path.join(iOSProject, TestConfig.TestAppName, "Info.plist");
        const appDelegatePath: string = path.join(iOSProject, TestConfig.TestAppName, "AppDelegate.mm");
        const appDelegateSwiftPath: string = path.join(iOSProject, TestConfig.TestAppName, "AppDelegate.swift");
        const bridgeDelegateHeaderPath: string = path.join(projectDirectory, TestConfig.TestAppName, "node_modules", "react-native", "React", "Base", "RCTBridgeDelegate.h");
        const installNativeDependencies: (iOSProject: string) => Q.Promise<string> = TestConfig.usesSwiftPackageManager ? installSwiftPackages : installPods;

        return installNativeDependencies(iOSProject)
            .then(TestUtil.replaceString.bind(undefined, infoPlistPath,
                "</dict>\n</plist>",
                "<key>CodePushDeploymentKey</key>\n\t<string>" + this.getDefaultDeploymentKey() + "</string>\n\t<key>CodePushServerURL</key>\n\t<string>" + this.getServerUrl() + "</string>\n\t</dict>\n</plist>"))
            .then(TestUtil.replaceString.bind(undefined, infoPlistPath, "1.0", "1.0.0"))
            .then(TestUtil.replaceString.bind(undefined, infoPlistPath, "\\$\\(MARKETING_VERSION\\)", "1.0.0"))
            .then(TestUtil.replaceString.bind(undefined, path.join(iOSProject, TestConfig.TestAppName + ".xcodeproj", "project.pbxproj"),
                "\"[$][(]inherited[)]\",\\s*[)];", "\"$(inherited)\"\n\t\t\t\t);"))
            .then(TestUtil.replaceString.bind(undefined, path.join(iOSProject, TestConfig.TestAppName + ".xcodeproj", "project.pbxproj"),
                "PRODUCT_BUNDLE_IDENTIFIER = [^;]*", "PRODUCT_BUNDLE_IDENTIFIER = \"" + TestConfig.TestNamespace + "\""))
            .then(TestUtil.copyFile.bind(undefined,
                path.join(TestConfig.templatePath, "ios", TestConfig.TestAppName, "AppDelegate.swift"),
                appDelegatePath, true))
            .then(TestUtil.replaceString.bind(undefined, appDelegatePath, TestUtil.CODE_PUSH_TEST_APP_NAME_PLACEHOLDER, TestConfig.TestAppName))
            .then(() => removeBridgeSourceURLOverrideWhenUndeclared(appDelegateSwiftPath, bridgeDelegateHeaderPath));
    }

    installApp(projectDirectory: string): Q.Promise<void> {
        return TestUtil.getProcessOutput("xcrun simctl install booted " + this.getBinaryPath(projectDirectory)).then(() => { return null; });
    }

    private static iosFirstBuild: any = {};

    buildApp(projectDirectory: string): Q.Promise<void> {
        const iOSProject: string = path.join(projectDirectory, TestConfig.TestAppName, "ios");
        const buildContainer: string = TestConfig.usesSwiftPackageManager
            ? "-project " + path.join(iOSProject, TestConfig.TestAppName) + ".xcodeproj"
            : "-workspace " + path.join(iOSProject, TestConfig.TestAppName) + ".xcworkspace";

        return this.getEmulatorManager().getTargetEmulator()
            .then((targetEmulator: string) => {
                return TestUtil.getProcessOutput("xcodebuild " + buildContainer + " -scheme " + TestConfig.TestAppName +
                    " -configuration Release -destination \"platform=iOS Simulator,id=" + targetEmulator + "\" -derivedDataPath DerivedData", { cwd: iOSProject, timeout: 8 * 60 * 1000, maxBuffer: 1024 * 1024 * 5000, noLogStdOut: true });
            })
            .then<void>(
                () => { return null; },
                (error: any) => {
                    console.info(error);
                    if (!RNIOS.iosFirstBuild[projectDirectory]) {
                        const derivedDataFolder = path.join(iOSProject, "DerivedData");
                        if (!error.killed && fs.existsSync(derivedDataFolder)) {
                            del.sync([derivedDataFolder], { force: true });
                        }
                        RNIOS.iosFirstBuild[projectDirectory] = true;
                        return this.buildApp(projectDirectory);
                    }
                    throw error;
                });
    }
}

const supportedTargetPlatforms: Platform.IPlatform[] = [new RNAndroid(), new RNIOS()];

class RNProjectManager extends ProjectManager {
    public getPluginName(): string {
        return "React-Native";
    }

    public copyTemplate(templatePath: string, projectDirectory: string): Q.Promise<void> {
        function copyDirectoryRecursively(directoryFrom: string, directoryTo: string): Q.Promise<void> {
            const promises: Q.Promise<void>[] = [];

            fs.readdirSync(directoryFrom).forEach(file => {
                let fileStats: fs.Stats;
                const fileInFrom: string = path.join(directoryFrom, file);
                const fileInTo: string = path.join(directoryTo, file);

                try { fileStats = fs.statSync(fileInFrom); } catch (e) { }

                if (fileStats && fileStats.isFile()) {
                    promises.push(TestUtil.copyFile(fileInFrom, fileInTo, true));
                }
                else {
                    if (!fs.existsSync(fileInTo)) mkdirp.sync(fileInTo);
                    promises.push(copyDirectoryRecursively(fileInFrom, fileInTo));
                }
            });

            return Q.all<void>(promises).then(() => { return null; });
        }

        return copyDirectoryRecursively(templatePath, path.join(projectDirectory, TestConfig.TestAppName));
    }

    public setupProject(projectDirectory: string, templatePath: string, appName: string, appNamespace: string, version?: string): Q.Promise<void> {
        if (fs.existsSync(projectDirectory)) {
            del.sync([projectDirectory], { force: true });
        }
        mkdirp.sync(projectDirectory);

        const nativeDependencyFlags: string = TestConfig.usesSwiftPackageManager ? "" : " --install-pods --skip-spm";

        return TestUtil.getProcessOutput("npx @react-native-community/cli init " + appName + " --version " + ReactNativeVersion + nativeDependencyFlags, { cwd: projectDirectory, timeout: 30 * 60 * 1000 })
            .then((e) => { console.log(`"npx @react-native-community/cli init ${appName}" success. cwd=${projectDirectory}`); return e; })
            .then(this.copyTemplate.bind(this, templatePath, projectDirectory))
            .then<void>(TestUtil.getProcessOutput.bind(undefined, TestConfig.thisPluginInstallString, { cwd: path.join(projectDirectory, TestConfig.TestAppName) }))
            .then(() => { return null; })
            .catch((error) => {
                console.log(`"npx @react-native-community/cli init ${appName} failed". cwd=${projectDirectory}`, error);
                throw new Error(error);
            });
    }

    private static currentScenario: any = {};

    private static currentScenarioHasBuilt: any = {};

    public setupScenario(projectDirectory: string, appId: string, templatePath: string, jsPath: string, targetPlatform: Platform.IPlatform, version?: string): Q.Promise<void> {
        if (RNProjectManager.currentScenario[projectDirectory] === jsPath) return Q<void>(null);
        RNProjectManager.currentScenario[projectDirectory] = jsPath;
        RNProjectManager.currentScenarioHasBuilt[projectDirectory] = false;

        const indexHtml = "index.js";
        const scenarioJs = "scenarios/" + jsPath;
        const templateIndexPath = StandaloneEntryScenarios.indexOf(jsPath) === -1
            ? path.join(templatePath, indexHtml)
            : path.join(templatePath, scenarioJs);
        const destinationIndexPath = path.join(projectDirectory, TestConfig.TestAppName, indexHtml);

        console.log("Setting up scenario " + jsPath + " in " + projectDirectory);

        return TestUtil.copyFile(templateIndexPath, destinationIndexPath, true)
            .then<void>(TestUtil.replaceString.bind(undefined, destinationIndexPath, TestUtil.CODE_PUSH_TEST_APP_NAME_PLACEHOLDER, TestConfig.TestAppName))
            .then<void>(TestUtil.replaceString.bind(undefined, destinationIndexPath, TestUtil.SERVER_URL_PLACEHOLDER, targetPlatform.getServerUrl()))
            .then<void>(TestUtil.replaceString.bind(undefined, destinationIndexPath, TestUtil.INDEX_JS_PLACEHOLDER, scenarioJs))
            .then<void>(TestUtil.replaceString.bind(undefined, destinationIndexPath, TestUtil.CODE_PUSH_APP_VERSION_PLACEHOLDER, version));
    }

    public createUpdateArchive(projectDirectory: string, targetPlatform: Platform.IPlatform, isDiff?: boolean): Q.Promise<string> {
        const bundleFolder: string = path.join(projectDirectory, TestConfig.TestAppName, "CodePush/");
        const bundleName: string = (<RNPlatform><any>targetPlatform).getBundleName();
        const bundlePath: string = path.join(bundleFolder, bundleName);
        const deferred = Q.defer<string>();
        fs.exists(bundleFolder, (exists) => {
            if (exists) del.sync([bundleFolder], { force: true });
            mkdirp.sync(bundleFolder);
            deferred.resolve(undefined);
        });
        return deferred.promise
            .then(TestUtil.getProcessOutput.bind(undefined, "npx react-native bundle --entry-file index.js --platform " + targetPlatform.getName() + " --bundle-output " + bundlePath + " --assets-dest " + bundleFolder + " --dev false",
                { cwd: path.join(projectDirectory, TestConfig.TestAppName) }))
            .then<string>(TestUtil.archiveFolder.bind(undefined, bundleFolder, "", path.join(projectDirectory, TestConfig.TestAppName, "update.zip"), isDiff));
    }

    private static platformsJSON: string = "platforms.json";

    public preparePlatform(projectDirectory: string, targetPlatform: Platform.IPlatform): Q.Promise<void> {
        const deferred = Q.defer<string>();

        const platformsJSONPath = path.join(projectDirectory, RNProjectManager.platformsJSON);

        fs.exists(platformsJSONPath, (exists) => {
            if (!exists) {
                fs.writeFileSync(platformsJSONPath, "{}");
            }

            const platformJSON = eval("(" + fs.readFileSync(platformsJSONPath, "utf8") + ")");
            if (platformJSON[targetPlatform.getName()] === true) deferred.reject("Platform " + targetPlatform.getName() + " is already installed in " + projectDirectory + "!");
            else {
                platformJSON[targetPlatform.getName()] = true;
                fs.writeFileSync(platformsJSONPath, JSON.stringify(platformJSON));
                deferred.resolve(undefined);
            }
        });

        return deferred.promise
            .then<void>(() => {
                return (<RNPlatform><any>targetPlatform).installPlatform(projectDirectory);
            }, (error: any) => { console.log(error); return null; });
    }

    public cleanupAfterPlatform(projectDirectory: string, targetPlatform: Platform.IPlatform): Q.Promise<void> {
        return Q<void>(null);
    }

    public runApplication(projectDirectory: string, targetPlatform: Platform.IPlatform): Q.Promise<void> {
        console.log("Running project in " + projectDirectory + " on " + targetPlatform.getName());
        const failCallingTest = TestBuilder.failRunningTest;

        return Q<void>(null)
            .then(() => {
                if (!RNProjectManager.currentScenarioHasBuilt[projectDirectory]) {
                    return (<RNPlatform><any>targetPlatform).buildApp(projectDirectory)
                        .then(() => { RNProjectManager.currentScenarioHasBuilt[projectDirectory] = true; });
                }
            })
            .then(() => {
                return targetPlatform.getEmulatorManager().uninstallApplication(TestConfig.TestNamespace);
            })
            .then(() => {
                return (<RNPlatform><any>targetPlatform).installApp(projectDirectory)
                    .then<void>(targetPlatform.getEmulatorManager().launchInstalledApplication.bind(undefined, TestConfig.TestNamespace));
            })
            .catch((error: unknown) => {
                failCallingTest(error);
                throw error;
            });
    }
}

const ScenarioCheckForUpdatePath = "scenarioCheckForUpdate.js";
const ScenarioCheckForUpdateCustomKey = "scenarioCheckForUpdateCustomKey.js";
const ScenarioDisallowRestartImmediate = "scenarioDisallowRestartImmediate.js";
const ScenarioDisallowRestartOnResume = "scenarioDisallowRestartOnResume.js";
const ScenarioDisallowRestartOnSuspend = "scenarioDisallowRestartOnSuspend.js";
const ScenarioAllowRestartRunsQueuedRestart = "scenarioAllowRestartRunsQueuedRestart.js";
const ScenarioDownloadUpdate = "scenarioDownloadUpdate.js";
const ScenarioInstall = "scenarioInstall.js";
const ScenarioInstallOnResumeWithRevert = "scenarioInstallOnResumeWithRevert.js";
const ScenarioInstallOnSuspendWithRevert = "scenarioInstallOnSuspendWithRevert.js";
const ScenarioInstallOnRestartWithRevert = "scenarioInstallOnRestartWithRevert.js";
const ScenarioNotifyReadyThenInstallUnlessFailed = "scenarioNotifyReadyThenInstallUnlessFailed.js";
const ScenarioReportRollbackCount = "scenarioReportRollbackCount.js";
const ScenarioInstallOnRestartThenNotify = "scenarioInstallOnRestartThenNotify.js";
const ScenarioInstallOnRestartThenReload = "scenarioInstallOnRestartThenReload.js";
const ScenarioInstallOnRestartThenFixedUrlReload = "scenarioInstallOnRestartThenFixedUrlReload.js";
const ScenarioInstallOnRestartThenFixedUrlRestart = "scenarioInstallOnRestartThenFixedUrlRestart.js";
const ScenarioInstallWithRevert = "scenarioInstallWithRevert.js";
const ScenarioInstallRestart2x = "scenarioInstallRestart2x.js";
const ScenarioSync1x = "scenarioSync.js";
const ScenarioSyncResume = "scenarioSyncResume.js";
const ScenarioSyncSuspend = "scenarioSyncSuspend.js";
const ScenarioSyncResumeDelay = "scenarioSyncResumeDelay.js";
const ScenarioSyncRestartDelay = "scenarioSyncRestartDelay.js";
const ScenarioSyncSuspendDelay = "scenarioSyncSuspendDelay.js";
const ScenarioSync2x = "scenarioSync2x.js";
const ScenarioRestart = "scenarioRestart.js";
const ScenarioRestart2x = "scenarioRestart2x.js";
const ScenarioSyncMandatoryDefault = "scenarioSyncMandatoryDefault.js";
const ScenarioSyncMandatoryResume = "scenarioSyncMandatoryResume.js";
const ScenarioSyncMandatoryRestart = "scenarioSyncMandatoryRestart.js";
const ScenarioSyncMandatorySuspend = "scenarioSyncMandatorySuspend.js";

const UpdateDeviceReady = "updateDeviceReady.js";
const UpdateNotifyApplicationReady = "updateNotifyApplicationReady.js";
const UpdateSync = "updateSync.js";
const UpdateSync2x = "updateSync2x.js";
const UpdateNotifyApplicationReadyConditional = "updateNARConditional.js";
const UpdateThrowsBeforeImport = "updateThrowsBeforeImport.js";
const UpdateFixedUrlReloadBeforeReady = "updateFixedUrlReloadBeforeReady.js";
const UpdateSlowToStart = "updateSlowToStart.js";

const StandaloneEntryScenarios = [UpdateThrowsBeforeImport, UpdateSlowToStart];
const IosSettingsApp = "com.apple.Preferences";

function endAppAfterUpdateCrashed(targetPlatform: Platform.IPlatform): Q.Promise<void> {
    const emulatorManager = targetPlatform.getEmulatorManager();
    return Q.delay(5000)
        .then<void>(() => targetPlatform instanceof RNIOS
            ? emulatorManager.endRunningApplication(TestConfig.TestNamespace)
                .then<void>(() => { throw new Error("The update's process was still running after it threw."); }, () => null)
            : emulatorManager.endRunningApplication(TestConfig.TestNamespace))
        .then<void>(() => Q.delay(1000));
}

function expectRollbackOnLaunchAfterUpdateCrashed(targetPlatform: Platform.IPlatform): Q.Promise<void> {
    const emulatorManager = targetPlatform.getEmulatorManager();
    return endAppAfterUpdateCrashed(targetPlatform)
        .then<void>(() => {
            emulatorManager.launchInstalledApplication(TestConfig.TestNamespace);
            return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
        });
}

PluginTestingFramework.initializeTests(new RNProjectManager(), supportedTargetPlatforms,
    (projectManager: ProjectManager, targetPlatform: Platform.IPlatform) => {
        TestBuilder.describe("#window.codePush.checkForUpdate",
            () => {
                TestBuilder.it("window.codePush.checkForUpdate.noUpdate", false,
                    (done: Mocha.Done) => {
                        const noUpdateResponse = ServerUtil.createDefaultResponse();
                        noUpdateResponse.is_available = false;
                        noUpdateResponse.target_binary_range = "0.0.1";
                        ServerUtil.updateResponse = { update_info: noUpdateResponse };

                        ServerUtil.testMessageCallback = (requestBody: any) => {
                            try {
                                assert.strictEqual(requestBody.message, ServerUtil.TestMessage.CHECK_UP_TO_DATE);
                                done();
                            } catch (e) {
                                done(e);
                            }
                        };

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                    });

                TestBuilder.it("window.codePush.checkForUpdate.sendsBinaryHash", false,
                    (done: Mocha.Done) => {
                        if (!(<RNPlatform><any>targetPlatform).isDiffsSupported()) {
                            console.log(targetPlatform.getName() + " does not send a binary hash!");
                            done();
                            return;
                        }

                        const noUpdateResponse = ServerUtil.createDefaultResponse();
                        noUpdateResponse.is_available = false;
                        noUpdateResponse.target_binary_range = "0.0.1";

                        ServerUtil.updateCheckCallback = (request: any) => {
                            try {
                                assert(request.query.package_hash);
                            } catch (e) {
                                done(e);
                            }
                        };

                        ServerUtil.updateResponse = { update_info: noUpdateResponse };

                        ServerUtil.testMessageCallback = (requestBody: any) => {
                            try {
                                assert.strictEqual(requestBody.message, ServerUtil.TestMessage.CHECK_UP_TO_DATE);
                                done();
                            } catch (e) {
                                done(e);
                            }
                        };

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                    });

                TestBuilder.it("window.codePush.checkForUpdate.noUpdate.updateAppVersion", false,
                    (done: Mocha.Done) => {
                        const updateAppVersionResponse = ServerUtil.createDefaultResponse();
                        updateAppVersionResponse.is_available = true;
                        updateAppVersionResponse.target_binary_range = "2.0.0";
                        updateAppVersionResponse.update_app_version = true;

                        ServerUtil.updateResponse = { update_info: updateAppVersionResponse };

                        ServerUtil.testMessageCallback = (requestBody: any) => {
                            try {
                                assert.strictEqual(requestBody.message, ServerUtil.TestMessage.CHECK_UP_TO_DATE);
                                done();
                            } catch (e) {
                                done(e);
                            }
                        };

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                    });

                TestBuilder.it("window.codePush.checkForUpdate.update", true,
                    (done: Mocha.Done) => {
                        const updateResponse = ServerUtil.createUpdateResponse();
                        ServerUtil.updateResponse = { update_info: updateResponse };

                        ServerUtil.testMessageCallback = (requestBody: any) => {
                            try {
                                assert.strictEqual(requestBody.message, ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE);
                                assert.notStrictEqual(requestBody.args[0], null);
                                const remotePackage: any = requestBody.args[0];
                                assert.strictEqual(remotePackage.downloadUrl, updateResponse.download_url);
                                assert.strictEqual(remotePackage.isMandatory, updateResponse.is_mandatory);
                                assert.strictEqual(remotePackage.label, updateResponse.label);
                                assert.strictEqual(remotePackage.packageHash, updateResponse.package_hash);
                                assert.strictEqual(remotePackage.packageSize, updateResponse.package_size);
                                assert.strictEqual(remotePackage.deploymentKey, targetPlatform.getDefaultDeploymentKey());
                                done();
                            } catch (e) {
                                done(e);
                            }
                        };

                        ServerUtil.updateCheckCallback = (request: any) => {
                            try {
                                assert.notStrictEqual(null, request);
                                assert.strictEqual(request.query.deployment_key, targetPlatform.getDefaultDeploymentKey());
                            } catch (e) {
                                done(e);
                            }
                        };

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                    });

                TestBuilder.it("window.codePush.checkForUpdate.error", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = "invalid {{ json";

                        ServerUtil.testMessageCallback = (requestBody: any) => {
                            try {
                                assert.strictEqual(requestBody.message, ServerUtil.TestMessage.CHECK_ERROR);
                                done();
                            } catch (e) {
                                done(e);
                            }
                        };

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                    });
            }, ScenarioCheckForUpdatePath);

        TestBuilder.describe("#window.codePush.checkForUpdate.customKey",
            () => {
                TestBuilder.it("window.codePush.checkForUpdate.customKey.update", false,
                    (done: Mocha.Done) => {
                        const updateResponse = ServerUtil.createUpdateResponse();
                        ServerUtil.updateResponse = { update_info: updateResponse };

                        ServerUtil.updateCheckCallback = (request: any) => {
                            try {
                                assert.notStrictEqual(null, request);
                                assert.strictEqual(request.query.deployment_key, "CUSTOM-DEPLOYMENT-KEY");
                                done();
                            } catch (e) {
                                done(e);
                            }
                        };

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                    });
            }, ScenarioCheckForUpdateCustomKey);

        TestBuilder.describe("#remotePackage.download",
            () => {
                TestBuilder.it("remotePackage.download.success", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        ServerUtil.updatePackagePath = path.join(TestConfig.templatePath, "index.js");

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);

                        ServerUtil.expectTestMessages([
                            ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                            ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED])
                            .then(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("remotePackage.download.error", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        ServerUtil.updateResponse.update_info.download_url = "http://invalid_url";

                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);

                        ServerUtil.expectTestMessages([
                            ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                            ServerUtil.TestMessage.DOWNLOAD_ERROR])
                            .then(() => { done(); }, (e) => { done(e); });
                    });

                ["chain.zip", "deep.zip", "bundle-first.zip", "direct.zip"].forEach((fixture: string) => {
                    TestBuilder.it("remotePackage.download.symlinkZip." + fixture, false,
                        (done: Mocha.Done) => {
                            ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                            ServerUtil.updatePackagePath = path.join(TestConfig.templatePath, "..", "fixtures", "symlink-zips", fixture);

                            projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);

                            ServerUtil.expectTestMessages([
                                ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                new ServerUtil.AppMessage(ServerUtil.TestMessage.DOWNLOAD_ERROR, ["CodePushInvalidUpdate"])])
                                .then(() => { done(); }, (e) => { done(e); });
                        });
                });
            }, ScenarioDownloadUpdate);

        TestBuilder.describe("#localPackage.install",
            () => {

                TestBuilder.it("localPackage.install.handlesDiff.againstBinary", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Diff Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.install.immediately", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstall);

        TestBuilder.describe("#localPackage.install.revert",
            () => {
                TestBuilder.it("localPackage.install.revert.dorevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (bad update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.install.revert.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.install.revert.throwsBeforeImport", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateThrowsBeforeImport, "Update 1 (throws before importing the SDK)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => expectRollbackOnLaunchAfterUpdateCrashed(targetPlatform))
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallWithRevert);

        TestBuilder.describe("#localPackage.installOnNextResume",
            () => {
                TestBuilder.it("localPackage.installOnNextResume.dorevert", true,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextResume.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnResumeWithRevert);

        TestBuilder.describe("#localPackage.installOnNextSuspend",
            () => {
                TestBuilder.it("localPackage.installOnNextSuspend.dorevert", true,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextSuspend.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                if (!(targetPlatform instanceof RNIOS)) return;

                TestBuilder.it("localPackage.installOnNextSuspend.endedWhileAway", false,
                    (done: Mocha.Done) => {
                        const emulatorManager = targetPlatform.getEmulatorManager();
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateSlowToStart, "Update 1 (slow to start)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                emulatorManager.launchInstalledApplication(IosSettingsApp);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE])
                                    .timeout(20000, "The update did not start while the app was away.");
                            })
                            .then<void>(() => Q.delay(2000))
                            .then<void>(() => {
                                emulatorManager.restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnSuspendWithRevert);

        TestBuilder.describe("localPackage installOnNextRestart",
            () => {
                TestBuilder.it("localPackage.installOnNextRestart.dorevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                console.log("Update hash: " + ServerUtil.updateResponse.update_info.package_hash);
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                console.log("Update hash: " + ServerUtil.updateResponse.update_info.package_hash);
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.norevert", true,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.revertToPrevious", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReadyConditional, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                                setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 2 (bad update)")
                                    .then(() => { return targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace); });
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                ServerUtil.testMessageResponse = ServerUtil.TestMessageResponse.SKIP_NOTIFY_APPLICATION_READY;
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    ServerUtil.TestMessage.SKIPPED_NOTIFY_APPLICATION_READY]);
                            })
                            .then<void>(() => {
                                ServerUtil.testMessageResponse = undefined;
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.throwsBeforeImport", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateThrowsBeforeImport, "Update 1 (throws before importing the SDK)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => expectRollbackOnLaunchAfterUpdateCrashed(targetPlatform))
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnRestartWithRevert);

        TestBuilder.describe("localPackage installOnNextRestart notifyAfterInstall",
            () => {
                TestBuilder.it("localPackage.installOnNextRestart.notifyAfterInstall.dorevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                                    ServerUtil.TestMessage.NOTIFY_APP_READY_SUCCESS]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.notifyAfterInstall.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                                    ServerUtil.TestMessage.NOTIFY_APP_READY_SUCCESS]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnRestartThenNotify);

        TestBuilder.describe("localPackage installOnNextRestart foreignReload",
            () => {
                const updateRunsAfterReload = targetPlatform instanceof RNIOS;
                const messageAfterReload = updateRunsAfterReload
                    ? ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE
                    : ServerUtil.TestMessage.NOTIFY_APP_READY_SUCCESS;
                const expectInstallThenReload = (): Q.Promise<void> => ServerUtil.expectTestMessages([
                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                    messageAfterReload]);
                const restartIntoUpdateUnlessRunning = (): Q.Promise<void> => {
                    if (updateRunsAfterReload) return Q<void>(null);
                    targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                    return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                };

                TestBuilder.it("localPackage.installOnNextRestart.foreignReload.dorevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectInstallThenReload();
                            })
                            .then<void>(restartIntoUpdateUnlessRunning)
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.foreignReload.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectInstallThenReload();
                            })
                            .then<void>(restartIntoUpdateUnlessRunning)
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnRestartThenReload);

        const FixedBundleURLHandedOut = "FIXED_BUNDLE_URL_HANDED_OUT";
        const StatusReport = "STATUS_REPORT";
        const DeploymentFailed = "DeploymentFailed";
        const FirstRunFalse = "FIRST_RUN_FALSE";
        const RestartRefused = "RESTART_REFUSED";

        TestBuilder.describe("localPackage installOnNextRestart fixedBundleURLReload",
            () => {
                if (!(targetPlatform instanceof RNIOS)) return;

                const expectInstallThenLaunchBundleAgain = (): Q.Promise<void> => ServerUtil.expectTestMessages([
                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                    FixedBundleURLHandedOut,
                    ServerUtil.TestMessage.NOTIFY_APP_READY_SUCCESS,
                    FirstRunFalse]);

                TestBuilder.it("localPackage.installOnNextRestart.fixedBundleURLReload.dorevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectInstallThenLaunchBundleAgain();
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.fixedBundleURLReload.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectInstallThenLaunchBundleAgain();
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnRestartThenFixedUrlReload);

        TestBuilder.describe("localPackage installOnNextRestart fixedBundleURLRestart",
            () => {
                if (!(targetPlatform instanceof RNIOS)) return;

                const restartRunsLaunchBundle = !TestConfig.isOldArchitecture;
                const expectInstallThenRestart = (): Q.Promise<void> => ServerUtil.expectTestMessages(restartRunsLaunchBundle
                    ? [
                        ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                        ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                        ServerUtil.TestMessage.UPDATE_INSTALLED,
                        FixedBundleURLHandedOut,
                        ServerUtil.TestMessage.NOTIFY_APP_READY_SUCCESS,
                        FirstRunFalse,
                        RestartRefused]
                    : [
                        ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                        ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                        ServerUtil.TestMessage.UPDATE_INSTALLED,
                        FixedBundleURLHandedOut,
                        ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                const restartIntoUpdateIfLaunchBundleRan = (): Q.Promise<void> => {
                    if (!restartRunsLaunchBundle) return Q<void>(null);
                    targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                    return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                };

                TestBuilder.it("localPackage.installOnNextRestart.fixedBundleURLRestart.dorevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectInstallThenRestart();
                            })
                            .then<void>(restartIntoUpdateIfLaunchBundleRan)
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.fixedBundleURLRestart.norevert", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1 (good update)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectInstallThenRestart();
                            })
                            .then<void>(restartIntoUpdateIfLaunchBundleRan)
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnRestartThenFixedUrlRestart);

        TestBuilder.describe("localPackage installOnNextRestart fixedBundleURLRestart fromUpdate",
            () => {
                if (!(targetPlatform instanceof RNIOS) || TestConfig.isOldArchitecture) return;

                TestBuilder.it("localPackage.installOnNextRestart.fixedBundleURLRestart.fromUpdate", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, ScenarioInstallOnRestartThenFixedUrlRestart, "Update 1 (fixed host)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<string>(() => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                                return setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 2 (bad update)");
                            })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                                    FixedBundleURLHandedOut,
                                    ServerUtil.TestMessage.NOTIFY_APP_READY_SUCCESS,
                                    FirstRunFalse,
                                    RestartRefused]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioInstallOnRestartWithRevert);

        TestBuilder.describe("localPackage installOnNextRestart fixedBundleURLReload inUpdate",
            () => {
                if (!(targetPlatform instanceof RNIOS)) return;

                const rollbackReloadCrashes = !TestConfig.isOldArchitecture;
                const waitMilliseconds = 120000;
                const expectMessagesWithoutHandOuts = (expectedMessages: (string | ServerUtil.AppMessage)[]): Q.Promise<void> => {
                    const expectation = ServerUtil.expectTestMessages(expectedMessages);
                    const checkMessage = ServerUtil.testMessageCallback;
                    ServerUtil.testMessageCallback = (requestBody: any) => {
                        if (requestBody.message !== FixedBundleURLHandedOut) checkMessage(requestBody);
                    };
                    return expectation;
                };
                const expectMessagesSoon = (expectedMessages: (string | ServerUtil.AppMessage)[]): Q.Promise<void> =>
                    expectMessagesWithoutHandOuts(expectedMessages)
                        .timeout(waitMilliseconds, "No expected message within " + waitMilliseconds + " ms: " + JSON.stringify(expectedMessages));
                const binaryReported = new ServerUtil.AppMessage(StatusReport, [null, null, "1.0.0"]);
                const rollbackReported = new ServerUtil.AppMessage(StatusReport, [DeploymentFailed, "mock-update", null]);
                const nothingReported = new ServerUtil.AppMessage(StatusReport, [null, null, null]);

                TestBuilder.it("localPackage.installOnNextRestart.fixedBundleURLReload.inUpdate.reportsRollback", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                        const failureReports: { status?: string; label?: string }[] = [];
                        const failureReported = Q.defer<void>();
                        ServerUtil.reportStatusDeployCallback = (requestBody: any): void => {
                            if (requestBody.status !== DeploymentFailed) return;
                            failureReports.push(requestBody);
                            failureReported.resolve(undefined);
                        };
                        const launchExpecting = (expectedReport: ServerUtil.AppMessage): Q.Promise<void> => {
                            targetPlatform.getEmulatorManager().launchInstalledApplication(TestConfig.TestNamespace);
                            return expectMessagesSoon([expectedReport, ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                        };
                        const endApp = (): Q.Promise<void> => Q.delay(3000)
                            .then<void>(() => targetPlatform.getEmulatorManager().endRunningApplication(TestConfig.TestNamespace))
                            .then<void>(() => Q.delay(1000));
                        const expectFailureReports = (): void => {
                            assert.strictEqual(failureReports.length, 1, "failure reports: " + JSON.stringify(failureReports));
                            assert.strictEqual(failureReports[0].label, "mock-update");
                        };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateFixedUrlReloadBeforeReady, "Update 1 (reloads before notifyAppReady)")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return expectMessagesWithoutHandOuts([
                                    binaryReported,
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return expectMessagesSoon(rollbackReloadCrashes
                                    ? [ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]
                                    : [ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE, rollbackReported, ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .then<void>(() => rollbackReloadCrashes
                                ? endAppAfterUpdateCrashed(targetPlatform).then<void>(() => launchExpecting(rollbackReported))
                                : null)
                            .then<void>(() => failureReported.promise.timeout(waitMilliseconds, "No failure report within " + waitMilliseconds + " ms"))
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports())
                            .then<void>(() => launchExpecting(nothingReported))
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports())
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioNotifyReadyThenInstallUnlessFailed);

        TestBuilder.describe("localPackage installOnNextRestart rollbackReport",
            () => {
                const waitMilliseconds = 120000;
                const reportSettleMilliseconds = 5000;
                const expectMessagesSoon = (expectedMessages: (string | ServerUtil.AppMessage)[]): Q.Promise<void> =>
                    ServerUtil.expectTestMessages(expectedMessages)
                        .timeout(waitMilliseconds, "No expected message within " + waitMilliseconds + " ms: " + JSON.stringify(expectedMessages));
                const binaryReported = new ServerUtil.AppMessage(StatusReport, [null, null, "1.0.0", null]);
                const rollbackReported = (rollbackCount: number | null): ServerUtil.AppMessage =>
                    new ServerUtil.AppMessage(StatusReport, [DeploymentFailed, "mock-update", null, rollbackCount]);
                const nothingReported = (rollbackCount: number | null): ServerUtil.AppMessage =>
                    new ServerUtil.AppMessage(StatusReport, [null, null, null, rollbackCount]);

                interface FailureReports {
                    attempts: { status?: string; label?: string }[];
                    accepted: { status?: string; label?: string }[];
                    refused: boolean;
                    refusedAttempts: number;
                }

                const recordFailureReports = (): FailureReports => {
                    const reports: FailureReports = { attempts: [], accepted: [], refused: true, refusedAttempts: 0 };
                    ServerUtil.reportStatusDeployCallback = (requestBody: any): number | void => {
                        if (requestBody.status !== DeploymentFailed) return undefined;
                        reports.attempts.push(requestBody);
                        if (reports.refused) return 500;
                        reports.accepted.push(requestBody);
                        return undefined;
                    };
                    return reports;
                };

                const waitFor = (condition: () => boolean, description: string): Q.Promise<void> => {
                    const deadline = Date.now() + waitMilliseconds;
                    const poll = (): Q.Promise<void> => {
                        if (condition()) return Q<void>(null);
                        if (Date.now() > deadline) return Q.reject<void>(new Error("Timed out waiting for " + description));
                        return Q.delay(500).then(poll);
                    };
                    return poll();
                };

                const endApp = (): Q.Promise<void> => Q.delay(reportSettleMilliseconds)
                    .then<void>(() => targetPlatform.getEmulatorManager().endRunningApplication(TestConfig.TestNamespace))
                    .then<void>(() => Q.delay(1000));

                const launchExpecting = (expectedMessages: (string | ServerUtil.AppMessage)[]): Q.Promise<void> => {
                    targetPlatform.getEmulatorManager().launchInstalledApplication(TestConfig.TestNamespace);
                    return expectMessagesSoon(expectedMessages);
                };

                const expectFailureReports = (reports: FailureReports, attemptsAfterRefusal: number, accepted: number): void => {
                    assert.strictEqual(reports.attempts.length, reports.refusedAttempts + attemptsAfterRefusal, "failure report attempts after "
                        + reports.refusedAttempts + " refused: " + JSON.stringify(reports.attempts));
                    assert.strictEqual(reports.accepted.length, accepted, "accepted failure reports: " + JSON.stringify(reports.accepted));
                    reports.attempts.forEach((report) => assert.strictEqual(report.label, "mock-update"));
                };

                const rollBackToBinaryWithRefusedReport = (reports: FailureReports): Q.Promise<void> => {
                    ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                    return setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (never confirms)")
                        .then<void>((updatePath: string) => {
                            ServerUtil.updatePackagePath = updatePath;
                            projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                            return ServerUtil.expectTestMessages([
                                binaryReported,
                                ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                ServerUtil.TestMessage.UPDATE_INSTALLED]);
                        })
                        .then<void>(() => {
                            targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                            return expectMessagesSoon([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                        })
                        .then<void>(() => {
                            targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                            return expectMessagesSoon([rollbackReported(null), ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                        })
                        .then<void>(() => waitFor(() => reports.attempts.length >= 1, "the refused failure report"))
                        .then<void>(() => Q.delay(reportSettleMilliseconds))
                        .then<void>(() => {
                            reports.refusedAttempts = reports.attempts.length;
                            expectFailureReports(reports, 0, 0);
                        });
                };

                TestBuilder.it("localPackage.installOnNextRestart.rollbackReport.retriedUnderBinary", false,
                    (done: Mocha.Done) => {
                        const reports = recordFailureReports();

                        rollBackToBinaryWithRefusedReport(reports)
                            .then<void>(endApp)
                            .then<void>(() => {
                                reports.refused = false;
                                return launchExpecting([rollbackReported(1), ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]);
                            })
                            .then<void>(() => waitFor(() => reports.accepted.length >= 1, "the resent failure report"))
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports(reports, 1, 1))
                            .then<void>(() => launchExpecting([nothingReported(1), ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]))
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports(reports, 1, 1))
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.rollbackReport.retriedOnResume", false,
                    (done: Mocha.Done) => {
                        const reports = recordFailureReports();

                        rollBackToBinaryWithRefusedReport(reports)
                            .then<void>(() => {
                                reports.refused = false;
                                return targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                            })
                            .then<void>(() => waitFor(() => reports.accepted.length >= 1, "the failure report resent on resume"))
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports(reports, 1, 1))
                            .then<void>(() => launchExpecting([nothingReported(1), ServerUtil.TestMessage.UPDATE_FAILED_PREVIOUSLY]))
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports(reports, 1, 1))
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("localPackage.installOnNextRestart.rollbackReport.droppedOnBinaryChange", false,
                    (done: Mocha.Done) => {
                        const reports = recordFailureReports();

                        rollBackToBinaryWithRefusedReport(reports)
                            .then<void>(endApp)
                            .then<void>(() => (<RNPlatform><any>targetPlatform).installApp(TestConfig.testRunDirectory))
                            .then<void>(() => {
                                reports.refused = false;
                                return launchExpecting([
                                    nothingReported(null),
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED]);
                            })
                            .then<void>(endApp)
                            .then<void>(() => expectFailureReports(reports, 0, 0))
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioReportRollbackCount);

        TestBuilder.describe("#codePush.allowRestart queuedRestartApp",
            () => {
                if (!(targetPlatform instanceof RNIOS)) return;

                TestBuilder.it("codePush.allowRestart.queuedRestartApp", false,
                    (done: Mocha.Done) => {
                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                        ServerUtil.expectTestMessages([FixedBundleURLHandedOut, FixedBundleURLHandedOut])
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioAllowRestartRunsQueuedRestart);

        TestBuilder.describe("#codePush.restartApplication",
            () => {
                TestBuilder.it("codePush.restartApplication.checkPackages", true,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupUpdateScenario(projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1")
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.PENDING_PACKAGE, [null]),
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.CURRENT_PACKAGE, [null]),
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED]),
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.PENDING_PACKAGE, [ServerUtil.updateResponse.update_info.package_hash]),
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.CURRENT_PACKAGE, [null]),
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            }, ScenarioRestart);

        TestBuilder.describe("#codePush.restartApplication.2x",
            () => {
                TestBuilder.it("blocks when a restart is in progress and doesn't crash if there is a pending package", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                        setupTestRunScenario(projectManager, targetPlatform, ScenarioInstallRestart2x)
                            .then(setupUpdateScenario.bind(this, projectManager, targetPlatform, UpdateDeviceReady, "Update 1"))
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("doesn't block when the restart is ignored", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                        setupTestRunScenario(projectManager, targetPlatform, ScenarioRestart2x)
                            .then(setupUpdateScenario.bind(this, projectManager, targetPlatform, UpdateDeviceReady, "Update 1"))
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            });

        TestBuilder.describe("#window.codePush.sync",
            () => {
                TestBuilder.describe("#window.codePush.sync 1x",
                    () => {
                        TestBuilder.it("window.codePush.sync.noupdate", false,
                            (done: Mocha.Done) => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };

                                Q({})
                                    .then<void>(p => {
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.checkerror", false,
                            (done: Mocha.Done) => {
                                ServerUtil.updateResponse = "invalid {{ json";

                                Q({})
                                    .then<void>(p => {
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_ERROR])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.downloaderror", false,
                            (done: Mocha.Done) => {
                                const invalidUrlResponse = ServerUtil.createUpdateResponse();
                                invalidUrlResponse.download_url = "http://" + path.join(TestConfig.templatePath, "invalid_path.zip");
                                ServerUtil.updateResponse = { update_info: invalidUrlResponse };

                                Q({})
                                    .then<void>(p => {
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_ERROR])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.dorevert", false,
                            (done: Mocha.Done) => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                                setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (bad update)")
                                    .then<void>((updatePath: string) => {
                                        ServerUtil.updatePackagePath = updatePath;
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                                    })
                                    .then<void>(() => {
                                        targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.update", false,
                            (done: Mocha.Done) => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                                setupUpdateScenario(projectManager, targetPlatform, UpdateSync, "Update 1 (good update)")
                                    .then<void>((updatePath: string) => {
                                        ServerUtil.updatePackagePath = updatePath;
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .then<void>(() => {
                                        const noUpdateResponse = ServerUtil.createDefaultResponse();
                                        noUpdateResponse.is_available = false;
                                        noUpdateResponse.target_binary_range = "0.0.1";
                                        ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                        targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                        return ServerUtil.expectTestMessages([
                                            ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                    }, ScenarioSync1x);

                TestBuilder.describe("#window.codePush.sync 2x",
                    () => {
                        TestBuilder.it("window.codePush.sync.2x.noupdate", false,
                            (done: Mocha.Done) => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };

                                Q({})
                                    .then<void>(p => {
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.2x.checkerror", false,
                            (done: Mocha.Done) => {
                                ServerUtil.updateResponse = "invalid {{ json";

                                Q({})
                                    .then<void>(p => {
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_ERROR])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.2x.downloaderror", false,
                            (done: Mocha.Done) => {
                                const invalidUrlResponse = ServerUtil.createUpdateResponse();
                                invalidUrlResponse.download_url = "http://" + path.join(TestConfig.templatePath, "invalid_path.zip");
                                ServerUtil.updateResponse = { update_info: invalidUrlResponse };

                                Q({})
                                    .then<void>(p => {
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_ERROR])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.2x.dorevert", false,
                            (done: Mocha.Done) => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                                setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (bad update)")
                                    .then<void>((updatePath: string) => {
                                        ServerUtil.updatePackagePath = updatePath;
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                                    })
                                    .then<void>(() => {
                                        targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });

                        TestBuilder.it("window.codePush.sync.2x.update", true,
                            (done: Mocha.Done) => {
                                ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                                setupUpdateScenario(projectManager, targetPlatform, UpdateSync2x, "Update 1 (good update)")
                                    .then<void>((updatePath: string) => {
                                        ServerUtil.updatePackagePath = updatePath;
                                        projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                        return ServerUtil.expectTestMessages([
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .then<void>(() => {
                                        const noUpdateResponse = ServerUtil.createDefaultResponse();
                                        noUpdateResponse.is_available = false;
                                        noUpdateResponse.target_binary_range = "0.0.1";
                                        ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                        targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                        return ServerUtil.expectTestMessages([
                                            ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_IN_PROGRESS]),
                                            new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                                    })
                                    .done(() => { done(); }, (e) => { done(e); });
                            });
                    }, ScenarioSync2x);
            });

        TestBuilder.describe("#window.codePush.sync minimum background duration tests",
            () => {
                TestBuilder.it("defaults to no minimum for Resume mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncResume).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateSync, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then<void>(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("min background duration 5s for Resume mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncResumeDelay).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateSync, "Update 1 (good update)");
                        })
                            .then((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                return targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace, 3 * 1000);
                            })
                            .then(() => {
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace, 6 * 1000);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("defaults to no minimum for Suspend mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncSuspend).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateSync, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then<void>(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("min background duration 5s for Suspend mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncSuspendDelay).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateSync, "Update 1 (good update)");
                        })
                            .then((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                return targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace, 3 * 1000);
                            })
                            .then(() => {
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace, 6 * 1000);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("has no effect on restart", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncRestartDelay).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateSync, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then<void>(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE,
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UP_TO_DATE])]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            });

        TestBuilder.describe("#window.codePush.sync mandatory install mode tests",
            () => {
                TestBuilder.it("defaults to IMMEDIATE", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(true, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncMandatoryDefault).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("works correctly when update is mandatory and mandatory install mode is Resume", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(true, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncMandatoryResume).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then<void>(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace, 5 * 1000);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("works correctly when update is mandatory and mandatory install mode is Suspend", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(true, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncMandatorySuspend).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    new ServerUtil.AppMessage(ServerUtil.TestMessage.SYNC_STATUS, [ServerUtil.TestMessage.SYNC_UPDATE_INSTALLED])]);
                            })
                            .then<void>(() => {
                                const noUpdateResponse = ServerUtil.createDefaultResponse();
                                noUpdateResponse.is_available = false;
                                noUpdateResponse.target_binary_range = "0.0.1";
                                ServerUtil.updateResponse = { update_info: noUpdateResponse };
                                targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("has no effect on updates that are not mandatory", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };

                        setupTestRunScenario(projectManager, targetPlatform, ScenarioSyncMandatoryRestart).then<string>(() => {
                            return setupUpdateScenario(projectManager, targetPlatform, UpdateDeviceReady, "Update 1 (good update)");
                        })
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            });

        TestBuilder.describe("#codePush.disallowRestart",
            () => {
                TestBuilder.it("disallowRestart with IMMEDIATE install mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                        setupTestRunScenario(projectManager, targetPlatform, ScenarioDisallowRestartImmediate)
                            .then(setupUpdateScenario.bind(this, projectManager, targetPlatform, UpdateNotifyApplicationReady, "Update 1"))
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED,
                                    ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE
                                ]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("disallowRestart with ON_NEXT_RESUME install mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                        setupTestRunScenario(projectManager, targetPlatform, ScenarioDisallowRestartOnResume)
                            .then(setupUpdateScenario.bind(this, projectManager, targetPlatform, UpdateDeviceReady, "Update 1"))
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED
                                ]);
                            })
                            .then<void>(() => {
                                return targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });

                TestBuilder.it("disallowRestart with ON_NEXT_SUSPEND install mode", false,
                    (done: Mocha.Done) => {
                        ServerUtil.updateResponse = { update_info: ServerUtil.createUpdateResponse(false, targetPlatform) };
                        setupTestRunScenario(projectManager, targetPlatform, ScenarioDisallowRestartOnSuspend)
                            .then(setupUpdateScenario.bind(this, projectManager, targetPlatform, UpdateDeviceReady, "Update 1"))
                            .then<void>((updatePath: string) => {
                                ServerUtil.updatePackagePath = updatePath;
                                projectManager.runApplication(TestConfig.testRunDirectory, targetPlatform);
                                return ServerUtil.expectTestMessages([
                                    ServerUtil.TestMessage.CHECK_UPDATE_AVAILABLE,
                                    ServerUtil.TestMessage.DOWNLOAD_SUCCEEDED,
                                    ServerUtil.TestMessage.UPDATE_INSTALLED
                                ]);
                            })
                            .then<void>(() => {
                                return targetPlatform.getEmulatorManager().resumeApplication(TestConfig.TestNamespace);
                            })
                            .then<void>(() => {
                                targetPlatform.getEmulatorManager().restartApplication(TestConfig.TestNamespace);
                                return ServerUtil.expectTestMessages([ServerUtil.TestMessage.DEVICE_READY_AFTER_UPDATE]);
                            })
                            .done(() => { done(); }, (e) => { done(e); });
                    });
            });
    });
