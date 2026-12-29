import { NextResponse } from 'next/server';
import { randomInt } from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { jsonError, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function makePin() {
  return String(randomInt(1000, 10000));
}

export async function POST(request: Request) {
  let body: { rackId?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid JSON');
  }

  const rackId = String(body.rackId || '').toUpperCase();
  if (!validRack(rackId)) return jsonError('Invalid rackId');

  const [{ data: status }, { data: activeToken }] = await Promise.all([
    supabaseAdmin.from('rack_status').select('locked').eq('rack_id', rackId).maybeSingle(),
    supabaseAdmin
      .from('access_tokens')
      .select('id')
      .eq('rack_id', rackId)
      .eq('purpose', 'ACTIVE')
      .eq('used', false)
      .limit(1)
      .maybeSingle(),
  ]);

  if (status?.locked === true || activeToken) {
    return jsonError('Rak ini sedang digunakan oleh pengguna lain.', 409);
  }

  const token = makePin();
  await supabaseAdmin
    .from('access_tokens')
    .update({ used: true })
    .eq('rack_id', rackId)
    .eq('purpose', 'PENDING')
    .eq('used', false);

  const { error } = await supabaseAdmin
    .from('access_tokens')
    .insert({ rack_id: rackId, token, purpose: 'PENDING', used: false });

  if (error) return jsonError(error.message, 500);

  return NextResponse.json({ success: true, rackId, token, purpose: 'PENDING' });
}
