# Connect Nixson to Keycloak

Limit sign-in to trusted administrators, for example by using a dedicated realm with accounts only for Nixson administrators. Nixson gives all authenticated users the same administrator access to the shared checkout.

The examples use the realm `ops`, the client ID `nixson`, the Keycloak server `https://sso.example.com`, and the Nixson frontend `https://nixson.example.com/`. Substitute your own values. For remote access, serve Nixson through an HTTPS reverse proxy that preserves the original host. Both the browser and the Nixson backend must be able to reach the Keycloak realm URL.

## Configure Keycloak

In the Keycloak admin console, select your realm and create a client under **Clients**.

| Setting | Value |
| --- | --- |
| Client type | OpenID Connect |
| Client ID | `nixson` |
| Client authentication | Off (public client) |
| Standard flow | On (authorization code flow) |
| Proof Key for Code Exchange Code Challenge Method | `S256` |
| Valid redirect URIs | `https://nixson.example.com/` |
| Web origins | `https://nixson.example.com` |

Use the exact frontend URL, including its path and trailing slash where applicable, for the redirect URI. Use the scheme, hostname, and port (if non-default) for the web origin. Nixson exchanges the authorization code from the browser using PKCE, so it uses no client secret. Keep implicit flow, direct access grants, and service accounts disabled for this client.

Nixson requires an access token signed with `RS256` whose `aud` claim includes `nixson`. To add the audience, open the client’s **Client scopes** tab, select its dedicated scope (for example, `nixson-dedicated`), and add an **Audience** mapper under **Mappers**. Set **Included Client Audience** to `nixson` and enable **Add to access token**. The dedicated scope applies the mapper to the client’s tokens without requesting an additional scope.

## Configure Nixson

Set these values in the environment file used by your Compose deployment. For the default setup, use `.env` in the repository root and start from [`.env.sample`](../.env.sample) if needed.

```dotenv
VITE_OIDC_AUTHORITY=https://sso.example.com/realms/ops
VITE_OIDC_CLIENT_ID=nixson
VITE_ALLOWED_HOSTS=nixson.example.com
```

Use the realm’s issuer URL for `VITE_OIDC_AUTHORITY`. If Keycloak is served under a prefix such as `/auth`, include that prefix before `/realms/ops`. The issuer must match the `issuer` value at `<realm-issuer>/.well-known/openid-configuration`. Set both OIDC variables together. Compose passes them to both the frontend and backend.

From the repository root, apply the new environment to the containers. For the default Compose file, run:

```bash
docker compose up -d nixson nixson-ui
```

For quickstart, include `-f compose.quick.yaml`. For an existing [Nginx proxy deployment](../README.md#remote-access-and-backups), keep its Compose file, environment file, and project name.

## Verify sign-in

Open the frontend URL in a private browser window. Nixson should redirect to Keycloak and return you to the frontend after sign-in. Confirm that the inventory loads. On startup, Nixson starts a fresh sign-in if the backend rejects a cached session. If the backend rejects a newly issued token, the sign-in page displays the validation error.

If you see a sign-in requirement without a redirect, check that both `nixson-ui` and `nixson` received the same OIDC settings. If Keycloak rejects the redirect or the browser blocks the token request, compare the actual frontend URL with the client’s redirect URI and web origin. An audience error calls for the Audience mapper described above. A signing-key loading error calls for checking backend access to Keycloak’s discovery and signing-key endpoints.
