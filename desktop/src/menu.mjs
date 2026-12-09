// macOS application menu (Issue #25). Roles give native labels and Cmd shortcuts;
// the production package omits reload/DevTools, matching the Windows entry surface.
export function macMenuTemplate({ isPackaged = false } = {}) {
  const template = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  if (!isPackaged) template.push({ role: 'viewMenu' });
  return template;
}