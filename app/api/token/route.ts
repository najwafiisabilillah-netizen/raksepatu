import { NextResponse } from 'next/server';
import { randomBytes, timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { jsonError, validRack } from '@/lib/http';

export const runtime = 'nodejs';
function makeToken() { return randomBytes(4).toString('hex').toUpperCase(); }

export async function POST(request: Request) {
  let body: any; try { body = await request.json(); } catch { return jsonError('Invalid JSON'); }
  const rackId = String(body.rackId || '').toUpperCase();
  if (!validRack(rackId)) return jsonError('Invalid rackId');
  const token = makeToken();
  await supabaseAdmin.from('access_tokens').update({ used: true }).eq('rack_id', rackId).eq('used', false);
  const { error } = await supabaseAdmin.from('access_tokens').insert({ rack_id: rackId, token, purpose: 'MANUAL' });
  if (error) return jsonError(error.message, 500);
  return NextResponse.json({ success: true, token, purpose: 'MANUAL' });
}
