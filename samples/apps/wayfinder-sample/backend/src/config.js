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

import { randomBytes } from 'node:crypto';

export const DEFAULT_URLS = {
  APP_BASE_URL: 'http://localhost:3000',
  IS_BASE_URL: 'https://localhost:9443',
  CDD_BASE_URL: 'https://localhost:8900/t/carbon.super/cds/api/v1',
};

export const CATEGORIES = { personalization: 'Travel personalization', newsletter: 'Newsletter' };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const urlSetting = (env, name) => (env[name] || DEFAULT_URLS[name]).trim().replace(/\/+$/, '');

const isLocal = (url) => {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
};

export class ConfigError extends Error {}

export function loadConfig(env = process.env) {
  const problems = [];
  const url = (name) => {
    const value = urlSetting(env, name);
    if (!URL.canParse(value)) problems.push(`${name} is not a valid URL`);
    return value;
  };
  const required = (name) => {
    const value = (env[name] || '').trim();
    if (!value) problems.push(`${name} is required`);
    return value;
  };
  const optional = (name) => (env[name] || '').trim();

  const appBaseUrl = url('APP_BASE_URL');
  const isBaseUrl = url('IS_BASE_URL');
  const cddBaseUrl = url('CDD_BASE_URL');
  const oidc = { clientId: required('OIDC_CLIENT_ID'), clientSecret: required('OIDC_CLIENT_SECRET') };
  const cdd = { baseUrl: cddBaseUrl, clientId: required('CDD_CLIENT_ID'), clientSecret: required('CDD_CLIENT_SECRET') };
  const review = {
    oidc: { clientId: optional('ADMIN_OIDC_CLIENT_ID'), clientSecret: optional('ADMIN_OIDC_CLIENT_SECRET') },
    cdd: { baseUrl: cddBaseUrl, clientId: optional('REVIEW_CLIENT_ID'), clientSecret: optional('REVIEW_CLIENT_SECRET') },
  };
  review.configured = Boolean(review.oidc.clientId && review.oidc.clientSecret && review.cdd.clientId && review.cdd.clientSecret);

  if (problems.length) throw new ConfigError(`Invalid configuration:\n - ${problems.join('\n - ')}`);

  const app = new URL(appBaseUrl);
  const secureCookies = app.protocol === 'https:';
  const local = isLocal(appBaseUrl);
  return {
    appBaseUrl,
    port: Number(app.port || (secureCookies ? 443 : 80)),
    isBaseUrl,
    oidc,
    cdd,
    review,
    // Sessions are kept in memory, so a new secret on every start loses nothing.
    sessionSecret: randomBytes(32).toString('hex'),
    secureCookies,
    local,
    emailMatching: local && isLocal(cddBaseUrl),
  };
}
