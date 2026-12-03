import { createRoot } from 'react-dom/client';
import './lib/analytics.ts';
import { initCapacitorBridge } from './lib/capacitor.ts';
import App from './App.tsx';
import './index.css';

initCapacitorBridge().catch(() => {});

createRoot(document.getElementById('root')!).render(<App />);
