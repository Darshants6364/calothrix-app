import { createRoot } from 'react-dom/client';
import './lib/analytics.ts';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
