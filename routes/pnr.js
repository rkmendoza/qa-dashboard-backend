const express = require('express');
const router = express.Router();
const cheerio = require('cheerio');
const crypto = require('crypto');
const fs = require('fs');
const { supabase, authMiddleware } = require('../middleware/auth');
const cookieManager = require('../lib/cookieManager');
const { getRouteAvailabilityWithCache } = require('./flights');

const SANDBOX_URL = 'https://estalling.flylevel.com';
const MAX_DATE_RETRIES = 2;

function pickRandomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function pickTripDatesFromAvailability(availableDates, tripType, usedCombinations = new Set()) {
  if (!Array.isArray(availableDates) || availableDates.length === 0) {
    throw new Error('No hay fechas disponibles para la ruta seleccionada.');
  }

  const sortedDates = [...availableDates].filter(Boolean).sort();

  if (tripType === 'OW') {
    const candidates = sortedDates.filter((date) => !usedCombinations.has(`${date}|`));
    if (candidates.length === 0) {
      throw new Error('No quedan fechas alternativas para OW en este listado.');
    }

    const outboundDate = pickRandomItem(candidates);
    usedCombinations.add(`${outboundDate}|`);

    return { outboundDate, inboundDate: null };
  }

  const combinations = [];
  for (let i = 0; i < sortedDates.length; i++) {
    for (let j = i; j < sortedDates.length; j++) {
      const outboundDate = sortedDates[i];
      const inboundDate = sortedDates[j];
      const key = `${outboundDate}|${inboundDate}`;

      if (!usedCombinations.has(key)) {
        combinations.push({ outboundDate, inboundDate, key });
      }
    }
  }

  if (combinations.length === 0) {
    throw new Error('No quedan combinaciones de fechas alternativas para RT en este listado.');
  }

  const selected = pickRandomItem(combinations);
  usedCombinations.add(selected.key);

  return { outboundDate: selected.outboundDate, inboundDate: selected.inboundDate };
}

function extractPNR(html) {
  const $ = cheerio.load(html);

  const bodyText = $('body').text().replace(/\s+/g, ' ');

  const pnrMatch = bodyText.match(/(?:PNR|Código\s+(?:de\s+)?(?:reserva|booking)|Booking\s*(?:code|Code)|Confirmation\s*(?:code|Code|#)|Reserva\s*(?:#|N°|n°))\s*[:\-]?\s*([A-Z0-9]{5,7})/);
  if (pnrMatch) return pnrMatch[1];

  const remixContext = bodyText.match(/__remixContext\s*=\s*({.+?});/);
  if (remixContext) {
    try {
      const ctx = JSON.parse(remixContext[1]);
      const ld = ctx?.state?.loaderData || {};
      for (const key of Object.keys(ld)) {
        const d = ld[key];
        if (d?.pnr || d?.bookingCode || d?.confirmationNumber) {
          return d.pnr || d.bookingCode || d.confirmationNumber;
        }
      }
    } catch {}
  }

  const jsonScripts = $('script').toArray();
  for (const script of jsonScripts) {
    const content = $(script).html() || '';
    try {
      const parsed = JSON.parse(content);
      if (parsed.pnr || parsed.bookingCode || parsed.confirmationCode || parsed.bookingNumber) {
        return parsed.pnr || parsed.bookingCode || parsed.confirmationCode || parsed.bookingNumber;
      }
      if (parsed.data?.pnr) return parsed.data.pnr;
    } catch {}
  }

  return null;
}

async function selectDobDropdown(page, { triggerPatterns, optionPatterns, fallbackIndex, acceptFirstVisibleOption = false }) {
  const triggerCandidates = [];

  for (const pattern of triggerPatterns) {
    triggerCandidates.push(page.getByRole('button', { name: pattern }).first());
    triggerCandidates.push(page.locator('button.custom-select-trigger').filter({ hasText: pattern }).first());
  }

  if (typeof fallbackIndex === 'number') {
    triggerCandidates.push(
      page.locator('.custom-select button.custom-select-trigger, .custom-select-trigger').nth(fallbackIndex)
    );
  }

  let triggerClicked = false;
  for (const trigger of triggerCandidates) {
    try {
      if (await trigger.count() > 0) {
        await trigger.click({ timeout: 3000, force: true });
        triggerClicked = true;
        break;
      }
    } catch {}
  }

  if (!triggerClicked) return false;

  await page.waitForTimeout(350);

  // Most robust path: operate directly inside the target custom-select container by index.
  if (typeof fallbackIndex === 'number') {
    try {
      const domSelected = await page.evaluate(({ idx, patterns, pickFirst }) => {
        const containers = document.querySelectorAll('.custom-select');
        const c = containers[idx];
        if (!c) return false;

        const trigger = c.querySelector('button.custom-select-trigger, .custom-select-trigger');
        if (trigger) trigger.click();

        const makeRegex = (p) => {
          try {
            return new RegExp(p.source, p.flags || 'i');
          } catch {
            return null;
          }
        };

        const regexes = (patterns || []).map(makeRegex).filter(Boolean);
        const options = Array.from(
          c.querySelectorAll('.custom-select-option, [role="option"], li, button')
        ).filter((el) => {
          const style = window.getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' && el.textContent?.trim();
        });

        for (const re of regexes) {
          const match = options.find((el) => re.test((el.textContent || '').trim()));
          if (match) {
            match.click();
            return true;
          }
        }

        if (pickFirst && options.length > 0) {
          options[0].click();
          return true;
        }

        return false;
      }, {
        idx: fallbackIndex,
        patterns: optionPatterns.map((r) => ({ source: r.source, flags: r.flags })),
        pickFirst: acceptFirstVisibleOption,
      });

      if (domSelected) return true;
    } catch {}
  }

  // Prefer scoped options inside the intended DOB dropdown container.
  if (typeof fallbackIndex === 'number') {
    const scopedContainer = page.locator('.custom-select').nth(fallbackIndex);
    for (const pattern of optionPatterns) {
      const scopedCandidates = [
        scopedContainer.locator('.custom-select-option').filter({ hasText: pattern }).first(),
        scopedContainer.locator('[role="option"]').filter({ hasText: pattern }).first(),
        scopedContainer.locator('li').filter({ hasText: pattern }).first(),
      ];

      for (const scopedOption of scopedCandidates) {
        try {
          if (await scopedOption.count() > 0 && await scopedOption.isVisible()) {
            await scopedOption.click({ timeout: 3000, force: true });
            return true;
          }
        } catch {}
      }
    }

    if (acceptFirstVisibleOption) {
      try {
        const firstScoped = scopedContainer.locator('.custom-select-option:visible').first();
        if (await firstScoped.count() > 0) {
          await firstScoped.click({ timeout: 3000, force: true });
          return true;
        }
      } catch {}
    }
  }

  const optionCandidates = [];
  for (const pattern of optionPatterns) {
    optionCandidates.push(page.getByRole('option', { name: pattern }).first());
    optionCandidates.push(page.locator('.custom-select-option').filter({ hasText: pattern }).first());
    optionCandidates.push(page.locator('[role="listbox"] [role="option"]').filter({ hasText: pattern }).first());
    optionCandidates.push(page.locator('li').filter({ hasText: pattern }).first());
    optionCandidates.push(page.locator('button').filter({ hasText: pattern }).first());
  }

  for (const option of optionCandidates) {
    try {
      if (await option.count() > 0 && await option.isVisible()) {
        await option.click({ timeout: 3000, force: true });
        return true;
      }
    } catch {}
  }

  if (acceptFirstVisibleOption) {
    try {
      const openDropdownOption = page.locator('.custom-select-dropdown .custom-select-option:visible').first();
      if (await openDropdownOption.count() > 0) {
        await openDropdownOption.click({ timeout: 3000, force: true });
        return true;
      }
    } catch {}
  }

  return false;
}

async function fillTextboxInAdyenFrames(page, { labelRegex, fallbackSelectors, value }) {
  const frames = page.frames().filter(frame => frame !== page.mainFrame());

  for (const frame of frames) {
    try {
      const byRole = frame.getByRole('textbox', { name: labelRegex }).first();
      await byRole.waitFor({ state: 'visible', timeout: 1200 });
      await byRole.fill(value);
      return true;
    } catch {}

    for (const selector of fallbackSelectors) {
      try {
        const input = frame.locator(selector).first();
        await input.waitFor({ state: 'visible', timeout: 800 });
        await input.fill(value);
        return true;
      } catch {}
    }
  }

  return false;
}

async function fillTextboxInAdyenFrameByTitle(page, { titleFragments, selectors, value }) {
  for (const fragment of titleFragments) {
    try {
      const iframeEl = page.locator(`iframe[title*="${fragment}"]`).first();
      if (await iframeEl.count() === 0) continue;

      const frame = await iframeEl.contentFrame();
      if (!frame) continue;

      for (const selector of selectors) {
        try {
          const input = frame.locator(selector).first();
          await input.waitFor({ state: 'visible', timeout: 1200 });
          await input.fill(value);
          return true;
        } catch {}
      }
    } catch {}
  }

  return false;
}

async function runBookingFlow(searchParams, fareFamily) {
  const { chromium } = require('playwright');

  const tripType = searchParams.tripType || 'OW';
  const isOneWay = tripType === 'OW';

  const qs = new URLSearchParams({
    triptype: tripType,
    o1: searchParams.origin || 'BCN',
    d1: searchParams.destination || 'BOS',
    dd1: searchParams.outboundDate || '2026-06-14',
    ADT: String(searchParams.adt || 1),
    CHD: String(searchParams.chd || 0),
    INL: String(searchParams.inf || 0),
    INF: String(searchParams.inf || 0),
    r: isOneWay ? 'false' : 'true',
    mm: 'false',
    forcedCurrency: 'USD', forcedCulture: 'es', newecom: 'true',
  });
  if (searchParams.inboundDate) qs.set('dd2', searchParams.inboundDate);

  const searchUrl = `${SANDBOX_URL}/Flight/Select?${qs.toString()}`;
  console.log(`[BROWSER] Search URL: ${searchUrl}`);
  console.log(`[BROWSER] Pax: ADT=${searchParams.adt} CHD=${searchParams.chd} INF=${searchParams.inf} INL_param=${qs.get('INL')}`);

  const browser = await chromium.launch({
    headless: false,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      locale: 'es-ES',
    });

    try {
      const cookies = await cookieManager.getCookies(searchParams);
      if (cookies && cookies.length) {
        await context.addCookies(
          cookies.map(c => ({
            name: c.name,
            value: c.value,
            domain: 'estalling.flylevel.com',
            path: '/',
            expires: c.expires || -1,
            httpOnly: c.httpOnly || false,
            secure: c.secure !== undefined ? c.secure : true,
            sameSite: c.sameSite || 'Lax',
          }))
        );
      }
    } catch (cookieErr) {
      console.log('[BROWSER] CookieManager error (non-fatal):', cookieErr.message);
    }

    const page = await context.newPage();

    const startTime = Date.now();

    // Step 1: Load search page
    console.log('[BROWSER] Loading search page...');
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);

    let html = await page.content();
    if (html.includes('sorry.flylevel.com') || html.includes('Access Denied')) {
      console.log('[BROWSER] Akamai block detected, retrying...');
      await page.waitForTimeout(5000);
      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(5000);
      html = await page.content();
      if (html.includes('sorry.flylevel.com') || html.includes('Access Denied')) {
        throw new Error('Cannot access search page - Akamai/Sorry blocking');
      }
    }

    // Accept all cookie banners/modals
    for (const cookieBtn of [
      '#onetrust-accept-btn-handler',
      'button:has-text("Aceptar todas las cookies")',
    ]) {
      try {
        const btn = page.locator(cookieBtn);
        if (await btn.count() > 0 && await btn.isVisible()) {
          await btn.click({ timeout: 5000 });
          console.log('[BROWSER] Accepted cookie banner');
          await page.waitForTimeout(1000);
        }
      } catch {}
    }

    // Debug: dump page buttons and text to understand the flight select UI
    try {
      const btnTexts = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('button')).map(b => b.textContent.trim().substring(0, 60));
      }).catch(() => []);
      console.log('[BROWSER] All buttons:', JSON.stringify(btnTexts));
      const fareText = await page.evaluate(() => (document.body.innerText || '').substring(0, 3000)).catch(() => 'N/A');
      console.log('[BROWSER] Page text:', fareText);
    } catch (e) {
      console.log('[BROWSER] Debug dump error:', e.message);
    }

    // Step 2-3: Select ECONOMY segments (OW/RT) and then pick requested fare family.
    console.log('[BROWSER] Looking for ECONOMY/Turista/Económica button...');

    const farePatternsByFamily = {
      light: /Continuar con Light/i,
      comfort: /Continuar con Comfort/i,
      extra: /Continuar con Extra/i,
    };

    const preferredFamily = String(fareFamily || '').toLowerCase();
    const orderedFamilies = [preferredFamily, 'light', 'comfort', 'extra']
      .filter((v, i, arr) => v && arr.indexOf(v) === i);

    const getFareCard = async () => {
      for (const fam of orderedFamilies) {
        const patt = farePatternsByFamily[fam];
        if (!patt) continue;
        // Try Playwright locators first
        for (const sel of ['div.bundle', 'div[class*="bundle"]', 'button', 'a', '[role="button"]', 'div[class*="fare"]', 'div[class*="tarifa"]']) {
          const card = page.locator(sel).filter({ hasText: patt }).first();
          if (await card.count() > 0) return card;
        }
        // Fallback: find via evaluate (SPA content)
        const evalCard = await page.evaluate((pattern) => {
          const all = document.querySelectorAll('button, a, [role="button"], div, span, li');
          const regex = new RegExp(pattern, 'i');
          for (const el of all) {
            if (regex.test(el.textContent.trim())) {
              el.click();
              return true;
            }
          }
          return false;
        }, 'Continuar con ' + fam.charAt(0).toUpperCase() + fam.slice(1));
        if (evalCard) {
          return { _virtual: true }; // signal that we clicked via evaluate
        }
      }
      return null;
    };

    const segmentCount = isOneWay ? 1 : 2;

    // Select ECONOMY per segment (RT requires selecting both IDA and VUELTA).
    for (let segmentIdx = 0; segmentIdx < segmentCount; segmentIdx++) {
      let segmentClicked = false;
      for (let attempt = 0; attempt < 8; attempt++) {
        const economyEl = await page.evaluate(() => {
          const all = document.querySelectorAll('button, a, [role="button"], div, span, label, li');
          for (const el of all) {
            const text = el.textContent.trim().toLowerCase();
            if ((text.includes('economy') || text.includes('económica') || text.includes('turista')) && text.length < 30) {
              return { tag: el.tagName, text: el.textContent.trim().substring(0, 50) };
            }
          }
          return null;
        });
        if (economyEl) {
          console.log('[BROWSER] Found ECONOMY element:', JSON.stringify(economyEl));
          await page.evaluate(() => {
            const all = document.querySelectorAll('button, a, [role="button"], div, span, label, li');
            for (const el of all) {
              const text = el.textContent.trim().toLowerCase();
              if ((text.includes('economy') || text.includes('económica') || text.includes('turista')) && text.length < 30) {
                el.click();
                return;
              }
            }
          });
          console.log(`[BROWSER] Clicked ECONOMY via evaluate (attempt ${attempt + 1})`);
          await page.waitForTimeout(2000);
          segmentClicked = true;
          break;
        }
        console.log(`[BROWSER] ECONOMY element not found (attempt ${attempt + 1}/8)`);
        await page.waitForTimeout(1500);
      }

      if (!segmentClicked) {
        const snippet = await page.evaluate(() => document.body.innerText.substring(0, 3000)).catch(() => 'N/A');
        console.log('[BROWSER] Page text when ECONOMY not found:', snippet);
        const html = await page.evaluate(() => document.documentElement.outerHTML.substring(0, 10000)).catch(() => 'N/A');
        require('fs').writeFileSync('/tmp/pnr-economy-error.html', html);
        await page.screenshot({ path: '/tmp/pnr-economy-error.png', type: 'png' }).catch(() => {});
        throw new Error(`Could not select ECONOMY for segment ${segmentIdx + 1}/${segmentCount}. Page text starts: ${snippet.substring(0, 300)}`);
      }
    }

    // Select fare family once per segment.
    for (let segmentIdx = 0; segmentIdx < segmentCount; segmentIdx++) {
      let fareCard = null;
      let fareClickedViaEval = false;
      for (let attempt = 0; attempt < 10; attempt++) {
        fareCard = await getFareCard();
        if (fareCard && fareCard._virtual) {
          fareClickedViaEval = true;
          break;
        }
        if (fareCard && await fareCard.count() > 0) break;
        console.log('[BROWSER] Fare cards not visible yet (attempt', attempt + 1, ')');
        await page.waitForTimeout(1200);
      }

      if (!fareCard || (fareClickedViaEval === false && await fareCard.count() === 0)) {
        const snippet = await page.evaluate(() => document.body.innerText.substring(0, 3000)).catch(() => 'N/A');
        console.log('[BROWSER] Page text:', snippet);
        const html = await page.evaluate(() => document.documentElement.outerHTML.substring(0, 10000)).catch(() => 'N/A');
        require('fs').writeFileSync('/tmp/pnr-fare-error.html', html);
        await page.screenshot({ path: '/tmp/pnr-fare-error.png', type: 'png' }).catch(() => {});
        throw new Error(`Fare card not found for segment ${segmentIdx + 1}/${segmentCount}. Page text starts: ${snippet.substring(0, 300)}`);
      }

      if (!fareClickedViaEval) {
        await fareCard.click({ force: true });
      }
      console.log(`[BROWSER] Fare card clicked for segment ${segmentIdx + 1}/${segmentCount}`);
      await page.waitForTimeout(1200);
    }

    const summaryBtnProbe = page.locator('button:has-text("Continuar"), a:has-text("Continuar")').first();
    if (await summaryBtnProbe.count() === 0) {
      // Try to find "Continuar" via evaluate before giving up
      const evalContinuar = await page.evaluate(() => {
        const all = document.querySelectorAll('button, a, [role="button"], span, div');
        for (const el of all) {
          if (/continuar/i.test(el.textContent.trim())) {
            el.click();
            return true;
          }
        }
        return false;
      }).catch(() => false);
      if (evalContinuar) {
        console.log('[BROWSER] Found Continuar via evaluate');
      } else {
        const snippet = await page.evaluate(() => document.body.innerText.substring(0, 3000)).catch(() => 'N/A');
        console.log('[BROWSER] Page text at fare summary:', snippet);
        const allClickables = await page.evaluate(() =>
          Array.from(document.querySelectorAll('button, a, [role="button"], span, div')).filter(el => el.textContent?.trim()).map(el => el.tagName + ':' + el.textContent.trim().substring(0, 80)).join(' | ')
        ).catch(() => 'N/A');
        console.log('[BROWSER] All clickables:', allClickables);
        const htmlSnapshot = await page.evaluate(() => document.documentElement.outerHTML.substring(0, 15000)).catch(() => 'N/A');
        require('fs').writeFileSync('/tmp/pnr-summary-error.html', htmlSnapshot);
        await page.screenshot({ path: '/tmp/pnr-fare-error.png', type: 'png' }).catch(() => {});
        throw new Error('Fare selection finished but summary Continuar was not found');
      }
    }

    // Step 4-5: Click "Continuar" and navigate to passenger with retries
    console.log('[BROWSER] Looking for summary Continuar button...');
    let reachedPassenger = false;
    for (let navAttempt = 1; navAttempt <= 3; navAttempt++) {
      let summaryBtn = null;
      for (let i = 0; i < 4; i++) {
        summaryBtn = page.locator('button:has-text("Continuar")').first();
        if (await summaryBtn.count() > 0) break;
        summaryBtn = page.locator('a:has-text("Continuar")').first();
        if (await summaryBtn.count() > 0) break;
        await page.waitForTimeout(1500);
      }

      if (!summaryBtn || await summaryBtn.count() === 0) {
        continue;
      }

      await summaryBtn.click({ force: true });
      console.log(`[BROWSER] Clicked summary Continuar (attempt ${navAttempt}/3)`);

      // Debug what page we landed on
      try {
        await page.waitForTimeout(2000);
        const currentUrl = page.url();
        console.log(`[BROWSER] Current URL after click: ${currentUrl}`);
        await page.screenshot({ path: `/tmp/pnr-after-continuar-${navAttempt}.png`, type: 'png' }).catch(() => {});
      } catch(e) {}

      try {
        await page.waitForURL('**/nwe/passenger/**', {
          timeout: 20000,
          waitUntil: 'domcontentloaded',
        });
        reachedPassenger = true;
        break;
      } catch (e) {
        // Try broader URL pattern — maybe site changed the path
        try {
          const currentUrl = page.url();
          if (currentUrl.includes('passenger') || currentUrl.includes('pasajero')) {
            reachedPassenger = true;
            break;
          }
        } catch {}
        if (String(e?.message || '').toLowerCase().includes('closed')) {
          throw new Error('Browser page/context closed unexpectedly while going to passenger page');
        }
      }
    }

    if (!reachedPassenger) {
      await page.screenshot({ path: '/tmp/pnr-continuar-error.png', type: 'png', fullPage: true }).catch(() => {});
      throw new Error('Could not navigate to passenger page after clicking Continuar');
    }

    console.log('[BROWSER] On passenger page');
    await page.waitForTimeout(3000);

    // Dismiss cookie popup if present
    try {
      const acceptCookies = page.locator('button').filter({ hasText: /aceptar todas/i });
      if (await acceptCookies.count() > 0) {
        await acceptCookies.click({ timeout: 3000 });
        await page.waitForTimeout(500);
      }
    } catch (e) {}

    // Step 6: Fill passenger form — inspect then fill
    // DEBUG: Dump full DOM structure of passenger page for analysis
    const passengerDebug = await page.evaluate(() => {
      const debug = { customSelects: [], inputs: [], passengerBlocks: [], buttons: [], checkboxes: [] };

      // All .custom-select containers with context
      document.querySelectorAll('.custom-select').forEach((c, i) => {
        const trigger = c.querySelector('button.custom-select-trigger, .custom-select-trigger');
        const parent = c.closest('[class*="passenger"], [class*="pax"], fieldset, section, div[class]');
        const parentLabel = parent?.querySelector('label, h2, h3, h4, span[class*="title"]')?.textContent?.trim() || '';
        const parentClass = parent?.className || '';
        debug.customSelects.push({
          index: i,
          triggerText: trigger?.textContent?.trim() || '',
          triggerClass: trigger?.className || '',
          parentLabel,
          parentClass: parentClass.substring(0, 80),
          outerHTML: c.outerHTML.substring(0, 200),
        });
      });

      // All inputs with context
      document.querySelectorAll('input').forEach((inp, i) => {
        const parent = inp.closest('[class*="passenger"], [class*="pax"], fieldset, section, div[class]');
        const label = parent?.querySelector('label')?.textContent?.trim() || '';
        debug.inputs.push({
          index: i,
          type: inp.type,
          name: inp.name,
          placeholder: inp.placeholder,
          id: inp.id,
          parentLabel: label,
          parentClass: (parent?.className || '').substring(0, 80),
        });
      });

      // Passenger block detection — look for sections with age-group labels
      const allText = document.body.innerText;
      const paxPatterns = [/adulto/i, /ni[ñn]o/i, /beb[eé]/i, /infant/i, /child/i, /passenger/i, /pasajero/i];
      document.querySelectorAll('h2, h3, h4, label, span, div').forEach(el => {
        const text = el.textContent?.trim() || '';
        if (paxPatterns.some(p => p.test(text)) && text.length < 60) {
          debug.passengerBlocks.push({
            tag: el.tagName,
            text,
            class: (el.className || '').substring(0, 60),
          });
        }
      });

      // Buttons (add passenger, remove, etc.)
      document.querySelectorAll('button').forEach((btn, i) => {
        const text = btn.textContent?.trim() || '';
        if (text.length > 0 && text.length < 60) {
          debug.buttons.push({ index: i, text, class: (btn.className || '').substring(0, 60) });
        }
      });

      // Checkboxes
      document.querySelectorAll('input[type="checkbox"]').forEach((cb, i) => {
        const label = cb.closest('label')?.textContent?.trim() || '';
        debug.checkboxes.push({ index: i, name: cb.name, id: cb.id, label: label.substring(0, 60) });
      });

      return debug;
    });

    console.log('[BROWSER-DEBUG] Passenger page DOM structure:', JSON.stringify(passengerDebug, null, 2));

    // Save debug dump to disk
    try {
      const debugDir = '/tmp/pnr-passenger-debug';
      if (!fs.existsSync(debugDir)) fs.mkdirSync(debugDir, { recursive: true });
      const ts = Date.now();
      fs.writeFileSync(`${debugDir}/passenger-dom-${ts}.json`, JSON.stringify(passengerDebug, null, 2));
      await page.screenshot({ path: `${debugDir}/passenger-page-${ts}.png`, fullPage: true });
      console.log(`[BROWSER-DEBUG] Saved to ${debugDir}/passenger-dom-${ts}.json`);
    } catch (dumpErr) {
      console.log('[BROWSER-DEBUG] Failed to save dump:', dumpErr.message);
    }

    // Wait for all passenger forms to render
    const expectedPassengers = Math.max(1, Number(searchParams.adt || 1) + Number(searchParams.chd || 0) + Number(searchParams.inf || 0));
    try {
      await page.waitForFunction(
        (n) => {
          const inputs = document.querySelectorAll('input[placeholder]');
          const nombreInputs = Array.from(inputs).filter(i => i.placeholder?.toLowerCase().includes('nombre'));
          return nombreInputs.length >= n;
        },
        expectedPassengers,
        { timeout: 15000 }
      );
      console.log(`[BROWSER] All ${expectedPassengers} passenger forms rendered`);
    } catch (waitErr) {
      const actualNames = await page.evaluate(() =>
        Array.from(document.querySelectorAll('input[placeholder]'))
          .filter(i => i.placeholder?.toLowerCase().includes('nombre')).length
      );
      console.log(`[BROWSER] Wait timeout: expected ${expectedPassengers} pax forms, found ${actualNames}`);
    }

    const inputInfo = await page.evaluate(() =>
      Array.from(document.querySelectorAll('input')).map((inp, i) => ({
        i, type: inp.type, placeholder: inp.placeholder, value: inp.value,
        id: inp.id, name: inp.name, className: inp.className,
      }))
    );
    console.log('[BROWSER] Inputs:', JSON.stringify(inputInfo));

    const textInputs = inputInfo.filter(
      x => !['hidden', 'checkbox', 'radio', 'submit', 'button'].includes(x.type)
    );

    // Fill name/surname by placeholder
    for (const info of textInputs) {
      const ph = info.placeholder.toLowerCase();
      if (ph.includes('nombre')) {
        await page.locator('input').nth(info.i).fill('Juan');
      } else if (ph.includes('apellido')) {
        await page.locator('input').nth(info.i).fill('Perez');
      }
    }

    // Fill phone/email by placeholder
    for (const info of textInputs) {
      if (info.placeholder === '123456789') {
        await page.locator('input').nth(info.i).fill('612345678');
      }
      if (info.placeholder === 'abcde@ejemplo.com') {
        await page.locator('input').nth(info.i).fill('test@flylevel.com');
      }
    }

    const ensureCountryPrefix = async () => {
      let selected = false;
      try {
        const prefixCombobox = page.getByRole('combobox', { name: /buscar/i }).first();
        if (await prefixCombobox.count() > 0) {
          await prefixCombobox.click({ force: true, timeout: 3000 });
          await page.waitForTimeout(250);

          const spainOption = page.getByRole('option', {
            name: /espa[ñn]a\s*\(\+34\)|spain\s*\(\+34\)/i,
          }).first();

          if (await spainOption.count() > 0) {
            await spainOption.click({ force: true, timeout: 3000 });
            selected = true;
          } else {
            await prefixCombobox.fill('+34');
            await page.waitForTimeout(200);
            await prefixCombobox.press('Enter');
            selected = true;
          }

          await page.keyboard.press('Escape').catch(() => {});
          await page.waitForTimeout(150);
        }
      } catch (prefixErr) {
        console.log('[BROWSER] Prefix combobox selection failed:', prefixErr.message);
      }

      // Legacy fallback if UI renders prefix as plain input
      if (!selected) {
        const prefixInput = inputInfo.find(x => x.name === 'contactDetails.countryPrefix');
        if (prefixInput) {
          await page.locator('input').nth(prefixInput.i).fill('+34');
          await page.waitForTimeout(300);
          selected = true;
        }
      }

      return selected;
    };

    const prefixSelected = await ensureCountryPrefix();
    console.log('[BROWSER] Country prefix selected:', prefixSelected);

    // DOB: fill for each passenger block (3 custom selects per pax: day/month/year).
    const totalPassengers = Math.max(
      1,
      Number(searchParams.adt || 1) + Number(searchParams.chd || 0) + Number(searchParams.inf || 0)
    );

    const adultCount = Number(searchParams.adt || 1);
    const childCount = Number(searchParams.chd || 0);
    const infantCount = Number(searchParams.inf || 0);
    const dobYearTargets = [
      ...Array(adultCount).fill('1990'),
      ...Array(childCount).fill('2018'),
      ...Array(infantCount).fill('2025'),
    ];

    const fillDobForPassenger = async (passengerIdx, yearTarget) => {
      const dayIndex = passengerIdx * 3;
      const monthIndex = passengerIdx * 3 + 1;
      const yearIndex = passengerIdx * 3 + 2;

      const day = await selectDobDropdown(page, {
        triggerPatterns: [/^dd$/i, /^d[ií]a$/i, /fecha.*nacimiento/i],
        optionPatterns: [/^1$/, /^01$/],
        fallbackIndex: dayIndex,
        acceptFirstVisibleOption: true,
      });

      const month = await selectDobDropdown(page, {
        triggerPatterns: [/^mes$/i, /^mm$/i, /fecha.*nacimiento/i],
        optionPatterns: [/ene/i, /jan/i, /^enero$/i, /^january$/i],
        fallbackIndex: monthIndex,
        acceptFirstVisibleOption: true,
      });

      const year = await selectDobDropdown(page, {
        triggerPatterns: [/^yyyy$/i, /^a[nñ]o$/i, /fecha.*nacimiento/i],
        optionPatterns: [new RegExp(`^${yearTarget}$`)],
        fallbackIndex: yearIndex,
        acceptFirstVisibleOption: true,
      });

      return { day, month, year };
    };

    const fillAllDob = async () => {
      const triggerCount = await page.locator('button.custom-select-trigger, .custom-select-trigger').count();
      const availablePassengers = Math.floor(triggerCount / 3);
      const passengersToFill = Math.min(totalPassengers, Math.max(1, availablePassengers));

      const results = [];
      for (let i = 0; i < passengersToFill; i++) {
        const res = await fillDobForPassenger(i, dobYearTargets[i] || '1990');
        results.push(res);
      }

      const allOk = results.every(r => r.day && r.month && r.year);
      console.log('[BROWSER] DOB selected =>', JSON.stringify(results));
      return allOk;
    };

    const dobOk = await fillAllDob();
    if (!dobOk) throw new Error('DOB selection incomplete for one or more passengers');

    // Check consent checkboxes (after dismissing cookie popup)
    const consentCheckboxes = inputInfo.filter(
      x => x.type === 'checkbox' && !x.id?.includes('ot-group') && !x.id?.includes('select-all')
        && !x.id?.includes('vendor') && x.id !== 'chkbox-id' && x.name !== 'contactDetails.noAds'
    );
    for (const info of consentCheckboxes) {
      try {
        await page.locator('input').nth(info.i).check({ force: true, timeout: 2000 });
      } catch (e) {
        console.log(`[BROWSER] Skipped checkbox i=${info.i}: ${e.message.slice(0, 60)}`);
      }
    }

    console.log('[BROWSER] Passenger form filled');

    const ensureDobSelected = async () => {
      await fillAllDob();
    };

    // Step 7-8: Click "Finalizar compra" with self-healing retries
    const finalizarBtn = page.getByRole('button', { name: /finalizar compra/i }).first();
    await finalizarBtn.waitFor({ state: 'visible', timeout: 10000 });

    let reachedPayment = false;
    for (let submitAttempt = 1; submitAttempt <= 3; submitAttempt++) {
      await finalizarBtn.click({ force: true });
      console.log(`[BROWSER] Clicked Finalizar compra (attempt ${submitAttempt}/3)`);

      try {
        await page.waitForURL('**/nwe/payment/**', { timeout: 15000, waitUntil: 'domcontentloaded' });
        reachedPayment = true;
        break;
      } catch {}

      const errorText = await page.locator('body').innerText().catch(() => '');
      console.log(`[BROWSER] Submit attempt ${submitAttempt}: error text:`, errorText.substring(0, 1000));
      console.log('[BROWSER] Passenger submit did not navigate, checking validations...');

      if (/elige un c[oó]digo de pa[ií]s|c[oó]digo de pa[ií]s/i.test(errorText)) {
        await ensureCountryPrefix();
      }

      if (/completa todos los detalles|fecha de nacimiento|el email|m[oó]vil/i.test(errorText)) {
        await ensureDobSelected();
        await ensureCountryPrefix();
      }

      await page.waitForTimeout(600);
    }

    if (!reachedPayment) {
      await page.screenshot({ path: '/tmp/pnr-passenger-submit-error.png', type: 'png', fullPage: true }).catch(() => {});
      throw new Error('Could not pass passenger step (validation did not clear)');
    }

    // Step 8: Wait for payment page
    console.log('[BROWSER] On payment page');
    await page.waitForTimeout(4000);

    // Step 9: Fill Adyen iframes (card number, expiry, CVC)
    await page.waitForTimeout(2000);

    const fillAdyenFieldWithRetry = async ({ titleFragments, labelRegex, fallbackSelectors, value, fieldName }) => {
      for (let attempt = 1; attempt <= 10; attempt++) {
        const byTitle = await fillTextboxInAdyenFrameByTitle(page, {
          titleFragments,
          selectors: fallbackSelectors,
          value,
        });
        if (byTitle) return;

        const filled = await fillTextboxInAdyenFrames(page, { labelRegex, fallbackSelectors, value });
        if (filled) return;
        console.log(`[BROWSER] Waiting ${fieldName} iframe (attempt ${attempt}/10)`);
        await page.waitForTimeout(1000);
      }
      throw new Error(`Could not fill ${fieldName} in Adyen iframes`);
    };

    await fillAdyenFieldWithRetry({
      titleFragments: ['número de tarjeta', 'numero de tarjeta', 'card number'],
      labelRegex: /n[uú]mero de tarjeta|card number/i,
      fallbackSelectors: [
        'input[autocomplete="cc-number"]',
        'input[name*="encryptedCardNumber"]',
        'input[id*="encryptedCardNumber"]',
        'input[type="tel"]',
        'input',
      ],
      value: '4111111111111111',
      fieldName: 'card number',
    });

    await fillAdyenFieldWithRetry({
      titleFragments: ['fecha de caducidad', 'fecha de expiración', 'fecha de expiracion', 'expiry'],
      labelRegex: /fecha de expiraci[oó]n|expiry|exp/i,
      fallbackSelectors: [
        'input[autocomplete="cc-exp"]',
        'input[name*="encryptedExpiryDate"]',
        'input[id*="encryptedExpiryDate"]',
        'input[type="tel"]',
        'input',
      ],
      value: '0330',
      fieldName: 'expiry date',
    });

    await fillAdyenFieldWithRetry({
      titleFragments: ['código de seguridad', 'codigo de seguridad', 'security code', 'cvc'],
      labelRegex: /c[oó]digo de seguridad|cvc|cvv|security code/i,
      fallbackSelectors: [
        'input[autocomplete="cc-csc"]',
        'input[name*="encryptedSecurityCode"]',
        'input[id*="encryptedSecurityCode"]',
        'input[type="tel"]',
        'input',
      ],
      value: '737',
      fieldName: 'security code',
    });

    console.log('[BROWSER] Card details filled');

    // Cardholder name on main page
    const holderField = page.locator('input[name="holderName"], input[id*="holder"], input[placeholder*="holder" i]').first();
    if (await holderField.count() > 0) {
      await holderField.fill('Juan Perez');
    }

    // Privacy checkbox on payment page
    const privacyCheckCandidates = [
      page.getByRole('checkbox', { name: /pol[ií]tica de privacidad|condiciones de transporte|privacy policy/i }).first(),
      page.locator('input[type="checkbox"][name*="privacy" i], input[type="checkbox"][id*="privacy" i]').first(),
      page.locator('label:has-text("política de privacidad")').first(),
      page.locator('label:has-text("condiciones de transporte")').first(),
    ];

    for (const candidate of privacyCheckCandidates) {
      try {
        if (await candidate.count() > 0) {
          await candidate.click({ force: true, timeout: 2000 });
          break;
        }
      } catch {}
    }

    // Step 10: Click "Pagar"
    const pagarBtn = page.getByRole('button', { name: /pagar|pay/i });
    await pagarBtn.waitFor({ state: 'visible', timeout: 10000 });
    await pagarBtn.click();
    console.log('[BROWSER] Clicked Pagar');

    // Step 11: Wait for confirmation page
    await page.waitForURL('**/nwe/confirmation/**', { timeout: 45000 });
    console.log('[BROWSER] On confirmation page');
    await page.waitForTimeout(3000);

    // Step 12: Extract PNR from "CÓDIGO DE RESERVA"
    const confirmHtml = await page.content();
    const confirmUrl = page.url();
    const confirmTitle = await page.title().catch(() => '');
    const debugStamp = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const debugDir = '/tmp/pnr-confirmation-debug';
    const debugBasePath = `${debugDir}/confirmation-${debugStamp}`;

    fs.mkdirSync(debugDir, { recursive: true });
    fs.writeFileSync('/tmp/pnr-response.html', confirmHtml);
    fs.writeFileSync(`${debugBasePath}.html`, confirmHtml);

    const $ = cheerio.load(confirmHtml);

    // Remove non-content nodes so confirmation text is not polluted by analytics/scripts.
    $('script, style, noscript, iframe').remove();

    const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
    fs.writeFileSync(`${debugBasePath}.txt`, bodyText);

    await page.screenshot({
      path: `${debugBasePath}.png`,
      type: 'png',
      fullPage: true,
    }).catch(() => {});

    const domBookingCodeRaw = $('.booking-code').first().text().trim();
    const domBookingCode = (domBookingCodeRaw.match(/[A-Z0-9]{5,7}/i)?.[0] || '').toUpperCase() || null;

    const candidateMatches = {
      domBookingCode: domBookingCode ? [domBookingCode] : [],
      codigoReserva: Array.from(bodyText.matchAll(/c[oó]digo\s+de\s+reserva[^a-z0-9]*([a-z0-9]{5,7})/gi)).map(m => m[1]?.toUpperCase()),
      bookingCode: Array.from(bodyText.matchAll(/booking\s*(?:code|Code)[^a-z0-9]*([A-Z0-9]{5,7})/g)).map(m => m[1]?.toUpperCase()),
      confirmationCode: Array.from(bodyText.matchAll(/confirmation\s*(?:code|Code|#)[^a-z0-9]*([A-Z0-9]{5,7})/g)).map(m => m[1]?.toUpperCase()),
      genericPNR: Array.from(bodyText.matchAll(/\b([A-Z0-9]{6,7})\b/g)).map(m => m[1]).slice(0, 60),
    };

    fs.writeFileSync(
      `${debugBasePath}.json`,
      JSON.stringify({
        timestamp: new Date().toISOString(),
        url: confirmUrl,
        title: confirmTitle,
        debugFiles: {
          html: `${debugBasePath}.html`,
          text: `${debugBasePath}.txt`,
          screenshot: `${debugBasePath}.png`,
        },
        candidateMatches,
      }, null, 2)
    );

    console.log('[BROWSER] Confirmation debug dump:', `${debugBasePath}.{html,txt,json,png}`);

    const pnrMatch = bodyText.match(/c[oó]digo\s+de\s+reserva[^a-z0-9]*([A-Z0-9]{5,7})\b/i);
    let pnrCode = domBookingCode || (pnrMatch ? pnrMatch[1].toUpperCase() : null);

    if (!pnrCode) {
      pnrCode = extractPNR(confirmHtml);
    }

    const durationMs = Date.now() - startTime;
    console.log('[BROWSER] PNR:', pnrCode, '| Duration:', durationMs, 'ms');

    const bookingId = crypto.randomUUID();
    await browser.close();
    return { bookingId, pnrCode, durationMs };

  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

router.post('/generate', authMiddleware, async (req, res) => {
  const body = req.body;

  const tripType = body.trip_type === 'one_way' ? 'OW' : 'RT';
  const origin = body.origin || 'BCN';
  const destination = body.destination || 'BOS';
  const adt = body.adt || 1;
  const chd = body.chd || 0;
  const inf = body.inf || 0;
  const fareFamilyMap = { light: 'EconomyLight', comfort: 'EconomyComfort', extra: 'EconomyExtra' };
  const fareFamily = fareFamilyMap[body.fare_family] || 'EconomyComfort';
  const flightOption = body.flight_option || 'cheapest';
  const seatStrategy = body.seat_strategy || 'skip';
  const ancillaryStrategy = body.ancillary_strategy || 'none';
  const paymentMethod = body.payment_method || 'card';

  const { data: { user } } = await supabase.auth.getUser(
    req.headers.authorization.split(' ')[1]
  );

  let availabilityPayload;
  try {
    availabilityPayload = await getRouteAvailabilityWithCache({ origin, destination });
  } catch (error) {
    return res.status(502).json({
      error: error.message || 'No se pudo consultar disponibilidad de fechas.',
    });
  }

  const availableDates = availabilityPayload.dates || [];
  if (availableDates.length === 0) {
    return res.status(400).json({
      error: `No hay fechas disponibles para la ruta ${origin}-${destination}.`,
    });
  }

  const usedDateCombinations = new Set();
  let selectedDates;
  try {
    selectedDates = pickTripDatesFromAvailability(availableDates, tripType, usedDateCombinations);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const { data: pnrRecord, error: insertError } = await supabase
    .from('generated_pnrs')
    .insert([{
      pnr_code: null,
      status: 'generating',
      trip_type: tripType === 'OW' ? 'one_way' : 'round_trip',
      route_type: body.route_type || 'direct',
      origin,
      destination,
      outbound_date: selectedDates.outboundDate,
      inbound_date: selectedDates.inboundDate,
      adt, chd, inf,
      cabin: body.cabin || 'economy',
      fare_family: fareFamily,
      flight_option: flightOption,
      seat_strategy: seatStrategy,
      ancillary_strategy: ancillaryStrategy,
      payment_method: paymentMethod,
      pax_profile: body.pax_profile || `PAX-${adt}A${chd ? '+' + chd + 'N' : ''}${inf ? '+' + inf + 'B' : ''}`,
      data_profile: body.data_profile || 'valid_ascii',
      created_by: user.id,
    }])
    .select()
    .single();

  if (insertError) {
    return res.status(500).json({ error: 'Error al crear registro: ' + insertError.message });
  }

  let lastError = null;

  for (let attempt = 1; attempt <= MAX_DATE_RETRIES + 1; attempt++) {
    try {
      if (attempt > 1) {
        selectedDates = pickTripDatesFromAvailability(availableDates, tripType, usedDateCombinations);
        await supabase
          .from('generated_pnrs')
          .update({
            outbound_date: selectedDates.outboundDate,
            inbound_date: selectedDates.inboundDate,
            updated_at: new Date().toISOString(),
          })
          .eq('id', pnrRecord.id);
      }

      const result = await runBookingFlow({
        tripType,
        origin,
        destination,
        outboundDate: selectedDates.outboundDate,
        inboundDate: selectedDates.inboundDate,
        adt,
        chd,
        inf,
        contactName: body.contactName,
        contactSurname: body.contactSurname,
        contactEmail: body.contactEmail,
        contactPhone: body.contactPhone,
      }, body.fare_family);

      const updateData = {
        status: result.pnrCode ? 'completed' : 'failed',
        updated_at: new Date().toISOString(),
        booking_id: result.bookingId,
        duration_ms: result.durationMs || null,
      };
      if (result.pnrCode) updateData.pnr_code = result.pnrCode;

      let { data: updated, error: updateError } = await supabase
        .from('generated_pnrs')
        .update(updateData)
        .eq('id', pnrRecord.id)
        .select()
        .single();

      // Backward compatibility: some DBs may not have duration_ms yet.
      if (updateError && /duration_ms/i.test(updateError.message || '')) {
        const { duration_ms, ...withoutDuration } = updateData;
        ({ data: updated, error: updateError } = await supabase
          .from('generated_pnrs')
          .update(withoutDuration)
          .eq('id', pnrRecord.id)
          .select()
          .single());
      }

      if (updateError) {
        throw new Error(`Error updating generated_pnrs: ${updateError.message}`);
      }

      return res.json(updated);
    } catch (error) {
      lastError = error;
      console.error(`PNR generation failed on attempt ${attempt}/${MAX_DATE_RETRIES + 1}:`, error.message);

      if (attempt <= MAX_DATE_RETRIES) {
        continue;
      }
    }
  }

  await supabase
    .from('generated_pnrs')
    .update({ status: 'failed', updated_at: new Date().toISOString() })
    .eq('id', pnrRecord.id);

  res.status(500).json({
    error: lastError?.message || 'No se pudo generar PNR con fechas disponibles.',
  });
});

router.get('/', authMiddleware, async (req, res) => {
  try {
    const { data: pnrs, error } = await supabase
      .from('generated_pnrs')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    res.json(pnrs);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/:id/used', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { used_in_test } = req.body;

    const { error } = await supabase
      .from('generated_pnrs')
      .update({ used_in_test, updated_at: new Date().toISOString() })
      .eq('id', id);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true, used_in_test });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { error } = await supabase
      .from('generated_pnrs')
      .delete()
      .eq('id', id);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
