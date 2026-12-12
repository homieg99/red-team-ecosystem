'use strict';
/*
 * preload.js — safe bridge (RED TEAM ECOSYSTEM)
 * Exposes a minimal, explicit API. No Node globals reach the renderer.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rte', {
  // state & settings
  getState: () => ipcRenderer.invoke('state:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  detectTools: () => ipcRenderer.invoke('tools:detect'),
  checkScope: (target) => ipcRenderer.invoke('scope:check', target),

  // chats
  newChat: (agentId, opts) => ipcRenderer.invoke('chat:new', agentId, opts),
  setActiveChat: (agentId, chatId) => ipcRenderer.invoke('chat:setActive', agentId, chatId),
  deleteChat: (agentId, chatId) => ipcRenderer.invoke('chat:delete', agentId, chatId),
  clearAgent: (agentId) => ipcRenderer.invoke('agent:clear', agentId),
  addMessage: (agentId, chatId, message) => ipcRenderer.invoke('chat:addMessage', agentId, chatId, message),
  makeSummary: (agentId, chatId) => ipcRenderer.invoke('summary:make', agentId, chatId),
  setMemoryScope: (agentId, chatId, scope) => ipcRenderer.invoke('chat:setMemoryScope', agentId, chatId, scope),

  // operator
  plan: (agentId, chatId, text) => ipcRenderer.invoke('operator:plan', agentId, chatId, text),
  run: (agentId, chatId, step) => ipcRenderer.invoke('operator:run', agentId, chatId, step),

  openExternal: (url) => ipcRenderer.invoke('open:external', url),

  // native HIBP credential scanner (agent #3)
  hibpScan: (opts) => ipcRenderer.invoke('hibp:scan', opts),
  hibpExportCsv: (findings, domain) => ipcRenderer.invoke('hibp:exportCsv', findings, domain),
  onHibpProgress: (cb) => ipcRenderer.on('hibp:progress', (_e, p) => cb(p)),

  // right-side "talk to the AI" assistant chats (per context, incl. 'master')
  assistantGet: (ctxId) => ipcRenderer.invoke('assistant:get', ctxId),
  assistantSend: (ctxId, text) => ipcRenderer.invoke('assistant:send', ctxId, text),
  assistantClear: (ctxId) => ipcRenderer.invoke('assistant:clear', ctxId),

  // streamed run events
  onRunStart: (cb) => ipcRenderer.on('run:start', (_e, p) => cb(p)),
  onRunData: (cb) => ipcRenderer.on('run:data', (_e, p) => cb(p)),
  onRunEnd: (cb) => ipcRenderer.on('run:end', (_e, p) => cb(p)),
});
