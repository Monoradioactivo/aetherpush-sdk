import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface Spec extends TurboModule {
  getConstants(): {
    codePushInstallModeImmediate: number;
    codePushInstallModeOnNextRestart: number;
    codePushInstallModeOnNextResume: number;
    codePushInstallModeOnNextSuspend: number;
    codePushUpdateStateRunning: number;
    codePushUpdateStatePending: number;
    codePushUpdateStateLatest: number;
    codePushInProcessRestartSupported?: boolean;
    codePushReloadChecksHostBundle?: boolean;
  };

  allow(): Promise<void>;
  disallow(): Promise<void>;
  clearPendingRestart(): Promise<void>;
  restartApp(onlyIfUpdateIsPending: boolean): Promise<void>;

  downloadUpdate(updatePackage: Object, notifyProgress: boolean): Promise<Object>;
  installUpdate(
    updatePackage: Object,
    installMode: number,
    minimumBackgroundDuration: number,
  ): Promise<void>;

  getConfiguration(): Promise<Object>;
  getUpdateMetadata(updateState: number): Promise<Object | null>;
  getNewStatusReport(): Promise<Object | null>;

  isFailedUpdate(packageHash: string): Promise<boolean>;
  isFirstRun(packageHash: string): Promise<boolean>;
  getLatestRollbackInfo(): Promise<Object | null>;
  setLatestRollbackInfo(packageHash: string): Promise<void>;

  notifyApplicationReady(): Promise<Object>;
  recordStatusReported(statusReport: Object): void;
  saveStatusReportForRetry(statusReport: Object): void;

  clearUpdates(): void;

  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('CodePush');
