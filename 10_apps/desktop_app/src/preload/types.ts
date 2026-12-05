export interface BankDesktopBridge {
  getPlatformInfo: () => Promise<{
    runtime: 'electron';
    isPackaged: boolean;
    envBanner: string;
  }>;
}

declare global {
  interface Window {
    bankDesktop?: BankDesktopBridge;
  }
}
