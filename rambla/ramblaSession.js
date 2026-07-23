const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const RAMBLA_BASE_URL = process.env.RAMBLA_APP_BASE_URL || 'https://rambla-level-portal-dev.azurewebsites.net';
const USER_EMAIL = process.env.RAMBLA_LOGIN_EMAIL;
const USER_PASSWORD = process.env.RAMBLA_LOGIN_PASSWORD;
const STORAGE_FILE = path.join(__dirname, '..', '.rambla-storage-state.json');

async function loadStorageState() {
  try {
    if (fs.existsSync(STORAGE_FILE)) {
      const raw = fs.readFileSync(STORAGE_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}

function saveStorageState(state) {
  fs.writeFileSync(STORAGE_FILE, JSON.stringify(state, null, 2));
}

async function microsoftLogin(page) {
  console.log('[RAMBLA-SESSION] Iniciando login Microsoft AD...');

  await page.goto(`${RAMBLA_BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.getByRole('button', { name: 'Login' }).click();

  await page.waitForSelector('input[name="loginfmt"], input[type="email"]', { timeout: 15000 });
  await page.fill('input[name="loginfmt"], input[type="email"]', USER_EMAIL);
  await page.click('#idSIButton9, input[type="submit"]');

  console.log('[RAMBLA-SESSION] Escribiendo contraseña...');
  await page.waitForSelector('input[name="passwd"], input[type="password"]', { timeout: 15000 });
  await page.fill('input[name="passwd"], input[type="password"]', USER_PASSWORD);
  await page.click('#idSIButton9, input[type="submit"]');

  try {
    await page.waitForSelector('#idSIButton9', { timeout: 10000 });
    const checkbox = page.locator('input[name="DontShowAgain"]');
    if (await checkbox.isVisible()) {
      await checkbox.check();
    }
    await page.click('#idSIButton9');
  } catch {
    console.log('[RAMBLA-SESSION] No se detectó pantalla "Mantener sesión", continuando...');
  }

  await page.waitForURL(/\/flights|\/bookingChanges|\/home/, { timeout: 30000 });
  console.log('[RAMBLA-SESSION] Login exitoso, URL:', page.url());
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(3000);
}

async function getAuthenticatedContext(options = {}) {
  const headless = options.headless !== false;
  console.log(`[RAMBLA-SESSION] Obteniendo contexto autenticado (headless: ${headless})...`);

  const browser = await chromium.launch({
    headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
  });

  const storedState = loadStorageState();
  let needsLogin = true;

  if (storedState) {
    try {
      const context = await browser.newContext({
        storageState: storedState,
        baseURL: RAMBLA_BASE_URL,
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        locale: 'es-ES',
      });
      const page = await context.newPage();
      await page.goto(RAMBLA_BASE_URL, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const currentUrl = page.url();
      if (!currentUrl.includes('/login')) {
        console.log('[RAMBLA-SESSION] Sesión guardada válida, reusando...');
        needsLogin = false;
        return { browser, context, page };
      }
      await context.close();
    } catch (e) {
      console.log('[RAMBLA-SESSION] Error al reusar sesión:', e.message);
    }
  }

  const context = await browser.newContext({
    baseURL: RAMBLA_BASE_URL,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    locale: 'es-ES',
  });
  const page = await context.newPage();

  if (needsLogin) {
    await microsoftLogin(page);
    const state = await context.storageState();
    saveStorageState(state);
    console.log('[RAMBLA-SESSION] Sesión guardada');
  }

  return { browser, context, page };
}

module.exports = { getAuthenticatedContext, RAMBLA_BASE_URL };
