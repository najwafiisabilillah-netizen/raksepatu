import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { deviceAuthorized, jsonError, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ESP32: POST status/ack. GET ?action=state&rackId=RAK-01&token=DEVICE_TOKEN
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rackId = (searchParams.get('rackId') || 'RAK-01').toUpperCase();
  if (!deviceAuthorized(request, searchParams.get('token') || undefined)) return jsonError('Unauthorized device', 401);
  if (!validRack(rackId)) return jsonError('Invalid rackId');

  const { data: status } = await supabaseAdmin.from('rack_status').select('*').eq('rack_id', rackId).maybeSingle();
  const { data: command } = await supabaseAdmin.from('device_commands').select('*').eq('rack_id', rackId).eq('acknowledged', false).order('created_at', { ascending: false }).limit(1).maybeSingle();

  return NextResponse.json({
    success: true,
    ...(status || {}),
    online: !!status && Date.now() - new Date(status.updated_at).getTime() < 180000,
    unlockRequested: command?.command_type === 'UNLOCK',
    lockRequested: command?.command_type === 'LOCK',
    modeRequested: command?.command_type === 'MODE',
    setMode: command?.payload?.mode || '',
    commandId: command?.command_id || ''
  });
}

export async function POST(request: Request) {
  let body: any;
  try { body = await request.json(); } catch { return jsonError('Invalid JSON'); }
  if (!deviceAuthorized(request, body?.token)) return jsonError('Unauthorized device', 401);

  const rackId = String(body?.rackId || '').toUpperCase();
  if (!validRack(rackId)) return jsonError('Invalid rackId');

  if (body.type === 'ack') {
    const { error } = await supabaseAdmin.from('device_commands')
      .update({ acknowledged: true, acknowledged_at: new Date().toISOString() })
      .eq('rack_id', rackId).eq('command_id', body.commandId);
    if (error) return jsonError(error.message, 500);
    return NextResponse.json({ success: true, message: 'Command acknowledged' });
  }

  if (body.type !== 'status') return jsonError('Unknown payload type');
  const temperature = Number(body.temperature), humidity = Number(body.humidity);
  if (!Number.isFinite(temperature) || !Number.isFinite(humidity) || humidity < 0 || humidity > 100 || temperature < -40 || temperature > 80) return jsonError('Invalid sensor values');

  const row = {
    rack_id: rackId, temperature, humidity,
    door_closed: body.doorClosed === true, locked: body.locked === true,
    drying: body.drying === true, uv: body.uv === true,
    uv_interlock_ready: body.uvInterlockReady === true,
    shoe_dry: body.shoeDry === true,
    dry_elapsed: Number(body.dryElapsed) || 0,
    heater_elapsed: Number(body.heaterElapsed) || 0,
    dry_eta: body.dryEta == null ? -1 : Number(body.dryEta),
    mode: body.mode === 'STORE' ? 'STORE' : 'DRY',
    updated_at: new Date().toISOString()
  };

  const { data: prevStatus } = await supabaseAdmin
    .from('rack_status')
    .select('locked')
    .eq('rack_id', rackId)
    .maybeSingle();

  const { error } = await supabaseAdmin.from('rack_status').upsert(row, { onConflict: 'rack_id' });
  if (error) return jsonError(error.message, 500);

  if (prevStatus?.locked === true && row.locked === false) {
    await supabaseAdmin
      .from('access_tokens')
      .update({ used: true })
      .eq('rack_id', rackId)
      .eq('purpose', 'ACTIVE')
      .eq('used', false);
  }

  // Keep chart history to a one-minute cadence.
  const { data: latest } = await supabaseAdmin.from('humidity_history').select('recorded_at').eq('rack_id', rackId).order('recorded_at', { ascending: false }).limit(1).maybeSingle();
  if (!latest || Date.now() - new Date(latest.recorded_at).getTime() >= 60_000) {
    const { error: historyError } = await supabaseAdmin.from('humidity_history').insert({ rack_id: rackId, humidity, temperature });
    if (historyError) return jsonError(historyError.message, 500);
  }
  return NextResponse.json({ success: true, message: 'Status saved' });
}
