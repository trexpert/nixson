import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { backendUrl } from './api';
import { ensureAuthenticated } from './auth';
import './styles.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
try {
  await ensureAuthenticated(backendUrl);
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
} catch (error) {
  root.render(
    <main className="empty-state" role="alert">
      <h1>Unable to sign in</h1>
      <p>{error instanceof Error ? error.message : 'OpenID sign-in failed.'}</p>
    </main>
  );
}
