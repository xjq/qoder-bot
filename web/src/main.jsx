import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import './styles.css';

let MockPanel;
if (import.meta.env.DEV && import.meta.env.MODE === 'mock') {
  const { startMocks } = await import('./mocks/browser.js');
  await startMocks();
  MockPanel = (await import('./components/MockPanel.jsx')).MockPanel;
}

createRoot(document.getElementById('root')).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary>{MockPanel && <MockPanel />}</StrictMode>);
