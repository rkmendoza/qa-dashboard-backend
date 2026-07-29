const { chromium } = require('playwright');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const SANDBOX_URL = 'https://estalling.flylevel.com';
const COOKIE_FILE = path.join(__dirname, '..', '.akamai-cookies.json');

function buildSearchUrl(params) {
  const q = new URLSearchParams({
    triptype: params.tripType || 'RT',
    o1: params.origin || 'BCN',
    d1: params.destination || 'BOS',
    dd1: params.outboundDate || '2026-06-07',
    ADT: String(params.adt || 1),
    CHD: String(params.chd || 0),
    INL: String(params.inf || 0),
    r: 'true',
    mm: 'false',
    forcedCurrency: 'USD',
    forcedCulture: 'es',
    newecom: 'true',
  });
  if (params.inboundDate) q.set('dd2', params.inboundDate);
  return `${SANDBOX_URL}/Flight/Select?${q.toString()}`;
}

function loadCookies() {
  try {
    if (fs.existsSync(COOKIE_FILE)) {
      const raw = fs.readFileSync(COOKIE_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}

function saveCookies(cookiesArray) {
  fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookiesArray, null, 2));
}

function cookiesToHeader(cookiesArray) {
  return cookiesArray.map(c => `${c.name}=${c.value}`).join('; ');
}

async function validateCookies(cookiesArray, searchParams) {
  if (!cookiesArray || !cookiesArray.length) return false;

  const now = Date.now() / 1000;

  const critical = ['_abck', 'bm_sz', 'ak_bmsc'];
  const hasCritical = critical.some(name => cookiesArray.some(c => c.name === name));
  if (!hasCritical) {
    console.log('[COOKIE-MANAGER] Missing critical Akamai cookies, need regeneration');
    return false;
  }

  // Only regenerate if ALL critical Akamai cookies are expired. Session cookies may rotate.
  const criticalCookies = cookiesArray.filter(c => critical.includes(c.name));
  const allCriticalExpired = criticalCookies.length > 0 && criticalCookies.every(
    c => c.expires && c.expires > 0 && c.expires < now
  );
  if (allCriticalExpired) {
    console.log('[COOKIE-MANAGER] All critical cookies expired, need regeneration');
    return false;
  }

  console.log('[COOKIE-MANAGER] Cookies look valid');
  return true;
}

async function generateCookies(searchParams) {
  const useHeadless = process.env.PNR_HEADLESS === 'true';
  console.log('[COOKIE-MANAGER] Opening browser to capture Akamai cookies (headless:', useHeadless, ')...');

  const browser = await chromium.launch({
    headless: useHeadless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
  });

  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      locale: 'es-ES',
    });

    const page = await context.newPage();
    const url = buildSearchUrl(searchParams);

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

    await page.waitForTimeout(2000);

    try {
      await page.waitForFunction(() => {
        const title = document.title || '';
        return title.includes('LEVEL') || title.includes('FlyLevel');
      }, { timeout: 10000 });
    } catch {}

    await page.waitForTimeout(3000);

    const pageContent = await page.content();
    const isSorryPage = pageContent.includes('sorry.flylevel.com') || pageContent.includes('experimentando una incidencia');

    if (isSorryPage) {
      console.log('[COOKIE-MANAGER] Sorry page detected, waiting for Akamai challenge...');
      await page.waitForTimeout(5000);

      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(5000);
      } catch {}
    }

    const cookies = await context.cookies();

    const validCookies = cookies.filter(c =>
      ['_abck', 'bm_sz', 'bm_s', 'bm_ss', 'bm_so', 'ak_bmsc', 'bm_mi', 'ASLBSA', 'ASLBSACORS', 'AKA_A2', '__session', 'currency', 'lng'].includes(c.name)
    );

    saveCookies(validCookies);
    console.log(`[COOKIE-MANAGER] Captured ${validCookies.length} cookies`);

    return validCookies;
  } catch (error) {
    console.error('[COOKIE-MANAGER] Browser error:', error.message);
    throw error;
  } finally {
    await browser.close();
  }
}

async function getCookies(searchParams) {
  const stored = loadCookies();
  if (stored && stored.length) {
    const valid = await validateCookies(stored, searchParams);
    if (valid) {
      console.log('[COOKIE-MANAGER] Using stored cookies');
      return stored;
    }
    console.log('[COOKIE-MANAGER] Stored cookies expired');
  }
  return await generateCookies(searchParams);
}

function cookiesToJar(cookiesArray) {
  const map = {};
  for (const c of cookiesArray) {
    map[c.name] = c.value;
  }
  return {
    cookies: map,
    getHeader() {
      return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    },
    setFromResponse() {},
  };
}

async function fetchWithBrowser(url, cookiesArray, options = {}) {
  const useHeadless = process.env.PNR_HEADLESS === 'true';
  console.log('[COOKIE-MANAGER] Opening browser (headless:', useHeadless, ') for:', url.substring(0, 80));
  const browser = await chromium.launch({
    headless: useHeadless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
  });

  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      locale: 'es-ES',
    });

    if (cookiesArray && cookiesArray.length) {
      await context.addCookies(
        cookiesArray.map(c => ({
          name: c.name,
          value: c.value,
          domain: 'estalling.flylevel.com',
          path: '/',
          secure: true,
          httpOnly: false,
          sameSite: 'Lax',
        }))
      );
    }

    const page = await context.newPage();

    if (options.method === 'POST') {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(3000);

      try {
        const body = await page.evaluate(async ({ postBody, contentType }) => {
          const response = await fetch(window.location.href, {
            method: 'POST',
            headers: { 'Content-Type': contentType },
            body: postBody,
          });
          const text = await response.text();
          return JSON.stringify({ status: response.status, body: text.substring(0, 500), bodyLength: text.length, location: response.headers.get('location') });
        }, { postBody: options.body || '', contentType: options.contentType || 'application/x-www-form-urlencoded;charset=UTF-8' });

        const result = JSON.parse(body);
        console.log('[COOKIE-MANAGER] POST status:', result.status, 'location:', (result.location || '').substring(0, 80), 'bodyLen:', result.bodyLength);

        if (result.bodyLength > 100) {
          const fullBody = await page.evaluate(async ({ postBody, contentType }) => {
            const response = await fetch(window.location.href, {
              method: 'POST',
              headers: { 'Content-Type': contentType },
              body: postBody,
            });
            return await response.text();
          }, { postBody: options.body || '', contentType: options.contentType || 'application/x-www-form-urlencoded;charset=UTF-8' });
          return fullBody;
        }

        return JSON.stringify(result);
      } catch (e) {
        console.log('[COOKIE-MANAGER] fetch error:', e.message);
        return `{"error":"${e.message}"}`;
      }
    }

    await page.goto(url, { waitUntil: options.waitForNetworkIdle ? 'networkidle' : 'domcontentloaded', timeout: 60000 });

    if (options.waitForNetworkIdle) {
      await page.waitForTimeout(3000);
    }

    const content = await page.content();

    const isSorry = content.includes('sorry.flylevel.com') || content.includes('experimentando una incidencia');

    if (isSorry) {
      console.log('[COOKIE-MANAGER] Sorry page detected, retrying...');
      await page.waitForTimeout(5000);
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(3000);
      return await page.content();
    }

    return content;
  } catch (error) {
    console.error('[COOKIE-MANAGER] fetchWithBrowser error:', error.message);
    throw error;
  } finally {
    await browser.close();
  }
}

module.exports = { getCookies, cookiesToJar, cookiesToHeader, buildSearchUrl, fetchWithBrowser };
