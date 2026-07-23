const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// Discovered from OpenAPI spec
const TABLES = [
  'agent_sessions',
  'allowed_domains',
  'bug_associations',
  'bug_tc_executions',
  'bug_testcases',
  'bug_verifications',
  'bugs_cache',
  'documents',
  'generated_pnrs',
  'jira_cache',
  'modules',
  'plan_executions',
  'profiles',
  'test_cases',
  'test_executions',
  'test_plan_cases',
  'test_plans',
];

async function getTableData(table, backupDir, summary) {
  process.stdout.write(`Backing up ${table}... `);
  try {
    let allData = [];
    let from = 0;
    const pageSize = 1000;

    while (true) {
      const { data, error } = await supabase
        .from(table)
        .select('*')
        .range(from, from + pageSize - 1);

      if (error) throw error;
      if (!data || data.length === 0) break;

      allData = allData.concat(data);
      from += pageSize;
    }

    const filePath = path.join(backupDir, `${table}.json`);
    fs.writeFileSync(filePath, JSON.stringify(allData, null, 2));
    summary[table] = { rows: allData.length, file: `${table}.json` };
    console.log(`${allData.length} rows`);
  } catch (err) {
    summary[table] = { error: err.message };
    console.log(`ERROR: ${err.message}`);
  }
}

async function backup() {
  const backupDir = path.resolve(__dirname, '..', `backup-${Date.now()}`);
  fs.mkdirSync(backupDir, { recursive: true });

  const summary = {};

  console.log(`Backing up ${TABLES.length} tables via REST API\n`);

  for (const table of TABLES) {
    await getTableData(table, backupDir, summary);
  }

  const metaPath = path.join(backupDir, '_summary.json');
  fs.writeFileSync(metaPath, JSON.stringify(summary, null, 2));
  console.log(`\nBackup completed: ${backupDir}`);
  console.log(JSON.stringify(summary, null, 2));
}

backup().catch(console.error);
