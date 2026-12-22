import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('tg', {
  getState: () => ipcRenderer.invoke('getState'),
  saveConfig: (cfg: unknown) => ipcRenderer.invoke('saveConfig', cfg),
  sendFrame: (lcd: number, jpeg: string) => ipcRenderer.invoke('sendFrame', lcd, jpeg),
  playAnimation: (lcd: number, frames: Uint8Array[], delays: number[], syncWith?: number, offset?: number) => ipcRenderer.invoke('playAnimation', lcd, frames, delays, syncWith, offset),
  pickFile: (name: string, extensions: string[]) => ipcRenderer.invoke('pickFile', name, extensions),
  pickFolder: () => ipcRenderer.invoke('pickFolder'),
  gitInfo: (dir: string, fetchMinutes: number) => ipcRenderer.invoke('gitInfo', dir, fetchMinutes),
  readFile: (file: string) => ipcRenderer.invoke('readFile', file),
  readWidgetFile: (rel: string) => ipcRenderer.invoke('readWidgetFile', rel),
  discover: () => ipcRenderer.invoke('discover'),
  setBrightness: (v: number) => ipcRenderer.invoke('setBrightness', v),
  fetchText: (url: string) => ipcRenderer.invoke('fetchText', url),
  httpStatus: (url: string) => ipcRenderer.invoke('httpStatus', url),
  sysInfo: () => ipcRenderer.invoke('sysInfo'),
  temps: () => ipcRenderer.invoke('temps'),
  openWidgets: () => ipcRenderer.invoke('openWidgets'),
  lightInit: () => ipcRenderer.invoke('lightInit'),
  stationStatus: (refresh = false) => ipcRenderer.invoke('stationStatus', refresh),
  stationFirmware: () => ipcRenderer.invoke('stationFirmware'),
  stationPair: (id: string, key: string) => ipcRenderer.invoke('stationPair', id, key),
  stationUpdate: () => ipcRenderer.invoke('stationUpdate'),
  nightStatus: () => ipcRenderer.invoke('nightStatus'),
  serialChoose: (portId: string) => ipcRenderer.invoke('serialChoose', portId),
  pcNetworks: () => ipcRenderer.invoke('pcNetworks'),
  pcPassword: (ssid: string) => ipcRenderer.invoke('pcPassword', ssid),
  stationTemplate: (lcd: number, bytes: Uint8Array | null) => ipcRenderer.invoke('stationTemplate', lcd, bytes),
  on: (channel: 'widgets' | 'claude' | 'codex' | 'fonts' | 'light' | 'station' | 'stationNotice' | 'stationTakeover' | 'serialPorts' | 'night' | 'resendAll' | 'graphicsReset', cb: (payload: unknown) => void) => {
    ipcRenderer.on(channel, (_e, payload) => cb(payload));
  },
});
