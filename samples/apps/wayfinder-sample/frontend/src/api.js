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

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** A JSON client that sends the CSRF token it received from `sessionPath`, the endpoint that issues it. */
export function createApiClient(sessionPath) {
  let csrfToken = '';
  async function request(method, path, body, retry = true) {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(method !== 'GET' && { 'X-CSRF-Token': csrfToken }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // A 403 can mean the session, and with it the CSRF token, has changed. Get a new token and retry once.
    if (res.status === 403 && method !== 'GET' && retry) {
      await request('GET', sessionPath);
      return request(method, path, body, false);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.message || 'Something went wrong');
    if (path === sessionPath) csrfToken = data.csrfToken;
    return data;
  }
  return request;
}

const request = createApiClient('/api/me');

export const api = {
  me: () => request('GET', '/api/me'),
  catalog: () => request('GET', '/api/destinations'),
  consent: (answer) => request('POST', '/api/consent', { answer }),
  activity: (type, value) => request('POST', '/api/activity', { type, value }),
  subscribe: (email) => request('POST', '/api/newsletter', email === undefined ? {} : { email }),
  unsubscribe: () => request('POST', '/api/newsletter/unsubscribe', {}),
  signOut: () => request('POST', '/logout', {}),
  dev: {
    state: () => request('GET', '/api/dev/state'),
    clearLog: () => request('POST', '/api/dev/trace/clear', {}),
    matchEmail: (email) => request('POST', '/api/dev/email-matching', { email }),
    reset: () => request('POST', '/api/dev/reset', {}),
  },
};
