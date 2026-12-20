// The API supplies public settings in the uncached HTML. Vite settings also
// support the standalone development server, which serves its own index.html.
export function browserSettings(host = window.location.hostname) {
  const meta = (key: string) => document.querySelector<HTMLMetaElement>(`meta[name="reports-${key}"]`)?.content;
  const loopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  const local = loopback(host);
  function endpoint(url: string) {
    try {
      const { protocol, hostname } = new URL(url);
      if (!['http:', 'https:'].includes(protocol) || (!local && loopback(hostname))) return '';
      return url.replace(/\/+$/, '');
    } catch { return ''; }
  }
  const issuer = endpoint(meta('oidc-issuer') || import.meta.env.VITE_OIDC_ISSUER ||
    (local ? 'http://localhost:8180/realms/reports-pilot' : ''));
  const clientId = meta('oidc-client-id') || import.meta.env.VITE_OIDC_CLIENT_ID ||
    (issuer.endsWith('/realms/reports-pilot') ? 'reports-ui' : 'reports');
  const superset = endpoint(meta('superset-url') || (local ? 'http://localhost:8088' : ''));
  return { issuer, clientId, superset };
}
