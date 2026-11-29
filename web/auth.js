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
