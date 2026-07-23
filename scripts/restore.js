const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { createClient } = require('@supabase/supabase-js');

async function restore() {
  const backupDir = process.argv[2];
  if (!backupDir || !fs.existsSync(backupDir)) {
    console.error('Uso: node scripts/restore.js <backup-dir>');
    console.error('Ej: node scripts/restore.js backup-1781736487701');
    process.exit(1);
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    console.error('Faltan SUPABASE_URL y SUPABASE_SERVICE_KEY en .env');
    process.exit(1);
  }

  // Preguntar confirmación
  console.log(`⚠️  VAS A RESTAURAR en: ${supabaseUrl}`);
  console.log(`   Desde: ${backupDir}\n`);
  console.log('Presiona Ctrl+C para cancelar o espera 5s para continuar...');
  await new Promise(r => setTimeout(r, 5000));

  const supabase = createClient(supabaseUrl, supabaseKey);
  const summary = JSON.parse(fs.readFileSync(path.join(backupDir, '_summary.json'), 'utf8'));
  const tableEntries = Object.entries(summary).filter(([k]) => !k.startsWith('_'));

  // Orden de restauración: tablas sin FK primero
  const order = [
    'profiles',
    'allowed_domains',
    'modules',
    'test_cases',
    'test_plans',
    'documents',
    'agent_sessions',
    'bugs_cache',
    'jira_cache',
    'test_plan_cases',
    'test_executions',
    'plan_executions',
    'bug_associations',
    'bug_testcases',
    'bug_tc_executions',
    'bug_verifications',
    'generated_pnrs',
  ];

  console.log('\nRestaurando...\n');

  for (const table of order) {
    const entry = summary[table];
    if (!entry || entry.error || entry.rows === 0) {
      console.log(`${table}: 0 rows (skipped)`);
      continue;
    }

    const filePath = path.join(backupDir, entry.file);
    if (!fs.existsSync(filePath)) {
      console.log(`${table}: archivo no encontrado (skipped)`);
      continue;
    }

    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(data) || data.length === 0) {
      console.log(`${table}: 0 rows`);
      continue;
    }

    process.stdout.write(`${table}: ${data.length} rows... `);

    try {
      const BATCH_SIZE = 500;
      let inserted = 0;

      for (let i = 0; i < data.length; i += BATCH_SIZE) {
        const batch = data.slice(i, i + BATCH_SIZE);
        const { error } = await supabase.from(table).insert(batch, {
          ignoreDuplicates: false,
          returning: 'minimal',
        });

        if (error) {
          // Si falla por conflicto de PK, intentar upsert
          if (error.code === '23505') {
            const { error: upsertError } = await supabase.from(table).upsert(batch, {
              ignoreDuplicates: false,
              returning: 'minimal',
            });
            if (upsertError) throw upsertError;
          } else {
            throw error;
          }
        }
        inserted += batch.length;
      }

      console.log(`✅ ${inserted} inserted`);
    } catch (err) {
      console.log(`❌ ERROR: ${err.message}`);
    }
  }

  console.log('\nRestauración completada.');
}

restore().catch(console.error);
