import crypto from 'node:crypto';

const authority = (process.env.VITE_OIDC_AUTHORITY || '').replace(/\/+$/, '');
const clientId = process.env.VITE_OIDC_CLIENT_ID || '';
let provider;
let keys;

if (Boolean(authority) !== Boolean(clientId)) {
  throw new Error('Set both VITE_OIDC_AUTHORITY and VITE_OIDC_CLIENT_ID, or neither');
}

export const oidcEnabled = Boolean(authority && clientId);

export class OidcProviderError extends Error {
  constructor() {
    super(
      'Unable to load OpenID signing keys. Check that the backend can reach the configured realm and its signing-key endpoint.'
    );
    this.status = 503;
  }
}

function unauthorized(message) {
  return Object.assign(new Error(message), { status: 401 });
}

function decode(value) {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

async function providerJson(url) {
  try {
    const response = await fetch(url);
    if (response.ok) return await response.json();
  } catch {
    // Provider errors can contain internal addresses or request details.
  }
  throw new OidcProviderError();
}

async function configuration() {
  if (!provider) {
    provider = providerJson(`${authority}/.well-known/openid-configuration`)
      .then((metadata) => {
        if (typeof metadata?.jwks_uri !== 'string' || !metadata.jwks_uri) throw new OidcProviderError();
        return metadata;
      })
      .catch((error) => {
        provider = undefined;
        throw error;
      });
  }
  return provider;
}

async function signingKey(kid, refresh = false) {
  if (!keys || refresh) {
    const request = configuration()
      .then(({ jwks_uri: uri }) => providerJson(uri))
      .then((jwks) => {
        if (!Array.isArray(jwks?.keys)) throw new OidcProviderError();
        return jwks.keys;
      })
      .catch((error) => {
        if (keys === request) keys = undefined;
        throw error;
      });
    keys = request;
  }
  const key = (await keys).find((candidate) => candidate?.kid === kid && candidate.kty === 'RSA');
  if (!key && !refresh) return signingKey(kid, true);
  return key;
}

export async function authenticate(req) {
  if (!oidcEnabled) return;
  const match = /^Bearer (\S+)$/i.exec(req.headers.authorization || '');
  if (!match) {
    throw unauthorized(
      'Sign-in is required. Check the frontend OpenID authority and client ID if you were not redirected.'
    );
  }
  const parts = match[1].split('.');
  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
    if (parts.length !== 3 || !parts[2] || !header || !claims) throw new Error();
  } catch {
    throw unauthorized('The OpenID provider must issue a signed JWT access token.');
  }

  if (header.alg !== 'RS256') throw unauthorized('The OpenID access token must use RS256 signing.');
  if (claims.iss !== authority) {
    throw unauthorized('The access token issuer does not match the backend OpenID authority.');
  }
  if (typeof header.kid !== 'string' || !header.kid) {
    throw unauthorized('The access token is missing its signing key ID.');
  }
  const key = await signingKey(header.kid);
  if (!key) throw unauthorized('The access token signing key was not found in the configured OpenID realm.');

  let publicKey;
  try {
    publicKey = crypto.createPublicKey({ key, format: 'jwk' });
  } catch {
    throw new OidcProviderError();
  }
  const valid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    publicKey,
    Buffer.from(parts[2], 'base64url')
  );
  if (!valid) throw unauthorized('The OpenID access token signature is invalid.');

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId)) {
    throw unauthorized(
      'The access token audience must include the Nixson client ID. In Keycloak, add an Audience mapper to the client’s dedicated scope.'
    );
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= now || (typeof claims.nbf === 'number' && claims.nbf > now)) {
    throw unauthorized('The access token is outside its validity period. Check the Keycloak and backend clocks.');
  }
}
