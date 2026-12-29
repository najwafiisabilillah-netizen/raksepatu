'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

const TOTAL_RACKS = 40;
const HARDWARE_RACK = 'RAK-01';
const RACK_LIST = Array.from(
  { length: TOTAL_RACKS },
  (_, i) => `RAK-${String(i + 1).padStart(2, '0')}`
);
const WELCOME_TEXT = 'Selamat datang di Smart Shoes, silakan masukkan sepatu ke dalam rak.';
const EMPTY_SLOTS_KEY = 'smartshoe_empty_slots_v1';
const SESSION_KEY = 'smartshoe_active_session_v1';

type View = 'select' | 'activate' | 'dashboard';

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

type ActiveSession = {
  rackId: string;
  token: string;
};

function pickRandomEmptyRacks(): string[] {
  const pool = RACK_LIST.filter(id => id !== HARDWARE_RACK);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return [HARDWARE_RACK, pool[0], pool[1]];
}

function ShoeIcon() {
  return (
    <svg
      width="32"
      height="18"
      viewBox="0 0 48 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M4 19.5C4 16.5 5.6 12.2 8.2 9.5C9.3 8.4 10.9 8.7 11.7 9.9C13.6 12.7 17.5 14 21.5 12.5L24.2 11.5C25.3 11.1 26.5 11.5 27.2 12.4C29.3 15 32.8 16.2 38.5 16.5C42 16.7 44 18.2 44 20.5V22.5C44 23.3 43.3 24 42.5 24H6C4.9 24 4 23.1 4 22V19.5Z"
        fill="currentColor"
        fillOpacity="0.92"
      />
      <rect x="4" y="21.5" width="40" height="2.5" rx="1.2" fill="rgba(0,0,0,0.22)" />
      <path d="M18 13.3L20.5 15.8M21.5 12.2L23.8 14.7" stroke="rgba(0,0,0,0.25)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function pickIndonesianVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find(v => v.lang.toLowerCase() === 'id-id' && /google|microsoft|natural|gadis|ardi/i.test(v.name)) ||
    voices.find(v => v.lang.toLowerCase() === 'id-id') ||
    voices.find(v => v.lang.toLowerCase().startsWith('id')) ||
    null
  );
}

export default function Home() {
  const [view, setView] = useState<View>('select');
  const [emptyCandidates, setEmptyCandidates] = useState<string[]>([]);
  const [racksMap, setRacksMap] = useState<Record<string, RackSummary>>({});
  const [selectedRack, setSelectedRack] = useState<string>(HARDWARE_RACK);
  const [pendingToken, setPendingToken] = useState<string>('');
  const [pinInput, setPinInput] = useState<string>('');
  const [accessPinInput, setAccessPinInput] = useState<string>('');
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [data, setData] = useState<any>(null);
  const [message, setMessage] = useState<string>('Pilih rak kosong berwarna hijau untuk mulai.');
  const [busy, setBusy] = useState<boolean>(false);
  const [voiceState, setVoiceState] = useState<'idle' | 'playing' | 'blocked' | 'played'>('idle');

  const refreshingRacksRef = useRef(false);
  const refreshingDashRef = useRef(false);
  const welcomePlayedRef = useRef(false);
  const wasLockedRef = useRef(false);

  const speakWelcome = useCallback((force = false) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!force && welcomePlayedRef.current) return;

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(WELCOME_TEXT);
      const voice = pickIndonesianVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = 'id-ID';
      utterance.rate = 0.96;
      utterance.pitch = 1;
      utterance.volume = 1;

      utterance.onstart = () => {
        welcomePlayedRef.current = true;
        setVoiceState('playing');
      };
      utterance.onend = () => {
        welcomePlayedRef.current = true;
        setVoiceState('played');
      };
      utterance.onerror = () => {
        if (!welcomePlayedRef.current) setVoiceState('blocked');
      };

      window.speechSynthesis.speak(utterance);
      setTimeout(() => {
        if (!welcomePlayedRef.current && !window.speechSynthesis.speaking) {
          setVoiceState('blocked');
        }
      }, 600);
    } catch {
      setVoiceState('blocked');
    }
  }, []);

  // Init welcome voice hooks
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const tryAutoPlay = () => {
      if (!welcomePlayedRef.current) speakWelcome(false);
    };
    const handleVoicesChanged = () => {
      if (!welcomePlayedRef.current && !window.speechSynthesis.speaking) {
        tryAutoPlay();
      }
    };
    const handleFirstInteraction = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-welcome-btn="true"]')) return;
      if (!welcomePlayedRef.current) {
        speakWelcome(false);
      } else {
        window.removeEventListener('pointerdown', handleFirstInteraction);
        window.removeEventListener('keydown', handleFirstInteraction);
      }
    };

    const initialTimer = setTimeout(tryAutoPlay, 300);
    window.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);
    window.addEventListener('pointerdown', handleFirstInteraction, { passive: true });
    window.addEventListener('keydown', handleFirstInteraction, { passive: true });

    return () => {
      clearTimeout(initialTimer);
      window.speechSynthesis.removeEventListener('voiceschanged', handleVoicesChanged);
      window.removeEventListener('pointerdown', handleFirstInteraction);
      window.removeEventListener('keydown', handleFirstInteraction);
      window.speechSynthesis.cancel();
    };
  }, [speakWelcome]);

  // Init random 3 empty racks (RAK-01 + 2 random from RAK-02..RAK-40) and restore saved session
  useEffect(() => {
    try {
      const rawSlots = sessionStorage.getItem(EMPTY_SLOTS_KEY);
      if (rawSlots) {
        const parsed: unknown = JSON.parse(rawSlots);
        if (
          Array.isArray(parsed) &&
          parsed.length === 3 &&
          parsed.every(x => typeof x === 'string' && RACK_LIST.includes(x)) &&
          parsed.includes(HARDWARE_RACK)
        ) {
          setEmptyCandidates(parsed as string[]);
        } else {
          const picked = pickRandomEmptyRacks();
          sessionStorage.setItem(EMPTY_SLOTS_KEY, JSON.stringify(picked));
          setEmptyCandidates(picked);
        }
      } else {
        const picked = pickRandomEmptyRacks();
        sessionStorage.setItem(EMPTY_SLOTS_KEY, JSON.stringify(picked));
        setEmptyCandidates(picked);
      }
    } catch {
      setEmptyCandidates(pickRandomEmptyRacks());
    }

    try {
      const rawSession = localStorage.getItem(SESSION_KEY);
      if (rawSession) {
        const parsed = JSON.parse(rawSession) as Partial<ActiveSession>;
        if (
          typeof parsed?.rackId === 'string' &&
          typeof parsed?.token === 'string' &&
          /^\d{4}$/.test(parsed.token)
        ) {
          setSession({ rackId: parsed.rackId, token: parsed.token });
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const refreshRacks = useCallback(async () => {
    if (refreshingRacksRef.current) return;
    refreshingRacksRef.current = true;
    try {
      const r = await fetch('/api/racks', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || 'Gagal memuat status rak');
      const map = (j.racks || {}) as Record<string, RackSummary>;
      setRacksMap(map);

      // Clear stale local session if server confirms rack is no longer occupied
      setSession(prev => {
        if (!prev) return null;
        if (!map[prev.rackId]?.occupied) {
          try {
            localStorage.removeItem(SESSION_KEY);
          } catch {
            // ignore
          }
          return null;
        }
        return prev;
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Gagal memuat status rak';
      setMessage(msg);
    } finally {
      refreshingRacksRef.current = false;
    }
  }, []);

  const refreshDashboard = useCallback(async (rackId: string) => {
    if (refreshingDashRef.current) return;
    refreshingDashRef.current = true;
    try {
      const r = await fetch(`/api/dashboard/${rackId}`, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || 'Gagal mengambil data rak');
      setData(j);

      const lockedNow = Boolean(j?.status?.locked);
      const occupiedNow = Boolean(j?.occupied);

      if (lockedNow) {
        wasLockedRef.current = true;
      } else if (wasLockedRef.current && !occupiedNow) {
        wasLockedRef.current = false;
        setSession(prev => {
          if (prev?.rackId === rackId) {
            try {
              localStorage.removeItem(SESSION_KEY);
            } catch {
              // ignore
            }
            return null;
          }
          return prev;
        });
        setMessage('✅ Rak terbuka — sesi selesai dan rak kembali kosong.');
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Gagal mengambil data rak';
      setMessage(msg);
    } finally {
      refreshingDashRef.current = false;
    }
  }, []);

  // Poll /api/racks on mount and while on select view
  useEffect(() => {
    refreshRacks();
    if (view !== 'select') return;
    const t = setInterval(refreshRacks, 2000);
    return () => clearInterval(t);
  }, [view, refreshRacks]);

  // Poll /api/dashboard/[rackId] while on dashboard view
  useEffect(() => {
    if (view !== 'dashboard') return;
    refreshDashboard(selectedRack);
    const t = setInterval(() => refreshDashboard(selectedRack), 2000);
    return () => clearInterval(t);
  }, [view, selectedRack, refreshDashboard]);

  function isRackGreen(id: string): boolean {
    return emptyCandidates.includes(id) && !Boolean(racksMap[id]?.occupied);
  }

  async function handleSelectEmptyRack(rackId: string) {
    if (busy || !isRackGreen(rackId)) return;
    // Play welcome voice inside the tap handler to bypass mobile autoplay blocks
    speakWelcome(false);
    setBusy(true);
    setMessage(`Menyiapkan token 4 digit untuk ${rackId}...`);
    try {
      const r = await fetch('/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rackId }),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || 'Gagal membuat token aktivasi');
      setSelectedRack(rackId);
      setPendingToken(String(j.token));
      setPinInput('');
      setMessage(`Rak ${rackId} terbuka. Masukkan sepatu Anda, lalu aktifkan dengan token 4 digit.`);
      setView('activate');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Gagal memilih rak';
      setMessage(msg);
      refreshRacks();
    } finally {
      setBusy(false);
    }
  }

  async function handleActivate(e: React.FormEvent) {
    e.preventDefault();
    if (busy || pinInput.length !== 4) return;
    setBusy(true);
    setMessage(`Mengaktivasi dan mengunci ${selectedRack}...`);
    try {
      const r = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rackId: selectedRack, type: 'ACTIVATE', token: pinInput }),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || 'Aktivasi gagal');
      const nextSession: ActiveSession = { rackId: selectedRack, token: pinInput };
      setSession(nextSession);
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      } catch {
        // ignore
      }
      wasLockedRef.current = false;
      setPendingToken('');
      setPinInput('');
      setMessage(j.message || 'Rak berhasil diaktivasi & dikunci!');
      setView('dashboard');
      setTimeout(() => refreshDashboard(selectedRack), 800);
      setTimeout(() => refreshDashboard(selectedRack), 2500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Aktivasi gagal';
      setMessage(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickAccess(e: React.FormEvent) {
    e.preventDefault();
    if (busy || accessPinInput.length !== 4) return;
    speakWelcome(false);
    setBusy(true);
    setMessage('Memeriksa token 4 digit...');
    try {
      const r = await fetch('/api/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: accessPinInput }),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || 'Token tidak valid');
      const nextSession: ActiveSession = { rackId: j.rackId, token: j.token };
      setSession(nextSession);
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      } catch {
        // ignore
      }
      setSelectedRack(j.rackId);
      setAccessPinInput('');
      wasLockedRef.current = Boolean(racksMap[j.rackId]?.locked);
      setMessage(`Akses diberikan ke ${j.rackId}.`);
      setView('dashboard');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal mengakses rak';
      setMessage(msg);
    } finally {
      setBusy(false);
    }
  }

  function handleResumeSession() {
    if (!session) return;
    speakWelcome(false);
    setSelectedRack(session.rackId);
    wasLockedRef.current = Boolean(racksMap[session.rackId]?.locked);
    setMessage(`Membuka kembali sesi ${session.rackId}.`);
    setView('dashboard');
  }

  async function sendOwnerCommand(type: 'UNLOCK' | 'LOCK' | 'MODE', extra: { mode?: 'DRY' | 'STORE' } = {}) {
    const activePin = session?.rackId === selectedRack ? session.token : '';
    if (!activePin) {
      setMessage('Sesi akses tidak ditemukan. Kembali ke daftar rak dan masukkan token 4 digit Anda.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rackId: selectedRack, type, token: activePin, ...extra }),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || 'Perintah gagal');
      setMessage(j.message);
      if (type === 'UNLOCK') {
        wasLockedRef.current = false;
        setSession(null);
        try {
          localStorage.removeItem(SESSION_KEY);
        } catch {
          // ignore
        }
        setTimeout(refreshRacks, 800);
      }
      setTimeout(() => refreshDashboard(selectedRack), 800);
      setTimeout(() => refreshDashboard(selectedRack), 2500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Perintah gagal';
      setMessage(msg);
    } finally {
      setBusy(false);
    }
  }

  const hwOnline = Boolean(racksMap[HARDWARE_RACK]?.online);
  const greenCount = emptyCandidates.filter(id => !Boolean(racksMap[id]?.occupied)).length;
  const s = data?.status || {};
  const isOwnerSession = session?.rackId === selectedRack;
  const rackLocked = Boolean(s.locked);

  return (
    <main className="shell">
      <header>
        <div>
          <div className="eyebrow">SMART SHOE DRYER &amp; STERILIZER</div>
          <h1>Smart Shoe Care 👟</h1>
          <p>Pilih rak kosong, masukkan sepatu, lalu aktifkan dengan token 4 digit.</p>
        </div>
        <span className={hwOnline ? 'pill online' : 'pill offline'}>
          {hwOnline ? 'ESP32 ONLINE' : 'ESP32 OFFLINE'}
        </span>
      </header>

      {voiceState === 'blocked' && view === 'select' && (
        <div className="voice-banner" data-welcome-btn="true" onClick={() => speakWelcome(true)}>
          <span>🔊 Browser HP memblokir suara otomatis. Ketuk tombol ini atau pilih rak hijau untuk memutar sambutan.</span>
          <button type="button" data-welcome-btn="true">Putar</button>
        </div>
      )}

      {view === 'select' && (
        <>
          <section className="toolbar">
            <div className="status-text">{message}</div>
            <div className="toolbar-actions">
              <button
                type="button"
                data-welcome-btn="true"
                className="secondary"
                onClick={() => speakWelcome(true)}
              >
                {voiceState === 'playing' ? '🔊 Memutar...' : '🔊 Suara Sambutan'}
              </button>
              <button type="button" onClick={refreshRacks}>Perbarui</button>
            </div>
          </section>

          <section className="flow-steps">
            <span><b>1.</b> Pilih rak hijau</span>
            <span><b>2.</b> Masukkan sepatu</span>
            <span><b>3.</b> Input token 4 digit</span>
            <span><b>4.</b> Terkunci s/d selesai</span>
          </section>

          <section className="panel access-bar">
            {session && racksMap[session.rackId]?.occupied && (
              <div className="resume-box">
                <button type="button" onClick={handleResumeSession}>
                  🔑 Masuk ke Rak Aktif ({session.rackId})
                </button>
              </div>
            )}
            <form className="access-form" onSubmit={handleQuickAccess}>
              <label htmlFor="accessPin">Sudah aktivasi? Akses rak Anda:</label>
              <input
                id="accessPin"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={accessPinInput}
                onChange={e => setAccessPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Token 4 digit"
              />
              <button type="submit" disabled={busy || accessPinInput.length !== 4}>
                Akses Rak
              </button>
            </form>
          </section>

          <section className="panel rack-cabinet-panel">
            <div className="rack-cabinet-head">
              <div>
                <h2>Pilih Rak Kosong (40 Loker)</h2>
                <p>
                  {greenCount} rak kosong tersedia (hijau). Rak berwarna merah sudah penuh atau sedang digunakan.
                </p>
              </div>
              <div className="rack-legend">
                <span className="legend-item"><span className="legend-dot available" />Kosong (Bisa Dipilih)</span>
                <span className="legend-item"><span className="legend-dot unavailable" />Penuh / Sedang Digunakan</span>
              </div>
            </div>

            <div className="rack-cabinet-frame">
              <div className="rack-cabinet-label">SMART SHOE CARE · 40 LOCKER STATION</div>
              <div className="rack-cabinet-grid-40">
                {RACK_LIST.map(id => {
                  const isCandidate = emptyCandidates.includes(id);
                  const isOccupied = Boolean(racksMap[id]?.occupied);
                  const green = isCandidate && !isOccupied;
                  const slotClass = [
                    'rack-slot',
                    'rack-slot-40',
                    green ? 'available' : isCandidate && isOccupied ? 'occupied' : 'unavailable',
                  ].join(' ');
                  return (
                    <button
                      key={id}
                      type="button"
                      className={slotClass}
                      disabled={!green || busy}
                      onClick={() => handleSelectEmptyRack(id)}
                    >
                      <span className="rack-slot-top">
                        <span className="rack-name">{id}</span>
                        <span className={green ? 'rack-led on' : 'rack-led'} />
                      </span>
                      <span className="rack-slot-art"><ShoeIcon /></span>
                      <span className="rack-status">
                        {green ? 'KOSONG' : isCandidate && isOccupied ? 'DIPAKAI' : 'PENUH'}
                      </span>
                      <span className="rack-hint">
                        {green
                          ? id === HARDWARE_RACK
                            ? 'ESP32'
                            : 'Tersedia'
                          : isCandidate && isOccupied
                          ? 'Terkunci'
                          : 'Terisi'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="rack-cabinet-note">
              Ketuk salah satu rak hijau yang kosong untuk membuka akses dan mendapatkan token aktivasi 4 digit.
            </p>
          </section>
        </>
      )}

      {view === 'activate' && (
        <section className="panel activate-card">
          <div className="activate-top">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setPendingToken('');
                setPinInput('');
                setMessage('Pilih rak kosong berwarna hijau untuk mulai.');
                setView('select');
              }}
            >
              ← Pilih Rak Lain
            </button>
            <span className="pill online">RAK TERBUKA</span>
          </div>

          <h2>Aktivasi Rak {selectedRack}</h2>
          <p>{message}</p>

          <ol className="activate-steps">
            <li>Rak <b>{selectedRack}</b> dalam keadaan terbuka — <b>masukkan sepatu Anda</b> lalu tutup pintu rak.</li>
            <li>Catat <b>token 4 digit</b> di bawah ini. Token ini hanya <b>1 kali input</b> untuk aktivasi sekaligus menjadi kunci akses rak Anda.</li>
            <li>Setelah diaktivasi, rak akan terkunci dan <b>tidak dapat digunakan orang lain</b> sampai Anda selesai dan membuka rak.</li>
          </ol>

          <div className="token-pin-wrap">
            <small>TOKEN AKTIVASI &amp; AKSES ANDA</small>
            <div className="token-pin">{pendingToken || '----'}</div>
          </div>

          <form className="activate-form" onSubmit={handleActivate}>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={pinInput}
              onChange={e => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Masukkan 4 digit token"
              autoFocus
            />
            <button type="submit" disabled={busy || pinInput.length !== 4}>
              🔒 Aktifkan &amp; Kunci Rak
            </button>
          </form>

          {selectedRack !== HARDWARE_RACK && (
            <p className="hint">
              Catatan: Unit fisik ESP32 saat ini terpasang pada {HARDWARE_RACK}. Rak {selectedRack} berjalan dalam mode simulasi database.
            </p>
          )}
        </section>
      )}

      {view === 'dashboard' && (
        <>
          <section className="toolbar">
            <div>
              <strong>Rak Aktif: {selectedRack}</strong>
              <div className="status-text">{message}</div>
            </div>
            <div className="toolbar-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setView('select');
                  refreshRacks();
                }}
              >
                ← Daftar 40 Rak
              </button>
              <button
                type="button"
                data-welcome-btn="true"
                className="secondary"
                onClick={() => speakWelcome(true)}
              >
                🔊 Ulangi Suara
              </button>
              <button type="button" onClick={() => refreshDashboard(selectedRack)}>
                Perbarui
              </button>
            </div>
          </section>

          <section className="panel session-panel">
            <div className="session-head">
              <div>
                <h2>Kontrol &amp; Sesi {selectedRack}</h2>
                <p>Simpan token 4 digit ini untuk membuka rak ketika sepatu sudah selesai.</p>
              </div>
              <span className={rackLocked ? 'pill offline' : 'pill online'}>
                {rackLocked ? '🔒 TERKUNCI / DIGUNAKAN' : '🔓 TERBUKA / KOSONG'}
              </span>
            </div>

            <div className="session-body">
              <div className="token-pin-wrap compact">
                <small>TOKEN AKSES 4 DIGIT</small>
                <div className="token-pin">{isOwnerSession ? session.token : '----'}</div>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="danger"
                  disabled={busy || !isOwnerSession}
                  onClick={() => sendOwnerCommand('UNLOCK')}
                >
                  🔓 Selesai &amp; Buka Pintu
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || !isOwnerSession}
                  onClick={() => sendOwnerCommand('LOCK')}
                >
                  🔒 Kunci Ulang
                </button>
              </div>
            </div>
            <p className="hint">
              Rak dianggap selesai &amp; kembali kosong (hijau) begitu pintu rak dibuka / tidak terkunci.
            </p>
            {selectedRack !== HARDWARE_RACK && (
              <p className="hint">
                Catatan: Unit fisik ESP32 saat ini terpasang pada {HARDWARE_RACK}. Rak ini berjalan dalam mode simulasi database.
              </p>
            )}
          </section>

          <section className="metrics">
            <article><small>💧 Kelembapan</small><strong>{s.humidity ?? '--'}%</strong><small>Sensor DHT22</small></article>
            <article><small>🌡️ Suhu</small><strong>{s.temperature ?? '--'}°C</strong><small>Suhu dalam box</small></article>
            <article><small>⚙️ Mode</small><strong>{s.mode ?? '--'}</strong><small>Mode perangkat</small></article>
          </section>

          <section className="grid">
            <article className="panel">
              <h2>Smart Shoe Dryer</h2>
              <p>Pengeringan otomatis atau simpan saja.</p>
              <div className="actions">
                <button disabled={busy || !isOwnerSession} onClick={() => sendOwnerCommand('MODE', { mode: 'DRY' })}>
                  ▶ Pengeringan
                </button>
                <button disabled={busy || !isOwnerSession} className="secondary" onClick={() => sendOwnerCommand('MODE', { mode: 'STORE' })}>
                  Simpan saja
                </button>
              </div>
              <dl>
                <dt>Status pengeringan</dt><dd>{s.drying ? 'AKTIF' : 'NONAKTIF'}</dd>
                <dt>Kondisi sepatu</dt><dd>{s.shoe_dry ? 'KERING' : 'BELUM / MENUNGGU'}</dd>
                <dt>Waktu pengeringan</dt><dd>{s.dry_elapsed ?? '--'} detik</dd>
                <dt>Estimasi sisa</dt><dd>{s.dry_eta > 0 ? `${s.dry_eta} menit` : '--'}</dd>
                <dt>Sensor pintu</dt><dd>{s.door_closed ? 'TERTUTUP' : 'TERBUKA / UNKNOWN'}</dd>
              </dl>
            </article>

            <article className="panel">
              <h2>UV Sterilization</h2>
              <p>Status lampu UV-C dan pengaman.</p>
              <dl>
                <dt>Status lampu UV-C</dt><dd>{s.uv ? 'ON' : 'OFF'}</dd>
                <dt>Interlock fisik</dt><dd>{s.uv_interlock_ready ? 'TERVALIDASI' : 'BELUM DIVERIFIKASI'}</dd>
              </dl>
              <div className="warning">
                UV-C tetap harus dikunci OFF sampai seluruh interlock fisik independen dipasang dan diuji. Jangan menyalakan UV-C saat pintu terbuka.
              </div>
            </article>
          </section>

          <section className="panel">
            <h2>Grafik Kelembapan</h2>
            <p>Riwayat sampel per menit (maksimal 60 titik terakhir).</p>
            <div className="history">
              {(data?.history || []).map((x: any) => (
                <div key={x.id}>
                  <span>{new Date(x.recorded_at).toLocaleTimeString('id-ID')}</span>
                  <b>{x.humidity}%</b>
                </div>
              ))}
              {!data?.history?.length && <span>Belum ada data historis.</span>}
            </div>
          </section>
        </>
      )}

      <footer>Smart Shoe Care · ESP32 + DHT22 + Servo + MC-38</footer>
    </main>
  );
}
