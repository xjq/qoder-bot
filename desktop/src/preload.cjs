const { contextBridge, ipcRenderer } = require('electron');

const methods = [
  'getConfig', 'configure', 'disconnect', 'listBots', 'createBot', 'getBot',
  'createGroupBot', 'getGroupMembers', 'updateGroupMembers', 'checkGroupMembers',
  'renameBot', 'checkBotName', 'moveBot', 'checkBotGroup', 'archiveBot',
  'findSession', 'startSession', 'getSession', 'getHistory', 'getTimeline', 'sendMessage',
  'cancelSession', 'ensureEnvironment', 'stageAttachment',
  'listRoutines', 'getRoutine', 'updateRoutine', 'pauseRoutine', 'resumeRoutine',
  'archiveRoutine', 'checkRoutine', 'checkRoutineCreate', 'checkSkillCreate',
  'listVaults', 'listVaultAuthEntries', 'updateBotVaults', 'checkBotVaults',
  'listModels', 'getBotModel', 'updateBotModel', 'checkBotModel',
  'getUpdateState', 'checkForUpdates', 'installUpdate',
];
const bridge = {};
for (const method of methods) {
  bridge[method] = (input = {}, options = {}) => ipcRenderer.invoke(`qoderbot:${method}`, {
    requestId: options.requestId, revision: options.revision, input,
  });
}
bridge.abort = ({ requestId } = {}) => ipcRenderer.invoke('qoderbot:abort', { requestId });
bridge.subscribe = (input, options = {}) => ipcRenderer.invoke('qoderbot:subscribe', {
  subscriptionId: options.subscriptionId, revision: options.revision, input,
});
bridge.unsubscribe = ({ subscriptionId } = {}) => ipcRenderer.invoke('qoderbot:unsubscribe', { subscriptionId });
bridge.acknowledge = ({ subscriptionId, sequence } = {}) => ipcRenderer.invoke('qoderbot:acknowledge', { subscriptionId, sequence });
bridge.onStream = callback => {
  if (typeof callback !== 'function') throw new TypeError('Stream callback must be a function');
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on('qoderbot:stream', listener);
  return () => ipcRenderer.removeListener('qoderbot:stream', listener);
};
contextBridge.exposeInMainWorld('qoderbot', Object.freeze(bridge));

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.dataset.platform = process.platform;
  // Activates the frozen frame.css mac sidebar branch (html[data-mac]); the generated CSS stays untouched.
  if (process.platform === 'darwin') document.documentElement.dataset.mac = '';
});
