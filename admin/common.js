/* JeyMo — fonctions communes aux 3 applis */
(function () {
  const cfg = window.JEYMO_CONFIG || {};
  const J = (window.J = {});
  J.configured = !!(cfg.url && cfg.anonKey && !/xxxx/.test(cfg.url));
  J.sb = J.configured
    ? window.supabase.createClient(cfg.url, cfg.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage },
        realtime: { params: { eventsPerSecond: 5 } }
      })
    : null;

  // ---------- formats ----------
  J.money = (n) => (Math.round(n || 0)).toLocaleString('fr-FR').replace(/ | /g, ' ') + ' F';
  J.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  J.time = (t) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
  J.date = (t) => (t ? new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) + ' · ' + J.time(t) : '');
  J.photo = (u) => (!u ? '' : /^https?:/.test(u) ? u : u.replace(/^\/+/, ''));
  J.initial = (s) => ((s || '?').trim()[0] || '?').toUpperCase();

  // ---------- téléphone → identifiant de connexion ----------
  J.cleanPhone = (p) => {
    let d = String(p || '').replace(/\D/g, '');
    if (d.startsWith('00225')) d = d.slice(5);
    else if (d.startsWith('225') && d.length > 10) d = d.slice(3);
    return d;
  };
  J.phoneOk = (p) => /^\d{10}$/.test(J.cleanPhone(p));
  J.phoneToEmail = (p) => J.cleanPhone(p) + '@tel.jeymo.app';
  J.prettyPhone = (p) => J.cleanPhone(p).replace(/(\d{2})(?=\d)/g, '$1 ').trim();
  J.telUrl = (p) => 'tel:+225' + J.cleanPhone(p);
  J.waUrl = (p, msg) => 'https://wa.me/225' + J.cleanPhone(p) + (msg ? '?text=' + encodeURIComponent(msg) : '');

  // ---------- erreurs lisibles ----------
  J.err = (e) => {
    const m = (e && (e.message || e.error_description || e.msg)) || String(e || 'Erreur');
    if (/Invalid login credentials/i.test(m)) return 'Numéro ou mot de passe incorrect';
    if (/already registered|already exists/i.test(m)) return 'Ce numéro a déjà un compte. Connectez-vous.';
    if (/Password should be at least/i.test(m)) return 'Mot de passe trop court (6 caractères minimum)';
    if (/different from the old|same_password/i.test(m)) return 'Choisissez un mot de passe différent de l’ancien';
    if (/weak|pwned|easy to guess/i.test(m)) return 'Mot de passe trop simple, choisissez-en un autre';
    if (/Email not confirmed/i.test(m)) return 'Compte non activé : désactivez « Confirm email » dans Supabase';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Pas de connexion internet';
    if (/JWT|token/i.test(m)) return 'Session expirée : reconnectez-vous';
    return m.replace(/^.*?ERROR:\s*/, '');
  };

  // ---------- toast ----------
  let tt;
  J.toast = (msg, kind) => {
    let el = document.getElementById('j-toast');
    if (!el) { el = document.createElement('div'); el.id = 'j-toast'; document.body.appendChild(el); }
    el.className = 'toast' + (kind === 'err' ? ' err' : '');
    el.innerHTML = '<i class="' + (kind === 'err' ? 'ph-fill ph-warning-circle' : 'ph-fill ph-check-circle') + '"></i>' + J.esc(msg);
    el.style.display = 'flex';
    clearTimeout(tt);
    tt = setTimeout(() => (el.style.display = 'none'), kind === 'err' ? 3600 : 2000);
  };

  // ---------- liens externes (Wave, OM, téléphone, Google Maps, WhatsApp) ----------
  J.inApp = location.hostname === 'app.jeymo.local';
  J.open = (url) => { if (J.inApp || /^tel:/.test(url)) location.href = url; else window.open(url, '_blank'); };
  J.mapsUrl = (lat, lng, label) =>
    lat != null ? 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng + '&travelmode=driving'
                : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent((label || '') + ' Abidjan');

  // ---------- statuts ----------
  J.STATUS = {
    awaiting_payment: { l: 'En attente de paiement', c: 't-new', i: 'ph-fill ph-hourglass' },
    received: { l: 'Reçue', c: 't-pay', i: 'ph-fill ph-receipt' },
    preparing: { l: 'En cuisine', c: 't-kit', i: 'ph-fill ph-cooking-pot' },
    ready: { l: 'Prête', c: 't-ready', i: 'ph-fill ph-package' },
    on_the_way: { l: 'En route', c: 't-road', i: 'ph-fill ph-moped' },
    delivered: { l: 'Livrée', c: 't-done', i: 'ph-fill ph-check-circle' },
    cancelled: { l: 'Annulée', c: 't-done', i: 'ph-fill ph-x-circle' }
  };
  J.PAY = { wave: 'Wave', om: 'Orange Money', cash: 'Espèces' };
  J.MODE = { delivery: 'Livraison', pickup: 'Retrait', onsite: 'Sur place' };

  // ---------- authentification ----------
  J.signUp = async (name, phone, password) => {
    const { data, error } = await J.sb.auth.signUp({
      email: J.phoneToEmail(phone), password,
      options: { data: { full_name: name.trim(), phone: J.cleanPhone(phone) } }
    });
    if (error) throw error;
    if (!data.session) throw new Error('Email not confirmed');
    return data;
  };
  J.signIn = async (phone, password) => {
    const { data, error } = await J.sb.auth.signInWithPassword({ email: J.phoneToEmail(phone), password });
    if (error) throw error;
    return data;
  };
  J.signOut = () => J.sb.auth.signOut();
  J.me = async () => {
    const { data: { session } } = await J.sb.auth.getSession();
    if (!session) return null;
    const { data, error } = await J.sb.from('profiles').select('*').eq('id', session.user.id).single();
    if (error) throw error;
    if (data && data.must_change_pw) setTimeout(() => J.changePw(true), 50);
    return data;
  };
  J.rpc = async (fn, args) => {
    const { data, error } = await J.sb.rpc(fn, args || {});
    if (error) throw error;
    return data;
  };
  J.q = async (p) => { const { data, error } = await p; if (error) throw error; return data; };

  // ---------- temps réel (avec relance de secours toutes les 25 s) ----------
  J.live = (name, tables, onChange) => {
    let ch = J.sb.channel(name + '-' + Math.random().toString(36).slice(2, 7));
    tables.forEach((t) => {
      const o = { event: '*', schema: 'public', table: t.table || t };
      if (t.filter) o.filter = t.filter;
      ch = ch.on('postgres_changes', o, (p) => onChange(p));
    });
    ch.subscribe();
    const iv = setInterval(() => onChange(null), 25000);
    return () => { clearInterval(iv); J.sb.removeChannel(ch); };
  };

  // ---------- carte (OpenStreetMap) ----------
  J.ABIDJAN = [5.3364, -4.0267];
  J.map = (el, center, zoom) => {
    const m = L.map(el, { zoomControl: true, attributionControl: true, fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false }).setView(center || J.ABIDJAN, zoom || 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap'
    }).addTo(m);
    setTimeout(() => { try { if (document.body.contains(el) && m._mapPane) m.invalidateSize(false); } catch (e) {} }, 200);
    return m;
  };
  J.pin = (color, icon) =>
    L.divIcon({
      className: 'jpin',
      html: '<div style="width:30px;height:30px;border-radius:50% 50% 50% 4px;transform:rotate(-45deg);background:' + color +
        ';display:flex;align-items:center;justify-content:center;box-shadow:0 4px 10px -3px rgba(0,0,0,.45)"><i class="' + icon +
        '" style="transform:rotate(45deg);color:#fff;font-size:15px"></i></div>',
      iconSize: [30, 30], iconAnchor: [15, 30]
    });
  J.geo = () =>
    new Promise((ok, ko) => {
      if (!navigator.geolocation) return ko(new Error('GPS indisponible'));
      navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }),
        (e) => ko(new Error(e.code === 1 ? 'Autorisez la localisation pour JeyMo' : 'Position introuvable, réessayez dehors')),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    });

  // ---------- commune à partir d'une position ----------
  const inRing = (x, y, r) => { let c = false; for (let i = 0, k = r.length - 1; i < r.length; k = i++) { const xi = r[i][0], yi = r[i][1], xk = r[k][0], yk = r[k][1]; if ((yi > y) !== (yk > y) && x < (xk - xi) * (y - yi) / (yk - yi) + xi) c = !c; } return c; };
  J.zoneAt = (lat, lng, zones) => (zones || []).filter((z) => z.active !== false && Array.isArray(z.area) && z.area.some((r) => inRing(lng, lat, r))).sort((a, b) => a.fee - b.fee)[0] || null;
  // adresse lisible (OpenStreetMap / Nominatim), sans bloquer si indisponible
  J.reverse = async (lat, lng) => {
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=fr&lat=' + lat + '&lon=' + lng);
      const j = await r.json(); const a = j.address || {};
      const parts = [a.neighbourhood || a.quarter || a.suburb || a.hamlet || a.village, a.road, a.house_number && a.road ? a.house_number : null].filter(Boolean);
      const uniq = parts.filter((v, i) => parts.indexOf(v) === i);
      return uniq.join(', ') || (j.display_name || '').split(',').slice(0, 2).join(',');
    } catch (e) { return ''; }
  };

  // ---------- écran « serveur non configuré » ----------

  // ---------- Mot de passe : oublié / changer (fenêtre commune aux 3 applis) ----------
  function pwBox(html, closable) {
    J.closePw();
    const ov = document.createElement('div'); ov.className = 'pwov'; ov.id = 'pwov';
    ov.innerHTML = '<div class="pwcard">' + (closable ? '<button class="pwx" data-pw="close" aria-label="Fermer"><i class="ph ph-x"></i></button>' : '') + html + '</div>';
    document.body.appendChild(ov);
    const first = ov.querySelector('input'); if (first) setTimeout(() => first.focus(), 60);
    return ov;
  }
  J.closePw = () => { const o = document.getElementById('pwov'); if (o) o.remove(); };
  const shopPhone = async () => { try { const { data } = await J.sb.from('settings').select('support_phone').single(); return (data && data.support_phone) || ''; } catch (e) { return ''; } };

  J.forgotPw = (prefill) => {
    const ov = pwBox('<i class="ph-fill ph-key pwic"></i><h2>Mot de passe oublié</h2>' +
      '<p>Indiquez le numéro de votre compte. La boutique vous enverra un <b>mot de passe provisoire</b> par WhatsApp ou SMS, puis vous en choisirez un nouveau.</p>' +
      '<input class="pwin" data-pwf="phone" type="tel" inputmode="numeric" placeholder="Numéro (07 07 12 34 56)" value="' + J.esc(prefill || '') + '">' +
      '<button class="pwgo" data-pw="send">Envoyer la demande</button>', true);
    ov.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-pw]'); if (!b) { if (ev.target === ov) J.closePw(); return; }
      if (b.dataset.pw === 'close') return J.closePw();
      if (b.dataset.pw === 'wa') return J.open(J.waUrl(b.dataset.v, 'Bonjour JeyMo Food, j’ai oublié le mot de passe de mon compte (' + b.dataset.me + ').'));
      if (b.dataset.pw !== 'send') return;
      const ph = ov.querySelector('[data-pwf=phone]').value;
      if (!J.phoneOk(ph)) return J.toast('Numéro à 10 chiffres', 'err');
      b.disabled = true; b.textContent = 'Envoi…';
      try {
        await J.rpc('request_password_reset', { p_phone: J.cleanPhone(ph) });
        const sp = await shopPhone();
        ov.querySelector('.pwcard').innerHTML = '<button class="pwx" data-pw="close" aria-label="Fermer"><i class="ph ph-x"></i></button><i class="ph-fill ph-check-circle pwic ok"></i><h2>Demande envoyée</h2>' +
          '<p>Si ce numéro a un compte, la boutique va vous envoyer un mot de passe provisoire au <b>' + J.esc(J.prettyPhone(J.cleanPhone(ph))) + '</b>. Connectez-vous avec, puis choisissez votre nouveau mot de passe.</p>' +
          (sp ? '<button class="pwgo wa" data-pw="wa" data-v="' + J.esc(sp) + '" data-me="' + J.esc(J.prettyPhone(J.cleanPhone(ph))) + '"><i class="ph-fill ph-whatsapp-logo"></i>Prévenir la boutique sur WhatsApp</button>' : '') +
          '<button class="pwgo ghost" data-pw="close">J’ai compris</button>';
      } catch (e) { J.toast(J.err(e), 'err'); b.disabled = false; b.textContent = 'Envoyer la demande'; }
    });
  };

  J.changePw = (forced) => {
    if (forced && document.getElementById('pwov')) return;
    const ov = pwBox('<i class="ph-fill ph-lock-key pwic"></i><h2>' + (forced ? 'Choisissez votre nouveau mot de passe' : 'Changer mon mot de passe') + '</h2>' +
      (forced ? '<p>Vous êtes connecté avec un mot de passe provisoire. Pour votre sécurité, choisissez-en un nouveau.</p>' : '') +
      '<input class="pwin" data-pwf="a" type="password" placeholder="Nouveau mot de passe (6 caractères min.)" autocomplete="new-password">' +
      '<input class="pwin" data-pwf="b" type="password" placeholder="Confirmez le mot de passe" autocomplete="new-password">' +
      '<label class="pwshow"><input type="checkbox" data-pwf="show"> Afficher</label>' +
      '<button class="pwgo" data-pw="save">Enregistrer</button>', !forced);
    ov.querySelector('[data-pwf=show]').addEventListener('change', (ev) => ov.querySelectorAll('.pwin').forEach((i) => (i.type = ev.target.checked ? 'text' : 'password')));
    ov.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-pw]'); if (!b) return;
      if (b.dataset.pw === 'close') return J.closePw();
      const a = ov.querySelector('[data-pwf=a]').value, c = ov.querySelector('[data-pwf=b]').value;
      if (a.length < 6) return J.toast('6 caractères minimum', 'err');
      if (a !== c) return J.toast('Les deux mots de passe ne sont pas identiques', 'err');
      if (/^(\d)\1+$/.test(a) || a === '123456') return J.toast('Mot de passe trop simple', 'err');
      b.disabled = true;
      try {
        const { error } = await J.sb.auth.updateUser({ password: a }); if (error) throw error;
        await J.rpc('password_changed');
        J.closePw(); J.toast('Mot de passe enregistré');
      } catch (e) { J.toast(J.err(e), 'err'); b.disabled = false; }
    });
  };

  J.notConfigured = (root) => {
    root.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:30px;font-family:Manrope,sans-serif;text-align:center">' +
      '<div><div style="font-size:46px;color:#F26A1B"><i class="ph-fill ph-plugs"></i></div><h2 style="font-family:Sora">Serveur non configuré</h2>' +
      '<p style="color:#8A7E72">Renseignez l’adresse et la clé publique Supabase dans <b>config.js</b>.</p></div></div>';
  };
})();
