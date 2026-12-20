import { afterEach, expect, it, vi } from 'vitest';
import { completeLogin, currentPage, shouldResume, stopResume } from '../auth';

const report = '/reports/R-01?from=2026-12-01&to=2026-12-31&projects=lab-02#result';

function callback(query: string) {
  sessionStorage.setItem('reports.pkce', JSON.stringify({
    state: 'expected', verifier: 'one-use', returnTo: report, silent: true,
  }));
  history.replaceState({}, '', '/ui/callback?' + query);
}

afterEach(() => {
  history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});

it('restores the report URL on refresh and keeps tokens out of tab storage', async () => {
  callback('code=example&state=expected');
  expect(shouldResume()).toBe(false);
  const claims = { sub: 'test', exp: Math.floor(Date.now() / 1000) + 3600 };
  const token = 'h.' + btoa(JSON.stringify(claims)) + '.s';
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: token, refresh_token: 'refresh-secret' })));
  const result = await completeLogin();
  expect(result?.session.token).toBe(token);
  expect(currentPage()).toBe(report);
  expect(shouldResume()).toBe(true);
  expect(sessionStorage.getItem('reports.pkce')).toBeNull();
  expect(JSON.stringify(sessionStorage)).not.toContain(token);
  expect(JSON.stringify(sessionStorage)).not.toContain('refresh-secret');
  stopResume();
  expect(shouldResume()).toBe(false);
});

it('allows one attempt for a pre-upgrade tab and does not loop after Keycloak expires', async () => {
  vi.stubGlobal('performance', { getEntriesByType: () => [{ type: 'reload' }] });
  history.replaceState({}, '', '/ui' + report);
  expect(shouldResume()).toBe(true);
  callback('error=login_required&state=expected');
  expect(await completeLogin()).toBeNull();
  expect(currentPage()).toBe(report);
  expect(shouldResume()).toBe(false);
  expect(sessionStorage.getItem('reports.pkce')).toBeNull();
});

it('rejects mismatched callback state and consumes the pending login', async () => {
  callback('code=example&state=wrong');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(completeLogin()).rejects.toThrow('Не удалось подтвердить вход');
  expect(fetch).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/ui/');
  expect(shouldResume()).toBe(false);
  expect(sessionStorage.getItem('reports.pkce')).toBeNull();
});
