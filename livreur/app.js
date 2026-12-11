/* JeyMo — appli Livreur */
(function () {
  const root = document.getElementById('root');
  if (!J.configured) return J.notConfigured(root);
  const sb = J.sb, e = J.esc;
  const S = { view: 'loading', tab: 'active', me: null, orders: [], items: {}, pos: null, sheet: null, cash: true, authTab: 'login', busy: false };
  const f = {};
  let unlive = null, watchId = null, lastPush = 0, map = null, myMarker = null, known = new Set(), first = true;

  async function load() {
    const since = new Date(); since.setHours(0, 0, 0, 0);
    const orders = await J.q(sb.from('orders').select('*').eq('driver_id', S.me.id).or('status.in.(received,preparing,ready,on_the_way),updated_at.gte.' + since.toISOString()).order('created_at'));
    const ids = orders.map((o) => o.id);
    const items = ids.length ? await J.q(sb.from('order_items').select('order_id,name,qty').in('order_id', ids)) : [];
    S.items = {}; items.forEach((i) => (S.items[i.order_id] = S.items[i.order_id] || []).push(i));
    const fresh = orders.filter((o) => !known.has(o.id) && o.status !== 'delivered');
    if (!first && fresh.length) { J.toast('Nouvelle course : ' + fresh.map((o) => o.code).join(', ')); if (navigator.vibrate) navigator.vibrate([300, 120, 300]); }
    known = new Set(orders.map((o) => o.id)); first = false;
    S.orders = orders;
  }

  async function boot() {
    render();
    try {
      S.me = await J.me().catch(() => null);
      if (!S.me) { S.view = 'auth'; return render(); }
      if (S.me.role !== 'driver') { S.view = 'pending'; render(); return pollRole(); }
      await load(); S.view = 'app'; render();
      if (S.me.is_online) startGps();
      unlive = J.live('driver', [{ table: 'orders', filter: 'driver_id=eq.' + S.me.id }], async () => { try { await load(); if (!S.sheet) render(); } catch (err) {} });
    } catch (err) { S.view = 'error'; S.error = J.err(err); render(); }
  }
  function pollRole() { setTimeout(async () => { try { const me = await J.me(); if (me && me.role === 'driver') { S.me = me; boot(); } else pollRole(); } catch (e) { pollRole(); } }, 15000); }

  // ---------- GPS ----------
  function startGps() {
    if (!navigator.geolocation || watchId != null) return;
    watchId = navigator.geolocation.watchPosition(async (p) => {
      S.pos = { lat: p.coords.latitude, lng: p.coords.longitude };
      if (myMarker) myMarker.setLatLng([S.pos.lat, S.pos.lng]);
      if (Date.now() - lastPush > 20000) { lastPush = Date.now(); try { await J.rpc('push_location', { p_lat: S.pos.lat, p_lng: S.pos.lng }); } catch (e) {} }
    }, (err) => { if (err.code === 1) J.toast('Autorisez la localisation pour que les clients vous suivent', 'err'); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  }
  function stopGps() { if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me && S.me.is_online) { lastPush = 0; } });

  // ---------- actions ----------
  async function run(fn, ok) { if (S.busy) return; S.busy = true; try { await fn(); if (ok) J.toast(ok); } catch (err) { J.toast(J.err(err), 'err'); } S.busy = false; render(); }
  const A = {
    tab: (el) => { S[el.dataset.k] = el.dataset.v; render(); },
    async auth() {
      const su = S.authTab === 'signup';
      if (!J.phoneOk(f.phone)) return J.toast('Numéro à 10 chiffres', 'err');
      if ((f.pw || '').length < 6) return J.toast('Mot de passe : 6 caractères minimum', 'err');
      if (su && (f.name || '').trim().length < 2) return J.toast('Indiquez votre nom', 'err');
      try { if (su) await J.signUp(f.name, f.phone, f.pw); else await J.signIn(f.phone, f.pw); f.pw = ''; S.view = 'loading'; boot(); } catch (err) { J.toast(J.err(err), 'err'); }
    },
    forgot: () => J.forgotPw(f.phone),
    chpw: () => J.changePw(false),
    async logout() { if (S.me && S.me.is_online && S.me.role === 'driver') { try { await J.rpc('set_online', { p_online: false }); } catch (e) {} } stopGps(); if (unlive) unlive(); await J.signOut(); location.reload(); },
    online: () => run(async () => {
      S.me = await J.rpc('set_online', { p_online: !S.me.is_online });
      if (S.me.is_online) { startGps(); try { const p = await J.geo(); S.pos = p; lastPush = Date.now(); await J.rpc('push_location', { p_lat: p.lat, p_lng: p.lng }); } catch (e) { J.toast(J.err(e), 'err'); } }
      else stopGps();
    }, S.me.is_online ? 'Vous êtes hors ligne' : 'Vous êtes en ligne'),
    start: (el) => run(async () => { await J.rpc('set_order_status', { p_order: +el.dataset.id, p_status: 'on_the_way' }); await load(); if (!S.me.is_online) { S.me = await J.rpc('set_online', { p_online: true }); startGps(); } }, 'Course démarrée : le client vous suit'),
    deliver: (el) => { const o = S.orders.find((x) => x.id == el.dataset.id); S.sheet = o; S.cash = true; render(); },
    cashTog: () => { S.cash = !S.cash; render(); },
    closeSheet: () => { S.sheet = null; render(); },
    confirm: () => { const o = S.sheet; run(async () => { await J.rpc('set_order_status', { p_order: o.id, p_status: 'delivered', p_cash: o.pay_method === 'cash' ? S.cash : null }); S.sheet = null; await load(); }, 'Livraison confirmée'); },
    nav: (el) => { const o = S.orders.find((x) => x.id == el.dataset.id); J.open(J.mapsUrl(o.lat, o.lng, o.zone_name + ' ' + o.address)); },
    call: (el) => J.open(J.telUrl(el.dataset.v)),
    wa: (el) => J.open(J.waUrl(el.dataset.v, 'Bonjour, c’est votre livreur JeyMo pour la commande ' + el.dataset.code)),
    refresh: () => run(load, 'Actualisé'),
    pw: () => { S.showPw = !S.showPw; render(); }
  };

  // ---------- rendu ----------
  const today = (o) => new Date(o.updated_at).toDateString() === new Date().toDateString();
  function render() {
    if (map) { map.remove(); map = null; myMarker = null; }
    let h;
    if (S.view === 'loading') h = wrap('<div class="emptyv"><i class="ph ph-spinner"></i><p>Chargement…</p></div>');
    else if (S.view === 'error') h = wrap('<div class="emptyv"><i class="ph ph-wifi-x"></i><p>' + e(S.error) + '</p><button class="btn btn-g" onclick="location.reload()">Réessayer</button></div>');
    else if (S.view === 'auth') h = vAuth();
    else if (S.view === 'pending') h = wrap('<div class="emptyv" style="padding-top:80px"><i class="ph-fill ph-hourglass-medium" style="color:var(--gold)"></i><h2 class="disp" style="margin:12px 0 6px">Compte en attente</h2><p>Bonjour ' + e(S.me.full_name) + '. L’administrateur JeyMo doit activer votre compte livreur. Cette page se met à jour toute seule.</p><button class="btn btn-o" data-act="logout" style="margin-top:16px">Se déconnecter</button></div>');
    else h = vApp();
    root.innerHTML = h;
    Object.entries(f).forEach(([k, v]) => { const el = root.querySelector('[data-f="' + k + '"]'); if (el && v != null) el.value = v; });
    if (S.view === 'app' && S.tab === 'active') mountMap();
  }
  const wrap = (x) => '<div class="dvr app-scr"><div class="scr">' + x + '</div></div>';

  function vAuth() {
    const su = S.authTab === 'signup';
    return wrap('<div style="padding:40px 22px"><div style="text-align:center;margin-bottom:24px"><img src="assets/logo-jeymo.jpg" alt="" style="width:62px;height:62px;border-radius:18px"><h1 class="disp" style="font-size:22px;margin-top:10px">JeyMo Livreur</h1></div>' +
      '<div class="tabs"><button class="tab' + (su ? '' : ' on') + '" data-act="tab" data-k="authTab" data-v="login">Connexion</button><button class="tab' + (su ? ' on' : '') + '" data-act="tab" data-k="authTab" data-v="signup">Créer mon compte</button></div>' +
      (su ? '<input class="sel" data-f="name" placeholder="Nom complet" style="margin-bottom:10px">' : '') +
      '<input class="sel" data-f="phone" type="tel" inputmode="numeric" placeholder="Numéro de téléphone" style="margin-bottom:10px">' +
      '<div style="position:relative"><input class="sel" data-f="pw" type="' + (S.showPw ? 'text' : 'password') + '" placeholder="Mot de passe (6 caractères min.)"><button class="pwbtn" data-act="pw" aria-label="Afficher"><i class="ph ' + (S.showPw ? 'ph-eye-slash' : 'ph-eye') + '"></i></button></div>' +
      '<button class="btn btn-g" data-act="auth" style="width:100%;margin-top:14px">' + (su ? 'Créer mon compte' : 'Se connecter') + '</button>' +
      (su ? '' : '<button class="lnkpw" data-act="forgot">Mot de passe oublié ?</button>') +
      (su ? '<p class="muted" style="font-size:12px;text-align:center;margin-top:14px">Après inscription, l’administrateur active votre compte livreur.</p>' : '') + '</div>');
  }

  function vApp() {
    const me = S.me;
    const active = S.orders.filter((o) => ['received', 'preparing', 'ready', 'on_the_way'].includes(o.status));
    const done = S.orders.filter((o) => o.status === 'delivered' && today(o));
    const earn = done.reduce((a, o) => a + o.delivery_fee, 0);
    const cash = done.filter((o) => o.pay_method === 'cash' && o.cash_collected).reduce((a, o) => a + o.total, 0);
    let h = '<div class="hd"><div class="av">' + e(J.initial(me.full_name)) + '</div><div style="min-width:0"><div class="nm">' + e(me.full_name) + '</div><div class="st" style="color:' + (me.is_online ? 'var(--green)' : 'var(--taupe)') + '"><span class="d" style="background:' + (me.is_online ? 'var(--green)' : 'var(--taupe2)') + '"></span>' + (me.is_online ? 'En service' : 'Hors service') + '</div></div>' +
      '<div class="onl"><span>' + (me.is_online ? 'En ligne' : 'Hors ligne') + '</span><button class="tog' + (me.is_online ? ' on' : '') + '" data-act="online" aria-label="En ligne"></button></div>' +
      '<button class="ico" data-act="chpw" aria-label="Changer mon mot de passe" style="width:38px;height:38px"><i class="ph ph-lock-key"></i></button><button class="ico" data-act="logout" aria-label="Déconnexion" style="width:38px;height:38px"><i class="ph ph-sign-out"></i></button></div>' +
      '<div class="strip"><div class="stat"><div class="v">' + active.length + '</div><div class="l">À livrer</div></div><div class="stat"><div class="v">' + done.length + '</div><div class="l">Livrées</div></div><div class="stat"><div class="v">' + J.money(earn) + '</div><div class="l">Livraisons</div></div></div>' +
      (cash ? '<div class="cashbar"><i class="ph-fill ph-money"></i>Espèces encaissées aujourd’hui : <b>' + J.money(cash) + '</b> à remettre à la boutique</div>' : '');
    if (S.tab === 'active') h += '<div id="dmap" class="map lmap"></div>';
    h += '<div class="body"><div class="tabs"><button class="tab' + (S.tab === 'active' ? ' on' : '') + '" data-act="tab" data-k="tab" data-v="active"><i class="ph-fill ph-moped"></i>En cours</button><button class="tab' + (S.tab === 'done' ? ' on' : '') + '" data-act="tab" data-k="tab" data-v="done"><i class="ph-fill ph-check-circle"></i>Aujourd’hui</button><button class="tab" data-act="refresh" aria-label="Actualiser" style="flex:none;width:44px"><i class="ph ph-arrows-clockwise"></i></button></div>';
    if (S.tab === 'active') {
      h += '<div class="seghd"><h2 class="disp">Courses à livrer</h2>' + (active.length ? '<span class="c">' + active.length + '</span>' : '') + '</div>';
      if (!me.is_online) h += '<div class="cashbar" style="background:var(--cream);color:var(--gold-d)"><i class="ph-fill ph-info"></i>Passez « En ligne » pour être visible par la boutique.</div>';
      h += active.length ? active.map((o, i) => card(o, i)).join('') : '<div class="emptyv"><i class="ph ph-confetti"></i><p style="margin-top:10px;font-weight:600">Aucune course pour le moment</p><p style="font-size:12.5px">La boutique vous attribuera les prochaines livraisons.</p></div>';
    } else {
      h += '<div class="seghd"><h2 class="disp">Livrées aujourd’hui</h2><span class="c" style="background:var(--green)">' + done.length + '</span></div>' +
        (done.length ? done.map((o) => '<div class="card donecard"><div class="crow"><span class="oid">' + e(o.code) + '</span><span class="donetag"><i class="ph-fill ph-check-circle"></i>' + J.time(o.updated_at) + '</span><span class="amt">' + J.money(o.total) + '</span></div><div class="addr" style="border:none;padding-top:9px"><i class="ph-fill ph-map-pin"></i><div class="a"><b>' + e(o.customer_name) + '</b><span>' + e([o.zone_name, o.address].filter(Boolean).join(' · ')) + '</span></div></div></div>').join('') : '<div class="emptyv"><i class="ph ph-clock-counter-clockwise"></i><p>Aucune livraison encore</p></div>');
    }
    h += '</div>';
    if (S.sheet) {
      const o = S.sheet;
      h += '<div class="ov show" data-act="closeSheet"></div><div class="sheet open"><div class="grab"></div><div class="big"><i class="ph-fill ph-check-circle"></i></div><h2 class="disp" style="text-align:center;margin:12px 0 4px">Confirmer la livraison</h2><p class="muted" style="text-align:center;margin:0">' + e(o.code) + ' · ' + e(o.customer_name) + '</p>' +
        (o.pay_method === 'cash' ? '<div class="pod" data-act="cashTog" style="cursor:pointer"><i class="' + (S.cash ? 'ph-fill ph-check-square' : 'ph ph-square') + '"></i><b style="color:var(--ink)">J’ai encaissé ' + J.money(o.total) + ' en espèces</b></div>' : '<div class="pod"><i class="ph-fill ph-seal-check" style="color:var(--green)"></i><b style="color:var(--ink)">Déjà payé par ' + J.PAY[o.pay_method] + '</b><span>Ne rien encaisser</span></div>') +
        '<div class="acts" style="margin-top:18px"><button class="btn btn-o" data-act="closeSheet" style="background:#fff;border:1px solid var(--line2)">Annuler</button><button class="btn btn-done" data-act="confirm"><i class="ph-fill ph-check"></i>Livrée</button></div></div>';
    }
    return '<div class="dvr app-scr"><div class="scr">' + h + '</div></div>';
  }

  function card(o, i) {
    const its = S.items[o.id] || [];
    const n = its.reduce((a, x) => a + x.qty, 0);
    const paid = o.payment_status === 'paid';
    let main;
    if (o.status === 'on_the_way') main = '<button class="btn btn-done" data-act="deliver" data-id="' + o.id + '"><i class="ph-fill ph-check"></i>Livré</button>';
    else if (o.status === 'ready') main = '<button class="btn btn-g" data-act="start" data-id="' + o.id + '"><i class="ph-fill ph-moped"></i>Récupérée, je pars</button>';
    else main = '<button class="btn" disabled style="background:var(--cream);color:var(--gold-d)"><i class="ph-fill ph-cooking-pot"></i>En préparation</button>';
    return '<div class="card' + (o.status === 'on_the_way' ? ' act' : '') + '"><div class="crow"><span class="seq">' + (i + 1) + '</span><span class="oid">' + e(o.code) + '</span><span class="stag ' + J.STATUS[o.status].c + '" style="margin:0">' + J.STATUS[o.status].l + '</span><span class="amt">' + J.money(o.total) + '</span></div>' +
      '<div class="addr"><i class="ph-fill ph-map-pin"></i><div class="a"><b>' + e(o.customer_name) + '</b><span>' + e([o.zone_name, o.address].filter(Boolean).join(' · ')) + '</span>' + (o.landmark ? '<span style="display:block">Repère : ' + e(o.landmark) + '</span>' : '') + '</div></div>' +
      '<div class="meta"><span class="mp"><i class="ph ph-package"></i>' + n + ' article' + (n > 1 ? 's' : '') + '</span>' +
      (paid ? '<span class="mp pay"><i class="ph-fill ph-seal-check"></i>Payé ' + J.PAY[o.pay_method] + '</span>' : '<span class="mp" style="background:#FBEAE8;color:var(--red)"><i class="ph-fill ph-money"></i>Encaisser ' + J.money(o.total) + '</span>') +
      (o.note ? '<span class="mp">📝 ' + e(o.note) + '</span>' : '') + '</div>' +
      '<div class="acts"><button class="ico call" data-act="call" data-v="' + e(o.customer_phone) + '" aria-label="Appeler"><i class="ph-fill ph-phone"></i></button><button class="ico" data-act="wa" data-v="' + e(o.customer_phone) + '" data-code="' + e(o.code) + '" aria-label="WhatsApp"><i class="ph-fill ph-whatsapp-logo"></i></button>' +
      '<button class="btn btn-nav" data-act="nav" data-id="' + o.id + '"><i class="ph-fill ph-navigation-arrow"></i>Itinéraire</button>' + main + '</div></div>';
  }

  function mountMap() {
    const el = document.getElementById('dmap'); if (!el) return;
    const active = S.orders.filter((o) => ['received', 'preparing', 'ready', 'on_the_way'].includes(o.status) && o.lat != null);
    const pts = [];
    map = J.map(el, S.pos ? [S.pos.lat, S.pos.lng] : J.ABIDJAN, 13);
    if (S.pos) { myMarker = L.marker([S.pos.lat, S.pos.lng], { icon: J.pin('#181310', 'ph-fill ph-moped') }).addTo(map); pts.push([S.pos.lat, S.pos.lng]); }
    active.forEach((o, i) => { L.marker([o.lat, o.lng], { icon: J.pin(o.status === 'on_the_way' ? '#F26A1B' : '#3E6EA8', 'ph-fill ph-map-pin') }).addTo(map).bindTooltip((i + 1) + ' · ' + o.code); pts.push([o.lat, o.lng]); });
    if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 }); else if (pts.length === 1) map.setView(pts[0], 15);
  }

  root.addEventListener('click', (ev) => { const el = ev.target.closest('[data-act]'); if (!el) return; if (el.classList.contains('ov') && ev.target !== el) return; const fn = A[el.dataset.act]; if (fn) fn(el); });
  root.addEventListener('input', (ev) => { const el = ev.target; if (el.dataset.f) f[el.dataset.f] = el.value; });
  root.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && S.view === 'auth') A.auth(); });
  boot();
})();
