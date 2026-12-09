import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';
import App from './App.tsx';
import './index.css';
import './arcade.css';
import './mascot.css';
import './theme-pink.css';
import './theme-dark-pop.css';
import './theme-light-pop.css';
import './theme-red-pop.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Analytics />
  </StrictMode>
);
