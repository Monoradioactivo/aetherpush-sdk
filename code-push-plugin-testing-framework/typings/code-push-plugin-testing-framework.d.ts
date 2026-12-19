declare module 'code-push-plugin-testing-framework/script/platform' {
	import Q = require("q");
	export interface IPlatform {
	    getName(): string;
	    getCommandLineFlagName(): string;
	    getServerUrl(): string;
	    getEmulatorManager(): IEmulatorManager;
	    getDefaultDeploymentKey(): string;
	}
	export interface IEmulatorManager {
	    getTargetEmulator(): Q.Promise<string>;
	    bootEmulator(restartEmulators: boolean): Q.Promise<void>;
	    launchInstalledApplication(appId: string): Q.Promise<void>;
	    endRunningApplication(appId: string): Q.Promise<void>;
	    restartApplication(appId: string): Q.Promise<void>;
	    resumeApplication(appId: string, delayBeforeResumingMs?: number): Q.Promise<void>;
	    prepareEmulatorForTest(appId: string): Q.Promise<void>;
	    uninstallApplication(appId: string): Q.Promise<void>;
	}
	export class Android implements IPlatform {
	    private emulatorManager;
	    private serverUrl;
	    constructor(emulatorManager: IEmulatorManager);
	    getName(): string;
	    getCommandLineFlagName(): string;
	    private static DEFAULT_ANDROID_SERVER_URL;
	    getServerUrl(): string;
	    getEmulatorManager(): IEmulatorManager;
	    getDefaultDeploymentKey(): string;
	}
	export class IOS implements IPlatform {
	    private emulatorManager;
	    private serverUrl;
	    constructor(emulatorManager: IEmulatorManager);
	    getName(): string;
	    getCommandLineFlagName(): string;
	    private static DEFAULT_IOS_SERVER_URL;
	    getServerUrl(): string;
	    getEmulatorManager(): IEmulatorManager;
	    getDefaultDeploymentKey(): string;
	}
	export class AndroidEmulatorManager implements IEmulatorManager {
	    private targetEmulator;
	    getTargetEmulator(): Q.Promise<string>;
	    bootEmulator(restartEmulators: boolean): Q.Promise<void>;
	    launchInstalledApplication(appId: string): Q.Promise<void>;
	    endRunningApplication(appId: string): Q.Promise<void>;
	    restartApplication(appId: string): Q.Promise<void>;
	    resumeApplication(appId: string, delayBeforeResumingMs?: number): Q.Promise<void>;
	    prepareEmulatorForTest(appId: string): Q.Promise<void>;
	    uninstallApplication(appId: string): Q.Promise<void>;
	}
	export class IOSEmulatorManager implements IEmulatorManager {
	    private targetEmulator;
	    getTargetEmulator(): Q.Promise<string>;
	    bootEmulator(restartEmulators: boolean): Q.Promise<void>;
	    launchInstalledApplication(appId: string): Q.Promise<void>;
	    endRunningApplication(appId: string): Q.Promise<void>;
	    restartApplication(appId: string): Q.Promise<void>;
	    resumeApplication(appId: string, delayBeforeResumingMs?: number): Q.Promise<void>;
	    prepareEmulatorForTest(appId: string): Q.Promise<void>;
	    uninstallApplication(appId: string): Q.Promise<void>;
	}

}
declare module 'code-push-plugin-testing-framework/script/projectManager' {
	import Q = require("q");
	import platform = require('code-push-plugin-testing-framework/script/platform');
	export class ProjectManager {
	    static DEFAULT_APP_VERSION: string;
	    private static NOT_IMPLEMENTED_ERROR_MSG;
	    getPluginName(): string;
	    setupProject(projectDirectory: string, templatePath: string, appName: string, appNamespace: string, version?: string): Q.Promise<void>;
	    setupScenario(projectDirectory: string, appId: string, templatePath: string, jsPath: string, targetPlatform: platform.IPlatform, version?: string): Q.Promise<void>;
	    createUpdateArchive(projectDirectory: string, targetPlatform: platform.IPlatform, isDiff?: boolean): Q.Promise<string>;
	    preparePlatform(projectDirectory: string, targetPlatform: platform.IPlatform): Q.Promise<void>;
	    cleanupAfterPlatform(projectDirectory: string, targetPlatform: platform.IPlatform): Q.Promise<void>;
	    runApplication(projectDirectory: string, targetPlatform: platform.IPlatform): Q.Promise<void>;
	}
	export function setupTestRunScenario(projectManager: ProjectManager, targetPlatform: platform.IPlatform, scenarioJsPath: string, version?: string): Q.Promise<void>;
	export function setupUpdateScenario(projectManager: ProjectManager, targetPlatform: platform.IPlatform, scenarioJsPath: string, version: string): Q.Promise<string>;

}
declare module 'code-push-plugin-testing-framework/script/test' {
	import Platform = require('code-push-plugin-testing-framework/script/platform');
	import { ProjectManager } from 'code-push-plugin-testing-framework/script/projectManager';
	export function initializeTests(projectManager: ProjectManager, supportedTargetPlatforms: Platform.IPlatform[], describeTests: (projectManager: ProjectManager, targetPlatform: Platform.IPlatform) => void): void;

}
declare module 'code-push-plugin-testing-framework/script/serverUtil' {
	import platform = require('code-push-plugin-testing-framework/script/platform');
	import Q = require("q");
	export var server: any;
	export var updateResponse: any;
	export var testMessageResponse: any;
	export var testMessageCallback: (requestBody: any) => void;
	export var updateCheckCallback: (requestBody: any) => void;
	export var reportStatusDeployCallback: (requestBody: any) => number | void;
	export var updatePackagePath: string;
	export function setupServer(targetPlatform: platform.IPlatform): void;
	export function cleanupServer(): void;
	export class CheckForUpdateResponseMock {
		download_url: string;
		is_available: boolean;
		should_run_binary_version: boolean;
		package_size: number;
		update_app_version: boolean;
		target_binary_range: string;
		is_disabled: boolean;
		description: string;
		label: string;
		package_hash: string;
		is_mandatory: boolean;
	}
	export class UpdateCheckRequestMock {
	    deploymentKey: string;
	    appVersion: string;
	    packageHash: string;
	    isCompanion: boolean;
	}
	export function createDefaultResponse(): CheckForUpdateResponseMock;
	export function createUpdateResponse(mandatory?: boolean, targetPlatform?: platform.IPlatform, randomHash?: boolean): CheckForUpdateResponseMock;
	export function expectTestMessages(expectedMessages: (string | AppMessage)[]): Q.Promise<void>;
	export class TestMessage {
	    static CHECK_UP_TO_DATE: string;
	    static CHECK_UPDATE_AVAILABLE: string;
	    static CHECK_ERROR: string;
	    static DOWNLOAD_SUCCEEDED: string;
	    static DOWNLOAD_ERROR: string;
	    static UPDATE_INSTALLED: string;
	    static INSTALL_ERROR: string;
	    static DEVICE_READY_AFTER_UPDATE: string;
	    static UPDATE_FAILED_PREVIOUSLY: string;
	    static NOTIFY_APP_READY_SUCCESS: string;
	    static NOTIFY_APP_READY_FAILURE: string;
	    static SKIPPED_NOTIFY_APPLICATION_READY: string;
	    static SYNC_STATUS: string;
	    static RESTART_SUCCEEDED: string;
	    static RESTART_FAILED: string;
	    static PENDING_PACKAGE: string;
	    static CURRENT_PACKAGE: string;
	    static SYNC_UP_TO_DATE: number;
	    static SYNC_UPDATE_INSTALLED: number;
	    static SYNC_UPDATE_IGNORED: number;
	    static SYNC_ERROR: number;
	    static SYNC_IN_PROGRESS: number;
	    static SYNC_CHECKING_FOR_UPDATE: number;
	    static SYNC_AWAITING_USER_ACTION: number;
	    static SYNC_DOWNLOADING_PACKAGE: number;
	    static SYNC_INSTALLING_UPDATE: number;
	}
	export class TestMessageResponse {
	    static SKIP_NOTIFY_APPLICATION_READY: string;
	}
	export class AppMessage {
	    message: string;
	    args: any[];
	    constructor(message: string, args: any[]);
	    static fromString(message: string): AppMessage;
	}
	export function areEqual(m1: AppMessage, m2: AppMessage): boolean;

}
declare module 'code-push-plugin-testing-framework/script/testBuilder' {
	import Platform = require('code-push-plugin-testing-framework/script/platform');
	import { ProjectManager } from 'code-push-plugin-testing-framework/script/projectManager';
	export class TestBuilder {
	    static describe: ITestBuilderContextDefintion;
	    static it: ITestBuilderTestDefinition;
	    static failRunningTest: (error: unknown) => void;
	}
	export class TestContext {
	    static projectManager: ProjectManager;
	    static targetPlatform: Platform.IPlatform;
	}
	export interface ITestBuilderContextDefintion {
	    (description: string, spec: () => void, scenarioPath?: string): void;
	    only(description: string, spec: () => void, scenarioPath?: string): void;
	    skip(description: string, spec: () => void, scenarioPath?: string): void;
	}
	export interface ITestBuilderTestDefinition {
	    (expectation: string, isCoreTest: boolean, assertion: (done: Mocha.Done) => void): void;
	    only(expectation: string, isCoreTest: boolean, assertion: (done: Mocha.Done) => void): void;
	    skip(expectation: string, isCoreTest: boolean, assertion: (done: Mocha.Done) => void): void;
	}

}
declare module 'code-push-plugin-testing-framework/script/testConfig' {
	export const TestAppName: string;
	export const TestNamespace: string;
	export const AcquisitionSDKPluginName: string;
	export const templatePath: string;
	export const thisPluginInstallString: string;
	export const testRunDirectory: string;
	export const updatesDirectory: string;
	export const onlyRunCoreTests: boolean;
	export const shouldSetup: boolean;
	export const restartEmulators: boolean;
	export const isOldArchitecture: boolean;
	export const usesSwiftPackageManager: boolean;

}
declare module 'code-push-plugin-testing-framework/script/testUtil' {
	import Q = require("q");
	export class TestUtil {
	    static ANDROID_KEY_PLACEHOLDER: string;
	    static IOS_KEY_PLACEHOLDER: string;
	    static SERVER_URL_PLACEHOLDER: string;
	    static INDEX_JS_PLACEHOLDER: string;
	    static CODE_PUSH_APP_VERSION_PLACEHOLDER: string;
	    static CODE_PUSH_TEST_APP_NAME_PLACEHOLDER: string;
	    static CODE_PUSH_APP_ID_PLACEHOLDER: string;
	    static PLUGIN_VERSION_PLACEHOLDER: string;
	    static readMochaCommandLineOption(optionName: string, defaultValue?: string): string;
	    static readMochaCommandLineFlag(optionName: string): boolean;
	    static getProcessOutput(command: string, options?: {
	        cwd?: string;
	        stdio?: any;
	        customFds?: any;
	        env?: any;
	        encoding?: string;
	        timeout?: number;
	        maxBuffer?: number;
	        killSignal?: string;
	        noLogCommand?: boolean;
	        noLogStdOut?: boolean;
	        noLogStdErr?: boolean;
	    }): Q.Promise<string>;
	    static getPluginName(): string;
	    static replaceString(filePath: string, regex: string, replacement: string): void;
	    static copyFile(source: string, destination: string, overwrite: boolean): Q.Promise<void>;
	    static archiveFolder(sourceFolder: string, targetFolder: string, archivePath: string, isDiff: boolean): Q.Promise<string>;
	}

}
declare module 'code-push-plugin-testing-framework/script/index' {
	import * as Platform from 'code-push-plugin-testing-framework/script/platform';
	import * as PluginTestingFramework from 'code-push-plugin-testing-framework/script/test';
	import { ProjectManager, setupTestRunScenario, setupUpdateScenario } from 'code-push-plugin-testing-framework/script/projectManager';
	import * as ServerUtil from 'code-push-plugin-testing-framework/script/serverUtil';
	import { TestBuilder } from 'code-push-plugin-testing-framework/script/testBuilder';
	import * as TestConfig from 'code-push-plugin-testing-framework/script/testConfig';
	import { TestUtil } from 'code-push-plugin-testing-framework/script/testUtil';
	export { Platform, PluginTestingFramework, ProjectManager, setupTestRunScenario, setupUpdateScenario, ServerUtil, TestBuilder, TestConfig, TestUtil };

}
declare module 'code-push-plugin-testing-framework' {
	import main = require('code-push-plugin-testing-framework/script/index');
	export = main;
}
