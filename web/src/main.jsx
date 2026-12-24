import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { startTheme } from './theme/store.js';
import './styles.css';

// 主题在首次渲染前写入文档：首帧即使用本地保存的外观、主色与动效偏好。
startTheme();

let MockPanel;
if (import.meta.env.DEV && import.meta.env.MODE === 'mock') {
  const { startMocks } = await import('./mocks/browser.js');
  await startMocks();
  MockPanel = (await import('./components/MockPanel.jsx')).MockPanel;
}

createRoot(document.getElementById('root')).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary>{MockPanel && <MockPanel />}</StrictMode>);
