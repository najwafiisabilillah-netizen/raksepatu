import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { jsonError, validPin, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: { token?: unknown; rackId?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid JSON');
  }

  const submitted = String(body.token || '').trim();
  if (!validPin(submitted)) {
    return jsonError('Token harus berupa 4 digit angka.', 400);
  }

  let query = supabaseAdmin
    .from('access_tokens')
    .select('rack_id, token, created_at')
    .eq('token', submitted)
    .eq('purpose', 'ACTIVE')
    .eq('used', false);

  const rawRack = String(body.rackId || '').trim().toUpperCase();
  if (rawRack && validRack(rawRack)) {
    query = query.eq('rack_id', rawRack);
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return jsonError(error.message, 500);
  if (!data) {
    return jsonError('Token 4 digit tidak valid atau sesi rak sudah selesai.', 404);
  }

  return NextResponse.json({
    success: true,
    rackId: data.rack_id,
    token: data.token,
  });
}
