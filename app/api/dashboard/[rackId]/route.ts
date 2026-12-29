import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { jsonError, online, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ rackId: string }> }) {
  const { rackId: raw } = await params;
  const rackId = raw.toUpperCase();
  if (!validRack(rackId)) return jsonError('Invalid rackId');

  const [{ data: status }, { data: history }, { data: activeToken }] = await Promise.all([
    supabaseAdmin.from('rack_status').select('*').eq('rack_id', rackId).maybeSingle(),
    supabaseAdmin
      .from('humidity_history')
      .select('*')
      .eq('rack_id', rackId)
      .order('recorded_at', { ascending: false })
      .limit(60),
    supabaseAdmin
      .from('access_tokens')
      .select('id, created_at')
      .eq('rack_id', rackId)
      .eq('purpose', 'ACTIVE')
      .eq('used', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const isOnline = status ? online(status.updated_at) : false;
  const activeSession = Boolean(activeToken);
  const occupied = Boolean(status?.locked) || activeSession;

  return NextResponse.json({
    success: true,
    status: status
      ? { ...status, online: isOnline }
      : { rack_id: rackId, online: false, locked: false },
    history: (history || []).reverse(),
    activeSession,
    occupied,
  });
}
