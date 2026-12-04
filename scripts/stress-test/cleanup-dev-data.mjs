/**
 * Cleans up ONLY isolated STRESS-DEV-* records from the development database.
 * Never touches real student/exam/question rows.
 */

import { createClient } from '@supabase/supabase-js';
import { assertSafeDevSupabaseUrl, STRESS_PREFIX, STRESS_SUBJECT_CODE } from './safety.mjs';

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseKey = (
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  )?.trim();

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('SUPABASE_URL dan SUPABASE_SECRET_KEY wajib diisi di environment.');
  }

  assertSafeDevSupabaseUrl(supabaseUrl);

  const client = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: subjects } = await client
    .from('mata_pelajaran')
    .select('id')
    .eq('Kode MP', STRESS_SUBJECT_CODE);

  for (const s of subjects || []) {
    await client.from('exams').delete().eq('mata_pelajaran_id', s.id);
    await client.from('questions').delete().eq('mata_pelajaran_id', s.id);
    await client.from('mata_pelajaran').delete().eq('id', s.id);
  }

  await client.from('participants').delete().ilike('exam_number', `${STRESS_PREFIX}%`);
  console.log('[cleanup-dev-data] All STRESS-DEV-* isolated test records cleaned up.');
}

main().catch((err) => {
  console.error('[cleanup-dev-data] Failed:', err);
  process.exit(1);
});
