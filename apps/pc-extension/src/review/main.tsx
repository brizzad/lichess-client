import React from 'react';
import ReactDOM from 'react-dom/client';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './review.css';
import { ReviewApp } from './ReviewApp';
import { applySavedThemeOnClientPage } from '../theme/themeRuntime';

applySavedThemeOnClientPage();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ReviewApp />
  </React.StrictMode>
);
