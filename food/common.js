/* JeyMo — fonctions communes aux 3 applis */
(function () {
  const cfg = window.JEYMO_CONFIG || {};
  const J = (window.J = {});
  J.configured = !!(cfg.url && cfg.anonKey && !/xxxx/.test(cfg.url));
  // Page de test : chaque appli garde sa propre session (?profil=client|livreur|admin)
  J.profil = (new URLSearchParams(location.search).get('profil') || '').replace(/[^a-z]/g, '').slice(0, 12);
  J.sb = J.configured
    ? window.supabase.createClient(cfg.url, cfg.anonKey, {
        auth: Object.assign({ persistSession: true, autoRefreshToken: true, storage: window.localStorage }, J.profil ? { storageKey: 'jeymo-test-' + J.profil } : {}),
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


  // ---------- Réclamations : formulaire commun (client + livreur) ----------
  J.errs = [];
  window.addEventListener('error', (ev) => { J.errs.push({ t: new Date().toISOString(), m: String(ev.message || '').slice(0, 200), s: String(ev.filename || '').split('/').pop() + ':' + (ev.lineno || '') }); J.errs = J.errs.slice(-6); });
  window.addEventListener('unhandledrejection', (ev) => { const r = ev.reason; J.errs.push({ t: new Date().toISOString(), m: String((r && r.message) || r || '').slice(0, 200) }); J.errs = J.errs.slice(-6); });
  J.BUILD = 202612112233; // remplacé automatiquement à la publication
  J.appVersion = J.BUILD || null;
  fetch('manifest.json', { cache: 'no-store' }).then((r) => r.json()).then((m) => { if (!J.appVersion) J.appVersion = m.web; }).catch(() => {});
  // Quand on revient dans l'appli : si une version plus récente a été téléchargée, on recharge (sauf saisie en cours)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !J.BUILD) return;
    fetch('manifest.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()).then((m) => {
      const busy = document.getElementById('pwov') || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
      if (m.web > J.BUILD && !busy) location.reload();
    }).catch(() => {});
  });
  J.verLabel = () => { const v = String(J.appVersion || ''); return v.length === 12 ? v.slice(6, 8) + '/' + v.slice(4, 6) + ' ' + v.slice(8, 10) + 'h' + v.slice(10, 12) : v; };
  J.ding = () => { try { navigator.vibrate && navigator.vibrate([250, 120, 250]); const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(0.25, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.9); o.start(); o.stop(a.currentTime + 0.9); } catch (e) {} };
  J.KIND = { bug: 'Bug de l’application', payment: 'Paiement', order: 'Ma commande', other: 'Autre' };
  J.TSTATUS = { open: { l: 'Envoyée', c: 't-new' }, in_progress: { l: 'En cours', c: 't-kit' }, resolved: { l: 'Résolue', c: 't-done' } };

  J.compress = (file, max = 1400, q = 0.8) => new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? res(b) : rej(new Error('Image illisible'))), 'image/jpeg', q);
    };
    img.onerror = () => rej(new Error('Image illisible')); img.src = url;
  });
  J.uploadProof = async (file) => {
    const { data } = await J.sb.auth.getSession(); const uid = data && data.session && data.session.user.id;
    if (!uid) throw new Error('Connectez-vous');
    const blob = await J.compress(file), path = uid + '/' + Date.now() + '.jpg';
    const { error } = await J.sb.storage.from('proofs').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    return path;
  };
  J.proofUrl = async (path) => {
    const { data, error } = await J.sb.storage.from('proofs').createSignedUrl(path, 3600);
    if (error) throw error; return data.signedUrl;
  };

  // opts : { kind, order, app, view, onDone }
  J.report = (opts = {}) => {
    const o = opts.order || null, pay = opts.kind === 'payment';
    let kind = opts.kind || 'bug', file = null;
    const kinds = () => pay ? '' : '<div class="rkinds">' + ['bug', 'order', 'payment', 'other'].filter((k) => o || k !== 'payment').map((k) => '<button type="button" class="rk' + (k === kind ? ' on' : '') + '" data-pw="kind" data-v="' + k + '">' + J.KIND[k] + '</button>').join('') + '</div>';
    const html = () => '<i class="ph-fill ' + (pay ? 'ph-receipt' : 'ph-lifebuoy') + ' pwic"></i><h2>' + (pay ? 'Faire vérifier mon paiement' : 'Signaler un problème') + '</h2>' +
      (o ? '<p>Commande <b>' + J.esc(o.code) + '</b> · ' + J.money(o.total) + '</p>' : '<p>Expliquez ce qui se passe : la boutique vous répond dans l’appli.</p>') +
      kinds() +
      (pay || kind === 'payment' ? '<input class="pwin" data-pwf="ref" placeholder="Identifiant de la transaction (dans votre reçu)" autocomplete="off">' +
        '<input class="pwin" data-pwf="payer" type="tel" inputmode="numeric" placeholder="Numéro qui a payé">' : '') +
      '<textarea class="pwin pwta" data-pwf="msg" placeholder="' + (pay || kind === 'payment' ? 'Heure du paiement, montant, ce que vous voyez… (facultatif)' : kind === 'bug' ? 'Que faisiez-vous ? Qu’est-ce qui ne marche pas ?' : 'Votre message') + '"></textarea>' +
      '<label class="rfile"><input type="file" accept="image/*" data-pwf="file" hidden><i class="ph ph-camera"></i><span>' + (pay || kind === 'payment' ? 'Ajouter la capture du reçu' : 'Ajouter une capture d’écran (facultatif)') + '</span></label>' +
      '<button class="pwgo" data-pw="send">Envoyer</button>';
    const ov = pwBox(html(), true), card = ov.querySelector('.pwcard');
    const keep = () => { const v = {}; card.querySelectorAll('[data-pwf]').forEach((i) => { if (i.type !== 'file') v[i.dataset.pwf] = i.value; }); return v; };
    const redraw = () => { const v = keep(); card.innerHTML = '<button class="pwx" data-pw="close" aria-label="Fermer"><i class="ph ph-x"></i></button>' + html(); Object.entries(v).forEach(([k, x]) => { const i = card.querySelector('[data-pwf=' + k + ']'); if (i) i.value = x; }); bindFile(); };
    const bindFile = () => {
      const fi = card.querySelector('[data-pwf=file]');
      fi.addEventListener('change', () => { file = fi.files[0] || null; const sp = card.querySelector('.rfile span'); if (file) { sp.textContent = '✓ ' + file.name.slice(0, 32); card.querySelector('.rfile').classList.add('ok'); } });
      if (file) { card.querySelector('.rfile span').textContent = '✓ ' + file.name.slice(0, 32); card.querySelector('.rfile').classList.add('ok'); }
    };
    bindFile();
    ov.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-pw]'); if (!b) return;
      if (b.dataset.pw === 'close') return J.closePw();
      if (b.dataset.pw === 'kind') { kind = b.dataset.v; return redraw(); }
      if (b.dataset.pw === 'done') { J.closePw(); return opts.onDone && opts.onDone(); }
      if (b.dataset.pw !== 'send') return;
      const v = keep(), k = pay ? 'payment' : kind, msg = (v.msg || '').trim();
      if (k === 'payment' && (v.ref || '').trim().length < 4) return J.toast('Indiquez l’identifiant de la transaction', 'err');
      if (k === 'payment' && v.payer && !J.phoneOk(v.payer)) return J.toast('Numéro à 10 chiffres', 'err');
      if (k !== 'payment' && msg.length < 5) return J.toast('Décrivez le problème en quelques mots', 'err');
      b.disabled = true; b.textContent = 'Envoi…';
      try {
        const path = file ? await J.uploadProof(file) : null;
        const meta = { app: opts.app || '', view: opts.view || '', version: J.appVersion, ua: navigator.userAgent.slice(0, 220), ecran: screen.width + 'x' + screen.height, enLigne: navigator.onLine, inApp: J.inApp, heure: new Date().toISOString(), erreurs: J.errs };
        const t = await J.rpc('create_ticket', { p_kind: k, p_message: msg, p_order: o ? o.id : null, p_pay_ref: (v.ref || '').trim() || null, p_payer_phone: v.payer ? J.cleanPhone(v.payer) : null, p_photo_path: path, p_meta: meta });
        card.innerHTML = '<i class="ph-fill ph-check-circle pwic ok"></i><h2>Demande envoyée</h2><p>Numéro de suivi <b>' + J.esc(t.code) + '</b>.<br>' +
          (k === 'payment' ? 'La boutique recherche votre paiement dans son historique. Votre commande reste en attente, elle n’est pas annulée.' : 'La boutique vous répond ici, dans « Aide & réclamations ».') + '</p><button class="pwgo" data-pw="done">OK</button>';
      } catch (e) { J.toast(J.err(e), 'err'); b.disabled = false; b.textContent = 'Envoyer'; }
    });
  };


  // Liste « Mes demandes » en fenêtre (utilisée par l'appli livreur)
  J.helpCenter = async (app) => {
    const ov = pwBox('<i class="ph-fill ph-lifebuoy pwic"></i><h2>Aide & réclamations</h2><div class="hlist"><p>Chargement…</p></div><button class="pwgo" data-pw="new">Nouvelle demande</button>', true);
    const paint = async () => {
      let t = [];
      try { const { data } = await J.sb.auth.getSession(); t = await J.q(J.sb.from('tickets').select('*').eq('user_id', data.session.user.id).order('created_at', { ascending: false }).limit(15)); } catch (e) {}
      const box = ov.querySelector('.hlist'); if (!box) return;
      box.innerHTML = t.length ? t.map((x) => '<div class="hrow"><div><b>' + J.esc(x.code) + ' · ' + J.KIND[x.kind] + '</b><span class="stag ' + J.TSTATUS[x.status].c + '">' + J.TSTATUS[x.status].l + '</span></div>' +
        (x.message ? '<p>' + J.esc(x.message) + '</p>' : '') + (x.reply ? '<p class="hrep"><b>Boutique :</b> ' + J.esc(x.reply) + '</p>' : '') + '</div>').join('') : '<p>Aucune demande pour l’instant.</p>';
    };
    paint();
    ov.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-pw]'); if (!b) return;
      if (b.dataset.pw === 'close') return J.closePw();
      if (b.dataset.pw === 'new') J.report({ kind: 'bug', app, view: 'aide' });
    });
  };

  J.notConfigured = (root) => {
    root.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:30px;font-family:Manrope,sans-serif;text-align:center">' +
      '<div><div style="font-size:46px;color:#F26A1B"><i class="ph-fill ph-plugs"></i></div><h2 style="font-family:Sora">Serveur non configuré</h2>' +
      '<p style="color:#8A7E72">Renseignez l’adresse et la clé publique Supabase dans <b>config.js</b>.</p></div></div>';
  };
})();
