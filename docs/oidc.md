# Configure OIDC single sign-on

Knitting Library supports one OpenID Connect provider per instance. Set up the library and its local administrator first. Existing users can link their own identity, and administrators can opt in to automatic account creation for new users. Password sign-in stays available for accounts with a local password. Library accounts with two-factor authentication still require an app authenticator code after signing in with the provider.

## Register the client

Create a confidential web client at the provider. Enable the Authorization Code grant, the `code` response type, and the `openid` scope. The app always uses S256 PKCE, which you can also require on the provider. Register the exact callback with no wildcard or trailing slash.

```text
https://knitting.example.com/api/auth/oidc/callback
```

| Provider | Issuer and client setup |
| --- | --- |
| [Authentik](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/) | Create an OAuth2/OpenID provider with a confidential client and associate it with an application. Select a signing key. If you use the per-application issuer, copy the `issuer` from `https://auth.example.com/application/o/<slug>/.well-known/openid-configuration`, including the trailing slash if present. |
| [Authelia](https://www.authelia.com/configuration/identity-providers/openid-connect/clients/) | Copy the issuer from the discovery document. Set `public: false`, add the callback under `redirect_uris`, and use `token_endpoint_auth_method: client_secret_basic`, `require_pkce: true`, and `pkce_challenge_method: S256`. Enter the plaintext client secret in Knitting Library and configure its hash in Authelia. |
| [Pocket ID](https://pocket-id.org/docs/reference/oidc) | Create an OIDC client, enable PKCE, and copy the discovery document's `issuer`. Select `client_secret_post` as the token authentication method. Restrict the client's allowed groups before enabling automatic account creation. |

Use the exact provider `issuer` value, including any path or trailing slash. Knitting Library appends `/.well-known/openid-configuration` to find its metadata. For Authentik, use per-application issuer mode so discovery is available at that issuer's path.

## Configure and enable

Enter the issuer, public app URL, client ID, client secret, and token authentication method in **Settings → Security & sign-in → Single sign-on (OIDC)**. The sign-in label is optional. Save the settings, confirm the displayed callback matches the one registered at the provider, and select **Enable single sign-on**.

For deployments that supply settings through the environment, use the [deployment overrides](../GUIDE.md#deployment-overrides). For example, a Compose deployment can use these values in `.env`.

```dotenv
KNITTING_OIDC_ISSUER=https://auth.example.com/application/o/knitting/
KNITTING_OIDC_APP_URL=https://knitting.example.com
KNITTING_OIDC_CLIENT_ID=knitting-library
KNITTING_OIDC_CLIENT_SECRET=your-client-secret
KNITTING_OIDC_TOKEN_AUTH_METHOD=client_secret_basic
KNITTING_OIDC_LABEL=Authentik
```

`KNITTING_OIDC_APP_URL` is the browser-facing HTTPS origin. If `KNITTING_BASE_PATH=/knitting`, keep this variable set to the origin and register `https://knitting.example.com/knitting/api/auth/oidc/callback` with the provider. Both the browser and the app must be able to reach the provider using HTTPS. If a reverse proxy terminates TLS, keep the public `Host` and forward `X-Forwarded-Proto: https`. Set `TRUSTED_PROXIES` to the proxy IP or network. For an internal certificate authority, supply a trusted CA bundle to the backend through `SSL_CERT_FILE`.

To link an existing account, open **Settings → My Account**, enter the library account's password under **Single sign-on (OIDC)**, select **Link account**, and complete the provider sign-in. Sign out of the library, then use the provider button on the sign-in screen. Library sign-out ends the library session. The provider may still have an active session.

See [Create accounts on first sign-in](../GUIDE.md#create-accounts-on-first-sign-in) to enable provisioning for new users. With Pocket ID, check that the `profile` scope releases `preferred_username` into the ID token and keep **Profile** selected if asked for consent at first sign-in. [Pocket ID scopes and claims](https://pocket-id.org/docs/guides/scopes-and-claims)

Turn off SSO under **Settings → Security & sign-in** to stop new SSO sign-ins while retaining the links. To switch a linked account to a different provider or client, disconnect the old identity in **My Account** and link again. If the account has no local password, ask a library administrator to set one first. Disable or unlink operations leave already issued library sessions valid until sign-out or expiry.

## Test the integration

The GitHub OIDC workflow runs backend tests and a Chromium flow against a temporary Keycloak container. To run the same browser flow locally, install the backend dependencies, build the frontend with `npm run build`, install Chromium with `npx playwright install chromium` from `app/frontend`, and run `python app/backend/tests/run_oidc_browser.py` from the repository root with Docker running.
