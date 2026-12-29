import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { jsonError, online, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ rackId: string }> }) {
  const { rackId: raw } = await params;
  const rackId = raw.toUpperCase();
  if (!validRack(rackId)) return jsonError('Invalid rackId');
  const [{ data: status }, { data: history }, { data: token }] = await Promise.all([
    supabaseAdmin.from('rack_status').select('*').eq('rack_id', rackId).maybeSingle(),
    supabaseAdmin.from('humidity_history').select('*').eq('rack_id', rackId).order('recorded_at', { ascending: false }).limit(60),
    supabaseAdmin.from('access_tokens').select('token,purpose,created_at').eq('rack_id', rackId).eq('used', false).order('created_at', { ascending: false }).limit(1).maybeSingle()
  ]);
  return NextResponse.json({ success: true, status: status ? { ...status, online: online(status.updated_at) } : { rack_id: rackId, online: false }, history: (history || []).reverse(), token });
}
