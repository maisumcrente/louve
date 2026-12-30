import React from 'react';
import { createRoot } from 'react-dom/client';
import { ControlWindow } from './components/ControlWindow';
import { OutputWindow } from './components/OutputWindow';
import './styles/index.css';

function App() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view') || 'control';
  const route = window.location.pathname;

  const isMobileUserAgent = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  if (isMobileUserAgent && route !== '/mobile' && view !== 'output') {
    window.location.href = '/mobile';
    return null;
  }

  if (view === 'output') {
    return <OutputWindow />;
  }

  if (route === '/mobile' || view === 'mobile') {
    return <ControlWindow mobile />;
  }

  return <ControlWindow />;
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
