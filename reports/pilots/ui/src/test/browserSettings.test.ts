import { afterEach, expect, it, vi } from 'vitest';
import { browserSettings } from '../browserSettings';

afterEach(() => {
  vi.unstubAllEnvs();
  document.head.querySelectorAll('meta[name^="reports-"]').forEach((tag) => tag.remove());
});

it('uses the deployed issuer and client even for a UI built for the local pilot', () => {
  vi.stubEnv('VITE_OIDC_ISSUER', 'http://localhost:8180/realms/reports-pilot');
  vi.stubEnv('VITE_OIDC_CLIENT_ID', 'reports-ui');
  document.head.insertAdjacentHTML('beforeend',
    '<meta name="reports-oidc-issuer" content="https://login.example.org/realms/arch-info-system/">' +
    '<meta name="reports-oidc-client-id" content="reports">');
  expect(browserSettings('reports.example.org')).toEqual({
    issuer: 'https://login.example.org/realms/arch-info-system', clientId: 'reports', superset: '',
  });
});

it('does not send a remote browser to a local service when settings are missing', () => {
  vi.stubEnv('VITE_OIDC_ISSUER', 'http://localhost:8081/realms/arch-info-system');
  expect(browserSettings('reports.example.org')).toMatchObject({ issuer: '', superset: '' });
  expect(browserSettings('localhost').issuer).toBe('http://localhost:8081/realms/arch-info-system');
});
