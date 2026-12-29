'use client';
import { useEffect, useRef, useState } from 'react';

const RACKS = ['RAK-01','RAK-02','RAK-03'];
const WELCOME_TEXT = 'Selamat datang di Smart Shoes, silakan masukkan sepatu ke dalam rak.';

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
  const [rack,setRack] = useState('RAK-01');
  const [data,setData] = useState<any>(null);
  const [token,setToken] = useState('');
  const [message,setMessage] = useState('Menghubungkan ke Smart Shoe Care...');
  const [busy,setBusy] = useState(false);
  const [voiceState,setVoiceState] = useState<'idle'|'playing'|'blocked'|'played'>('idle');
  const refreshingRef = useRef(false);
  const welcomePlayedRef = useRef(false);

  function speakWelcome(force = false) {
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
        if (!welcomePlayedRef.current) {
          setVoiceState('blocked');
        }
      };

      window.speechSynthesis.speak(utterance);

      // Detect Chrome/Safari silently blocking autoplay without throwing error.
      setTimeout(() => {
        if (!welcomePlayedRef.current && !window.speechSynthesis.speaking) {
          setVoiceState('blocked');
        }
      }, 600);
    } catch {
      setVoiceState('blocked');
    }
  }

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

    // Attempt immediately on open, and retry once voices finish loading.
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
  }, []);

  async function refresh() {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    try {
      const r = await fetch(`/api/dashboard/${rack}`, { cache: 'no-store' });
      const j = await r.json(); if (!r.ok || !j.success) throw new Error(j.message || 'Gagal mengambil data');
      setData(j); setMessage(j.status.online ? 'ESP32 terhubung' : 'ESP32 offline');
    } catch(e:any) { setMessage(e.message); } finally { refreshingRef.current = false; }
  }
  useEffect(() => { refresh(); const t=setInterval(refresh,2000); return ()=>clearInterval(t); }, [rack]);

  async function command(type:string, extra:any={}) {
    setBusy(true);
    try {
      const r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rackId:rack,type,...extra})});
      const j=await r.json(); if(!r.ok) throw new Error(j.message || 'Perintah gagal');
      setMessage(j.message); setToken(''); setTimeout(refresh,800); setTimeout(refresh,2500);
    } catch(e:any) { setMessage(e.message); } finally { setBusy(false); }
  }
  async function newToken() {
    setBusy(true);
    try {
      const r=await fetch('/api/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rackId:rack})});
      const j=await r.json(); if(!r.ok) throw new Error(j.message);
      setData((d:any)=>({...d,token:{token:j.token,purpose:j.purpose}})); setMessage('Token baru berhasil dibuat');
    } catch(e:any) { setMessage(e.message); } finally { setBusy(false); }
  }
  const s=data?.status || {};
  return <main className="shell">
    <header><div><div className="eyebrow">SMART SHOE DRYER & STERILIZER</div><h1>Smart Shoe Care 👟</h1><p>Monitoring, pengeringan, dan pengaturan perangkat IoT.</p></div><span className={s.online?'pill online':'pill offline'}>{s.online?'ESP32 ONLINE':'ESP32 OFFLINE'}</span></header>
    <section className="toolbar"><label>Pilih rak<select value={rack} onChange={e=>setRack(e.target.value)}>{RACKS.map(x=><option key={x}>{x}</option>)}</select></label><span>{message}</span><div className="toolbar-actions"><button type="button" data-welcome-btn="true" className="secondary" onClick={()=>speakWelcome(true)}>{voiceState === 'playing' ? '🔊 Memutar...' : voiceState === 'blocked' ? '🔊 Putar Sambutan' : '🔊 Ulangi Suara'}</button><button type="button" onClick={refresh}>Perbarui</button></div></section>
    {voiceState === 'blocked' && <div className="voice-banner" data-welcome-btn="true" onClick={()=>speakWelcome(true)}><span>🔊 Browser memblokir suara otomatis. Ketuk di mana saja atau klik tombol ini untuk memutar sambutan.</span><button type="button" data-welcome-btn="true">Putar</button></div>}
    <section className="metrics">
      <article><small>💧 Kelembapan</small><strong>{s.humidity ?? '--'}%</strong><small>Sensor DHT22</small></article>
      <article><small>🌡️ Suhu</small><strong>{s.temperature ?? '--'}°C</strong><small>Suhu dalam box</small></article>
      <article><small>⚙️ Mode</small><strong>{s.mode ?? '--'}</strong><small>Mode perangkat</small></article>
    </section>
    <section className="grid">
      <article className="panel"><h2>Smart Shoe Dryer</h2><p>Pengeringan otomatis atau simpan saja.</p><div className="actions"><button disabled={busy} onClick={()=>command('MODE',{mode:'DRY'})}>▶ Pengeringan</button><button disabled={busy} className="secondary" onClick={()=>command('MODE',{mode:'STORE'})}>Simpan saja</button></div>
      <dl><dt>Status pengeringan</dt><dd>{s.drying?'AKTIF':'NONAKTIF'}</dd><dt>Kondisi sepatu</dt><dd>{s.shoe_dry?'KERING':'BELUM / MENUNGGU'}</dd><dt>Waktu pengeringan</dt><dd>{s.dry_elapsed ?? '--'} detik</dd><dt>Estimasi sisa</dt><dd>{s.dry_eta > 0 ? `${s.dry_eta} menit`:'--'}</dd><dt>Sensor pintu</dt><dd>{s.door_closed?'TERTUTUP':'TERBUKA / UNKNOWN'}</dd></dl></article>
      <article className="panel"><h2>UV Sterilization</h2><p>Status lampu UV-C dan pengaman.</p><dl><dt>Status lampu UV-C</dt><dd>{s.uv?'ON':'OFF'}</dd><dt>Interlock fisik</dt><dd>{s.uv_interlock_ready?'TERVALIDASI':'BELUM DIVERIFIKASI'}</dd></dl><div className="warning">UV-C tetap harus dikunci OFF sampai seluruh interlock fisik independen dipasang dan diuji. Jangan menyalakan UV-C saat pintu terbuka.</div></article>
    </section>
    <section className="panel"><h2>Door Access Token</h2><p>Token sekali pakai untuk membuka pintu rak.</p><div className="token">{data?.token?.token || 'Belum ada token aktif'}</div><div className="actions"><button disabled={busy} onClick={newToken}>Token baru</button><input value={token} maxLength={8} onChange={e=>setToken(e.target.value.toUpperCase())} placeholder="Masukkan token 8 karakter"/><button disabled={busy || token.length!==8} onClick={()=>command('UNLOCK',{token})}>🔓 Buka pintu</button><button disabled={busy} className="danger" onClick={()=>command('LOCK')}>Tutup & kunci</button></div><p className="hint">Alur: buat/masukkan token → buka pintu → masukkan sepatu → tutup pintu → kunci.</p></section>
    <section className="panel"><h2>Grafik Kelembapan</h2><p>Riwayat sampel per menit (maksimal 60 titik terakhir).</p><div className="history">{(data?.history||[]).map((x:any)=><div key={x.id}><span>{new Date(x.recorded_at).toLocaleTimeString('id-ID')}</span><b>{x.humidity}%</b></div>)}{!data?.history?.length && <span>Belum ada data historis.</span>}</div></section>
    <footer>Smart Shoe Care · ESP32 + DHT22 + Servo + MC-38</footer>
  </main>;
}
