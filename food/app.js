/* JeyMo Food — appli Client */
(function () {
  const root = document.getElementById('root');
  if (!J.configured) return J.notConfigured(root);
  const sb = J.sb;

  const S = {
    view: 'loading', authTab: 'login', me: null,
    cats: [], products: [], supps: [], slides: [], zones: [], settings: null,
    cat: 'Populaires', query: '', slide: 0,
    cart: JSON.parse(localStorage.getItem('jeymo_cart') || '{}'),
    cartOpen: false, detail: null, dq: 1, dsupp: {},
    mode: 'delivery', pay: null, promo: localStorage.getItem('jeymo_promo') || '',
    addr: JSON.parse(localStorage.getItem('jeymo_addr') || '{"zone_id":null,"details":"","landmark":"","lat":null,"lng":null}'), manualZone: false, locating: false,
    note: '', busy: false, order: null, events: [], items: [], driverLoc: null, myOrders: [], accOpen: false, tickets: [], oTickets: [], switchM: null
  };
  const f = {}; // valeurs des champs de saisie (pas de re-rendu à chaque frappe)
  let unlive = null, map = null, mapMarkers = {}, slideTimer = null;

  const saveCart = () => localStorage.setItem('jeymo_cart', JSON.stringify(S.cart));
  const prod = (id) => S.products.find((p) => p.id == id);
  const suppById = (id) => S.supps.find((s) => s.id == id);
  const catName = (p) => (S.cats.find((c) => c.id === p.category_id) || {}).name || '';
  const lineUnit = (id, c) => { const p = prod(id); return p ? p.price + (c.supp || []).reduce((a, s) => a + ((suppById(s) || {}).price || 0), 0) : 0; };
  const count = () => Object.values(S.cart).reduce((a, c) => a + c.qty, 0);
  const subtotal = () => Object.entries(S.cart).reduce((a, [id, c]) => a + lineUnit(id, c) * c.qty, 0);
  function totals() {
    const st = S.settings || {}; const sub = subtotal();
    const z = curZone();
    let fee = S.mode === 'delivery' ? (z ? z.fee : 0) : 0;
    if (S.mode === 'delivery' && st.free_delivery_min > 0 && sub >= st.free_delivery_min) fee = 0;
    const promoOk = S.promo && st.promo_code && S.promo.trim().toUpperCase() === st.promo_code.toUpperCase();
    const disc = promoOk ? Math.round(sub * st.promo_pct / 100) : 0;
    const tva = Math.round((sub - disc) * (st.tva_pct || 0) / 100);
    return { sub, fee, disc, tva, total: Math.max(0, sub + fee - disc + tva), promoOk, zone: z };
  }

  function curZone() {
    if (S.addr.lat != null && !S.manualZone) return J.zoneAt(S.addr.lat, S.addr.lng, S.zones);
    return S.zones.find((x) => x.id == S.addr.zone_id) || null;
  }
  async function setPosition(lat, lng, reverse) {
    S.addr.lat = lat; S.addr.lng = lng; S.manualZone = false;
    const z = J.zoneAt(lat, lng, S.zones); S.addr.zone_id = z ? z.id : null; saveAddr();
    paintAddr();
    if (reverse) { const txt = await J.reverse(lat, lng); if (txt) { S.addr.details = txt; f.details = txt; saveAddr(); const el = document.querySelector('[data-f=details]'); if (el) el.value = txt; } }
  }

  // ---------------- données ----------------
  async function loadCatalog() {
    const [cats, products, supps, slides, zones, settings] = await Promise.all([
      J.q(sb.from('categories').select('*').eq('active', true).order('position')),
      J.q(sb.from('products').select('*').order('position')),
      J.q(sb.from('supplements').select('*').eq('active', true)),
      J.q(sb.from('slides').select('*').eq('active', true).order('position')),
      J.q(sb.from('zones').select('*').eq('active', true).order('name')),
      J.q(sb.from('settings').select('*').single())
    ]);
    Object.assign(S, { cats, products, supps, slides, zones, settings });
    // retirer du panier ce qui n'existe plus
    Object.keys(S.cart).forEach((id) => { const p = prod(id); if (!p || (!p.category_id && !p.daily)) delete S.cart[id]; }); saveCart();
    if (!S.pay || !payOptions().some((p) => p.k === S.pay)) S.pay = (payOptions()[0] || {}).k || null;
  }
  function payOptions() {
    const st = S.settings || {}; const o = [];
    if (st.pay_wave) o.push({ k: 'wave', label: 'Wave', logo: 'assets/wave-logo.jpg' });
    if (st.pay_om) o.push({ k: 'om', label: 'Orange Money', logo: 'assets/orange-money-logo.jpg' });
    if (st.pay_cash) o.push({ k: 'cash', label: S.mode === 'delivery' ? 'Espèces à la livraison' : 'Espèces au comptoir', icon: 'ph-fill ph-money', bg: '#4E9E6A' });
    return o;
  }

  async function boot() {
    render();
    try {
      await loadCatalog();
      S.me = await J.me().catch(() => null);
      S.view = S.me ? 'menu' : 'auth';
      if (S.me) { const cur = localStorage.getItem('jeymo_current'); if (cur) return openOrder(+cur, true); }
    } catch (e) { S.view = 'error'; S.error = J.err(e); }
    render();
    sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') { S.me = null; S.view = 'auth'; render(); } });
    J.live('catalog', ['products', 'slides', 'settings'], async () => { try { await loadCatalog(); if (['menu', 'checkout'].includes(S.view)) render(); } catch (e) {} });
    slideTimer = setInterval(() => { if (S.view === 'menu' && S.slides.length > 1) { S.slide = (S.slide + 1) % S.slides.length; paintSlides(); } }, 5000);
  }

  // ---------------- actions ----------------
  const A = {
    tab: (el) => { S.authTab = el.dataset.v; render(); },
    async auth() {
      const phone = f.phone || '', pw = f.pw || '', name = (f.name || '').trim();
      if (!J.phoneOk(phone)) return J.toast('Numéro à 10 chiffres (ex. 07 07 12 34 56)', 'err');
      if (pw.length < 6) return J.toast('Mot de passe : 6 caractères minimum', 'err');
      if (S.authTab === 'signup' && name.length < 2) return J.toast('Indiquez votre nom', 'err');
      busy(true);
      try {
        if (S.authTab === 'signup') await J.signUp(name, phone, pw); else await J.signIn(phone, pw);
        S.me = await J.me(); f.pw = '';
        S.view = S.pendingCheckout ? 'checkout' : 'menu'; S.pendingCheckout = false;
        J.toast('Bienvenue ' + (S.me.full_name || '') + ' !');
      } catch (e) { J.toast(J.err(e), 'err'); }
      busy(false); render();
    },
    guest: () => { S.view = 'menu'; render(); },
    login: () => { S.view = 'auth'; S.authTab = 'login'; render(); },
    async logout() { S.accOpen = false; stopLive(); localStorage.removeItem('jeymo_current'); await J.signOut(); S.me = null; S.view = 'auth'; render(); },
    acc: () => { S.accOpen = !S.accOpen; render(); },
    forgot: () => J.forgotPw(f.phone),
    chpw: () => { S.accOpen = false; render(); J.changePw(false); },
    cat: (el) => { S.cat = el.dataset.v; S.query = ''; f.query = ''; render(); window.scrollTo(0, 0); },
    slide: (el) => { S.slide = +el.dataset.v; paintSlides(); },
    slideCta: (el) => { S.cat = el.dataset.v || 'Populaires'; render(); },
    add: (el) => { addToCart(el.dataset.id, 1, []); },
    open: (el) => { S.detail = +el.dataset.id; S.dq = 1; S.dsupp = {}; render(); },
    closeAll: () => { S.detail = null; S.cartOpen = false; S.accOpen = false; render(); },
    dsupp: (el) => { S.dsupp[el.dataset.id] = !S.dsupp[el.dataset.id]; render(); },
    dq: (el) => { S.dq = Math.max(1, S.dq + +el.dataset.v); render(); },
    addDetail: () => { const supp = Object.keys(S.dsupp).filter((k) => S.dsupp[k]).map(Number); addToCart(S.detail, S.dq, supp); S.detail = null; S.cartOpen = true; render(); },
    cart: () => { S.cartOpen = !S.cartOpen; render(); },
    qty: (el) => { const c = S.cart[el.dataset.id]; if (!c) return; c.qty += +el.dataset.v; if (c.qty <= 0) delete S.cart[el.dataset.id]; saveCart(); render(); },
    promo: () => { S.promo = (f.promo || '').trim(); localStorage.setItem('jeymo_promo', S.promo); render(); J.toast(totals().promoOk ? 'Code promo appliqué' : 'Code promo invalide', totals().promoOk ? '' : 'err'); },
    checkout: () => {
      if (!count()) return;
      S.cartOpen = false;
      if (!S.me) { S.pendingCheckout = true; S.view = 'auth'; S.authTab = 'signup'; J.toast('Créez un compte pour commander'); return render(); }
      S.view = 'checkout'; render(); window.scrollTo(0, 0);
    },
    back: () => { stopLive(); S.view = 'menu'; render(); window.scrollTo(0, 0); },
    mode: (el) => { S.mode = el.dataset.v; if (!payOptions().some((p) => p.k === S.pay)) S.pay = (payOptions()[0] || {}).k; render(); },
    pay: (el) => { S.pay = el.dataset.v; render(); },
    zone: (el) => { S.addr.zone_id = +el.value || null; saveAddr(); render(); },
    async locate() {
      if (S.locating) return; S.locating = true; paintAddr();
      try { const p = await J.geo(); S.locating = false; await setPosition(p.lat, p.lng, true); }
      catch (e) { S.locating = false; paintAddr(); J.toast(J.err(e), 'err'); }
    },
    manual: () => { S.manualZone = true; S.addr.lat = null; S.addr.lng = null; saveAddr(); render(); },
    async place() {
      const st = S.settings;
      if (!st.shop_open) return J.toast('La boutique est fermée pour le moment', 'err');
      if (!S.pay) return J.toast('Choisissez un moyen de paiement', 'err');
      Object.assign(S.addr, { details: f.details ?? S.addr.details, landmark: f.landmark ?? S.addr.landmark }); saveAddr();
      S.note = f.note ?? S.note;
      if (S.mode === 'delivery') {
        if (S.addr.lat == null && !S.manualZone) return J.toast('Appuyez sur « Me localiser »', 'err');
        if (!curZone()) return J.toast(S.addr.lat != null ? 'Cette position est hors de nos zones de livraison' : 'Choisissez votre commune', 'err');
        if (S.manualZone && !S.addr.details.trim()) return J.toast('Indiquez votre quartier / rue', 'err');
      }
      busy(true);
      try {
        const items = Object.entries(S.cart).map(([id, c]) => ({ product_id: +id, qty: c.qty, supplements: c.supp || [] }));
        const o = await J.rpc('place_order', {
          p_items: items, p_mode: S.mode, p_pay_method: S.pay, p_zone_id: S.mode === 'delivery' ? (curZone() || {}).id || null : null,
          p_address: S.addr.details, p_landmark: S.addr.landmark, p_lat: S.manualZone ? null : S.addr.lat, p_lng: S.manualZone ? null : S.addr.lng,
          p_promo_code: S.promo || '', p_note: S.note || ''
        });
        S.cart = {}; saveCart();
        await openOrder(o.id);
      } catch (e) { J.toast(J.err(e), 'err'); }
      busy(false);
    },
    help: () => { S.accOpen = false; if (!S.me) { S.after = 'help'; S.view = 'auth'; return render(); } openSupport(); },
    toCash: () => { if (!confirm('Payer en espèces à la livraison plutôt que par ' + J.PAY[S.order.pay_method] + ' ?')) return;
      busy(true); J.rpc('switch_to_mobile', { p_order: S.order.id, p_method: 'cash', p_ref: '' }).then(async () => { S.switchM = null; await refreshOrder(); S.view = 'track'; render(); window.scrollTo(0, 0); J.toast('Vous paierez en espèces à la livraison'); }).catch((e) => J.toast(J.err(e), 'err')).finally(() => busy(false)); },
    report: () => J.report({ kind: S.order && S.view === 'track' ? 'order' : 'bug', order: S.view === 'track' ? S.order : null, app: 'client', view: S.view, onDone: () => (S.view === 'support' ? openSupport() : refreshOrder().then(render)) }),
    verifyPay: () => J.report({ kind: 'payment', order: S.order, app: 'client', view: 'track', onDone: () => refreshOrder().then(render) }),
    repay: () => { S.switchM = null; S.view = 'pay'; render(); window.scrollTo(0, 0); },
    switchPay: (el) => { S.switchM = el.dataset.v; Object.keys(f).forEach((k) => delete f[k]); S.view = 'pay'; render(); window.scrollTo(0, 0); },
    backTrack: () => { S.switchM = null; S.view = 'track'; render(); window.scrollTo(0, 0); },
    payLink() {
      const m = S.switchM || S.order.pay_method;
      const url = m === 'wave' ? S.settings.wave_link : S.settings.om_link;
      if (!url) return J.toast('Lien de paiement pas encore configuré : contactez la boutique', 'err');
      J.open(url);
    },
    async declare() {
      const ph = f.payer || '', ref = (f.ref || '').trim();
      if (!J.phoneOk(ph)) return J.toast('Indiquez le numéro qui a payé (10 chiffres)', 'err');
      if (S.switchM) {
        if (ref.length < 4) return J.toast('Indiquez l’identifiant de la transaction (dans votre reçu)', 'err');
        busy(true);
        try { await J.rpc('switch_to_mobile', { p_order: S.order.id, p_method: S.switchM, p_ref: ref, p_payer_phone: J.cleanPhone(ph) }); S.switchM = null; await refreshOrder(); S.view = 'track'; window.scrollTo(0, 0); J.toast('Merci ! La boutique vérifie votre paiement'); }
        catch (e) { J.toast(J.err(e), 'err'); }
        busy(false); return render();
      }
      busy(true);
      try { S.order = await J.rpc('declare_payment', { p_order: S.order.id, p_payer_phone: J.cleanPhone(ph), p_ref: ref }); await refreshOrder(); S.view = 'track'; window.scrollTo(0, 0); J.toast('Merci ! La boutique vérifie votre paiement'); }
      catch (e) { J.toast(J.err(e), 'err'); }
      busy(false); render();
    },
    async cancel() {
      if (!confirm('Annuler cette commande ?')) return;
      try { S.order = await J.rpc('cancel_my_order', { p_order: S.order.id }); await refreshOrder(); J.toast('Commande annulée'); } catch (e) { J.toast(J.err(e), 'err'); }
      render();
    },
    async orders() { S.accOpen = false; stopLive(); S.view = 'orders'; render(); try { S.myOrders = await J.q(sb.from('orders').select('*').order('created_at', { ascending: false }).limit(30)); } catch (e) { J.toast(J.err(e), 'err'); } render(); },
    openOrder: (el) => openOrder(+el.dataset.id),
    call: (el) => J.open(J.telUrl(el.dataset.v)),
    wa: (el) => J.open(J.waUrl(el.dataset.v, 'Bonjour, commande ' + (S.order ? S.order.code : ''))),
    newOrder: () => { stopLive(); localStorage.removeItem('jeymo_current'); S.view = 'menu'; render(); window.scrollTo(0, 0); },
    pw: () => { S.showPw = !S.showPw; render(); }
  };

  function addToCart(id, qty, supp) {
    const p = prod(id); if (!p || !p.available) return J.toast('Produit indisponible', 'err');
    const cur = S.cart[id]; S.cart[id] = { qty: (cur ? cur.qty : 0) + qty, supp: supp.length ? supp : cur ? cur.supp : [] };
    saveCart(); render(); J.toast(p.name + ' ajouté au panier');
  }
  const saveAddr = () => localStorage.setItem('jeymo_addr', JSON.stringify(S.addr));
  function busy(b) { S.busy = b; document.querySelectorAll('[data-busy]').forEach((x) => { x.disabled = b; x.style.opacity = b ? 0.6 : 1; }); }

  // ---------------- suivi de commande ----------------
  async function refreshOrder() {
    const id = S.order.id;
    const [o, ev, items] = await Promise.all([
      J.q(sb.from('orders').select('*').eq('id', id).single()),
      J.q(sb.from('order_events').select('*').eq('order_id', id).order('at')),
      J.q(sb.from('order_items').select('*').eq('order_id', id))
    ]);
    S.order = o; S.events = ev; S.items = items;
    if (o.driver_id && o.status === 'on_the_way') {
      const loc = await J.q(sb.from('driver_locations').select('*').eq('driver_id', o.driver_id)).catch(() => []);
      S.driverLoc = loc[0] || null;
    } else S.driverLoc = null;
    if (['delivered', 'cancelled'].includes(o.status)) localStorage.removeItem('jeymo_current');
    S.oTickets = await J.q(sb.from('tickets').select('*').eq('order_id', o.id).order('created_at', { ascending: false })).catch(() => []);
  }
  async function openOrder(id, silent) {
    stopLive();
    try {
      S.order = { id }; await refreshOrder();
      if (!['delivered', 'cancelled'].includes(S.order.status)) localStorage.setItem('jeymo_current', id);
      S.view = S.order.status === 'awaiting_payment' && S.order.payment_status === 'pending' ? 'pay' : 'track';
      unlive = J.live('order', [{ table: 'orders', filter: 'id=eq.' + id }, { table: 'order_events', filter: 'order_id=eq.' + id }, 'driver_locations', { table: 'tickets', filter: 'order_id=eq.' + id }], async () => {
        const prev = S.order.status, prevArr = S.order.arrived_at;
        try { await refreshOrder(); } catch (e) { return; }
        if (!prevArr && S.order.arrived_at && S.order.status === 'on_the_way') { J.toast('Votre livreur est arrivé !'); J.ding(); }
        if (S.view === 'pay' && !S.switchM && S.order.status !== 'awaiting_payment') S.view = 'track';
        if (prev !== S.order.status) J.toast(J.STATUS[S.order.status].l);
        if (['pay', 'track'].includes(S.view)) render();
      });
    } catch (e) { if (!silent) J.toast(J.err(e), 'err'); S.view = 'menu'; localStorage.removeItem('jeymo_current'); }
    render(); window.scrollTo(0, 0);
  }
  function stopLive() { if (unlive) unlive(); unlive = null; }

  // ---------------- rendu ----------------
  const e = J.esc;
  function render() {
    if (map) { map.remove(); map = null; mapMarkers = {}; }
    let h = '';
    if (S.view === 'loading') h = '<div class="authwrap"><div style="color:#fff;font:700 15px Manrope"><i class="ph ph-spinner"></i> Chargement…</div></div>';
    else if (S.view === 'error') h = '<div class="authwrap"><div class="authcard" style="text-align:center"><i class="ph-fill ph-wifi-x" style="font-size:44px;color:var(--gold)"></i><h2 class="disp" style="margin:10px 0">Connexion impossible</h2><p class="muted">' + e(S.error) + '</p><button class="btn btn-g" onclick="location.reload()">Réessayer</button></div></div>';
    else if (S.view === 'auth') h = vAuth();
    else h = '<div class="app">' + vTop() + ({ menu: vMenu, checkout: vCheckout, pay: vPay, track: vTrack, orders: vOrders, support: vSupport }[S.view] || vMenu)() + vOverlays() + '</div>';
    root.innerHTML = h;
    Object.entries(f).forEach(([k, v]) => { const el = root.querySelector('[data-f="' + k + '"]'); if (el && v != null) el.value = v; });
    if (S.view === 'checkout' && S.mode === 'delivery') { mountAddrMap(); if (S.addr.lat == null && !S.manualZone && !S.autoLoc) { S.autoLoc = true; setTimeout(() => A.locate(), 300); } }
    if (S.view === 'track' && S.order && S.order.mode === 'delivery' && ['on_the_way'].includes(S.order.status)) mountTrackMap();
  }

  function vAuth() {
    const su = S.authTab === 'signup';
    return '<div class="authwrap"><div class="authcard">' +
      '<div class="authlogo"><img src="assets/logo-jeymo.jpg" alt=""><b class="disp">JeyMo Food</b></div>' +
      '<div class="authtabs"><button class="' + (su ? '' : 'on') + '" data-act="tab" data-v="login">Connexion</button><button class="' + (su ? 'on' : '') + '" data-act="tab" data-v="signup">Créer un compte</button></div>' +
      (su ? '<div class="afield"><i class="ph ph-user"></i><input data-f="name" placeholder="Nom complet" autocomplete="name"></div>' : '') +
      '<div class="afield"><i class="ph ph-phone"></i><input data-f="phone" type="tel" inputmode="numeric" placeholder="Numéro (07 07 12 34 56)" autocomplete="tel"></div>' +
      '<div class="afield"><i class="ph ph-lock-simple"></i><input data-f="pw" type="' + (S.showPw ? 'text' : 'password') + '" placeholder="Mot de passe (6 caractères min.)" autocomplete="' + (su ? 'new-password' : 'current-password') + '"><button class="pwtoggle" data-act="pw"><i class="ph ' + (S.showPw ? 'ph-eye-slash' : 'ph-eye') + '"></i></button></div>' +
      (su ? '<p class="muted" style="font-size:11.5px;line-height:1.5;margin:4px 2px 12px">En créant un compte, vous acceptez que JeyMo Food utilise votre nom, votre numéro et votre adresse pour traiter vos commandes. Vous pouvez demander la suppression de votre compte à tout moment.</p>' : '') +
      '<button class="btn btn-g" data-act="auth" data-busy>' + (su ? 'Créer mon compte' : 'Se connecter') + '</button>' +
      '<div class="aswitch">' + (su ? 'Déjà un compte ? <a data-act="tab" data-v="login">Se connecter</a>' : 'Nouveau chez nous ? <a data-act="tab" data-v="signup">Créer un compte</a>') + '</div>' +
      '<div class="aguest"><button data-act="guest">Voir le menu sans compte →</button></div>' +
      (S.authTab === 'login' ? '<button class="lnkpw" data-act="forgot">Mot de passe oublié ?</button>' : '') +
      '</div></div>';
  }

  function vTop() {
    const me = S.me;
    return '<div class="top"><div class="topin">' +
      '<div class="logo" data-act="back"><img class="m" src="assets/logo-jeymo.jpg" alt="">JeyMo Food</div>' +
      (S.view === 'menu' ? '<div class="search"><i class="ph ph-magnifying-glass"></i><input data-f="query" data-live="query" value="' + e(S.query) + '" placeholder="Rechercher un plat, un gâteau…"></div>' : '') +
      '<button class="ghost helpbtn" data-act="help" aria-label="Aide et réclamations"><i class="ph ph-lifebuoy"></i><span>Aide</span></button>' +
      (me ? '<div class="accwrap"><button class="accbtn" data-act="acc"><span class="av">' + e(J.initial(me.full_name)) + '</span><span>' + e(me.full_name.split(' ')[0]) + '</span><i class="ph ph-caret-down" style="font-size:12px"></i></button>' +
        '<div class="accmenu' + (S.accOpen ? ' open' : '') + '"><button data-act="orders"><i class="ph ph-clock-counter-clockwise"></i>Mes commandes</button><button data-act="help"><i class="ph ph-lifebuoy"></i>Aide & réclamations</button><button data-act="chpw"><i class="ph ph-lock-key"></i>Changer mon mot de passe</button><button class="out" data-act="logout"><i class="ph ph-sign-out"></i>Déconnexion</button>' + (J.appVersion ? '<div class="vers">Version ' + J.verLabel() + '</div>' : '') + '</div></div>'
        : '<button class="ghost" data-act="login"><i class="ph ph-user-circle"></i><span>Connexion</span></button>') +
      '<button class="cartbtn" data-act="cart"><i class="ph-fill ph-basket"></i>' + J.money(subtotal()) + '<span class="badge">' + count() + '</span></button>' +
      '</div></div>';
  }

  function vMenu() {
    const st = S.settings || {};
    let h = '';
    if (!st.shop_open) h += '<div class="closedbar"><i class="ph-fill ph-moon"></i>La boutique est fermée pour le moment. Vous pouvez consulter le menu.</div>';
    if (S.slides.length && !S.query) {
      h += '<div class="wrap"><div class="promoslider" id="slider">' + S.slides.map((s, i) =>
        '<div class="pslide' + (i === S.slide ? ' on' : '') + '">' + (s.image_url ? '<img class="pimg" src="' + e(J.photo(s.image_url)) + '" alt="">' : '') +
        '<div class="pscrim deep"></div><div class="pcontent"><div class="peb">' + e(s.eyebrow) + '</div><h1>' + e(s.title) + '</h1><p>' + e(s.subtitle) + '</p>' +
        '<button class="btn btn-g cta" data-act="slideCta" data-v="' + e(s.target_cat) + '">' + e(s.cta) + '<i class="ph-bold ph-arrow-right"></i></button></div></div>').join('') +
        '<div class="pdots">' + S.slides.map((s, i) => '<span class="' + (i === S.slide ? 'on' : '') + '" data-act="slide" data-v="' + i + '"></span>').join('') + '</div></div></div>';
    }
    const daily = dailyList();
    if (daily.length && !S.query && S.cat === 'Populaires') h += vDaily(daily);
    h += '<div class="catbar"><div class="catin">' + (daily.length ? ['Menu du jour'] : []).concat(['Populaires']).concat(S.cats.map((c) => c.name)).map((c) =>
      '<button class="chip' + (c === S.cat && !S.query ? ' on' : '') + '" data-act="cat" data-v="' + e(c) + '">' + e(c) + '</button>').join('') + '</div></div>';
    h += '<div class="wrap" id="sections">' + vSections() + '<div style="height:50px"></div></div>';
    return h;
  }
  function vSections() {
    const q = S.query.trim().toLowerCase();
    let secs;
    if (q) secs = [{ t: 'Résultats', items: S.products.filter((p) => (p.category_id || p.daily) && (p.name + ' ' + catName(p) + ' ' + p.description).toLowerCase().includes(q)) }];
    else if (S.cat === 'Menu du jour') secs = [{ t: 'Menu du jour', items: dailyList() }];
    else if (S.cat === 'Populaires') secs = [{ t: 'Populaires', items: S.products.filter((p) => p.popular && p.category_id) }].concat(S.cats.map((c) => ({ t: c.name, items: S.products.filter((p) => p.category_id === c.id) })));
    else { const c = S.cats.find((x) => x.name === S.cat); secs = [{ t: S.cat, items: S.products.filter((p) => c && p.category_id === c.id) }]; }
    secs = secs.filter((s) => s.items.length);
    if (!secs.length) return '<div class="empty"><i class="ph ph-magnifying-glass"></i><p>Aucun produit trouvé</p></div>';
    return secs.map((s) => '<div class="section"><div class="sechd"><h2 class="disp">' + e(s.t) + '</h2><span>' + s.items.length + ' produits</span></div><div class="grid">' +
      s.items.map((p) => '<div class="card' + (p.available ? '' : ' soldout') + '"><div class="thumb food" data-act="open" data-id="' + p.id + '">' +
        (p.photo_url ? '<img class="tphoto" src="' + e(J.photo(p.photo_url)) + '" alt="" loading="lazy">' : '<i class="ph-fill ph-cake gl"></i>') +
        (p.available ? (p.tag ? '<span class="tagp">' + e(p.tag) + '</span>' : '') : '<span class="tagp" style="color:var(--red)">Épuisé</span>') + '</div>' +
        '<div class="cbody"><h3 data-act="open" data-id="' + p.id + '">' + e(p.name) + '</h3><div class="cmeta"><span><i class="ph-fill ph-star" style="color:#e0aa3e"></i> ' + p.rating + '</span><span>· ' + p.prep_min + ' min</span></div>' +
        '<div class="cdesc">' + e(p.description) + '</div><div class="cfoot"><span class="price">' + J.money(p.price) + '</span>' +
        (p.available ? '<button class="addb" data-act="add" data-id="' + p.id + '" aria-label="Ajouter"><i class="ph-bold ph-plus"></i></button>' : '') + '</div></div></div>').join('') + '</div></div>').join('');
  }
  function dailyList() { return S.products.filter((p) => p.daily && (!p.category_id || S.cats.some((c) => c.id === p.category_id))); }
  function vDaily(list) {
    const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const note = (S.settings && S.settings.daily_note) || '';
    return '<div class="wrap"><div class="daily"><div class="dhead"><div><div class="deb"><i class="ph-fill ph-chef-hat"></i>Menu du jour</div><div class="ddate">' + e(today.charAt(0).toUpperCase() + today.slice(1)) + '</div>' + (note ? '<div class="dnote">' + e(note) + '</div>' : '') + '</div>' +
      (list.length > 2 ? '<button class="dall" data-act="cat" data-v="Menu du jour">Tout voir<i class="ph-bold ph-arrow-right"></i></button>' : '') + '</div>' +
      '<div class="drow">' + list.map((p) => '<div class="dcard' + (p.available ? '' : ' soldout') + '" data-act="open" data-id="' + p.id + '"><div class="dimg">' +
        (p.photo_url ? '<img src="' + e(J.photo(p.photo_url)) + '" alt="" loading="lazy">' : '<i class="ph-fill ph-bowl-food"></i>') + (p.available ? '' : '<span class="dsold">Épuisé</span>') + '</div>' +
        '<div class="dbody"><b>' + e(p.name) + '</b><div class="ddesc">' + e(p.description || '') + '</div><div class="dfoot"><span class="price">' + J.money(p.price) + '</span>' +
        (p.available ? '<button class="addb" data-act="add" data-id="' + p.id + '" aria-label="Ajouter"><i class="ph-bold ph-plus"></i></button>' : '') + '</div></div></div>').join('') + '</div></div></div>';
  }
  function paintSlides() {
    const el = document.getElementById('slider'); if (!el) return;
    el.querySelectorAll('.pslide').forEach((s, i) => s.classList.toggle('on', i === S.slide));
    el.querySelectorAll('.pdots span').forEach((s, i) => s.classList.toggle('on', i === S.slide));
  }

  function vSummary(t) {
    return '<div class="sumrow">Sous-total<b>' + J.money(t.sub) + '</b></div>' +
      (S.mode === 'delivery' ? '<div class="sumrow">Livraison' + (t.zone ? ' (' + e(t.zone.name) + ')' : '') + '<b>' + (t.zone ? (t.fee ? J.money(t.fee) : 'Offerte') : '—') + '</b></div>' : '') +
      (t.disc ? '<div class="sumrow gr">Réduction<b style="color:var(--green)">-' + J.money(t.disc) + '</b></div>' : '') +
      (t.tva ? '<div class="sumrow">TVA<b>' + J.money(t.tva) + '</b></div>' : '');
  }

  function vCheckout() {
    const t = totals(), st = S.settings || {};
    return '<div class="pageview"><button class="back" data-act="back"><i class="ph-bold ph-arrow-left"></i>Retour au menu</button>' +
      '<h1 class="disp" style="font-size:26px;margin-bottom:16px">Finaliser la commande</h1>' +
      '<div class="panel"><h3><i class="ph ph-truck"></i>Mode de réception</h3><div class="seg">' +
      [['delivery', 'ph-moped', 'Livraison'], ['pickup', 'ph-storefront', 'Retrait'], ['onsite', 'ph-fork-knife', 'Sur place']].map(([k, i, l]) =>
        '<button class="' + (S.mode === k ? 'on' : '') + '" data-act="mode" data-v="' + k + '"><i class="ph-fill ' + i + '"></i>' + l + '</button>').join('') + '</div>' +
      (S.mode === 'delivery' ? '<div id="addrbox" style="margin-top:14px">' + vAddr() + '</div>' : '') + '</div>' +
      '<div class="panel"><h3><i class="ph ph-wallet"></i>Paiement</h3>' + payOptions().map((m) =>
        '<div class="payopt' + (S.pay === m.k ? ' on' : '') + '" data-act="pay" data-v="' + m.k + '"><span class="ic" style="' + (m.logo ? 'background:#fff url(' + m.logo + ') center/cover' : 'background:' + m.bg) + '">' + (m.icon ? '<i class="' + m.icon + '" style="font-size:18px"></i>' : '') + '</span><b>' + m.label + '</b><i class="' + (S.pay === m.k ? 'ph-fill ph-radio-button' : 'ph ph-circle') + ' rd"></i></div>').join('') +
      (S.pay === 'wave' || S.pay === 'om' ? '<p class="muted" style="font-size:12px;margin:10px 2px 0">Après validation, vous payerez via le lien ' + J.PAY[S.pay] + ' de JeyMo Food. La commande part en cuisine dès que la boutique a vérifié votre paiement.</p>' : '') + '</div>' +
      '<div class="panel"><h3><i class="ph ph-note-pencil"></i>Note (facultatif)</h3><input class="sel" data-f="note" value="' + e(S.note) + '" placeholder="Ex. sans piment, sonner 2 fois…"></div>' +
      '<div class="panel"><h3><i class="ph ph-receipt"></i>Récapitulatif</h3>' + Object.entries(S.cart).map(([id, c]) => { const p = prod(id); return p ? '<div class="sumrow">' + c.qty + ' × ' + e(p.name) + '<b>' + J.money(lineUnit(id, c) * c.qty) + '</b></div>' : ''; }).join('') +
      '<div style="border-top:1px solid var(--line);margin:8px 0"></div>' + vSummary(t) +
      '<div class="totrow" style="margin-top:12px;border-top:1px solid var(--line);padding-top:12px"><span class="tl">Total</span><span class="tv">' + J.money(t.total) + '</span></div></div>' +
      (!st.shop_open ? '<div class="closedbar" style="margin-bottom:12px">La boutique est fermée : impossible de commander pour le moment.</div>' : '') +
      '<button class="btn btn-g" data-act="place" data-busy><i class="ph-fill ph-check-circle"></i>Confirmer la commande · ' + J.money(t.total) + '</button></div>';
  }
  function vAddr() {
    const z = curZone(), has = S.addr.lat != null && !S.manualZone;
    const zones = '<select class="sel" data-change="zone"><option value="">Choisir ma commune…</option>' + S.zones.map((x) =>
      '<option value="' + x.id + '"' + (x.id == S.addr.zone_id ? ' selected' : '') + '>' + e(x.name) + ' — ' + J.money(x.fee) + '</option>').join('') + '</select>';
    if (S.manualZone) return '<div style="display:flex;flex-direction:column;gap:10px">' + zones +
      '<input class="sel" data-f="details" value="' + e(S.addr.details) + '" placeholder="Quartier, rue (ex. Riviera 2, rue des Jardins)">' +
      '<input class="sel" data-f="landmark" value="' + e(S.addr.landmark) + '" placeholder="Repère (facultatif)">' +
      '<button class="btn btn-g" data-act="locate"><i class="ph-fill ph-crosshair"></i>Me localiser plutôt (recommandé)</button></div>';
    if (!has) return '<button class="btn btn-g locbtn" data-act="locate"' + (S.locating ? ' disabled' : '') + '><i class="ph-fill ' + (S.locating ? 'ph-spinner' : 'ph-crosshair') + '"></i>' + (S.locating ? 'Localisation en cours…' : 'Me localiser') + '</button>' +
      '<p class="muted" style="font-size:12.5px;text-align:center;margin:10px 0 0">Votre commune et le prix de livraison s’affichent automatiquement.</p>' +
      '<p style="text-align:center;margin:8px 0 0"><a class="lnk" data-act="manual">Le GPS ne marche pas ? Choisir ma commune</a></p>';
    return '<div id="addrmap" class="minimap"></div>' +
      (z ? '<div class="zonebar ok"><i class="ph-fill ph-map-pin"></i><div><b>' + e(z.name) + '</b><span>Livraison ' + (totals().fee ? J.money(totals().fee) : 'offerte') + '</span></div></div>'
         : '<div class="zonebar ko"><i class="ph-fill ph-warning-circle"></i><div><b>Hors zone de livraison</b><span>Déplacez l’épingle ou choisissez le retrait en boutique.</span></div></div>') +
      '<p class="muted" style="font-size:12px;margin:6px 2px 10px">Déplacez l’épingle si elle n’est pas exactement sur votre porte.</p>' +
      '<input class="sel" data-f="details" value="' + e(S.addr.details) + '" placeholder="Adresse (remplie automatiquement)" style="margin-bottom:10px">' +
      '<input class="sel" data-f="landmark" value="' + e(S.addr.landmark) + '" placeholder="Repère pour le livreur (facultatif)">' +
      '<p style="margin:10px 0 0;display:flex;justify-content:space-between;gap:10px"><a class="lnk" data-act="locate">Me relocaliser</a><a class="lnk" data-act="manual">Choisir ma commune</a></p>';
  }
  function paintAddr() { if (S.view === 'checkout') render(); }

  function mountAddrMap() {
    const el = document.getElementById('addrmap'); if (!el || S.addr.lat == null) return;
    map = J.map(el, [S.addr.lat, S.addr.lng], 17);
    const mk = L.marker([S.addr.lat, S.addr.lng], { draggable: true, icon: J.pin('#F26A1B', 'ph-fill ph-house') }).addTo(map);
    mk.on('dragend', () => { const p = mk.getLatLng(); setPosition(p.lat, p.lng, true); });
  }

  function vPay() {
    const o = S.order, m = S.switchM || o.pay_method, isW = m === 'wave';
    return '<div class="pageview" style="text-align:center">' +
      '<div class="bigic" style="background:' + (isW ? '#E3F6FF' : '#FFF0E0') + '"><img src="' + (isW ? 'assets/wave-logo.jpg' : 'assets/orange-money-logo.jpg') + '" alt=""></div>' +
      '<h1 class="disp" style="font-size:24px;margin-top:14px">Payez avec ' + J.PAY[m] + '</h1><p class="muted" style="margin-top:6px">Commande <b>' + e(o.code) + '</b></p>' +
      '<div class="panel" style="text-align:center;margin-top:18px"><div class="muted" style="font:700 12px Manrope;text-transform:uppercase;letter-spacing:.06em">Montant exact à payer</div><div class="disp" style="font-size:34px;color:var(--gold-d);margin-top:6px">' + J.money(o.total) + '</div>' +
      '<p class="muted" style="font-size:12.5px;margin-top:8px">Indiquez <b>' + e(o.code) + '</b> en motif si ' + J.PAY[m] + ' vous le propose.</p></div>' +
      '<button class="btn btn-g" data-act="payLink" style="margin-bottom:16px"><i class="ph-bold ph-arrow-square-out"></i>1. Ouvrir ' + J.PAY[m] + ' et payer</button>' +
      '<div class="panel" style="text-align:left"><h3><i class="ph ph-check-square"></i>2. Une fois payé</h3>' +
      '<input class="sel" data-f="payer" type="tel" inputmode="numeric" placeholder="Numéro qui a payé (10 chiffres)" style="margin-bottom:10px">' +
      '<input class="sel" data-f="ref" placeholder="Identifiant de la transaction' + (S.switchM ? ' (obligatoire)' : ' (facultatif)') + '">' +
      '<button class="btn btn-p" data-act="declare" data-busy style="margin-top:12px">J’ai payé</button></div>' +
      (S.switchM ? '<button class="btn btn-o" data-act="backTrack" style="margin-top:4px">Finalement, je paie en espèces</button></div>' :
        (S.settings && S.settings.pay_cash && o.mode === 'delivery' ? '<button class="btn btn-o" data-act="toCash" data-busy style="margin-top:4px"><i class="ph ph-money"></i>Payer plutôt en espèces à la livraison</button>' : '') +
        '<button class="btn btn-o" data-act="cancel" style="margin-top:4px;border:0;color:var(--red)">Annuler la commande</button></div>');
  }

  const FLOW = ['received', 'preparing', 'ready', 'on_the_way', 'delivered'];
  function vTrack() {
    const o = S.order; if (!o.code) return '';
    const flow = o.mode === 'delivery' ? FLOW : ['received', 'preparing', 'ready', 'delivered'];
    const cur = o.status === 'awaiting_payment' ? -1 : flow.indexOf(o.status);
    const at = (s) => { const ev = S.events.filter((x) => x.status === s).pop(); return ev ? J.time(ev.at) : ''; };
    const lbl = { received: 'Commande reçue', preparing: 'En préparation', ready: o.mode === 'delivery' ? 'Prête, en attente du livreur' : 'Prête : vous pouvez la récupérer', on_the_way: 'Livreur en route', delivered: o.mode === 'delivery' ? 'Livrée' : 'Récupérée' };
    let head;
    if (o.status === 'cancelled') head = ['ph-fill ph-x-circle', 'var(--red)', '#FBEAE8', 'Commande annulée'];
    else if (o.status === 'awaiting_payment') head = ['ph-fill ph-hourglass-medium', 'var(--gold-d)', 'var(--cream)', o.payment_status === 'failed' ? 'Paiement non reçu' : 'Paiement en vérification'];
    else if (o.status === 'delivered') head = ['ph-fill ph-check-circle', 'var(--green)', 'var(--green-bg)', 'Bon appétit !'];
    else head = ['ph-fill ph-check-circle', 'var(--green)', 'var(--green-bg)', 'Commande confirmée'];
    return '<div class="pageview"><div style="text-align:center;margin-bottom:18px"><div style="width:66px;height:66px;border-radius:50%;background:' + head[2] + ';color:' + head[1] + ';display:flex;align-items:center;justify-content:center;font-size:34px;margin:0 auto"><i class="' + head[0] + '"></i></div>' +
      '<h1 class="disp" style="font-size:24px;margin-top:12px">' + head[3] + '</h1><p class="muted" style="margin-top:4px">Commande ' + e(o.code) + ' · ' + J.MODE[o.mode] + ' · ' + J.money(o.total) + '</p></div>' +
      (o.status === 'awaiting_payment' ? '<div class="panel" style="background:var(--cream);border-color:var(--cream)"><p style="margin:0;font-size:13.5px;line-height:1.5">' +
        (o.payment_status === 'failed' ? 'La boutique n’a pas trouvé votre paiement dans son historique ' + J.PAY[o.pay_method] + '.' : 'Merci ! La boutique vérifie votre paiement ' + J.PAY[o.pay_method] + '. Cette page se met à jour toute seule.') + '</p>' +
        (o.payment_status === 'failed' ? '<button class="btn btn-p" data-act="verifyPay" style="margin-top:12px"><i class="ph-bold ph-magnifying-glass"></i>J’ai bien payé, faire vérifier</button><button class="btn btn-o" data-act="repay" style="margin-top:8px;margin-bottom:0">Je n’ai pas payé : payer maintenant</button>' : '') + '</div>' : '') +
      (o.arrived_at && o.status === 'on_the_way' ? '<div class="panel arrived"><i class="ph-fill ph-hand-waving"></i><div><b>Votre livreur est arrivé !</b><span>Depuis ' + J.time(o.arrived_at) + (o.driver_name ? ' · ' + e(o.driver_name) : '') + '</span></div>' + (o.driver_phone ? '<button class="ico" data-act="call" data-v="' + e(o.driver_phone) + '" aria-label="Appeler le livreur"><i class="ph-fill ph-phone"></i></button>' : '') + '</div>' : '') +
      vTicketsOf(o) +
      (o.pay_switched && o.payment_status === 'declared' && o.status !== 'delivered' ? '<div class="panel" style="background:#E3F6FF;border-color:#E3F6FF"><p style="margin:0;font-size:13.5px;line-height:1.5"><b>Paiement ' + J.PAY[o.pay_method] + ' déclaré.</b> La boutique le vérifie : le livreur vous remet la commande dès la confirmation.</p><button class="lnkpw" data-act="toCash" style="text-align:left;padding:0;margin-top:8px">Finalement, je paie en espèces</button></div>' : '') +
      (o.status === 'awaiting_payment' && o.payment_status === 'failed' && S.settings && S.settings.pay_cash && o.mode === 'delivery' ? '<div class="panel"><h3><i class="ph ph-money"></i>Payer en espèces ?</h3><p class="muted" style="font-size:13px;margin:4px 0 12px">Vous pouvez aussi régler en espèces au livreur.</p><button class="btn btn-o" data-act="toCash" data-busy style="margin:0">Payer en espèces à la livraison</button></div>' : '') +
      (o.pay_method === 'cash' && o.payment_status !== 'paid' && ['received', 'preparing', 'ready', 'on_the_way'].includes(o.status) && S.settings && ((S.settings.pay_wave && S.settings.wave_link) || (S.settings.pay_om && S.settings.om_link)) ?
        '<div class="panel paymode"><h3><i class="ph ph-wallet"></i>Mode de paiement : espèces</h3><p class="muted" style="font-size:13px;margin:4px 0 12px">Vous préférez payer par mobile ? Changez quand vous voulez, même à l’arrivée du livreur :</p><div style="display:flex;gap:8px">' +
        (S.settings.pay_wave && S.settings.wave_link ? '<button class="btn btn-o" data-act="switchPay" data-v="wave" style="margin:0;flex:1">Wave</button>' : '') + (S.settings.pay_om && S.settings.om_link ? '<button class="btn btn-o" data-act="switchPay" data-v="om" style="margin:0;flex:1">Orange Money</button>' : '') + '</div></div>' : '') +
      (S.order.status === 'on_the_way' && o.mode === 'delivery' ? '<div class="panel" style="padding:10px"><div id="trackmap" class="minimap" style="height:230px"></div>' + (S.driverLoc ? '' : '<p class="muted" style="font-size:12px;margin:8px 4px 0">Position du livreur bientôt disponible…</p>') + '</div>' : '') +
      (o.status !== 'cancelled' ? '<div class="panel"><h3 style="margin-bottom:16px"><i class="ph ph-map-trifold"></i>Suivi en temps réel</h3><div class="tl">' + flow.map((s, i) =>
        '<div class="step ' + (i < cur || o.status === 'delivered' ? 'done' : i === cur ? 'act' : '') + '"><div class="dot"><i class="' + (i < cur || o.status === 'delivered' ? 'ph-bold ph-check' : i === cur ? 'ph-fill ph-cooking-pot' : 'ph ph-circle') + '"></i></div><div class="tx"><b>' + lbl[s] + '</b><span>' + (at(s) || (i === cur ? 'En cours…' : 'À venir')) + '</span></div></div>').join('') + '</div></div>' : '') +
      (o.driver_id && o.status !== 'delivered' && o.status !== 'cancelled' ? '<div class="panel" style="display:flex;align-items:center;gap:12px"><div class="avbig"><i class="ph-fill ph-moped"></i></div><div style="flex:1"><b style="font:600 14px Sora;display:block">' + e(o.driver_name) + ' · votre livreur</b><span class="muted" style="font-size:12px">' + e(J.prettyPhone(o.driver_phone)) + '</span></div>' +
        '<button class="xbtn" style="background:var(--green-bg);border-color:var(--green-bg);color:var(--green)" data-act="call" data-v="' + e(o.driver_phone) + '" aria-label="Appeler"><i class="ph-fill ph-phone"></i></button>' +
        '<button class="xbtn" style="background:var(--ink);border-color:var(--ink);color:#fff" data-act="wa" data-v="' + e(o.driver_phone) + '" aria-label="WhatsApp"><i class="ph-fill ph-whatsapp-logo"></i></button></div>' : '') +
      '<div class="panel"><h3><i class="ph ph-receipt"></i>Détail</h3>' + S.items.map((i) => '<div class="sumrow"><span>' + i.qty + ' × ' + e(i.name) + (i.supplements.length ? '<br><small>+ ' + i.supplements.map((s) => e(s.name)).join(', ') + '</small>' : '') + '</span><b style="white-space:nowrap">' + J.money(i.line_total) + '</b></div>').join('') +
      '<div style="border-top:1px solid var(--line);margin:8px 0"></div><div class="sumrow">Paiement<b>' + J.PAY[o.pay_method] + (o.payment_status === 'paid' ? ' · payé' : '') + '</b></div>' + (o.mode === 'delivery' ? '<div class="sumrow">Adresse<b style="text-align:right">' + e([o.zone_name, o.address].filter(Boolean).join(', ')) + '</b></div>' : '') + '</div>' +
      (['awaiting_payment', 'received'].includes(o.status) && o.payment_status !== 'paid' ? '<button class="btn btn-o" data-act="cancel" style="margin-bottom:10px">Annuler la commande</button>' : '') +
      '<button class="btn btn-o" data-act="report" style="margin-bottom:10px"><i class="ph ph-lifebuoy"></i>Signaler un problème</button>' +
      '<button class="btn btn-o" data-act="newOrder"><i class="ph ph-house"></i>Retour au menu</button></div>';
  }
  function vTicketsOf(o) {
    const open = S.oTickets.filter((t) => t.status !== 'resolved' || (t.reply && Date.now() - new Date(t.updated_at) < 864e5));
    return open.map((t) => '<div class="panel tkt"><div class="tkh"><b>' + e(t.code) + ' · ' + J.KIND[t.kind] + '</b><span class="stag ' + J.TSTATUS[t.status].c + '">' + J.TSTATUS[t.status].l + '</span></div>' +
      (t.reply ? '<div class="tkr"><i class="ph-fill ph-chat-circle-text"></i><div><b>Réponse de la boutique</b><p>' + e(t.reply) + '</p></div></div>' : '<p class="muted" style="font-size:12.5px;margin:6px 0 0">' + (t.kind === 'payment' ? 'La boutique recherche votre paiement. Votre commande reste en attente.' : 'La boutique a bien reçu votre demande.') + '</p>') + '</div>').join('');
  }
  async function openSupport() {
    stopLive(); S.view = 'support'; render(); window.scrollTo(0, 0);
    try { S.tickets = await J.q(sb.from('tickets').select('*').order('created_at', { ascending: false }).limit(30)); } catch (e) { J.toast(J.err(e), 'err'); }
    if (S.view !== 'support') return;
    render();
    unlive = J.live('mytickets', ['tickets'], async () => {
      const before = S.tickets.map((t) => t.id + (t.reply || '')).join();
      try { S.tickets = await J.q(sb.from('tickets').select('*').order('created_at', { ascending: false }).limit(30)); } catch (e) { return; }
      if (before && before !== S.tickets.map((t) => t.id + (t.reply || '')).join()) J.toast('Nouvelle réponse de la boutique');
      if (S.view === 'support') render();
    });
  }
  function vSupport() {
    const sp = S.settings && S.settings.support_phone;
    return '<div class="pageview"><button class="back" data-act="back"><i class="ph-bold ph-arrow-left"></i>Retour au menu</button><h1 class="disp" style="font-size:26px;margin-bottom:6px">Aide & réclamations</h1>' +
      '<p class="muted" style="margin-bottom:16px">Un souci avec l’appli, une commande ou un paiement ? Écrivez-nous, nous répondons ici.</p>' +
      '<button class="btn btn-p" data-act="report" style="margin-bottom:10px"><i class="ph-bold ph-plus"></i>Nouvelle demande</button>' +
      (sp ? '<div style="display:flex;gap:8px;margin-bottom:18px"><button class="btn btn-o" data-act="call" data-v="' + e(sp) + '" style="margin:0;flex:1"><i class="ph ph-phone"></i>Appeler</button><button class="btn btn-o" data-act="wa" data-v="' + e(sp) + '" style="margin:0;flex:1"><i class="ph ph-whatsapp-logo"></i>WhatsApp</button></div>' : '') +
      (S.tickets.length ? S.tickets.map((t) => '<div class="panel tkt"><div class="tkh"><b>' + e(t.code) + ' · ' + J.KIND[t.kind] + '</b><span class="stag ' + J.TSTATUS[t.status].c + '">' + J.TSTATUS[t.status].l + '</span></div>' +
        '<div class="muted" style="font-size:12px;margin-top:2px">' + J.date(t.created_at) + (t.order_id ? ' · commande <a class="lnk" data-act="openOrder" data-id="' + t.order_id + '">JM-' + t.order_id + '</a>' : '') + '</div>' +
        (t.message ? '<p style="font-size:13.5px;margin:8px 0 0;white-space:pre-line">' + e(t.message) + '</p>' : '') + (t.pay_ref ? '<p class="muted" style="font-size:12.5px;margin:4px 0 0">Transaction : ' + e(t.pay_ref) + '</p>' : '') +
        (t.reply ? '<div class="tkr"><i class="ph-fill ph-chat-circle-text"></i><div><b>Réponse de la boutique</b><p>' + e(t.reply) + '</p></div></div>' : '') + '</div>').join('')
        : '<div class="empty"><i class="ph ph-chats-circle"></i><p>Aucune demande pour l’instant</p></div>') + '</div>';
  }
  function mountTrackMap() {
    const el = document.getElementById('trackmap'); if (!el) return;
    const o = S.order, dest = o.lat != null ? [o.lat, o.lng] : null, d = S.driverLoc ? [S.driverLoc.lat, S.driverLoc.lng] : null;
    map = J.map(el, d || dest || J.ABIDJAN, 15);
    const pts = [];
    if (dest) { L.marker(dest, { icon: J.pin('#F26A1B', 'ph-fill ph-house') }).addTo(map); pts.push(dest); }
    if (d) { L.marker(d, { icon: J.pin('#181310', 'ph-fill ph-moped') }).addTo(map); pts.push(d); }
    if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40] });
  }

  function vOrders() {
    return '<div class="pageview"><button class="back" data-act="back"><i class="ph-bold ph-arrow-left"></i>Retour au menu</button><h1 class="disp" style="font-size:26px;margin-bottom:16px">Mes commandes</h1>' +
      (S.myOrders.length ? S.myOrders.map((o) => '<div class="panel orow" data-act="openOrder" data-id="' + o.id + '"><div style="flex:1"><b style="font:700 15px Sora">' + e(o.code) + '</b><div class="muted" style="font-size:12px;margin-top:2px">' + J.date(o.created_at) + ' · ' + J.MODE[o.mode] + '</div></div><div style="text-align:right"><b style="font:800 15px Sora;color:var(--gold-d)">' + J.money(o.total) + '</b><div><span class="stag ' + J.STATUS[o.status].c + '">' + J.STATUS[o.status].l + '</span></div></div></div>').join('')
        : '<div class="empty"><i class="ph ph-receipt"></i><p>Aucune commande pour l’instant</p></div>') + '</div>';
  }

  function vOverlays() {
    const t = totals(), n = count();
    let h = (S.accOpen ? '<div class="overlay" style="background:transparent;opacity:1;pointer-events:auto;z-index:55" data-act="acc"></div>' : '') +
      '<div class="overlay' + (S.cartOpen || S.detail ? ' show' : '') + '" data-act="closeAll"></div>';
    h += '<div class="drawer' + (S.cartOpen ? ' open' : '') + '"><div class="dhd"><h2 class="disp">Mon panier</h2><button class="xbtn" data-act="cart" aria-label="Fermer"><i class="ph ph-x"></i></button></div>';
    if (!n) h += '<div class="empty"><i class="ph ph-basket"></i><p style="margin-top:12px;font-weight:600">Votre panier est vide</p><p style="font-size:13px">Ajoutez de délicieux produits pour commencer.</p></div>';
    else {
      h += '<div class="dbody">' + Object.entries(S.cart).map(([id, c]) => {
        const p = prod(id); if (!p) return '';
        const sup = (c.supp || []).map((s) => (suppById(s) || {}).name).filter(Boolean).join(', ');
        return '<div class="line"><div class="lt food">' + (p.photo_url ? '<img src="' + e(J.photo(p.photo_url)) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:12px">' : '<i class="ph-fill ph-cake"></i>') + '</div><div style="flex:1"><b>' + e(p.name) + '</b>' + (sup ? '<span class="ls">' + e(sup) + '</span>' : '') +
          '<div class="step2"><button class="qbtn qm" data-act="qty" data-id="' + id + '" data-v="-1" aria-label="Moins"><i class="ph-bold ph-minus"></i></button><b style="font:700 13px Sora;min-width:16px;text-align:center">' + c.qty + '</b><button class="qbtn qp" data-act="qty" data-id="' + id + '" data-v="1" aria-label="Plus"><i class="ph-bold ph-plus"></i></button><span style="margin-left:auto;font:800 14px Sora">' + J.money(lineUnit(id, c) * c.qty) + '</span></div></div></div>';
      }).join('') +
        '<div class="promo"><input data-f="promo" value="' + e(S.promo) + '" placeholder="Code promo"><button data-act="promo">Appliquer</button></div>' +
        (t.promoOk ? '<div class="sumrow gr" style="margin-top:10px"><i class="ph-fill ph-check-circle"></i> Code appliqué<b style="color:var(--green)">-' + J.money(t.disc) + '</b></div>' : '') +
        '<div style="margin-top:14px">' + vSummary(t) + '</div>' + (S.settings && S.settings.free_delivery_min ? '<p class="muted" style="font-size:12px">Livraison offerte dès ' + J.money(S.settings.free_delivery_min) + '</p>' : '') + '</div>' +
        '<div class="dfoot"><div class="totrow"><span class="tl">Total estimé</span><span class="tv">' + J.money(t.total) + '</span></div><button class="btn btn-p" data-act="checkout">Commander<i class="ph-bold ph-arrow-right"></i></button></div>';
    }
    h += '</div>';
    const d = S.detail ? prod(S.detail) : null;
    h += '<div class="modal' + (d ? ' show' : '') + '">';
    if (d) {
      const sTot = S.supps.filter((s) => S.dsupp[s.id]).reduce((a, s) => a + s.price, 0);
      h += '<div class="mhero food">' + (d.photo_url ? '<img src="' + e(J.photo(d.photo_url)) + '" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:22px 22px 0 0">' : '') + '<button class="x" data-act="closeAll" aria-label="Fermer"><i class="ph ph-x"></i></button></div>' +
        '<div class="mbody"><div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px"><div>' + (d.daily ? '<span class="dbadge"><i class="ph-fill ph-chef-hat"></i>Plat du jour</span>' : '') + '<h2 class="disp" style="font-size:22px">' + e(d.name) + '</h2></div><span class="price" style="font-size:19px">' + J.money(d.price) + '</span></div>' +
        '<div class="cmeta" style="margin-top:8px"><span><i class="ph-fill ph-star" style="color:#e0aa3e"></i> ' + d.rating + '</span><span>· ' + d.prep_min + ' min</span>' + (d.kcal ? '<span>· ' + d.kcal + ' kcal</span>' : '') + '</div>' +
        '<p class="muted" style="font-size:13.5px;line-height:1.55;margin-top:10px;white-space:pre-line">' + e(d.description) + '</p>' +
        (S.supps.length ? '<div style="font:700 14px Sora;margin-top:16px">Suppléments</div>' + S.supps.map((s) => '<div class="suprow' + (S.dsupp[s.id] ? ' on' : '') + '" data-act="dsupp" data-id="' + s.id + '"><i class="' + (S.dsupp[s.id] ? 'ph-fill ph-check-square' : 'ph ph-square') + '"></i>' + e(s.name) + '<span style="margin-left:auto;font:700 13px Sora;color:var(--gold-d)">+' + J.money(s.price) + '</span></div>').join('') : '') +
        (d.available ? '<div style="display:flex;align-items:center;gap:14px;margin-top:18px"><div class="stepper"><button class="qbtn qm" data-act="dq" data-v="-1" aria-label="Moins"><i class="ph-bold ph-minus"></i></button><b style="font:700 16px Sora;min-width:20px;text-align:center">' + S.dq + '</b><button class="qbtn qp" data-act="dq" data-v="1" aria-label="Plus"><i class="ph-bold ph-plus"></i></button></div>' +
          '<button class="btn btn-g" data-act="addDetail"><i class="ph ph-basket"></i>Ajouter · ' + J.money((d.price + sTot) * S.dq) + '</button></div>' : '<div class="closedbar" style="margin-top:16px">Ce produit est épuisé pour le moment.</div>') + '</div>';
    }
    return h + '</div>';
  }

  // ---------------- évènements ----------------
  root.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]'); if (!el) return;
    if (el.tagName === 'A') ev.preventDefault();
    const fn = A[el.dataset.act]; if (fn && !(S.busy && el.hasAttribute('data-busy'))) fn(el);
  });
  root.addEventListener('input', (ev) => {
    const el = ev.target; if (el.dataset.f) f[el.dataset.f] = el.value;
    if (el.dataset.live === 'query') { S.query = el.value; const s = document.getElementById('sections'); if (s) s.innerHTML = vSections() + '<div style="height:50px"></div>'; }
  });
  root.addEventListener('change', (ev) => { const el = ev.target; if (el.dataset.change && A[el.dataset.change]) A[el.dataset.change](el); });
  root.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && S.view === 'auth') A.auth(); });
  window.addEventListener('popstate', () => {});

  boot();
})();
