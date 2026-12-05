import { app, ipcMain } from 'electron';

export function registerIpcHandlers(): void {
  ipcMain.handle('app:get-platform-info', () => ({
    runtime: 'electron' as const,
    isPackaged: app.isPackaged,
    envBanner: 'LAB ENVIRONMENT - SYNTHETIC DATA ONLY',
  }));
}
