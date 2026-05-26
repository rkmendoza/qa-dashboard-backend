const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
console.log('SUPABASE_URL found:', !!process.env.SUPABASE_URL);
console.log('SUPABASE_SERVICE_KEY found:', !!process.env.SUPABASE_SERVICE_KEY);
const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function main() {
  const { data } = await supabase.from('bugs_cache').select('status, synced_at').order('synced_at', { ascending: false });

  const counts = {};
  data?.forEach(b => { counts[b.status] = (counts[b.status] || 0) + 1; });
  console.log('=== Counts by status ===');
  console.log(JSON.stringify(counts, null, 2));

  if (data?.length > 0) {
    console.log('\n=== Sync times ===');
    console.log('Newest:', data[0].synced_at);
    console.log('Oldest:', data[data.length - 1].synced_at);
    console.log('Total items:', data.length);
  }
}
main().catch(console.error);
