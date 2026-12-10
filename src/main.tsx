import { createRoot } from 'react-dom/client';
import './lib/analytics.ts';
import { initCapacitorBridge } from './lib/capacitor.ts';
import { registerWebServiceWorker } from './lib/pwa.ts';
import App from './App.tsx';
// Fonts are bundled locally so native builds render correctly offline.
import '@fontsource-variable/manrope';
import '@fontsource-variable/inter';
import 'material-symbols/outlined.css';
import './index.css';

initCapacitorBridge().catch(() => {});
registerWebServiceWorker().catch(() => {});

createRoot(document.getElementById('root')!).render(<App />);
