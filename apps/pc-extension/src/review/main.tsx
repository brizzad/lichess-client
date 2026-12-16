import React from 'react';
import ReactDOM from 'react-dom/client';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import '../theme/lichess-palette.css';
import './review.css';
import { ReviewApp } from './ReviewApp';
import { applySavedThemeOnClientPage } from '../theme/themeRuntime';
import { initLichessBg } from '../theme/lichessBg';

initLichessBg();
applySavedThemeOnClientPage();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ReviewApp />
  </React.StrictMode>
);
