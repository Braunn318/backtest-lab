'use strict';
// Okno dostane jen čtení zdroje a uložení vlastního pohledu. Žádný přístup
// k souborům.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('labAPI', {
  getState: () => ipcRenderer.invoke('lab:getState'),
  listJournals: () => ipcRenderer.invoke('source:list'),
  readJournal: id => ipcRenderer.invoke('source:read', id),
  saveViews: views => ipcRenderer.invoke('views:set', views),
  chooseSourceDir: () => ipcRenderer.invoke('source:choose'),
  ltaArchiveChoose: kind => ipcRenderer.invoke('lta:choose', kind),
  ltaArchiveInfo: () => ipcRenderer.invoke('lta:info'),
  // M2 retest – průchod historií (výpočet běží v hlavním procesu na pozadí).
  retestPlan: params => ipcRenderer.invoke('retest:plan', params),
  retestRun: params => ipcRenderer.invoke('retest:run', params),
  retestStop: () => ipcRenderer.invoke('retest:stop'),
  retestDay: (root, day) => ipcRenderer.invoke('retest:day', { root, day }),
  // Strategy tester: data jednou (worker), filtry pak hned.
  testerPrepare: params => ipcRenderer.invoke('tester:prepare', params),
  testerRun: (key, cfg) => ipcRenderer.invoke('tester:run', { key, cfg }),
  testerStop: () => ipcRenderer.invoke('tester:stop'),
  testerDay: (key, day, at) => ipcRenderer.invoke('tester:day', { key, day, at }),
  testerOccurrence: (key, idx) => ipcRenderer.invoke('tester:occurrence', { key, idx }),
  onTesterProgress: fn => {
    const listener = (_e, m) => fn(m);
    ipcRenderer.on('tester:progress', listener);
    return () => ipcRenderer.removeListener('tester:progress', listener);
  },
  retestExport: (key, kind) => ipcRenderer.invoke('retest:export', { key, kind }),
  onRetestProgress: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('retest:progress', listener);
    return () => ipcRenderer.removeListener('retest:progress', listener);
  },
  // Automatické aktualizace (stejné názvy jako Futures Journal PRO).
  getUpdateState: () => ipcRenderer.invoke('update:getState'),
  checkForUpdates: options => ipcRenderer.invoke('update:check', options),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('update:state', listener);
    return () => ipcRenderer.removeListener('update:state', listener);
  },
  onSourceChanged: callback => {
    const listener = () => callback();
    ipcRenderer.on('source:changed', listener);
    return () => ipcRenderer.removeListener('source:changed', listener);
  }
});
