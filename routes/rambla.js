const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const { getAuthenticatedContext, RAMBLA_BASE_URL } = require('../rambla/ramblaSession');
const { executeNameChange } = require('../rambla/core/nameChange');

const TEST_CATALOG = [
  {
    key: 'cambio_nombre',
    name: 'Cambio de nombre',
    description: 'Modifica el nombre del primer pasajero agregando sufijo nameQA + random',
    type: 'single',
  },
];

let running = false;

router.post('/run', authMiddleware, async (req, res) => {
  const { pnrs, pnr, testKey, visibleBrowser } = req.body;

  const pnrList = pnrs || (pnr ? [pnr] : []);
  if (!pnrList.length) {
    return res.status(400).json({ error: 'Debes proporcionar al menos un PNR' });
  }

  if (testKey && testKey !== 'cambio_nombre') {
    return res.status(400).json({ error: `Test "${testKey}" no soportado. Tests disponibles: ${TEST_CATALOG.map(t => t.key).join(', ')}` });
  }

  if (running) {
    return res.status(409).json({ error: 'Ya hay una ejecución de Rambla en curso. Espera a que termine.' });
  }

  running = true;
  let browser, context, page;

  try {
    const session = await getAuthenticatedContext({ headless: !visibleBrowser });
    browser = session.browser;
    context = session.context;
    page = session.page;

    const results = [];
    for (const pnrCode of pnrList) {
      console.log(`[RAMBLA] Ejecutando cambio_nombre en PNR ${pnrCode}...`);
      const result = await executeNameChange(page, pnrCode);
      results.push(result);
    }

    const allPassed = results.every(r => r.status === 'passed');

    res.json({
      status: allPassed ? 'passed' : 'completed_with_errors',
      testKey: 'cambio_nombre',
      results,
      total: results.length,
      passed: results.filter(r => r.status === 'passed').length,
      failed: results.filter(r => r.status === 'failed').length,
    });
  } catch (err) {
    console.error('[RAMBLA] Error en ejecución:', err.message);
    res.status(500).json({ error: err.message });
  } finally {
    if (browser) {
      try { await browser.close(); } catch {}
    }
    running = false;
  }
});

router.get('/tests', (_req, res) => {
  res.json({ tests: TEST_CATALOG });
});

router.get('/status', (_req, res) => {
  res.json({ running });
});

module.exports = router;
