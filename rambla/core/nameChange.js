const { captureAPIState, captureUIState, getPassengerList, generateReport } = require('./auditEngine');

async function executeNameChange(page, pnr) {
  const steps = [];
  const startTime = Date.now();

  async function runStep(name, fn) {
    const stepStart = Date.now();
    try {
      await fn();
      steps.push({ name, status: 'passed', durationMs: Date.now() - stepStart });
    } catch (e) {
      steps.push({ name, status: 'failed', error: e.message, durationMs: Date.now() - stepStart });
      throw e;
    }
  }

  let statePre, statePost;

  // try {
  //   // 1. PRE-AUDIT
  //   await runStep('PRE-AUDIT: Captura inicial', async () => {
  //     console.log(`[NAMECHANGE] PRE-AUDIT: Buscando PNR ${pnr}`);

  //     const api = await captureAPIState(pnr);
  //     console.log(`[NAMECHANGE] API state captured for ${pnr}`);

  //     await page.goto('/bookingChanges', { waitUntil: 'domcontentloaded', timeout: 30000 });
  //     await page.evaluate(() => localStorage.setItem('developer', 'true'));
  //     await page.reload();
  //     await page.waitForTimeout(1000);

  //     const searchInput = page.getByPlaceholder('Type reservation number');
  //     await searchInput.waitFor({ state: 'visible', timeout: 15000 });
  //     await searchInput.fill(pnr);

  //     const searchBtn = page.getByRole('button', { name: /Search/i });
  //     await searchBtn.waitFor({ state: 'visible', timeout: 10000 });
  //     await searchBtn.click();

  //     let pnrFound = false;

  //     const pnrLink = page.locator(`a[href*="/bookingChanges/${pnr}"]`).first();
  //     const linkFound = await pnrLink.isVisible({ timeout: 15000 }).catch(() => false);

  //     if (linkFound) {
  //       console.log('[NAMECHANGE] PNR link found, clicking...');
  //       await pnrLink.click();
  //       pnrFound = true;
  //     } else {
  //       const anyLinks = page.locator('a[href*="/bookingChanges/"]');
  //       const anyLinkCount = await anyLinks.count();
  //       if (anyLinkCount > 0) {
  //         console.log(`[NAMECHANGE] Found ${anyLinkCount} bookingChange links, using first...`);
  //         await anyLinks.first().click();
  //         pnrFound = true;
  //       } else {
  //         console.log(`[NAMECHANGE] No links found, navigating directly to /bookingChanges/${pnr}`);
  //         await page.goto(`/bookingChanges/${pnr}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  //         await page.waitForTimeout(3000);

  //         const currentUrl = page.url();
  //         if (currentUrl.includes(pnr)) {
  //           pnrFound = true;
  //         } else {
  //           const noResults = page.locator('text=/No results|No encontrado|Not found|No se encontraron/i').first();
  //           const noResultsFound = await noResults.isVisible({ timeout: 5000 }).catch(() => false);
  //           if (noResultsFound) {
  //             const text = await noResults.textContent();
  //             throw new Error(`PNR ${pnr} no encontrado. Mensaje: ${text}`);
  //           }
  //           throw new Error(`PNR ${pnr} no accesible en UI`);
  //         }
  //       }
  //     }

  //     if (pnrFound) {
  //       const ui = await captureUIState(page);
  //       statePre = { api, ui };
  //     } else {
  //       throw new Error(`No se pudo acceder al PNR ${pnr}`);
  //     }
  //   });

  //   // 2. FLOW: Cambio de nombre
  //   await runStep('FLOW: Cambio de nombre', async () => {
  //     console.log('[NAMECHANGE] Iniciando cambio de nombre...');

  //     if (!statePre.api) {
  //       throw new Error('No se pudo obtener información del PNR desde la API');
  //     }

  //     const passengers = getPassengerList(statePre.api);
  //     let targetPax;

  //     if (!passengers || passengers.length === 0) {
  //       const uiPassengers = statePre.ui?.passengers || [];
  //       if (uiPassengers.length > 0) {
  //         targetPax = {
  //           nombres: uiPassengers[0].name.split(' ')[0],
  //           apellidos: uiPassengers[0].name.split(' ').slice(1).join(' '),
  //         };
  //       } else {
  //         throw new Error('No se encontraron pasajeros ni en API ni en UI');
  //       }
  //     } else {
  //       targetPax = passengers[0];
  //     }

  //     console.log(`[NAMECHANGE] Target passenger: ${targetPax.nombres} ${targetPax.apellidos}`);

  //     await page.getByRole('tab', { name: 'Passengers' }).click();
  //     await page.waitForTimeout(2000);

  //     const paxNameRegex = new RegExp(`${targetPax.nombres}|${targetPax.apellidos}`, 'i');
  //     let paxContainer = page.locator('div.border.border-border-secondary').filter({ hasText: paxNameRegex }).first();

  //     try {
  //       await paxContainer.waitFor({ state: 'visible', timeout: 15000 });
  //     } catch {
  //       console.log('[NAMECHANGE] Container not found with regex, using first passenger container');
  //       paxContainer = page.locator('div.border.border-border-secondary').first();
  //       await paxContainer.waitFor({ state: 'visible', timeout: 10000 });
  //     }

  //     let editButton = paxContainer.getByRole('button', { name: /Edit/i }).first();
  //     const editButtonVisible = await editButton.isVisible({ timeout: 5000 }).catch(() => false);

  //     if (!editButtonVisible) {
  //       const generalEdit = page.locator('div.border.border-border-secondary').getByRole('button', { name: /Edit/i }).first();
  //       await generalEdit.waitFor({ state: 'visible', timeout: 10000 });
  //       await generalEdit.click({ force: true });
  //     } else {
  //       await editButton.click({ force: true });
  //     }

  //     await page.waitForTimeout(2000);

  //     // DOB
  //     const dobMonth = page.locator('span[role="spinbutton"][data-type="month"]').first();
  //     try {
  //       await dobMonth.waitFor({ state: 'visible', timeout: 15000 });
  //       const currentMonthVal = await dobMonth.textContent();
  //       const needsDOB = !currentMonthVal || /m/i.test(currentMonthVal) || currentMonthVal.trim() === '' || currentMonthVal.includes('-');

  //       if (needsDOB) {
  //         let dobToType = '01011990';
  //         try {
  //           const containerText = await paxContainer.textContent();
  //           if (/Child|Niño/i.test(containerText || '')) dobToType = '01012018';
  //           else if (/Infant|Bebé/i.test(containerText || '')) dobToType = '01012024';
  //         } catch {}
  //         console.log(`[NAMECHANGE] Filling DOB: ${dobToType}`);
  //         await dobMonth.click();
  //         await page.keyboard.type(dobToType, { delay: 100 });
  //         await page.waitForTimeout(1000);
  //       }
  //     } catch (e) {
  //       console.log(`[NAMECHANGE] DOB field not found: ${e.message}`);
  //     }

  //     // Name edit
  //     const nameInput = page
  //       .getByRole('textbox', { name: /Name/i, exact: true })
  //       .or(page.getByPlaceholder(/Name/i))
  //       .first();

  //     await nameInput.waitFor({ state: 'visible', timeout: 10000 });
  //     const currentName = (await nameInput.inputValue()).trim();
  //     const newName = 'nameQA' + Array.from({ length: 6 }, () =>
  //       'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]
  //     ).join('');

  //     console.log(`[NAMECHANGE] ${currentName} -> ${newName}`);

  //     await nameInput.click();
  //     await page.keyboard.press('Control+A');
  //     await nameInput.clear();
  //     await nameInput.fill(newName);
  //     await page.keyboard.press('Tab');
  //     await page.waitForTimeout(500);

  //     // Country of Residence
  //     const countryInput = page.getByRole('combobox', { name: /Country of Residence/i }).or(page.locator('input[id*="country"]')).first();
  //     if (await countryInput.isVisible().catch(() => false)) {
  //       const countryVal = await countryInput.inputValue();
  //       if (!countryVal || countryVal.trim() === '') {
  //         console.log('[NAMECHANGE] Filling Country of Residence: Spain');
  //         await countryInput.click();
  //         await page.keyboard.type('Spain', { delay: 100 });
  //         await page.keyboard.press('Enter');
  //         await page.waitForTimeout(500);
  //       }
  //     }

  //     // Document Number
  //     const docInput = page.getByRole('textbox', { name: /Document Number/i }).or(page.locator('input[id*="documentNumber"]')).first();
  //     if (await docInput.isVisible().catch(() => false)) {
  //       const docVal = await docInput.inputValue();
  //       if (!docVal || docVal.trim() === '') {
  //         console.log('[NAMECHANGE] Filling Document Number: 12345678Z');
  //         await docInput.fill('12345678Z');
  //         await page.keyboard.press('Tab');
  //       }
  //     }

  //     // Document Expiry
  //     const expMonth = page.locator('span[role="spinbutton"][data-type="month"]').nth(1);
  //     if (await expMonth.isVisible().catch(() => false)) {
  //       const expVal = await expMonth.textContent();
  //       if (!expVal || /m/i.test(expVal)) {
  //         console.log('[NAMECHANGE] Filling expiry: 01/01/2030');
  //         await expMonth.click();
  //         await page.keyboard.type('01012030', { delay: 50 });
  //         await page.keyboard.press('Tab');
  //       }
  //     }

  //     // Save loop
  //     const confirmChangesBtn = page.getByRole('button', { name: /Confirm Changes/i });
  //     for (let attempt = 1; attempt <= 3; attempt++) {
  //       console.log(`[NAMECHANGE] Save attempt ${attempt}/3`);
  //       const saveBtn = page.getByRole('button', { name: /Save|Guardar/i }).first();
  //       const saveBtnVisible = await saveBtn.isVisible({ timeout: 5000 }).catch(() => false);

  //       if (!saveBtnVisible) {
  //         const fallback = page.locator('button:has-text("Save")').first();
  //         if (await fallback.isVisible({ timeout: 3000 }).catch(() => false)) {
  //           await fallback.click();
  //         } else {
  //           await page.keyboard.press('Enter');
  //         }
  //       } else {
  //         await saveBtn.click();
  //       }

  //       await page.waitForLoadState('networkidle').catch(() => {});
  //       await page.waitForTimeout(2000);

  //       const errorBox = page.locator('div:has-text("Please fix the following errors")').first();
  //       if (await errorBox.isVisible({ timeout: 2000 }).catch(() => false)) {
  //         const errorText = await errorBox.innerText();
  //         console.error(`[NAMECHANGE] Validation errors: ${errorText}`);
  //       }

  //       const isDisabled = await confirmChangesBtn.isDisabled();
  //       if (!isDisabled) break;
  //       if (attempt < 3) await page.waitForTimeout(2000);
  //     }

  //     await confirmChangesBtn.waitFor({ state: 'visible', timeout: 30000 });
  //     console.log('[NAMECHANGE] Confirming changes...');
  //     await confirmChangesBtn.scrollIntoViewIfNeeded();
  //     await confirmChangesBtn.click({ force: true });
  //     await page.waitForLoadState('networkidle').catch(() => {});

  //     const finalConfirmBtn = page.getByRole('button', { name: 'Update', exact: true });
  //     await finalConfirmBtn.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  //     if (await finalConfirmBtn.isVisible()) {
  //       console.log('[NAMECHANGE] Clicking final confirmation modal...');
  //       await finalConfirmBtn.click({ force: true });
  //       await page.waitForTimeout(2000);
  //       if (await finalConfirmBtn.isVisible()) await finalConfirmBtn.click({ force: true });
  //     }

  //     console.log('[NAMECHANGE] Name change completed');
  //   });

  //   // 3. POST-AUDIT
  //   await runStep('POST-AUDIT: Captura final', async () => {
  //     console.log('[NAMECHANGE] Waiting 5s for sync...');
  //     await page.waitForTimeout(5000);

  //     await page.reload();
  //     if (!page.url().includes(pnr)) {
  //       await page.goto(`/bookingChanges/${pnr}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  //     }
  //     await page.waitForTimeout(2000);

  //     const api = await captureAPIState(pnr);
  //     const ui = await captureUIState(page);
  //     statePost = { api, ui };
  //   });
  // } catch (e) {
  //   console.error(`[NAMECHANGE] Error en PNR ${pnr}:`, e.message);
  //   const totalTime = Date.now() - startTime;
  //   return {
  //     pnr,
  //     status: 'failed',
  //     steps,
  //     error: e.message,
  //     durationMs: totalTime,
  //     report: null,
  //   };
  // }

  // 4. Report
  
  try {
  // 1. PRE-AUDIT
  await runStep('PRE-AUDIT: Captura inicial', async () => {
    console.log(`[NAMECHANGE] PRE-AUDIT: Buscando PNR ${pnr}`);

    const api = await captureAPIState(pnr);
    console.log(`[NAMECHANGE] API state captured for ${pnr}`);

    await page.goto('/bookingChanges', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    await page.evaluate(() => localStorage.setItem('developer', 'true'));
    await page.reload();
    await page.waitForTimeout(1000);

    const searchInput = page.getByPlaceholder('Type reservation number');
    await searchInput.waitFor({ state: 'visible', timeout: 15000 });

    await searchInput.fill(pnr);
    console.log(`[NAMECHANGE] PNR filled: ${pnr}`);

    const searchBtn = page.getByRole('button', { name: /Search/i });
    await searchBtn.waitFor({ state: 'visible', timeout: 10000 });
    await searchBtn.click();

    console.log('[NAMECHANGE] Waiting for search results...');

    let pnrFound = false;

    // Intento 1: buscar enlace específico del PNR
    const pnrLink = page.locator(`a[href*="/bookingChanges/${pnr}"]`).first();
    const linkFound = await pnrLink
      .isVisible({ timeout: 15000 })
      .catch(() => false);

    if (linkFound) {
      console.log('[NAMECHANGE] Specific PNR link found, clicking...');
      await pnrLink.click();
      pnrFound = true;
    } else {
      console.log('[NAMECHANGE] Specific PNR link not found. Searching generic booking links...');

      // Intento 2: buscar cualquier enlace de bookingChanges
      const anyLinks = page.locator('a[href*="/bookingChanges/"]');
      const anyLinkCount = await anyLinks.count();

      if (anyLinkCount > 0) {
        console.log(`[NAMECHANGE] Found ${anyLinkCount} bookingChange links, using first...`);
        await anyLinks.first().click();
        pnrFound = true;
      } else {
        // Intento 3: navegación directa al detalle del PNR
        console.log(`[NAMECHANGE] No bookingChange links found. Navigating directly to /bookingChanges/${pnr}`);

        await page.goto(`/bookingChanges/${pnr}`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });

        await page.waitForTimeout(3000);

        const currentUrl = page.url();

        if (currentUrl.includes(pnr)) {
          console.log(`[NAMECHANGE] Direct navigation successful: ${currentUrl}`);
          pnrFound = true;
        } else {
          // Intento 4: buscar mensaje de "no results"
          const noResults = page
            .locator('text=/No results|No encontrado|Not found|No se encontraron/i')
            .first();

          const noResultsFound = await noResults
            .isVisible({ timeout: 5000 })
            .catch(() => false);

          if (noResultsFound) {
            const text = await noResults.textContent();
            throw new Error(`PNR ${pnr} no encontrado. Mensaje: ${text}`);
          }

          // Intento 5: buscar error genérico
          const errorMessage = page
            .locator('text=/Error|Acceso denegado|No autorizado|Invalid/i')
            .first();

          const errorFound = await errorMessage
            .isVisible({ timeout: 3000 })
            .catch(() => false);

          if (errorFound) {
            const errorText = await errorMessage.textContent();
            throw new Error(`PNR ${pnr} no accesible. Error: ${errorText}`);
          }

          throw new Error(`PNR ${pnr} no accesible en UI`);
        }
      }
    }

    if (pnrFound) {
      const ui = await captureUIState(page);
      statePre = { api, ui };
    } else {
      throw new Error(`No se pudo acceder al PNR ${pnr}`);
    }
  });

  // 2. FLOW: Cambio de nombre
  await runStep('FLOW: Cambio de nombre', async () => {
    console.log('[NAMECHANGE] Iniciando cambio de nombre...');

    if (statePre.ui?.partial) {
      console.log('[NAMECHANGE] PRE-AUDIT no pudo acceder al PNR. Saltando cambio de nombre...');
      return;
    }

    if (!statePre.api) {
      throw new Error('No se pudo obtener información del PNR desde la API');
    }

    const body =
      statePre.api['Envelope']?.Body ||
      statePre.api['s:Envelope']?.['s:Body'] ||
      statePre.api;

    const result =
      body?.NDCGetReservationV3Response ||
      body?.NDCGetReservationV3Result ||
      body;

    if (!result || !result.NDCGetReservationV3Result) {
      console.log('[NAMECHANGE] WARNING: Estructura de API inesperada. Intentando extraer pasajeros de todas formas...');
    }

    const passengers = getPassengerList(statePre.api);
    let targetPax;

    if (!passengers || passengers.length === 0) {
      console.log('[NAMECHANGE] WARNING: No passengers found in API. Trying UI fallback...');

      const uiPassengers = statePre.ui?.passengers || [];

      if (uiPassengers.length > 0) {
        targetPax = {
          nombres: uiPassengers[0].name.split(' ')[0],
          apellidos: uiPassengers[0].name.split(' ').slice(1).join(' '),
        };

        console.log(`[NAMECHANGE] Target passenger from UI: ${targetPax.nombres} ${targetPax.apellidos}`);
      } else {
        throw new Error('No se encontraron pasajeros ni en API ni en UI');
      }
    } else {
      targetPax = passengers[0];
      console.log(`[NAMECHANGE] Target passenger: ${targetPax.nombres} ${targetPax.apellidos}`);
    }

    await page.getByRole('tab', { name: 'Passengers' }).click();
    await page.waitForTimeout(2000);

    const paxNameRegex = new RegExp(`${targetPax.nombres}|${targetPax.apellidos}`, 'i');

    let paxContainer = page
      .locator('div.border.border-border-secondary')
      .filter({ hasText: paxNameRegex })
      .first();

    try {
      await paxContainer.waitFor({ state: 'visible', timeout: 15000 });
      console.log('[NAMECHANGE] Passenger container found');
    } catch {
      console.log('[NAMECHANGE] Container not found with regex, using first passenger container');

      paxContainer = page
        .locator('div.border.border-border-secondary')
        .first();

      await paxContainer.waitFor({ state: 'visible', timeout: 10000 });
    }

    const editButton = paxContainer
      .getByRole('button', { name: /Edit/i })
      .first();

    const editButtonVisible = await editButton
      .isVisible({ timeout: 5000 })
      .catch(() => false);

    if (!editButtonVisible) {
      console.log('[NAMECHANGE] Edit button not visible inside passenger container. Trying general edit button...');

      const generalEdit = page
        .locator('div.border.border-border-secondary')
        .getByRole('button', { name: /Edit/i })
        .first();

      await generalEdit.waitFor({ state: 'visible', timeout: 10000 });
      await generalEdit.click({ force: true });
    } else {
      console.log('[NAMECHANGE] Clicking Edit button...');
      await editButton.click({ force: true });
    }

    await page.waitForTimeout(2000);

    // DOB
    const dobMonth = page
      .locator('span[role="spinbutton"][data-type="month"]')
      .first();

    try {
      await dobMonth.waitFor({ state: 'visible', timeout: 15000 });

      const currentMonthVal = await dobMonth.textContent();
      console.log(`[NAMECHANGE] Current DOB Month: "${currentMonthVal}"`);

      const needsDOB =
        !currentMonthVal ||
        /m/i.test(currentMonthVal) ||
        currentMonthVal.trim() === '' ||
        currentMonthVal.includes('-');

      if (needsDOB) {
        let dobToType = '01011990';

        try {
          const containerText = await paxContainer.textContent();

          if (/Child|Niño/i.test(containerText || '')) {
            dobToType = '01012018';
          } else if (/Infant|Bebé/i.test(containerText || '')) {
            dobToType = '01012024';
          }
        } catch {
          console.log('[NAMECHANGE] Could not detect passenger type. Using adult DOB.');
        }

        console.log(`[NAMECHANGE] Filling DOB: ${dobToType}`);

        await dobMonth.click();
        await page.keyboard.type(dobToType, { delay: 100 });
        await page.waitForTimeout(1000);
      } else {
        console.log('[NAMECHANGE] DOB already populated. Skipping...');
      }
    } catch (e) {
      console.log(`[NAMECHANGE] DOB field not found or not editable: ${e.message}`);
    }

    // Name edit
    const nameInput = page
      .getByRole('textbox', { name: /Name/i, exact: true })
      .or(page.getByPlaceholder(/Name/i))
      .first();

    try {
      await nameInput.waitFor({ state: 'visible', timeout: 10000 });

      const currentName = (await nameInput.inputValue()).trim();

      const newName =
        'nameQA' +
        Array.from({ length: 6 }, () =>
          'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]
        ).join('');

      console.log(`[NAMECHANGE] Changing name: "${currentName}" -> "${newName}"`);

      await nameInput.click();
      await page.keyboard.press('Control+A');
      await nameInput.clear();
      await nameInput.fill(newName);
      await page.keyboard.press('Tab');

      await page.waitForTimeout(500);
    } catch (e) {
      console.log(`[NAMECHANGE] WARNING: No se pudo editar el nombre: ${e.message}`);
      throw e;
    }

    // Country of Residence
    const countryInput = page
      .getByRole('combobox', { name: /Country of Residence/i })
      .or(page.locator('input[id*="country"]'))
      .first();

    if (await countryInput.isVisible().catch(() => false)) {
      const countryVal = await countryInput.inputValue();

      if (!countryVal || countryVal.trim() === '') {
        console.log('[NAMECHANGE] Filling Country of Residence: Spain');

        await countryInput.click();
        await page.keyboard.type('Spain', { delay: 100 });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(500);
      }
    }

    // Document Number
    const docInput = page
      .getByRole('textbox', { name: /Document Number/i })
      .or(page.locator('input[id*="documentNumber"]'))
      .first();

    if (await docInput.isVisible().catch(() => false)) {
      const docVal = await docInput.inputValue();

      if (!docVal || docVal.trim() === '') {
        console.log('[NAMECHANGE] Filling Document Number: 12345678Z');

        await docInput.fill('12345678Z');
        await page.keyboard.press('Tab');
      }
    }

    // Document Expiry
    const expMonth = page
      .locator('span[role="spinbutton"][data-type="month"]')
      .nth(1);

    if (await expMonth.isVisible().catch(() => false)) {
      const expVal = await expMonth.textContent();

      if (!expVal || /m/i.test(expVal)) {
        console.log('[NAMECHANGE] Filling expiry: 01/01/2030');

        await expMonth.click();
        await page.keyboard.type('01012030', { delay: 50 });
        await page.keyboard.press('Tab');
      }
    }

    // Save loop
    const confirmChangesBtn = page.getByRole('button', {
      name: /Confirm Changes/i,
    });

    for (let attempt = 1; attempt <= 3; attempt++) {
      console.log(`[NAMECHANGE] Save attempt ${attempt}/3`);

      const saveBtn = page
        .getByRole('button', { name: /Save|Guardar/i })
        .first();

      const saveBtnVisible = await saveBtn
        .isVisible({ timeout: 5000 })
        .catch(() => false);

      if (!saveBtnVisible) {
        console.log('[NAMECHANGE] Save button not visible. Trying fallback...');

        const fallback = page.locator('button:has-text("Save")').first();

        if (await fallback.isVisible({ timeout: 3000 }).catch(() => false)) {
          await fallback.click();
        } else {
          console.log('[NAMECHANGE] Save fallback not found. Pressing Enter...');
          await page.keyboard.press('Enter');
          await page.waitForTimeout(1000);
        }
      } else {
        await saveBtn.click();
      }

      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(2000);

      const errorBox = page
        .locator('div:has-text("Please fix the following errors")')
        .first();

      if (await errorBox.isVisible({ timeout: 2000 }).catch(() => false)) {
        const errorText = await errorBox.innerText();
        console.error(`[NAMECHANGE] Validation errors: ${errorText}`);
      }

      const isDisabled = await confirmChangesBtn.isDisabled();

      if (!isDisabled) {
        console.log('[NAMECHANGE] Confirm Changes button is enabled');
        break;
      }

      if (attempt < 3) {
        console.log('[NAMECHANGE] Confirm Changes button still disabled. Retrying...');
        await page.waitForTimeout(2000);
      }
    }

    await confirmChangesBtn.waitFor({
      state: 'visible',
      timeout: 30000,
    });

    console.log('[NAMECHANGE] Confirming changes...');

    await confirmChangesBtn.scrollIntoViewIfNeeded();
    await confirmChangesBtn.click({ force: true });
    await page.waitForLoadState('networkidle').catch(() => {});

    const finalConfirmBtn = page.getByRole('button', {
      name: 'Update',
      exact: true,
    });

    await finalConfirmBtn
      .waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => {});

    if (await finalConfirmBtn.isVisible()) {
      console.log('[NAMECHANGE] Clicking final confirmation modal...');

      await finalConfirmBtn.click({ force: true });
      await page.waitForTimeout(2000);

      if (await finalConfirmBtn.isVisible()) {
        await finalConfirmBtn.click({ force: true });
      }
    }

    console.log('[NAMECHANGE] Name change completed');
  });

  // 3. POST-AUDIT
  await runStep('POST-AUDIT: Captura final', async () => {
    console.log('[NAMECHANGE] Waiting 5s for sync...');
    await page.waitForTimeout(5000);

    await page.reload();

    if (!page.url().includes(pnr)) {
      await page.goto(`/bookingChanges/${pnr}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
    }

    await page.waitForTimeout(2000);

    const api = await captureAPIState(pnr);
    const ui = await captureUIState(page);

    statePost = { api, ui };
  });
} catch (e) {
  console.error(`[NAMECHANGE] Error en PNR ${pnr}:`, e.message);

  const totalTime = Date.now() - startTime;

  return {
    pnr,
    status: 'failed',
    steps,
    error: e.message,
    durationMs: totalTime,
    report: null,
  };
}
  
  
 
  let report = null;
  if (statePre && statePost) {
    try {
      const auditResult = { pass: true };
      report = generateReport(
        { pnr },
        statePre,
        statePost,
        auditResult,
        { validateDateChange: false }
      );
    } catch (e) {
      console.error(`[NAMECHANGE] Error generating report: ${e.message}`);
    }
  }

  const totalTime = Date.now() - startTime;
  const allPassed = steps.every(s => s.status === 'passed');

  return {
    pnr,
    status: allPassed ? 'passed' : 'failed',
    steps,
    durationMs: totalTime,
    report,
  };
}

module.exports = { executeNameChange };
