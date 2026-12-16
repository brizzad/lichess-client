import React from 'react';
import ReactDOM from 'react-dom/client';
import { PopupApp } from './PopupApp';
import { applySavedThemeOnClientPage } from '../theme/themeRuntime';
import '../theme/lichess-palette.css';
import { initLichessBg } from '../theme/lichessBg';

initLichessBg();
applySavedThemeOnClientPage();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PopupApp />
  </React.StrictMode>
);
