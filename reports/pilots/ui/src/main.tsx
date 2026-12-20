import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App, SNAPSHOT } from './App';
import { errorMessage } from './api';
import { completeLogin, currentPage, login, shouldResume, type Session } from './auth';
import './styles.css';

async function start(): Promise<void> {
  // /snapshots/<id> is served by the API for scheduled-report links; remember the id and open the app.
  const snapshot = /^\/snapshots\/([0-9a-f-]{36})$/.exec(window.location.pathname)?.[1];
  if (snapshot) {
    sessionStorage.setItem(SNAPSHOT, snapshot);
    window.history.replaceState({}, '', '/ui/');
  }
  let session: Session | null = null;
  let error = '';
  try {
    if (shouldResume()) {
      await login(currentPage(), true);
      return;
    }
    session = (await completeLogin())?.session ?? null;
  } catch (e) {
    error = errorMessage(e);
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename="/ui">
        <App initialSession={session} initialError={error} />
      </BrowserRouter>
    </StrictMode>,
  );
}

void start();
