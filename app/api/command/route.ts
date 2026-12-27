import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { jsonError, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  let body: any; try { body = await request.json(); } catch { return jsonError('Invalid JSON'); }
  const rackId = String(body.rackId || '').toUpperCase();
  const type = String(body.type || '').toUpperCase();
  if (!validRack(rackId)) return jsonError('Invalid rackId');
  if (!['UNLOCK','LOCK','MODE'].includes(type)) return jsonError('Invalid command type');

  if (type === 'UNLOCK') {
    const submitted = String(body.token || '').trim().toUpperCase();
    const { data: saved } = await supabaseAdmin.from('access_tokens').select('*').eq('rack_id', rackId).eq('used', false).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!saved || saved.token !== submitted) return jsonError('Token salah atau tidak tersedia.');
    const { data: status } = await supabaseAdmin.from('rack_status').select('*').eq('rack_id', rackId).maybeSingle();
    if (status?.locked === false) return jsonError('Servo sudah terbuka.');
    await supabaseAdmin.from('access_tokens').update({ used: true }).eq('id', saved.id);
  }
  const payload = type === 'MODE' ? { mode: body.mode === 'STORE' ? 'STORE' : 'DRY' } : {};
  const command = { rack_id: rackId, command_id: randomUUID(), command_type: type, payload, acknowledged: false };
  const { error } = await supabaseAdmin.from('device_commands').insert(command);
  if (error) return jsonError(error.message, 500);
  return NextResponse.json({ success: true, message: 'Perintah masuk antrean ESP32', commandId: command.command_id });
}
