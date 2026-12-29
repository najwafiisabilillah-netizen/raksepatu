import { NextResponse } from 'next/server';

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ success: false, message }, { status });
}

export const HARDWARE_RACK = 'RAK-01';

export function validRack(rackId: string) {
  return /^RAK-(0[1-9]|[1-3][0-9]|40)$/.test(String(rackId || '').toUpperCase());
}

export function validPin(pin: string) {
  return /^\d{4}$/.test(String(pin || '').trim());
}

export function deviceAuthorized(request: Request, bodyToken?: string) {
  const expected = process.env.DEVICE_TOKEN;
  const header = request.headers.get('x-device-token');
  return !!expected && (header === expected || bodyToken === expected);
}

export function online(updatedAt?: string | null) {
  return !!updatedAt && Date.now() - new Date(updatedAt).getTime() <= 180_000;
}
