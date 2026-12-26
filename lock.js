// App-Sperre. Läuft vor allem anderen, damit beim Start nichts zu sehen ist.
// Sie ist ein Sichtschutz: Die Daten selbst werden dadurch nicht verschlüsselt.
const Lock = (() => {
  const KEY = 'sperre', AWAY = 5 * 60000;
  let c = null, left = 0; try { c = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  const save = () => { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); };
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))), raw = s => Uint8Array.from(atob(s), x => x.charCodeAt(0)), rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const hash = async (pin, salt) => b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: raw(salt), iterations: 600000 }, await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']), 256));
  const L = {
    on: () => !!c, locked: () => document.body.classList.contains('locked'), bio: () => !!c?.cred,
    canBio: async () => { try { return !window.claude && !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; } },
    async set(pin) { const salt = b64(rnd(16)); c = { ...c, salt, hash: await hash(pin, salt), bad: 0, until: 0 }; save(); },
    off() { c = null; save(); },
    wait: () => Math.max(0, Math.ceil(((c?.until || 0) - Date.now()) / 1000)),
    async check(pin) {
      if (L.wait()) return false; const ok = await hash(pin, c.salt) === c.hash;
      if (ok) { c.bad = 0; c.until = 0; } else if (++c.bad >= 5) c.until = Date.now() + Math.min(3600, 30 * 2 ** (c.bad - 5)) * 1000;
      save(); return ok;
    },
    async addBio() { const k = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { name: 'M.A.R.I.A.N. 3.0' }, user: { id: rnd(16), name: 'App-Sperre', displayName: 'App-Sperre' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60000 } }); c.cred = b64(k.rawId); save(); },
    dropBio() { delete c.cred; save(); },
    async askBio() { try { return !!await navigator.credentials.get({ publicKey: { challenge: rnd(32), allowCredentials: [{ type: 'public-key', id: raw(c.cred), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } }); } catch { return false; } },
    lock() { if (!c) return; document.body.classList.add('locked'); L.show?.(); },
    open() { document.body.classList.remove('locked'); },
    show: null,
  };
  if (c) document.body.classList.add('locked');
  document.addEventListener('visibilitychange', () => { if (document.hidden) left = Date.now(); else if (c && left && Date.now() - left > AWAY) L.lock(); });
  return L;
})();
