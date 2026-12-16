import React from 'react';
import ReactDOM from 'react-dom/client';
import '../theme/lichess-palette.css';
import './plugins.css';
import { initLichessBg } from '../theme/lichessBg';
import { PluginsApp } from './PluginsApp';

initLichessBg();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PluginsApp />
  </React.StrictMode>
);
