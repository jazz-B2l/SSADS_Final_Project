import { contextBridge, ipcRenderer } from 'electron';
import type { BankDesktopBridge } from './types';

const bridge: BankDesktopBridge = {
  getPlatformInfo: () => ipcRenderer.invoke('app:get-platform-info'),
};

contextBridge.exposeInMainWorld('bankDesktop', bridge);
