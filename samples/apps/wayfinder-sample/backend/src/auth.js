/*
 * Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
 *
 * Choreo Labs licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import * as client from 'openid-client';

const SIGN_IN_TIMEOUT = 10 * 60 * 1000;

/** OpenID Connect sign-in with the Identity Server: authorization code flow with PKCE, state and nonce. */
export function createAuth(cfg, { oidc = cfg.oidc, redirectPath = '/callback', forceLogin = false, scopes = [] } = {}) {
  let discovered;
  // Sign-ins in progress, by session ID. They are kept out of the session because a request that started earlier
  // can save its older copy of the session after sign-in starts, which would remove them.
  const pending = new Map();
  const redirectUri = `${cfg.appBaseUrl}${redirectPath}`;

  async function configuration() {
    // The issuer of the Identity Server is its token endpoint.
    discovered ??= client
      .discovery(new URL(`${cfg.isBaseUrl}/oauth2/token`), oidc.clientId, undefined, client.ClientSecretPost(oidc.clientSecret))
      .catch((err) => {
        discovered = undefined;
        throw err;
      });
    return discovered;
  }

  return {
    async authorizationUrl(session) {
      const config = await configuration();
      const codeVerifier = client.randomPKCECodeVerifier();
      const state = client.randomState();
      const nonce = client.randomNonce();
      const now = Date.now();
      for (const [id, p] of pending) if (p.expires < now) pending.delete(id);
      pending.set(session.id, { codeVerifier, state, nonce, expires: now + SIGN_IN_TIMEOUT });
      // A change makes the session save, so a first visit still gets the cookie that the callback needs.
      session.signingIn = true;
      return client.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: ['openid', 'profile', 'email', ...scopes].join(' '),
        code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        state,
        nonce,
        ...(forceLogin && { prompt: 'login' }),
      });
    },

    /** The user identifier comes only from the validated ID token. */
    async complete(session, requestUrl) {
      const started = pending.get(session.id);
      pending.delete(session.id);
      delete session.signingIn;
      if (!started || started.expires < Date.now()) throw new Error('No sign-in in progress');
      const config = await configuration();
      const tokens = await client.authorizationCodeGrant(config, new URL(requestUrl), {
        pkceCodeVerifier: started.codeVerifier,
        expectedState: started.state,
        expectedNonce: started.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      let name = claims.given_name || claims.name;
      if (!name) {
        const info = await client.fetchUserInfo(config, tokens.access_token, claims.sub).catch(() => ({}));
        name = info.given_name || info.name || info.preferred_username;
      }
      return { sub: claims.sub, name: name || 'traveler', idToken: tokens.id_token, scopes: (tokens.scope || '').split(' ').filter(Boolean), ...(typeof claims.email === 'string' && claims.email_verified !== false && { email: claims.email }) };
    },

    async endSessionUrl(idToken) {
      try {
        const config = await configuration();
        return client.buildEndSessionUrl(config, { id_token_hint: idToken, post_logout_redirect_uri: `${cfg.appBaseUrl}/` }).href;
      } catch {
        return '/';
      }
    },
  };
}
