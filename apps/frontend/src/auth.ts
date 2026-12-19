const authority = (window.__NIXSON_CONFIG__?.VITE_OIDC_AUTHORITY || import.meta.env.VITE_OIDC_AUTHORITY || '').replace(
  /\/+$/,
  ''
);
const clientId = window.__NIXSON_CONFIG__?.VITE_OIDC_CLIENT_ID || import.meta.env.VITE_OIDC_CLIENT_ID || '';
const storageKey = 'nixson.oidc';
const pendingKey = 'nixson.oidc.pending';

type OidcMetadata = {
  authorization_endpoint: string;
  token_endpoint: string;
};

type TokenSet = {
  access_token: string;
  expires_at: number;
  refresh_token?: string;
};

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function randomValue() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}

async function metadata(): Promise<OidcMetadata> {
  try {
    const response = await fetch(`${authority}/.well-known/openid-configuration`);
    if (response.ok) {
      const document = await response.json();
      if (typeof document?.authorization_endpoint === 'string' && typeof document?.token_endpoint === 'string') {
        return document;
      }
    }
  } catch {
    // Report the configuration step without exposing request details.
  }
  throw new Error(
    'Unable to load the OpenID provider configuration. Check the realm URL and browser access to Keycloak.'
  );
}

function tokens(): TokenSet | null {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey) || 'null');
  } catch {
    return null;
  }
}

function saveTokens(value: Record<string, unknown>, previous?: TokenSet | null) {
  if (typeof value.access_token !== 'string') throw new Error('The OpenID provider returned no access token');
  const expiresIn = typeof value.expires_in === 'number' ? value.expires_in : 300;
  const next: TokenSet = {
    access_token: value.access_token,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  };
  const refreshToken = typeof value.refresh_token === 'string' ? value.refresh_token : previous?.refresh_token;
  if (refreshToken) next.refresh_token = refreshToken;
  sessionStorage.setItem(storageKey, JSON.stringify(next));
  return next.access_token;
}

async function exchange(body: URLSearchParams, previous?: TokenSet | null) {
  const configuration = await metadata();
  const response = await fetch(configuration.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) {
    throw new Error('OpenID token exchange failed. Check the Keycloak client ID, redirect URI, and PKCE settings.');
  }
  return saveTokens(await response.json(), previous);
}

async function beginLogin() {
  if (!globalThis.crypto?.subtle) throw new Error('OpenID sign-in requires HTTPS or a localhost URL.');
  const configuration = await metadata();
  const verifier = randomValue();
  const state = randomValue();
  const redirectUri = `${location.origin}${location.pathname}`;
  const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  sessionStorage.setItem(pendingKey, JSON.stringify({ verifier, state, redirectUri }));
  const url = new URL(configuration.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  location.assign(url);
  return new Promise<never>(() => {});
}

export const oidcEnabled = Boolean(authority && clientId);

export async function getAccessToken(): Promise<string | null> {
  if (Boolean(authority) !== Boolean(clientId)) {
    throw new Error('Set both VITE_OIDC_AUTHORITY and VITE_OIDC_CLIENT_ID on the frontend to enable OpenID sign-in.');
  }
  if (!oidcEnabled) return null;

  const params = new URLSearchParams(location.search);
  if (params.has('error') && sessionStorage.getItem(pendingKey)) {
    sessionStorage.removeItem(pendingKey);
    history.replaceState({}, '', `${location.pathname}${location.hash}`);
    throw new Error('Keycloak rejected the sign-in request. Check the client configuration and redirect URI.');
  }
  const code = params.get('code');
  if (code) {
    const pending = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
    if (!pending || params.get('state') !== pending.state) throw new Error('Invalid OpenID login response');
    sessionStorage.removeItem(pendingKey);
    history.replaceState({}, '', `${location.pathname}${location.hash}`);
    return exchange(
      new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.verifier,
      })
    );
  }

  const current = tokens();
  if (current && current.expires_at > Math.floor(Date.now() / 1000) + 30) return current.access_token;
  if (current?.refresh_token) {
    try {
      return await exchange(
        new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: current.refresh_token,
        }),
        current
      );
    } catch {
      sessionStorage.removeItem(storageKey);
    }
  }
  return beginLogin();
}

export async function ensureAuthenticated(backendUrl: string) {
  const cachedToken = oidcEnabled ? tokens()?.access_token : undefined;
  const token = await getAccessToken();
  if (!token) return;

  const response = await fetch(`${backendUrl}/api/`, {
    headers: { authorization: `Bearer ${token}` },
  }).catch(() => {
    throw new Error('Unable to reach the Nixson API. Check the frontend’s backend URL or reverse proxy.');
  });
  if (response.ok) return;
  if (response.status === 401) {
    sessionStorage.removeItem(storageKey);
    // A redirect can recover a stale session. Surface rejection of a newly issued token to avoid a redirect loop.
    if (token === cachedToken) return beginLogin();
  }
  const body = await response.json().catch(() => null);
  throw new Error(body?.error || `Unable to verify the OpenID session with the backend (HTTP ${response.status}).`);
}
