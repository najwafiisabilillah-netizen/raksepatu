import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { HARDWARE_RACK, jsonError, online, validPin, validRack } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: { rackId?: unknown; type?: unknown; token?: unknown; mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid JSON');
  }

  const rackId = String(body.rackId || '').toUpperCase();
  const type = String(body.type || '').toUpperCase();
  const submitted = String(body.token || '').trim();

  if (!validRack(rackId)) return jsonError('Invalid rackId');
  if (!['ACTIVATE', 'UNLOCK', 'LOCK', 'MODE'].includes(type)) {
    return jsonError('Invalid command type');
  }

  if (type === 'ACTIVATE') {
    if (!validPin(submitted)) {
      return jsonError('Masukkan token aktivasi 4 digit angka.', 400);
    }

    const [{ data: status }, { data: existingActive }] = await Promise.all([
      supabaseAdmin.from('rack_status').select('*').eq('rack_id', rackId).maybeSingle(),
      supabaseAdmin
        .from('access_tokens')
        .select('id')
        .eq('rack_id', rackId)
        .eq('purpose', 'ACTIVE')
        .eq('used', false)
        .limit(1)
        .maybeSingle(),
    ]);

    if (status?.locked === true || existingActive) {
      return jsonError('Rak sedang digunakan oleh pengguna lain.', 409);
    }

    if (rackId === HARDWARE_RACK && online(status?.updated_at) && status?.door_closed === false) {
      return jsonError(
        'Pintu rak masih terbuka. Masukkan sepatu dan tutup pintu terlebih dahulu.',
        400
      );
    }

    const { data: pending } = await supabaseAdmin
      .from('access_tokens')
      .select('id, token')
      .eq('rack_id', rackId)
      .eq('purpose', 'PENDING')
      .eq('used', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!pending || pending.token !== submitted) {
      return jsonError('Token aktivasi 4 digit salah atau tidak tersedia.', 400);
    }

    const { data: promoted, error: promoteError } = await supabaseAdmin
      .from('access_tokens')
      .update({ purpose: 'ACTIVE' })
      .eq('id', pending.id)
      .eq('purpose', 'PENDING')
      .eq('used', false)
      .select('id')
      .maybeSingle();

    if (promoteError) return jsonError(promoteError.message, 500);
    if (!promoted) {
      return jsonError('Token aktivasi sudah digunakan.', 409);
    }

    await supabaseAdmin
      .from('access_tokens')
      .update({ used: true })
      .eq('rack_id', rackId)
      .eq('purpose', 'PENDING')
      .eq('used', false)
      .neq('id', pending.id);

    const commandId = randomUUID();
    const { error: cmdError } = await supabaseAdmin.from('device_commands').insert({
      rack_id: rackId,
      command_id: commandId,
      command_type: 'LOCK',
      payload: { source: 'ACTIVATE' },
      acknowledged: false,
    });
    if (cmdError) return jsonError(cmdError.message, 500);

    if (rackId !== HARDWARE_RACK) {
      const { error: upsertError } = await supabaseAdmin.from('rack_status').upsert(
        {
          rack_id: rackId,
          temperature: 30.0,
          humidity: 65.0,
          door_closed: true,
          locked: true,
          drying: true,
          uv: false,
          uv_interlock_ready: false,
          shoe_dry: false,
          dry_elapsed: 0,
          heater_elapsed: 0,
          dry_eta: 15,
          mode: 'DRY',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'rack_id' }
      );
      if (upsertError) return jsonError(upsertError.message, 500);
    }

    return NextResponse.json({
      success: true,
      message: 'Rak berhasil diaktivasi & dikunci!',
      commandId,
      rackId,
      token: submitted,
    });
  }

  if (type === 'UNLOCK') {
    if (!validPin(submitted)) {
      return jsonError('Token akses 4 digit wajib diisi.', 400);
    }

    const { data: active } = await supabaseAdmin
      .from('access_tokens')
      .select('id')
      .eq('rack_id', rackId)
      .eq('token', submitted)
      .eq('used', false)
      .in('purpose', ['ACTIVE', 'MANUAL'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!active) {
      return jsonError('Token akses 4 digit salah atau sesi sudah selesai.', 401);
    }

    await supabaseAdmin.from('access_tokens').update({ used: true }).eq('id', active.id);

    const commandId = randomUUID();
    const { error: cmdError } = await supabaseAdmin.from('device_commands').insert({
      rack_id: rackId,
      command_id: commandId,
      command_type: 'UNLOCK',
      payload: {},
      acknowledged: false,
    });
    if (cmdError) return jsonError(cmdError.message, 500);

    if (rackId !== HARDWARE_RACK) {
      const { error: updateError } = await supabaseAdmin
        .from('rack_status')
        .update({
          locked: false,
          door_closed: false,
          drying: false,
          updated_at: new Date().toISOString(),
        })
        .eq('rack_id', rackId);
      if (updateError) return jsonError(updateError.message, 500);
    }

    return NextResponse.json({
      success: true,
      message: 'Perintah buka pintu dikirim. Setelah pintu terbuka, rak kembali kosong.',
      commandId,
    });
  }

  // MODE and LOCK require active owner 4-digit PIN
  if (!validPin(submitted)) {
    return jsonError('Sesi akses tidak valid. Masukkan token 4 digit Anda.', 401);
  }

  const { data: activeOwner } = await supabaseAdmin
    .from('access_tokens')
    .select('id')
    .eq('rack_id', rackId)
    .eq('token', submitted)
    .eq('purpose', 'ACTIVE')
    .eq('used', false)
    .limit(1)
    .maybeSingle();

  if (!activeOwner) {
    return jsonError('Sesi akses tidak valid. Masukkan token 4 digit Anda.', 401);
  }

  const payload =
    type === 'MODE' ? { mode: body.mode === 'STORE' ? 'STORE' : 'DRY' } : {};
  const commandId = randomUUID();

  const { error: cmdError } = await supabaseAdmin.from('device_commands').insert({
    rack_id: rackId,
    command_id: commandId,
    command_type: type,
    payload,
    acknowledged: false,
  });
  if (cmdError) return jsonError(cmdError.message, 500);

  if (rackId !== HARDWARE_RACK && type === 'MODE') {
    const modeValue = payload.mode === 'STORE' ? 'STORE' : 'DRY';
    const { error: updateError } = await supabaseAdmin
      .from('rack_status')
      .update({
        mode: modeValue,
        drying: modeValue === 'DRY',
        updated_at: new Date().toISOString(),
      })
      .eq('rack_id', rackId);
    if (updateError) return jsonError(updateError.message, 500);
  }

  return NextResponse.json({
    success: true,
    message: 'Perintah masuk antrean perangkat',
    commandId,
  });
}
