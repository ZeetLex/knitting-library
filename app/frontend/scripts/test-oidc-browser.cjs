const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const BASE = process.env.OIDC_TEST_APP_URL;
const PASSWORD = 'local-fixture-password';
const USERNAME = 'library-admin';

async function check(response) {
  assert.ok(response.ok(), `${response.url()} returned ${response.status()} ${await response.text()}`);
  return response.json();
}

async function providerLogin(page, username = USERNAME) {
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(process.env.OIDC_TEST_IDP_PASSWORD);
  await page.locator('#kc-login').click();
  await page.waitForURL(url => url.origin === BASE && url.pathname === '/');
}

async function settings(page, section) {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: new RegExp(section) }).filter({ visible: true }).first().click();
}

function totp(secret) {
  return execFileSync(process.env.OIDC_TEST_PYTHON, [
    '-c', 'import pyotp, sys; print(pyotp.TOTP(sys.stdin.read().strip()).now())',
  ], { input: secret, encoding: 'utf8' }).trim();
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.OIDC_TEST_BROWSER_CHANNEL || undefined });
  try {
    const context = await browser.newContext({
      baseURL: BASE, ignoreHTTPSErrors: true, viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const admin = await check(await page.request.post(BASE + '/api/setup/admin', {
      data: { username: USERNAME, password: PASSWORD },
    }));
    await page.goto(BASE);
    await settings(page, 'Security & sign-in');
    await page.getByLabel('Issuer URL').fill(process.env.OIDC_TEST_ISSUER);
    await page.getByLabel('Public app URL').fill(BASE);
    await page.getByLabel('Client ID', { exact: true }).fill('knitting-browser');
    await page.getByLabel('Client secret', { exact: true }).fill(process.env.OIDC_TEST_CLIENT_SECRET);
    await page.getByLabel('Sign-in label').fill('Keycloak');
    await page.getByRole('button', { name: 'Save OIDC settings' }).click();
    await page.getByText('OIDC settings saved.').waitFor();
    await page.getByRole('button', { name: 'Enable single sign-on' }).click();
    await page.getByRole('button', { name: 'Disable single sign-on' }).waitFor();
    await page.getByRole('button', { name: /My Account/ }).filter({ visible: true }).first().click();
    await page.locator('#oidc-link-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Link account', exact: true }).click();
    await page.waitForURL(url => url.origin !== BASE);
    await providerLogin(page);
    await page.getByRole('button', { name: 'Disconnect account' }).waitFor();
    assert.equal((await check(await page.request.get('/api/auth/oidc/account'))).active_link, true);

    const setup = await check(await page.request.get('/api/auth/2fa/setup'));
    const csrf = (await context.cookies()).find(cookie => cookie.name === 'knitting_csrf').value;
    await check(await page.request.post('/api/auth/2fa/verify', {
      data: { code: totp(setup.secret) }, headers: { 'X-CSRF-Token': csrf },
    }));
    await page.getByRole('button', { name: 'Sign Out', exact: true }).filter({ visible: true }).last().click();
    await page.getByRole('button', { name: 'Sign in with Keycloak' }).waitFor();

    // A clean browser has neither an app session nor a Keycloak session.
    await context.clearCookies();
    await page.getByRole('button', { name: 'Sign in with Keycloak' }).click();
    await page.waitForURL(url => url.origin !== BASE);
    await providerLogin(page);
    await page.getByRole('textbox', { name: 'Authentication code' }).fill(totp(setup.secret));
    assert.equal((await page.request.get('/api/auth/me')).status(), 401);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).first().waitFor();
    assert.equal((await check(await page.request.get('/api/auth/me'))).id, admin.user.id);

    await settings(page, 'Security & sign-in');
    await page.getByRole('switch', { name: 'Create accounts on first sign-in' }).check();
    await page.getByRole('button', { name: 'Save OIDC settings' }).click();
    await page.getByText('OIDC settings saved.').waitFor();
    const guest = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
    const guestPage = await guest.newPage();
    await guestPage.goto(BASE);
    await guestPage.getByRole('button', { name: 'Sign in with Keycloak' }).click();
    await providerLogin(guestPage, 'new-knitter');
    await guestPage.getByRole('button', { name: 'Settings', exact: true }).first().waitFor();
    const member = await check(await guestPage.request.get('/api/auth/me'));
    assert.equal(member.username, 'new-knitter');
    assert.equal(member.is_admin, false);
    assert.equal(member.has_local_password, false);
    console.log('Keycloak browser flow passed for in-app configuration, manual linking, local TOTP, and first-sign-in account creation.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
