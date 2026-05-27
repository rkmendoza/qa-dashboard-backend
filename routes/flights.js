const express = require('express');
const axios = require('axios');

const router = express.Router();

const AIRPRICING_BASE_URL = process.env.AIRPRICING_BASE_URL || 'https://apis-dev.airpricing.net';
const AIRPRICING_SUBSCRIPTION_KEY = process.env.AIRPRICING_SUBSCRIPTION_KEY || '';
const DEFAULT_CACHE_TTL_MS = Number(process.env.FLIGHT_AVAILABILITY_CACHE_TTL_MS || 10 * 60 * 1000);

const availabilityCache = new Map();

function normalizeIata(value) {
  return String(value || '').trim().toUpperCase();
}

function buildCalendarIndex(dateYears) {
  const months = [];
  const dates = [];

  for (const year of Object.keys(dateYears || {})) {
    const yearNode = dateYears[year] || {};

    for (const month of Object.keys(yearNode)) {
      const monthDays = Array.isArray(yearNode[month]) ? yearNode[month] : [];
      const normalizedDays = monthDays
        .map((day) => Number(day))
        .filter((day) => Number.isInteger(day) && day >= 1 && day <= 31)
        .sort((a, b) => a - b);

      const monthPadded = String(month).padStart(2, '0');
      const monthDates = normalizedDays.map((day) => `${year}-${monthPadded}-${String(day).padStart(2, '0')}`);

      months.push({
        year: Number(year),
        month: Number(month),
        days: normalizedDays,
        dates: monthDates,
      });

      dates.push(...monthDates);
    }
  }

  months.sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    return a.month - b.month;
  });

  dates.sort();

  return { months, dates };
}

async function fetchRouteAvailability(origin, destination) {
  const url = `${AIRPRICING_BASE_URL}/schedule/operability/${origin}-${destination}/calendar`;

  const response = await axios.get(url, {
    headers: {
      'Ocp-Apim-Subscription-Key': AIRPRICING_SUBSCRIPTION_KEY,
      Accept: 'application/json',
    },
    timeout: 30000,
  });

  const dateYears = response.data?.dateYears || {};
  const { months, dates } = buildCalendarIndex(dateYears);

  return {
    route: { origin, destination },
    totalDates: dates.length,
    firstAvailableDate: dates[0] || null,
    lastAvailableDate: dates[dates.length - 1] || null,
    dates,
    months,
    provider: 'airpricing',
    fetchedAt: new Date().toISOString(),
  };
}

function getCacheKey(origin, destination) {
  return `${origin}-${destination}`;
}

function validateRoute(origin, destination) {
  if (!origin || !destination) {
    throw new Error('origin y destination son obligatorios.');
  }

  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination)) {
    throw new Error('origin y destination deben ser codigos IATA de 3 letras.');
  }
}

async function getRouteAvailabilityWithCache({ origin, destination, forceRefresh = false }) {
  if (!AIRPRICING_SUBSCRIPTION_KEY) {
    throw new Error('Falta configurar AIRPRICING_SUBSCRIPTION_KEY en backend.');
  }

  const normalizedOrigin = normalizeIata(origin);
  const normalizedDestination = normalizeIata(destination);

  validateRoute(normalizedOrigin, normalizedDestination);

  const cacheKey = getCacheKey(normalizedOrigin, normalizedDestination);
  const now = Date.now();
  const cached = availabilityCache.get(cacheKey);

  if (!forceRefresh && cached && now - cached.savedAt < DEFAULT_CACHE_TTL_MS) {
    return {
      ...cached.payload,
      cache: {
        hit: true,
        ageMs: now - cached.savedAt,
        ttlMs: DEFAULT_CACHE_TTL_MS,
      },
    };
  }

  const payload = await fetchRouteAvailability(normalizedOrigin, normalizedDestination);
  availabilityCache.set(cacheKey, { savedAt: now, payload });

  return {
    ...payload,
    cache: {
      hit: false,
      ageMs: 0,
      ttlMs: DEFAULT_CACHE_TTL_MS,
    },
  };
}

async function availabilityHandler(req, res) {
  try {
    const source = req.method === 'GET' ? req.query : req.body;
    const origin = source.origin;
    const destination = source.destination;
    const forceRefresh = String(source.forceRefresh || '').toLowerCase() === 'true';

    const payload = await getRouteAvailabilityWithCache({ origin, destination, forceRefresh });
    return res.json(payload);
  } catch (err) {
    const isValidationError = /obligatorios|IATA/i.test(err.message || '');
    const isConfigError = /AIRPRICING_SUBSCRIPTION_KEY/i.test(err.message || '');

    return res.status(isValidationError ? 400 : isConfigError ? 500 : 502).json({
      error: isValidationError ? err.message : 'No se pudo obtener disponibilidad de fechas.',
      details: err.response?.data || err.message,
    });
  }
}

router.get('/availability', availabilityHandler);
router.post('/availability', availabilityHandler);

module.exports = router;
module.exports.getRouteAvailabilityWithCache = getRouteAvailabilityWithCache;