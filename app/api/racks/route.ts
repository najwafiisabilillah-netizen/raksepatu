import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { HARDWARE_RACK, jsonError, online } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RackRow = {
  rack_id: string;
  locked: boolean | null;
  door_closed: boolean | null;
  temperature: number | null;
  humidity: number | null;
  mode: string | null;
  drying: boolean | null;
  updated_at: string | null;
};

type RackSummary = {
  locked: boolean;
  doorClosed: boolean;
  online: boolean;
  activeSession: boolean;
  occupied: boolean;
  temperature: number | null;
  humidity: number | null;
  mode: string;
  drying: boolean;
};

export async function GET() {
  const [{ data: statusRows, error: statusError }, { data: activeRows, error: activeError }] =
    await Promise.all([
      supabaseAdmin
        .from('rack_status')
        .select('rack_id, locked, door_closed, temperature, humidity, mode, drying, updated_at'),
      supabaseAdmin
        .from('access_tokens')
        .select('rack_id')
        .eq('purpose', 'ACTIVE')
        .eq('used', false),
    ]);

  if (statusError) return jsonError(statusError.message, 500);
  if (activeError) return jsonError(activeError.message, 500);

  const statusMap = new Map<string, RackRow>();
  for (const row of (statusRows || []) as RackRow[]) {
    statusMap.set(String(row.rack_id).toUpperCase(), row);
  }

  const activeSet = new Set<string>();
  for (const row of activeRows || []) {
    activeSet.add(String(row.rack_id).toUpperCase());
  }

  const allIds = new Set<string>([...statusMap.keys(), ...activeSet]);
  const racks: Record<string, RackSummary> = {};

  for (const id of allIds) {
    const row = statusMap.get(id);
    const activeSession = activeSet.has(id);
    const locked = Boolean(row?.locked);
    racks[id] = {
      locked,
      doorClosed: Boolean(row?.door_closed),
      online: online(row?.updated_at),
      activeSession,
      occupied: locked || activeSession,
      temperature: row?.temperature ?? null,
      humidity: row?.humidity ?? null,
      mode: row?.mode === 'STORE' ? 'STORE' : 'DRY',
      drying: Boolean(row?.drying),
    };
  }

  return NextResponse.json({ success: true, hardwareRack: HARDWARE_RACK, racks });
}
