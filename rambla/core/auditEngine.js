const { XMLParser } = require('fast-xml-parser');
const { diff } = require('deep-diff');

const SUBSCRIPTION_KEY = process.env.OCP_APIM_SUBSCRIPTION_KEY;
const SOAP_ACTION = process.env.RAMBLA_SOAP_ACTION || 'http://TKT.svc/ITKT/NDCGetReservationV3';
const API_BASE_URL = process.env.RAMBLA_API_BASE_URL;

const parser = new XMLParser({ ignoreAttributes: false });

function soapEnvelope(pnr) {
  const isSbx = API_BASE_URL && API_BASE_URL.includes('sbx');
  const faceId = isSbx
    ? '{B20F2DEE-A6F3-4E69-8639-56C4B5AC4D95}{A7587A92-E040-446A-AAB6-70C2B500A206}'
    : '{0AC4A335-7683-44C5-A2E3-B36FF988FE7B}{E4CDD95F-7798-4A97-AE03-EA1F2788B4F4}';
  return `<?xml version="1.0" encoding="utf-8"?><Envelope xmlns="http://schemas.xmlsoap.org/soap/envelope/"><Body><NDCGetReservationV3 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns="http://TKT.svc"><request><identity xmlns="http://web2200/webservices/"><faceId>${faceId}</faceId><language>ES</language><agent>0</agent><pv_type>0</pv_type></identity><locator xmlns="http://web2200/webservices/">${pnr}</locator><ticket_info xmlns="http://web2200/webservices/">true</ticket_info></request></NDCGetReservationV3></Body></Envelope>`;
}

async function captureAPIState(pnr, retries = 3) {
  console.log(`--- [AUDIT-ENGINE] Capturing API State (PNR: ${pnr}) ---`);
  let lastError;
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(API_BASE_URL, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': SUBSCRIPTION_KEY,
          'Content-Type': 'text/xml',
          'SOAPAction': SOAP_ACTION,
        },
        body: soapEnvelope(pnr),
        signal: AbortSignal.timeout(90000),
      });
      const text = await response.text();
      return parser.parse(text);
    } catch (e) {
      lastError = e;
      console.warn(`--- [AUDIT-ENGINE] API call failed (attempt ${i + 1}/${retries}): ${e.message} ---`);
      if (i < retries - 1) await new Promise(r => setTimeout(r, 5000));
    }
  }
  throw lastError;
}

async function captureUIState(page) {
  console.log('--- [AUDIT-ENGINE] Capturing UI State ---');

  const isDev = await page.evaluate(() => localStorage.getItem('developer') === 'true');
  if (!isDev) {
    await page.evaluate(() => localStorage.setItem('developer', 'true'));
    await page.reload();
    await page.waitForTimeout(2000);
  }

  await page.getByRole('tab', { name: 'Resume' }).click().catch(() => {});
  await page.waitForTimeout(1000);

  let passengerCard;
  try {
    passengerCard = page
      .locator('div')
      .filter({ has: page.getByText(/Cabin|FareGroup/i) })
      .first();
    await passengerCard.waitFor({ state: 'visible', timeout: 20000 });
  } catch {
    console.warn('[AUDIT-ENGINE] Passenger card not found');
    return { partial: true, error: 'Passenger card not visible' };
  }

  const cabCount = await passengerCard.locator('span:has-text("Cabin")').count();
  const uiSegments = [];
  for (let i = 0; i < cabCount; i++) {
    const cabin = await passengerCard.locator('span:has-text("Cabin") + span').nth(i).innerText().catch(() => 'UNKNOWN');
    const fare = await passengerCard.locator('span:has-text("Fare") + span').nth(i).innerText().catch(() => 'UNKNOWN');
    uiSegments.push({ cabin: cabin.toUpperCase(), fare: fare.toUpperCase() });
  }

  await page.getByRole('tab', { name: 'Passengers' }).click().catch(() => {});
  await page.waitForTimeout(1000);
  const uiPassengers = await page.evaluate(() => {
    const markers = Array.from(document.querySelectorAll('span')).filter(s => s.textContent?.trim() === 'Passenger type');
    const results = [];
    markers.forEach(marker => {
      let container = marker.parentElement;
      while (container && !container.className.includes('justify-between')) {
        container = container.parentElement;
        if (!container || container.tagName === 'BODY') {
          container = null;
          break;
        }
      }
      if (container) {
        const nameEl = container.querySelector('.text-xl.font-semibold');
        if (nameEl && nameEl.textContent) {
          const fullName = nameEl.textContent.trim();
          const textContent = container.innerText || '';
          let type = 'ADT';
          if (/Child|Niño|Kid|Teen/i.test(textContent)) type = 'CHD';
          else if (/Infant|Bebé/i.test(textContent)) type = 'INF';
          results.push({ name: fullName, type });
        }
      }
    });
    return results;
  });

  await page.getByRole('tab', { name: 'Baggage' }).click().catch(() => {});
  await page.waitForTimeout(1000);
  const selectedBaggage = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('div.flex.w-full.items-center.justify-between'));
    for (const row of rows) {
      const containers = Array.from(row.querySelectorAll('div, span'));
      const qtyElement = containers.find(c => {
        const text = c.innerText?.trim() || '';
        return /^\d+$/.test(text) && parseInt(text) > 0;
      });
      if (qtyElement) {
        const qty = qtyElement.innerText.trim();
        const name = (row.querySelector('span.font-semibold'))?.innerText || 'Baggage';
        return { name: name.trim(), qty };
      }
    }
    return { name: 'None', qty: '0' };
  });

  await page.getByRole('tab', { name: 'Meals' }).click().catch(() => {});
  await page.waitForTimeout(1000);
  const selectedMeal = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('div.flex.w-full.items-center.justify-between'));
    for (const row of rows) {
      const containers = Array.from(row.querySelectorAll('div, span'));
      const qtyElement = containers.find(c => {
        const text = c.innerText?.trim() || '';
        return /^\d+$/.test(text) && parseInt(text) > 0;
      });
      const hasIcon = !!row.querySelector('svg[class*="fill-lv-primary1"]') ||
        !!row.querySelector('svg circle[fill*="current"]');
      if (qtyElement || hasIcon) {
        const name = (row.querySelector('span.font-semibold'))?.innerText || 'Meal';
        const qtyText = qtyElement ? qtyElement.innerText.trim() : '0';
        return { name: name.trim(), qty: (hasIcon && qtyText === '0') ? 'Included' : qtyText };
      }
    }
    return { name: 'None', qty: '0' };
  });

  await page.getByRole('tab', { name: 'History' }).click().catch(() => {});
  await page.waitForTimeout(500);
  await page.getByRole('tab', { name: 'Changelog' }).click().catch(() => {});
  await page.waitForTimeout(1000);
  const changelogUI = await page.evaluate(() => {
    const list = document.querySelector('div.grid.grid-cols-4')?.parentElement;
    const entries = list ? list.querySelectorAll('div.grid.grid-cols-4').length : 0;
    return entries > 0 ? `${entries} entries` : 'No entries';
  });

  await page.getByRole('tab', { name: 'Resume' }).click().catch(() => {});
  await page.waitForTimeout(500);

  return {
    segments: uiSegments,
    baggage: selectedBaggage,
    meals: selectedMeal,
    changelogUI,
    passengers: uiPassengers,
  };
}

function extractFlightData(apiResult) {
  try {
    const body = apiResult['Envelope']?.['Body'] || apiResult['s:Envelope']?.['s:Body'];
    const result = (body?.['NDCGetReservationV3Response'] || body?.['NDCGetReservationV3Result'])?.['NDCGetReservationV3Result'];
    const pnrData = result?.pnr;
    let tktsExt = pnrData?.TKTsExtended || pnrData?.tktsExtended;
    if (Array.isArray(tktsExt)) tktsExt = tktsExt[0];
    let tkt = tktsExt?.tkts_ext || tktsExt?.tkt_ext || tktsExt;
    if (Array.isArray(tkt)) tkt = tkt[0];
    let listBase = tkt?.vuelos?.vuelo || tkt?.vuelo || tkt?.flights?.flight || [];
    const baseFlights = Array.isArray(listBase) ? listBase : [listBase];
    const tUnits = pnrData?.TravelUnits?.TravelUnit || pnrData?.travelunits?.travelunit;
    const units = tUnits ? (Array.isArray(tUnits) ? tUnits : [tUnits]) : [];
    return units.map((u, idx) => {
      const fMain = u.Flights?.Flight || u.vuelo;
      const main = Array.isArray(fMain) ? fMain[0] : fMain;
      const base = baseFlights[idx] || {};
      return {
        linea: main?.linea || base?.linea || '-',
        num_vuelo: main?.num_vuelo || base?.num_vuelo,
        origen: main?.origen || u?.travelUnitOrigin,
        destino: main?.destino || u?.travelUnitDestination,
        fecha_salida: main?.fecha_salida || base?.fecha_salida,
        clase: main?.clase || base?.clase,
        status: base?.status || main?.estado,
        kgs: base?.kgs || main?.kgs || '-',
      };
    });
  } catch (e) { return []; }
}

function extractSSRs(apiResult) {
  try {
    const body = apiResult['Envelope']?.['Body'] || apiResult['s:Envelope']?.['s:Body'];
    const result = (body?.['NDCGetReservationV3Response'] || body?.['NDCGetReservationV3Result'])?.['NDCGetReservationV3Result'];
    const ssrNode = result?.pnr?.ssrs?.ssr;
    if (!ssrNode) return [];
    const list = Array.isArray(ssrNode) ? ssrNode : [ssrNode];
    const typeCounters = {};
    return list.map(s => {
      const tipo = s.tipo;
      if (!typeCounters[tipo]) typeCounters[tipo] = 0;
      return { tipo, texto: s.texto, estado: s.estado, idx: typeCounters[tipo]++ };
    });
  } catch (e) { return []; }
}

function extractAPISegments(apiResult) {
  try {
    const body = apiResult['Envelope']?.['Body'] || apiResult['s:Envelope']?.['s:Body'];
    const result = (body?.['NDCGetReservationV3Response'] || body?.['NDCGetReservationV3Result'])?.['NDCGetReservationV3Result'];
    const pnrData = result?.pnr;
    let tktsExt = pnrData?.TKTsExtended || pnrData?.tktsExtended;
    if (Array.isArray(tktsExt)) tktsExt = tktsExt[0];
    let tkt = tktsExt?.tkts_ext || tktsExt?.tkt_ext || tktsExt;
    if (Array.isArray(tkt)) tkt = tkt[0];
    let vListBase = tkt?.vuelos?.vuelo || tkt?.vuelo || tkt?.flights?.flight || [];
    const baseFlights = Array.isArray(vListBase) ? vListBase : [vListBase];
    const tUnits = pnrData?.TravelUnits?.TravelUnit || pnrData?.travelunits?.travelunit;
    const units = tUnits ? (Array.isArray(tUnits) ? tUnits : [tUnits]) : [];
    return baseFlights.map((base, idx) => {
      const u = units[idx] || {};
      const fMainNode = u.Flights?.Flight || u.vuelo || u.flights?.flight;
      const main = Array.isArray(fMainNode) ? fMainNode[0] : fMainNode;
      const fb = base.fare_basis || main?.fare_basis;
      const bc = main?.cabin || main?.clase || base.clase;
      return getFareTranslation(fb, bc);
    });
  } catch (e) { return []; }
}

function getFareTranslation(fareBasis, bookingClass) {
  if (!fareBasis) return { family: 'UNKNOWN', cabin: 'UNKNOWN' };
  const termination = fareBasis.slice(-2).toUpperCase();
  const FareFamilyByTermination = {
    JK: 'LIGHT', LK: 'LIGHT', JN: 'COMFORT', LN: 'COMFORT',
    JU: 'EXTRA', LU: 'EXTRA', JX: 'PREMIUM-LIGHT', LX: 'PREMIUM-LIGHT',
    JA: 'PREMIUM-COMFORT', LA: 'PREMIUM-COMFORT', JM: 'PREMIUM-EXTRA', LM: 'PREMIUM-EXTRA',
  };
  const family = FareFamilyByTermination[termination] || 'UNKNOWN';
  const firstChar = bookingClass ? bookingClass.charAt(0).toUpperCase() : '';
  const CabinByBookingClass = {
    J: 'BUSINESS', C: 'BUSINESS', D: 'BUSINESS', I: 'BUSINESS', Z: 'BUSINESS',
    W: 'PREMIUM', P: 'PREMIUM', A: 'PREMIUM',
    Y: 'ECONOMY', B: 'ECONOMY', M: 'ECONOMY', H: 'ECONOMY', K: 'ECONOMY',
    Q: 'ECONOMY', L: 'ECONOMY', V: 'ECONOMY', S: 'ECONOMY', N: 'ECONOMY',
    T: 'ECONOMY', R: 'ECONOMY', E: 'ECONOMY', O: 'ECONOMY', X: 'ECONOMY',
    G: 'ECONOMY', U: 'ECONOMY', F: 'ECONOMY',
  };
  const cabin = CabinByBookingClass[firstChar] || 'UNKNOWN';
  return { family, cabin };
}

function getPassengerList(apiResult) {
  try {
    const body = apiResult['Envelope']?.Body || apiResult['s:Envelope']?.['s:Body'];
    const result = (body?.NDCGetReservationV3Response || body?.NDCGetReservationV3Result || body?.NDCGetReservationV3Response)?.NDCGetReservationV3Result;
    const pnrData = result?.pnr;
    let pax = pnrData?.passengers?.passenger;
    if (pax) return (Array.isArray(pax) ? pax : [pax]).map(p => ({ nombres: p.nombres, apellidos: p.apellidos }));
    let paxDR = pnrData?.pasajeros?.pasajeroDR;
    if (paxDR) {
      const list = Array.isArray(paxDR) ? paxDR : [paxDR];
      return list.map(p => { const parts = (p.apdos_nombre || '').split('/'); return { apellidos: parts[0] || '', nombres: parts[1] || '' }; });
    }
    return [];
  } catch (e) { return []; }
}

function generateReport(tc, pre, post, auditResult, options = {}) {
  const fPre = extractFlightData(pre.api);
  const fPost = extractFlightData(post.api);
  const globalPass = auditResult.pass;
  const selectedSegments = (options.selectedSegments || []).map(s => s.toLowerCase());
  const validateDateChange = options.validateDateChange !== false;

  const apiChanged = JSON.stringify(fPre) !== JSON.stringify(fPost) ||
    JSON.stringify(extractSSRs(pre.api)) !== JSON.stringify(extractSSRs(post.api));

  let report = `# Auditoría Técnica: PNR **${tc.pnr}**\n\n`;

  report += `### Resumen de Ejecución\n`;
  report += `> **Estado Global:** ${globalPass ? '✅ EXITOSO' : '❌ FALLIDO'}\n`;
  report += `> **Estado Sincro API:** ${apiChanged ? '🔶 Cambios Detectados' : '🟢 Sin Cambios'}\n`;
  if (selectedSegments.length > 0) {
    report += `> **Segmentos Seleccionados:** ${selectedSegments.join(', ')}\n`;
  }
  report += `> **Changelog UI:** ${post.ui.changelogUI === 'No entries' ? '✅ Sin Errores' : '✅ Cambios Registrados'} (${post.ui.changelogUI})\n`;

  const uiPaxPre = pre.ui.passengers || [];
  const uiPaxPost = post.ui.passengers || [];

  report += `\n### Auditoría de Datos del Pasajero\n`;
  report += `| # | Tipo | Pasajero (Pre) | Pasajero (Post) | Estado |\n`;
  report += `| :-: | :-: | :--- | :--- | :--- |\n`;

  if (uiPaxPre.length > 0 && uiPaxPost.length > 0) {
    for (let i = 0; i < Math.max(uiPaxPre.length, uiPaxPost.length); i++) {
      const u1 = uiPaxPre[i] || { name: '-', type: '-' };
      const u2 = uiPaxPost[i] || { name: '-', type: '-' };
      const p1 = u1.name;
      const p2 = u2.name;
      const type = u1.type;
      const changed = p1 !== p2;
      let status = changed ? '✅ CAMBIO DETECTADO' : '✅ INTACTO';
      report += `| ${i + 1} | ${type} | \`${p1}\` | \`${p2}\` | ${status} |\n`;
    }
  } else {
    report += `| 1 | ? | N/A | N/A | ⚠️ Sin datos UI |\n`;
  }

  report += `\n---\n\n`;

  report += `### Comparativa de Vuelo\n`;
  report += `| Segmento | Propiedad | Pre | Post | Cambio |\n`;
  report += `| :--- | :--- | :--- | :--- | :--: |\n`;

  fPost.forEach((sPost, i) => {
    const sPre = fPre[i] || {};
    const segLabel = `S-${i + 1}`;
    const flightProps = ['linea', 'num_vuelo', 'origen', 'destino', 'fecha_salida', 'clase', 'status', 'kgs'];
    flightProps.forEach(p => {
      const val1 = sPre[p] || '-';
      const val2 = sPost[p] || '-';
      const changed = val1 !== val2;
      report += `| ${segLabel} | **${p}** | \`${val1}\` | \`${val2}\` | ${changed ? '🔶' : '✅'} |\n`;
    });
  });

  report += `\n---\n*Generado por Rambla Automation Engine*`;
  return report;
}

module.exports = {
  captureAPIState,
  captureUIState,
  getPassengerList,
  generateReport,
  extractFlightData,
  extractSSRs,
};
