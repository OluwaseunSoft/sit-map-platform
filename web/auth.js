'use strict';

async function submitAuth(path, values) {
  const res = await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('The server returned an invalid response.');
  }
  if (!res.ok) {
    const details = Array.isArray(body.errors)
      ? body.errors.map((error) => `${error.field}: ${error.message}`).join(' ')
      : body.detail || body.title || `Request failed (${res.status}).`;
    throw new Error(body.code ? `${body.code}: ${details}` : details);
  }
  return body;
}

const loginForm = document.getElementById('login-form');
if (loginForm) {
  const oidcButton = document.getElementById('oidc-login');

  function base64Url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function oidcChallenge(verifier) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return base64Url(new Uint8Array(digest));
  }

  fetch('/api/v1/auth/oidc/config')
    .then((res) => {
      if (!res.ok) throw new Error('Organization identity configuration could not be loaded.');
      return res.json();
    })
    .then(async (config) => {
      if (!config?.enabled) {
        if (config?.mode === 'oidc') {
          loginForm.querySelectorAll('label, input, button[type="submit"], .auth-links, .auth-hint')
            .forEach((element) => { element.hidden = true; });
          document.getElementById('auth-error').textContent =
            'Organization identity is unavailable. Contact your administrator.';
          document.getElementById('auth-error').hidden = false;
        }
        return;
      }
      loginForm.querySelectorAll('label, input, button[type="submit"], .auth-links, .auth-hint').forEach((element) => {
        if (element !== oidcButton) element.hidden = true;
      });
      oidcButton.hidden = false;
      document.querySelector('.login-card > .muted')?.removeAttribute('hidden');

      const callback = new URL(window.location.href);
      if (callback.searchParams.get('oidc_callback') === '1') {
        const error = callback.searchParams.get('error');
        const code = callback.searchParams.get('code');
        const returnedState = callback.searchParams.get('state');
        window.history.replaceState(null, '', '/login');
        if (error) {
          sessionStorage.removeItem('sitmap.oidc_verifier');
          sessionStorage.removeItem('sitmap.oidc_state');
          throw new Error('Organization sign-in was not completed.');
        }
        const verifier = sessionStorage.getItem('sitmap.oidc_verifier');
        const expectedState = sessionStorage.getItem('sitmap.oidc_state');
        if (!code || !verifier || !expectedState || returnedState !== expectedState) {
          sessionStorage.removeItem('sitmap.oidc_verifier');
          sessionStorage.removeItem('sitmap.oidc_state');
          throw new Error('Organization sign-in could not be completed.');
        }
        const session = await submitAuth('/auth/oidc/session', {
          code,
          redirect_uri: `${window.location.origin}/login?oidc_callback=1`,
          code_verifier: verifier,
        });
        sessionStorage.removeItem('sitmap.oidc_verifier');
        sessionStorage.removeItem('sitmap.oidc_state');
        sessionStorage.setItem('sitmap.token', session.token);
        window.location.replace('/');
        return;
      }

      oidcButton.addEventListener('click', async () => {
        const error = document.getElementById('auth-error');
        error.hidden = true;
        try {
          const random = crypto.getRandomValues(new Uint8Array(32));
          const verifier = base64Url(random);
          const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
          const challenge = await oidcChallenge(verifier);
          sessionStorage.setItem('sitmap.oidc_verifier', verifier);
          sessionStorage.setItem('sitmap.oidc_state', state);
          const authorize = new URL(config.authorization_endpoint);
          authorize.searchParams.set('client_id', config.client_id);
          authorize.searchParams.set('redirect_uri', `${window.location.origin}/login?oidc_callback=1`);
          authorize.searchParams.set('response_type', 'code');
          authorize.searchParams.set('scope', 'openid profile email');
          authorize.searchParams.set('state', state);
          authorize.searchParams.set('code_challenge', challenge);
          authorize.searchParams.set('code_challenge_method', 'S256');
          window.location.assign(authorize);
        } catch (err) {
          error.textContent = err.message || String(err);
          error.hidden = false;
        }
      });
    })
    .catch((err) => {
      const error = document.getElementById('auth-error');
      error.textContent = err.message || String(err);
      error.hidden = false;
    });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = document.getElementById('auth-error');
    error.hidden = true;
    try {
      const session = await submitAuth('/auth/session', {
        username: document.getElementById('username').value.trim(),
        password: document.getElementById('password').value,
      });
      sessionStorage.setItem('sitmap.token', session.token);
      window.location.replace('/');
    } catch (err) {
      error.textContent = err.message || String(err);
      error.hidden = false;
    }
  });
}

const registerForm = document.getElementById('register-form');
if (registerForm) {
  registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = document.getElementById('auth-error');
    const success = document.getElementById('auth-success');
    error.hidden = true;
    success.hidden = true;
    try {
      const username = document.getElementById('username').value.trim();
      const account = await submitAuth('/auth/register', {
        username,
        display_name: document.getElementById('display-name').value.trim(),
        password: document.getElementById('password').value,
      });
      success.textContent = `Account created for ${username} with read-only viewer access. You can now sign in.`;
      success.hidden = false;
      registerForm.reset();
    } catch (err) {
      error.textContent = err.message || String(err);
      error.hidden = false;
    }
  });
}
