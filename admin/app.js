/* JeyMo — appli Admin (gérant, caisse, cuisine) */
(function () {
  const root = document.getElementById('root');
  if (!J.configured) return J.notConfigured(root);
  const sb = J.sb, e = J.esc;

  const S = {
    view: 'loading', page: 'orders', me: null, filter: 'active',
    orders: [], items: {}, drivers: [], products: [], cats: [], slides: [], zones: [], settings: null, users: [], stats: null,
    edit: null, userQ: '', busy: false, pwReq: [], dq: '', tickets: [], tf: 'todo', tkUsers: {}, tkOrders: {}
  };
  const f = {};
  let unlive = null, lastIds = new Set(), firstLoad = true, firstPw = true, firstTk = true;
  const isAdmin = () => S.me && S.me.role === 'admin';

  // ---------- données ----------
  async function loadOrders() {
    const since = new Date(Date.now() - 3 * 864e5).toISOString();
    const orders = await J.q(sb.from('orders').select('*').or('status.in.(awaiting_payment,received,preparing,ready,on_the_way),created_at.gte.' + since).order('created_at', { ascending: false }).limit(200));
    const ids = orders.map((o) => o.id);
    const items = ids.length ? await J.q(sb.from('order_items').select('order_id,name,qty,supplements').in('order_id', ids)) : [];
    S.items = {}; items.forEach((i) => (S.items[i.order_id] = S.items[i.order_id] || []).push(i));
    const fresh = orders.filter((o) => !lastIds.has(o.id) && ['awaiting_payment', 'received'].includes(o.status));
    if (!firstLoad && fresh.length) { beep(); J.toast('Nouvelle commande ' + fresh.map((o) => o.code).join(', ')); }
    lastIds = new Set(orders.map((o) => o.id)); firstLoad = false;
    S.orders = orders;
  }
  async function loadDrivers() { S.drivers = await J.q(sb.from('profiles').select('*').eq('role', 'driver').order('full_name')); }
  async function loadCatalog() {
    const [products, cats, slides, zones, settings] = await Promise.all([
      J.q(sb.from('products').select('*').order('position')), J.q(sb.from('categories').select('*').order('position')),
      J.q(sb.from('slides').select('*').order('position')), J.q(sb.from('zones').select('*').order('name')), J.q(sb.from('settings').select('*').single())
    ]);
    Object.assign(S, { products, cats, slides, zones, settings });
  }
  async function loadStats() { S.stats = await J.rpc('admin_stats', { p_days: 7 }); }
  async function loadPw() {
    if (!isAdmin()) return;
    const req = await J.q(sb.from('pw_requests').select('*').eq('status', 'pending').order('created_at', { ascending: false }));
    const ids = [...new Set(req.map((r) => r.user_id).filter(Boolean))];
    const prof = ids.length ? await J.q(sb.from('profiles').select('id,full_name,phone,role').in('id', ids)) : [];
    const old = S.pwReq.length;
    S.pwReq = req.map((r) => ({ ...r, p: prof.find((x) => x.id === r.user_id) || {} }));
    if (!firstPw && S.pwReq.length > old) { beep(); J.toast('Demande de mot de passe : ' + (S.pwReq[0].p.full_name || S.pwReq[0].phone)); }
    firstPw = false;
  }
  async function loadTickets() {
    const t = await J.q(sb.from('tickets').select('*').order('created_at', { ascending: false }).limit(200));
    const uids = [...new Set(t.map((x) => x.user_id))].filter((id) => !S.tkUsers[id]);
    const oids = [...new Set(t.map((x) => x.order_id).filter(Boolean))];
    if (uids.length) (await J.q(sb.from('profiles').select('id,full_name,phone,role').in('id', uids))).forEach((u) => (S.tkUsers[u.id] = u));
    if (oids.length) (await J.q(sb.from('orders').select('*').in('id', oids))).forEach((o) => (S.tkOrders[o.id] = o));
    const oldOpen = new Set(S.tickets.map((x) => x.id));
    const fresh = t.filter((x) => !oldOpen.has(x.id) && x.status === 'open');
    S.tickets = t;
    if (!firstTk && fresh.length) { beep(); J.toast('Nouvelle réclamation : ' + J.KIND[fresh[0].kind]); }
    firstTk = false;
  }
  async function loadUsers() { S.users = await J.q(sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(300)); }

  async function boot() {
    render();
    try {
      S.me = await J.me().catch(() => null);
      if (!S.me) { S.view = 'auth'; return render(); }
      if (!['admin', 'staff'].includes(S.me.role)) { S.view = 'denied'; return render(); }
      await Promise.all([loadOrders(), loadDrivers(), loadCatalog(), loadPw().catch(() => {}), loadTickets().catch(() => {})]);
      S.view = 'app'; render();
      unlive = J.live('admin', ['orders', 'profiles', 'pw_requests', 'products', 'tickets'], async (p) => {
        try {
          if (!p || p.table === 'tickets' || p.table === 'orders') await loadTickets();
          if (!p || p.table === 'pw_requests') await loadPw();
          if (p && p.table === 'products') { await loadCatalog(); if (!['catalog', 'daily'].includes(S.page)) return; }
          if (!p || p.table === 'orders') await loadOrders();
          if (!p || p.table === 'profiles') await loadDrivers();
          if (S.page === 'dash' && !p) await loadStats();
          if (!S.edit && !document.activeElement.matches('input,select,textarea')) render(); else paintNav();
        } catch (e) {}
      });
    } catch (e) { S.view = 'error'; S.error = J.err(e); render(); }
  }

  function beep() {
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.25].forEach((t) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(0.25, c.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + t + 0.2); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.22); });
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    } catch (e) {}
  }

  // compression d'image avant envoi
  function compress(file, max) {
    return new Promise((ok, ko) => {
      const img = new Image(); img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => (b ? ok(b) : ko(new Error('Image illisible'))), 'image/webp', 0.82);
      }; img.onerror = () => ko(new Error('Image illisible')); img.src = URL.createObjectURL(file);
    });
  }
  async function upload(file, folder) {
    const blob = await compress(file, 1200);
    const path = folder + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.webp';
    const { error } = await sb.storage.from('media').upload(path, blob, { contentType: 'image/webp', upsert: false });
    if (error) throw error;
    return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
  }

  // ---------- actions ----------
  async function run(fn, okMsg) {
    if (S.busy) return; S.busy = true;
    try { await fn(); if (okMsg) J.toast(okMsg); } catch (err) { J.toast(J.err(err), 'err'); }
    S.busy = false; render();
  }
  const A = {
    async auth() {
      if (!J.phoneOk(f.phone)) return J.toast('Numéro à 10 chiffres', 'err');
      try { await J.signIn(f.phone, f.pw || ''); f.pw = ''; S.view = 'loading'; boot(); } catch (err) { J.toast(J.err(err), 'err'); }
    },
    forgot: () => J.forgotPw(f.phone),
    chpw: () => J.changePw(false),
    // menu du jour
    daily: (el) => { const p = S.products.find((x) => x.id == el.dataset.id); run(async () => { await J.q(sb.from('products').update({ daily: !p.daily }).eq('id', p.id)); await loadCatalog(); }, p.daily ? 'Retiré du menu du jour' : 'Ajouté au menu du jour'); },
    clearDaily: () => { const n = S.products.filter((p) => p.daily).length; if (!n || !confirm('Retirer les ' + n + ' plats du menu du jour ?')) return; run(async () => { await J.q(sb.from('products').update({ daily: false }).eq('daily', true)); await loadCatalog(); }, 'Menu du jour vidé'); },
    saveDailyNote: () => run(async () => { await J.q(sb.from('settings').update({ daily_note: (f.daily_note ?? S.settings.daily_note ?? '').trim() }).eq('id', 1)); await loadCatalog(); }, 'Message enregistré'),
    // mots de passe
    resetPw: (el) => {
      const u = S.users.find((x) => x.id === el.dataset.id) || (S.pwReq.find((r) => r.user_id === el.dataset.id) || {}).p || {};
      if (!confirm('Générer un mot de passe provisoire pour ' + (u.full_name || 'ce compte') + ' (' + J.prettyPhone(u.phone) + ') ?\n\nVérifiez d’abord que c’est bien cette personne qui le demande.')) return;
      run(async () => { const pw = await J.rpc('admin_reset_password', { p_user: el.dataset.id }); showTempPw(u, pw); await loadPw(); if (S.page === 'users') await Promise.all([loadUsers(), loadPw()]); if (S.page === 'tickets') await loadTickets(); });
    },
    dismissPw: (el) => run(async () => { await J.rpc('dismiss_pw_request', { p_id: +el.dataset.id }); await loadPw(); }, 'Demande ignorée'),
    async logout() { if (unlive) unlive(); await J.signOut(); location.reload(); },
    nav: async (el) => {
      S.page = el.dataset.v; S.edit = null; render(); window.scrollTo(0, 0);
      try {
        if (S.page === 'dash') await loadStats();
        if (S.page === 'users') await loadUsers();
        if (S.page === 'tickets') await loadTickets();
        if (['catalog', 'cats', 'slides', 'settings'].includes(S.page)) await loadCatalog();
        render();
      } catch (err) { J.toast(J.err(err), 'err'); }
    },
    filter: (el) => { S.filter = el.dataset.v; render(); },
    tf: (el) => { S.tf = el.dataset.v; render(); },
    tkStatus: (el) => run(async () => { await J.rpc('update_ticket', { p_id: +el.dataset.id, p_status: el.dataset.v, p_reply: (f['rep' + el.dataset.id] || '').trim() || null }); delete f['rep' + el.dataset.id]; await loadTickets(); }, el.dataset.v === 'resolved' ? 'Réclamation résolue' : 'Réponse envoyée'),
    tkReply: (el) => { const r = (f['rep' + el.dataset.id] || '').trim(); if (r.length < 2) return J.toast('Écrivez une réponse', 'err'); run(async () => { await J.rpc('update_ticket', { p_id: +el.dataset.id, p_status: 'in_progress', p_reply: r }); delete f['rep' + el.dataset.id]; await loadTickets(); }, 'Réponse envoyée'); },
    tkFound: (el) => { const t = S.tickets.find((x) => x.id == el.dataset.id); if (!confirm('Vous avez retrouvé ce paiement dans votre historique Wave / Orange Money ?')) return;
      run(async () => { await J.rpc('confirm_payment', { p_order: t.order_id, p_ok: true }); await J.rpc('update_ticket', { p_id: t.id, p_status: 'resolved', p_reply: (f['rep' + t.id] || '').trim() || 'Paiement retrouvé et confirmé. Merci et désolés pour l’attente !' }); await Promise.all([loadOrders(), loadTickets()]); }, 'Paiement confirmé'); },
    tkNotFound: (el) => { const t = S.tickets.find((x) => x.id == el.dataset.id); if (!confirm('Le paiement reste introuvable dans votre historique ?')) return;
      run(async () => { await J.rpc('confirm_payment', { p_order: t.order_id, p_ok: false }); await J.rpc('update_ticket', { p_id: t.id, p_status: 'resolved', p_reply: (f['rep' + t.id] || '').trim() || 'Nous ne trouvons pas ce paiement dans notre historique. Vérifiez le numéro marchand dans votre reçu, puis contactez le service client de votre opérateur avec ce reçu. Vous pouvez aussi repayer depuis votre commande.' }); await Promise.all([loadOrders(), loadTickets()]); }, 'Client prévenu'); },
    tkPhoto: async (el) => { try { J.open(await J.proofUrl(el.dataset.v)); } catch (e) { J.toast(J.err(e), 'err'); } },
    paid: (el) => run(async () => { await J.rpc('confirm_payment', { p_order: +el.dataset.id, p_ok: true }); await loadOrders(); }, 'Paiement confirmé'),
    notPaid: (el) => { if (confirm('Le paiement n’apparaît pas dans votre compte marchand ?')) run(async () => { await J.rpc('confirm_payment', { p_order: +el.dataset.id, p_ok: false }); await loadOrders(); }, 'Client prévenu : paiement non reçu'); },
    status: (el) => run(async () => { await J.rpc('set_order_status', { p_order: +el.dataset.id, p_status: el.dataset.v, p_cash: el.dataset.cash ? true : null }); await loadOrders(); }, J.STATUS[el.dataset.v].l),
    cancelOrder: (el) => { if (confirm('Annuler la commande ' + el.dataset.code + ' ?')) run(async () => { await J.rpc('set_order_status', { p_order: +el.dataset.id, p_status: 'cancelled' }); await loadOrders(); }, 'Commande annulée'); },
    assign: (el) => { if (!el.value) return; run(async () => { await J.rpc('assign_driver', { p_order: +el.dataset.id, p_driver: el.value }); await loadOrders(); }, 'Livreur attribué'); },
    call: (el) => J.open(J.telUrl(el.dataset.v)),
    wa: (el) => J.open(J.waUrl(el.dataset.v)),
    maps: (el) => { const o = S.orders.find((x) => x.id == el.dataset.id); J.open(J.mapsUrl(o.lat, o.lng, o.zone_name + ' ' + o.address)); },
    // catalogue
    price: (el) => { const v = parseInt(el.value, 10); if (!(v >= 0)) return J.toast('Prix invalide', 'err'); run(async () => { await J.q(sb.from('products').update({ price: v }).eq('id', el.dataset.id)); await loadCatalog(); }, 'Prix mis à jour'); },
    avail: (el) => { const p = S.products.find((x) => x.id == el.dataset.id); run(async () => { await J.q(sb.from('products').update({ available: !p.available }).eq('id', p.id)); await loadCatalog(); }, p.available ? 'Marqué épuisé' : 'De nouveau disponible'); },
    editProd: (el) => { const p = el.dataset.id ? S.products.find((x) => x.id == el.dataset.id) : { name: '', description: '', price: 0, prep_min: 10, kcal: null, tag: '', popular: false, daily: false, available: true, category_id: (S.cats[0] || {}).id, photo_url: '' }; S.edit = { kind: 'prod', daily: S.page === 'daily', d: { ...p } }; Object.keys(f).forEach((k) => delete f[k]); render(); },
    newDaily: () => { S.edit = { kind: 'prod', daily: true, d: { name: '', description: '', price: 0, prep_min: 15, kcal: null, tag: '', popular: false, daily: true, available: true, category_id: null, photo_url: '' } }; Object.keys(f).forEach((k) => delete f[k]); render(); },
    delDaily: (el) => { const p = S.products.find((x) => x.id == el.dataset.id); if (confirm('Supprimer définitivement « ' + p.name + ' » ?')) run(async () => { await J.q(sb.from('products').delete().eq('id', p.id)); await loadCatalog(); }, 'Plat supprimé'); },
    editSlide: (el) => { const s = el.dataset.id ? S.slides.find((x) => x.id == el.dataset.id) : { eyebrow: '', title: '', subtitle: '', cta: 'Commander', target_cat: 'Populaires', image_url: '', active: true }; S.edit = { kind: 'slide', d: { ...s } }; Object.keys(f).forEach((k) => delete f[k]); render(); },
    closeEdit: () => { S.edit = null; render(); },
    async photo(el) {
      const file = el.files && el.files[0]; if (!file) return;
      J.toast('Envoi de la photo…');
      try { const url = await upload(file, S.edit.kind === 'prod' ? 'products' : 'slides'); readEdit(); S.edit.d[S.edit.kind === 'prod' ? 'photo_url' : 'image_url'] = url; render(); J.toast('Photo ajoutée'); }
      catch (err) { J.toast(J.err(err), 'err'); }
    },
    saveEdit: () => {
      readEdit(); const { kind, d } = S.edit;
      if (kind === 'prod') {
        if (!d.name.trim()) return J.toast('Nom obligatoire', 'err');
        const row = { name: d.name.trim(), description: d.description || '', price: +d.price || 0, prep_min: +d.prep_min || 10, kcal: d.kcal ? +d.kcal : null, tag: d.tag || null, popular: !!d.popular, daily: !!d.daily, available: !!d.available, category_id: +d.category_id || null, photo_url: d.photo_url || null };
        run(async () => { if (d.id) await J.q(sb.from('products').update(row).eq('id', d.id)); else await J.q(sb.from('products').insert({ ...row, position: S.products.length })); S.edit = null; await loadCatalog(); }, 'Produit enregistré');
      } else {
        if (!d.title.trim()) return J.toast('Titre obligatoire', 'err');
        const row = { eyebrow: d.eyebrow || '', title: d.title.trim(), subtitle: d.subtitle || '', cta: d.cta || 'Commander', target_cat: d.target_cat || 'Populaires', image_url: d.image_url || null, active: !!d.active };
        run(async () => { if (d.id) await J.q(sb.from('slides').update(row).eq('id', d.id)); else await J.q(sb.from('slides').insert({ ...row, position: S.slides.length })); S.edit = null; await loadCatalog(); }, 'Bannière enregistrée');
      }
    },
    delProd: () => { if (confirm('Supprimer définitivement ce produit ? (préférez « Épuisé » pour le masquer temporairement)')) run(async () => { await J.q(sb.from('products').delete().eq('id', S.edit.d.id)); S.edit = null; await loadCatalog(); }, 'Produit supprimé'); },
    delSlide: (el) => { if (confirm('Supprimer cette bannière ?')) run(async () => { await J.q(sb.from('slides').delete().eq('id', el.dataset.id)); await loadCatalog(); }, 'Bannière supprimée'); },
    toggleSlide: (el) => { const s = S.slides.find((x) => x.id == el.dataset.id); run(async () => { await J.q(sb.from('slides').update({ active: !s.active }).eq('id', s.id)); await loadCatalog(); }); },
    moveSlide: (el) => run(async () => { await swap('slides', S.slides, +el.dataset.id, +el.dataset.v); await loadCatalog(); }),
    moveCat: (el) => run(async () => { await swap('categories', S.cats, +el.dataset.id, +el.dataset.v); await loadCatalog(); }),
    catName: (el) => { const n = el.value.trim(); if (!n) return; run(async () => { await J.q(sb.from('categories').update({ name: n }).eq('id', el.dataset.id)); await loadCatalog(); }, 'Catégorie renommée'); },
    toggleCat: (el) => { const c = S.cats.find((x) => x.id == el.dataset.id); run(async () => { await J.q(sb.from('categories').update({ active: !c.active }).eq('id', c.id)); await loadCatalog(); }); },
    addCat: () => { const n = (f.newcat || '').trim(); if (!n) return J.toast('Nom de catégorie ?', 'err'); run(async () => { await J.q(sb.from('categories').insert({ name: n, position: S.cats.length })); f.newcat = ''; await loadCatalog(); }, 'Catégorie ajoutée'); },
    // paramètres
    setBool: (el) => { const k = el.dataset.k; run(async () => { await J.q(sb.from('settings').update({ [k]: !S.settings[k] }).eq('id', 1)); await loadCatalog(); }, 'Enregistré'); },
    purgeTest: () => { if (!confirm('Effacer toutes les commandes et réclamations des comptes de test ?')) return; run(async () => { const r = await J.rpc('admin_purge_test'); J.toast(r.commandes + ' commande(s) et ' + r.reclamations + ' réclamation(s) de test effacées'); await Promise.all([loadOrders(), loadTickets()]); }); },
    saveSettings: () => {
      const row = {
        wave_link: (f.wave_link ?? S.settings.wave_link).trim(), om_link: (f.om_link ?? S.settings.om_link).trim(),
        promo_code: (f.promo_code ?? S.settings.promo_code).trim().toUpperCase(), promo_pct: +(f.promo_pct ?? S.settings.promo_pct) || 0,
        free_delivery_min: +(f.free_delivery_min ?? S.settings.free_delivery_min) || 0, tva_pct: +(f.tva_pct ?? S.settings.tva_pct) || 0,
        support_phone: J.cleanPhone(f.support_phone ?? S.settings.support_phone)
      };
      for (const k of ['wave_link', 'om_link']) if (row[k] && !/^https:\/\//.test(row[k])) return J.toast('Le lien doit commencer par https://', 'err');
      run(async () => { await J.q(sb.from('settings').update(row).eq('id', 1)); await loadCatalog(); }, 'Paramètres enregistrés');
    },
    zoneFee: (el) => { const v = parseInt(el.value, 10); if (!(v >= 0)) return; run(async () => { await J.q(sb.from('zones').update({ fee: v }).eq('id', el.dataset.id)); await loadCatalog(); }, 'Tarif mis à jour'); },
    toggleZone: (el) => { const z = S.zones.find((x) => x.id == el.dataset.id); run(async () => { await J.q(sb.from('zones').update({ active: !z.active }).eq('id', z.id)); await loadCatalog(); }); },
    addZone: () => { const n = (f.zname || '').trim(), fee = parseInt(f.zfee, 10); if (!n || !(fee >= 0)) return J.toast('Nom et tarif de la zone ?', 'err'); run(async () => { await J.q(sb.from('zones').insert({ name: n, fee })); f.zname = ''; f.zfee = ''; await loadCatalog(); }, 'Zone ajoutée'); },
    role: (el) => { const u = S.users.find((x) => x.id === el.dataset.id); if (!confirm('Donner le rôle « ' + ROLES[el.value] + ' » à ' + (u.full_name || u.phone) + ' ?')) { el.value = u.role; return; } run(async () => { await J.rpc('set_user_role', { p_user: u.id, p_role: el.value }); await loadUsers(); await loadDrivers(); }, 'Rôle mis à jour'); },
    refresh: () => run(async () => { await Promise.all([loadOrders(), loadDrivers(), loadPw(), loadTickets()]); if (S.page === 'dash') await loadStats(); }, 'Actualisé')
  };
  function showTempPw(u, pw) {
    const msg = 'JeyMo Food : votre mot de passe provisoire est ' + pw + '. Connectez-vous avec votre numéro, puis choisissez un nouveau mot de passe.';
    const ov = document.createElement('div'); ov.className = 'pwov'; ov.id = 'pwov';
    ov.innerHTML = '<div class="pwcard"><i class="ph-fill ph-key pwic"></i><h2>Mot de passe provisoire</h2><p>Pour <b>' + e(u.full_name || '') + '</b> · ' + e(J.prettyPhone(u.phone)) + '<br>Envoyez-le-lui uniquement à son numéro. Il devra le changer à la connexion.</p>' +
      '<div class="pwbig">' + e(pw) + '</div>' +
      '<button class="pwgo wa" data-x="wa"><i class="ph-fill ph-whatsapp-logo"></i>Envoyer par WhatsApp</button>' +
      '<button class="pwgo" data-x="sms" style="background:#2b2119"><i class="ph-fill ph-chat-text"></i>Envoyer par SMS</button>' +
      '<button class="pwgo ghost" data-x="close">Fermer</button></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'wa') J.open(J.waUrl(u.phone, msg));
      if (b.dataset.x === 'sms') J.open('sms:' + J.cleanPhone(u.phone) + '?body=' + encodeURIComponent(msg));
      if (b.dataset.x === 'close') ov.remove();
    });
  }
  async function swap(table, list, id, dir) {
    const i = list.findIndex((x) => x.id === id), j = i + dir; if (j < 0 || j >= list.length) return;
    const a = list[i], b = list[j];
    await J.q(sb.from(table).update({ position: j }).eq('id', a.id)); await J.q(sb.from(table).update({ position: i }).eq('id', b.id));
  }
  function readEdit() {
    const d = S.edit.d;
    root.querySelectorAll('[data-e]').forEach((el) => { d[el.dataset.e] = el.type === 'checkbox' ? el.checked : el.value; });
  }
  const ROLES = { client: 'Client', staff: 'Caisse / cuisine', driver: 'Livreur', admin: 'Administrateur' };

  // ---------- rendu ----------
  const NAV = [
    ['Exploitation', [['dash', 'ph-squares-four', 'Vue d’ensemble'], ['orders', 'ph-receipt', 'Commandes'], ['drivers', 'ph-moped', 'Livreurs'], ['tickets', 'ph-lifebuoy', 'Réclamations']]],
    ['Gestion', [['daily', 'ph-chef-hat', 'Menu du jour'], ['catalog', 'ph-hamburger', 'Catalogue'], ['cats', 'ph-tag', 'Catégories'], ['slides', 'ph-image', 'Slider promo']]],
    ['Système', [['users', 'ph-users-three', 'Comptes & rôles', 1], ['settings', 'ph-gear', 'Paramètres', 1]]]
  ];
  const dailyCount = () => S.products.filter((p) => p.daily).length;
  const tkCount = () => S.tickets.filter((t) => t.status !== 'resolved').length;
  const activeCount = () => S.orders.filter((o) => ['awaiting_payment', 'received', 'preparing', 'ready', 'on_the_way'].includes(o.status)).length;
  function navHtml() {
    return NAV.map(([lbl, items]) => '<div class="lbl">' + lbl + '</div>' + items.filter((n) => !n[3] || isAdmin()).map((n) =>
      '<button class="' + (S.page === n[0] ? 'on' : '') + '" data-act="nav" data-v="' + n[0] + '"><i class="ph ' + n[1] + '"></i>' + n[2] + (n[0] === 'orders' && activeCount() ? '<span class="cnt">' + activeCount() + '</span>' : '') + (n[0] === 'tickets' && tkCount() ? '<span class="cnt">' + tkCount() + '</span>' : '') + (n[0] === 'users' && S.pwReq.length ? '<span class="cnt">' + S.pwReq.length + '</span>' : '') + (n[0] === 'daily' && dailyCount() ? '<span class="cnt" style="background:#4E9E6A">' + dailyCount() + '</span>' : '') + '</button>').join('')).join('');
  }
  function paintNav() { const n = document.getElementById('nav'); if (n) n.innerHTML = navHtml(); }

  const TITLES = { dash: ['Vue d’ensemble', 'Aujourd’hui'], orders: ['Commandes', 'Temps réel · les nouvelles commandes sonnent'], drivers: ['Livreurs', 'Disponibilités et courses'], tickets: ['Réclamations', 'Bugs, paiements à vérifier, questions des clients et livreurs'], daily: ['Menu du jour', 'Les plats mis en avant aujourd’hui dans l’appli client'], catalog: ['Catalogue', 'Produits, prix, disponibilité, photos'], cats: ['Catégories', 'Ordre et noms des rayons'], slides: ['Slider promo', 'Bannières de l’accueil client'], users: ['Comptes & rôles', 'Donner les accès caisse, livreur, admin'], settings: ['Paramètres', 'Boutique, paiements, zones de livraison'] };

  function render() {
    let h;
    if (S.view === 'loading') h = center('<i class="ph ph-spinner"></i> Chargement…');
    else if (S.view === 'error') h = center('<div class="authcard" style="text-align:center"><h2 class="disp">Connexion impossible</h2><p class="muted">' + e(S.error) + '</p><button class="btn btn-g" onclick="location.reload()">Réessayer</button></div>');
    else if (S.view === 'denied') h = center('<div class="authcard" style="text-align:center"><i class="ph-fill ph-lock-key" style="font-size:44px;color:var(--gold)"></i><h2 class="disp">Accès réservé</h2><p class="muted">Ce compte (' + e(S.me.full_name) + ') n’a pas les droits Admin. Demandez à l’administrateur de vous donner un rôle.</p><button class="btn btn-o" data-act="logout">Se déconnecter</button></div>');
    else if (S.view === 'auth') h = center('<div class="authcard"><div class="authlogo"><img src="assets/logo-jeymo.jpg" alt=""><b class="disp">JeyMo Admin</b></div>' +
      '<div class="afield"><i class="ph ph-phone"></i><input data-f="phone" type="tel" inputmode="numeric" placeholder="Numéro de téléphone"></div>' +
      '<div class="afield"><i class="ph ph-lock-simple"></i><input data-f="pw" type="password" placeholder="Mot de passe"></div>' +
      '<button class="btn btn-g" data-act="auth">Se connecter</button><button class="lnkpw" data-act="forgot">Mot de passe oublié ?</button><p class="muted" style="font-size:12px;text-align:center;margin-top:14px">Créez d’abord votre compte dans l’appli client, puis faites-vous attribuer un rôle.</p></div>');
    else {
      const t = TITLES[S.page];
      h = '<div class="admin"><div class="side"><div class="brand"><img src="assets/logo-jeymo.jpg" alt="">JeyMo</div><div class="nav" id="nav">' + navHtml() + '</div>' +
        '<div class="me"><div class="av">' + e(J.initial(S.me.full_name)) + '</div><div style="flex:1"><div style="font:700 13px Sora;color:#fff">' + e(S.me.full_name) + '</div><div style="font:500 11px Manrope;color:#8b7d70">' + ROLES[S.me.role] + '</div></div><button class="mini" data-act="chpw" aria-label="Changer mon mot de passe" style="background:none;border-color:#3a2e26;color:#c3b5a6;margin-right:6px"><i class="ph ph-lock-key"></i></button><button class="mini" data-act="logout" aria-label="Déconnexion" style="background:none;border-color:#3a2e26;color:#c3b5a6"><i class="ph ph-sign-out"></i></button></div></div>' +
        '<div class="main"><div class="topbar"><div><h1 class="disp">' + t[0] + '</h1><div class="sub">' + t[1] + '</div></div><div class="live"><span class="dot"></span>En direct</div><button class="tbtn" data-act="refresh" aria-label="Actualiser"><i class="ph ph-arrows-clockwise"></i></button>' +
        '<button class="tbtn mobonly" data-act="chpw" aria-label="Changer mon mot de passe"><i class="ph ph-lock-key"></i></button><button class="tbtn mobonly" data-act="logout" aria-label="Déconnexion"><i class="ph ph-sign-out"></i></button></div><div class="content">' +
        ({ dash: vDash, orders: vOrders, drivers: vDrivers, tickets: vTickets, daily: vDailyPage, catalog: vCatalog, cats: vCats, slides: vSlides, users: vUsers, settings: vSettings }[S.page])() + '</div></div></div>' + vModal();
    }
    root.innerHTML = h;
    Object.entries(f).forEach(([k, v]) => { const el = root.querySelector('[data-f="' + k + '"]'); if (el && v != null) el.value = v; });
  }
  const center = (x) => '<div class="authwrap">' + x + '</div>';

  function vDash() {
    const s = S.stats;
    if (!s) return '<div class="emptyv"><i class="ph ph-spinner"></i><p>Calcul…</p></div>';
    const max = Math.max(1, ...s.days.map((d) => d.revenue));
    const topMax = Math.max(1, ...s.top.map((t) => t.qty));
    return '<div class="kpis">' + [['ph-currency-circle-dollar', 'var(--cream)', 'var(--gold-d)', J.money(s.today_revenue), 'CA encaissé du jour'], ['ph-receipt', 'var(--blue-bg)', 'var(--blue)', s.today_orders, 'Commandes du jour'], ['ph-basket', 'var(--green-bg)', 'var(--green)', J.money(s.avg_basket), 'Panier moyen'], ['ph-timer', '#F0ECFB', '#7A5AC2', s.in_progress, 'En cours']].map((k) =>
      '<div class="kpi"><div class="top"><span class="ic" style="background:' + k[1] + ';color:' + k[2] + '"><i class="ph-fill ' + k[0] + '"></i></span></div><div class="k">' + k[3] + '</div><div class="lb">' + k[4] + '</div></div>').join('') + '</div>' +
      '<div class="grid2"><div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-chart-bar"></i>Encaissé sur 7 jours</h2></div><div class="bars">' + s.days.map((d, i) =>
        '<div class="bg" title="' + J.money(d.revenue) + '"><div class="bar' + (i === s.days.length - 1 ? ' hl' : '') + '" style="height:' + Math.max(2, Math.round(d.revenue / max * 100)) + '%"></div><small>' + d.day + '</small></div>').join('') + '</div></div>' +
      '<div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-crown-simple"></i>Top produits (7 j)</h2></div>' + (s.top.length ? s.top.map((t, i) =>
        '<div class="rank"><span class="n">' + (i + 1) + '</span><div style="flex:1"><div style="display:flex;justify-content:space-between"><b style="font:600 13px Sora">' + e(t.name) + '</b><span class="muted" style="font:600 12px Manrope">' + t.qty + ' vendus</span></div><div class="bar2"><span style="width:' + Math.round(t.qty / topMax * 100) + '%"></span></div></div></div>').join('') : '<p class="muted">Pas encore de ventes.</p>') + '</div></div>';
  }

  const FILTERS = [['active', 'En cours'], ['awaiting_payment', 'À vérifier'], ['received', 'Reçues'], ['preparing', 'En cuisine'], ['ready', 'Prêtes'], ['on_the_way', 'En route'], ['delivered', 'Livrées'], ['cancelled', 'Annulées']];
  function vOrders() {
    const match = (o, k) => (k === 'active' ? !['delivered', 'cancelled'].includes(o.status) : o.status === k);
    const list = S.orders.filter((o) => match(o, S.filter));
    const online = S.drivers.filter((d) => d.is_online);
    return '<div class="panel"><div class="ph"><div class="ftabs">' + FILTERS.map(([k, l]) => '<button class="ftab' + (S.filter === k ? ' on' : '') + '" data-act="filter" data-v="' + k + '">' + l + '<span class="n">' + S.orders.filter((o) => match(o, k)).length + '</span></button>').join('') + '</div></div>' +
      (list.length ? '<div class="olist">' + list.map((o) => orderCard(o, online)).join('') + '</div>' : '<div class="emptyv"><i class="ph ph-tray"></i><p style="margin-top:10px;font-weight:600">Aucune commande ici</p></div>') + '</div>';
  }
  function orderCard(o, online) {
    const st = J.STATUS[o.status], its = S.items[o.id] || [];
    const sum = its.map((i) => i.qty + '× ' + i.name + (i.supplements.length ? ' (+' + i.supplements.map((s) => s.name).join(', ') + ')' : '')).join(' · ');
    const paid = o.payment_status === 'paid';
    let acts = '';
    if (o.pay_switched && o.payment_status === 'declared' && o.status !== 'cancelled') acts = '<button class="adv g" data-act="paid" data-id="' + o.id + '"><i class="ph-bold ph-check"></i>Paiement reçu</button><button class="adv" style="background:#fff;color:var(--red);border:1px solid var(--line2)" data-act="notPaid" data-id="' + o.id + '">Non reçu</button>';
    else if (o.status === 'awaiting_payment') acts = '<button class="adv g" data-act="paid" data-id="' + o.id + '"><i class="ph-bold ph-check"></i>Paiement reçu</button><button class="adv" style="background:#fff;color:var(--red);border:1px solid var(--line2)" data-act="notPaid" data-id="' + o.id + '">Non reçu</button>';
    else if (o.status === 'received') acts = '<button class="adv" data-act="status" data-id="' + o.id + '" data-v="preparing"><i class="ph-bold ph-cooking-pot"></i>En cuisine</button>';
    else if (o.status === 'preparing') acts = '<button class="adv" data-act="status" data-id="' + o.id + '" data-v="ready"><i class="ph-bold ph-package"></i>Prête</button>';
    else if (o.status === 'ready' && o.mode === 'delivery') acts = o.driver_id ? '<button class="adv" data-act="status" data-id="' + o.id + '" data-v="on_the_way"><i class="ph-bold ph-moped"></i>Partie en livraison</button>' : '<span class="muted" style="font:600 12px Manrope">Attribuez un livreur ↓</span>';
    else if (o.status === 'ready') acts = '<button class="adv g" data-act="status" data-id="' + o.id + '" data-v="delivered"' + (o.pay_method === 'cash' ? ' data-cash="1"' : '') + '><i class="ph-bold ph-hand-coins"></i>Remise au client' + (o.pay_method === 'cash' ? ' (encaissé)' : '') + '</button>';
    else if (o.status === 'on_the_way') acts = '<button class="adv g" data-act="status" data-id="' + o.id + '" data-v="delivered"' + (o.pay_method === 'cash' ? ' data-cash="1"' : '') + '><i class="ph-bold ph-check"></i>Livrée</button>';
    const canCancel = !['delivered', 'cancelled'].includes(o.status);
    const drvSel = o.mode === 'delivery' && ['received', 'preparing', 'ready'].includes(o.status)
      ? '<select class="inp" data-change="assign" data-id="' + o.id + '" style="padding:7px 9px;font-size:12.5px"><option value="">' + (o.driver_id ? '🛵 ' + e(o.driver_name) : 'Attribuer un livreur…') + '</option>' + S.drivers.filter((d) => d.id !== o.driver_id).map((d) => '<option value="' + d.id + '">' + e(d.full_name) + (d.is_online ? ' · en ligne' : ' · hors ligne') + '</option>').join('') + '</select>' : (o.driver_id ? '<span class="muted" style="font:600 12px Manrope"><i class="ph-fill ph-moped"></i> ' + e(o.driver_name) + '</span>' : '');
    return '<div class="ocard ocol' + (o.status === 'awaiting_payment' ? ' pri' : '') + '">' +
      '<div class="orow1"><div class="oid">' + e(o.code) + '<div class="t">' + J.time(o.created_at) + '</div></div><span class="mode ' + (o.mode === 'delivery' ? 'd' : o.mode === 'pickup' ? 'p' : 'o') + '">' + J.MODE[o.mode] + '</span><span class="tag ' + st.c + '">' + st.l + '</span><span class="amt" style="margin-left:auto">' + J.money(o.total) + '</span></div>' +
      '<div class="items"><div class="nm">' + e(o.customer_name || 'Client') + ' · <a data-act="call" data-v="' + e(o.customer_phone) + '">' + e(J.prettyPhone(o.customer_phone)) + '</a> · <a data-act="wa" data-v="' + e(o.customer_phone) + '">WhatsApp</a></div><div class="dt" style="white-space:normal">' + e(sum) + '</div>' +
      '<div class="dt">' + J.PAY[o.pay_method] + ' · ' + (paid ? '<b style="color:var(--green)">payé</b>' : o.payment_status === 'declared' ? '<b style="color:var(--gold-d)">' + (o.pay_switched ? 'déclaré à la livraison (prévu en espèces) · à vérifier' : 'déclaré par le client') + '</b>' : o.payment_status === 'failed' ? '<b style="color:var(--red)">non reçu</b>' : 'à encaisser') +
      (o.payer_phone ? ' · payé depuis ' + e(J.prettyPhone(o.payer_phone)) : '') + (o.payment_ref ? ' · réf. ' + e(o.payment_ref) : '') + '</div>' +
      (o.mode === 'delivery' ? '<div class="dt" style="white-space:normal"><i class="ph-fill ph-map-pin" style="color:var(--gold-d)"></i> ' + e([o.zone_name, o.address, o.landmark].filter(Boolean).join(' · ')) + ' <a data-act="maps" data-id="' + o.id + '">Carte</a></div>' : '') +
      (o.note ? '<div class="dt" style="white-space:normal">📝 ' + e(o.note) + '</div>' : '') + '</div>' +
      '<div class="orow2">' + drvSel + '<div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">' + acts + (canCancel ? '<button class="xghost" data-act="cancelOrder" data-id="' + o.id + '" data-code="' + e(o.code) + '" aria-label="Annuler"><i class="ph ph-x"></i></button>' : '') + '</div></div></div>';
  }

  function vTickets() {
    const F = { todo: ['À traiter', (t) => t.status !== 'resolved'], payment: ['Paiements', (t) => t.kind === 'payment' && t.status !== 'resolved'], bug: ['Bugs', (t) => t.kind === 'bug' && t.status !== 'resolved'], resolved: ['Résolues', (t) => t.status === 'resolved'], all: ['Toutes', () => true] };
    const list = S.tickets.filter(F[S.tf][1]);
    const chips = '<div class="fchips">' + Object.entries(F).map(([k, [l, fn]]) => '<button class="' + (S.tf === k ? 'on' : '') + '" data-act="tf" data-v="' + k + '">' + l + ' <span>' + S.tickets.filter(fn).length + '</span></button>').join('') + '</div>';
    return chips + (list.length ? list.map(tkCard).join('') : '<div class="panel"><div class="emptyv"><i class="ph ph-lifebuoy"></i><p>Rien à traiter ici.</p></div></div>');
  }
  function tkCard(t) {
    const u = S.tkUsers[t.user_id] || {}, o = t.order_id ? S.tkOrders[t.order_id] : null, m = t.meta || {};
    const kc = { bug: ['#FBEAE8', 'var(--red)', 'ph-bug'], payment: ['#E3F6FF', '#1677b3', 'ph-receipt'], order: ['var(--cream)', 'var(--gold-d)', 'ph-package'], other: ['#f1ede8', 'var(--taupe)', 'ph-chat-circle'] }[t.kind];
    const ts = J.TSTATUS[t.status];
    const tech = [m.app && ('appli ' + m.app + (m.view ? ' · écran ' + m.view : '')), m.version && ('version ' + m.version), m.ecran, m.enLigne === false && 'hors ligne', m.ua && m.ua.replace(/.*\((.*?)\).*/, '$1').slice(0, 60)].filter(Boolean).join(' · ');
    const errs = (m.erreurs || []).map((x) => '<div>' + e((x.t || '').slice(11, 16) + ' ' + x.m + (x.s ? ' (' + x.s + ')' : '')) + '</div>').join('');
    return '<div class="panel tk' + (t.status === 'resolved' ? ' done' : '') + '"><div class="tkh"><span class="tki" style="background:' + kc[0] + ';color:' + kc[1] + '"><i class="ph-fill ' + kc[2] + '"></i></span><div style="flex:1;min-width:0"><b>' + e(t.code) + ' · ' + J.KIND[t.kind] + '</b><div class="muted" style="font-size:12px">' + J.date(t.created_at) + ' · ' + e(u.full_name || '—') + (u.role === 'driver' ? ' (livreur)' : '') + ' · ' + e(J.prettyPhone(u.phone)) + '</div></div><span class="tag ' + ts.c + '">' + ts.l + '</span></div>' +
      (o ? '<div class="tko"><b>' + e(o.code) + '</b> · ' + J.money(o.total) + ' · ' + J.PAY[o.pay_method] + ' · ' + (o.payment_status === 'paid' ? '<b style="color:var(--green)">payé</b>' : o.payment_status === 'declared' ? '<b style="color:var(--gold-d)">à vérifier</b>' : o.payment_status === 'failed' ? '<b style="color:var(--red)">non reçu</b>' : 'non payé') + ' · ' + J.STATUS[o.status].l + '</div>' : '') +
      (t.kind === 'payment' ? '<div class="tkpay"><div><span>Transaction</span><b>' + e(t.pay_ref || '—') + '</b></div><div><span>Payé depuis</span><b>' + e(J.prettyPhone(t.payer_phone || (o && o.payer_phone) || '') || '—') + '</b></div><div><span>Montant attendu</span><b>' + (o ? J.money(o.total) : '—') + '</b></div></div>' : '') +
      (t.message ? '<p class="tkm">' + e(t.message) + '</p>' : '') +
      (t.photo_path ? '<button class="btn btn-o" data-act="tkPhoto" data-v="' + e(t.photo_path) + '" style="margin:6px 0 0"><i class="ph ph-image"></i>Voir la capture</button>' : '') +
      (tech || errs ? '<details class="tkt"><summary>Détails techniques</summary>' + (tech ? '<div>' + e(tech) + '</div>' : '') + (errs ? '<div style="margin-top:6px;color:var(--red)">' + errs + '</div>' : '') + '</details>' : '') +
      (t.reply ? '<div class="tkr"><b>Votre réponse</b> · ' + J.date(t.replied_at) + '<p>' + e(t.reply) + '</p></div>' : '') +
      (t.status !== 'resolved' ? '<textarea class="inp tkin" data-f="rep' + t.id + '" placeholder="Répondre au client (il voit la réponse dans l’appli)…">' + e(f['rep' + t.id] || '') + '</textarea>' +
        '<div class="tka">' + (t.kind === 'payment' && o && o.payment_status !== 'paid' ? '<button class="btn btn-g" data-act="tkFound" data-id="' + t.id + '"><i class="ph-bold ph-check"></i>Paiement retrouvé</button><button class="btn btn-o" style="color:var(--red)" data-act="tkNotFound" data-id="' + t.id + '">Introuvable</button>'
          : '<button class="btn btn-g" data-act="tkReply" data-id="' + t.id + '"><i class="ph ph-paper-plane-tilt"></i>Répondre</button><button class="btn btn-o" data-act="tkStatus" data-id="' + t.id + '" data-v="resolved"><i class="ph ph-check"></i>Résolue</button>') +
        '<button class="mini" data-act="call" data-v="' + e(u.phone) + '" aria-label="Appeler"><i class="ph ph-phone"></i></button><button class="mini" data-act="wa" data-v="' + e(u.phone) + '" aria-label="WhatsApp"><i class="ph ph-whatsapp-logo"></i></button></div>'
        : '<div class="tka"><button class="btn btn-o" data-act="tkStatus" data-id="' + t.id + '" data-v="open">Rouvrir</button></div>') + '</div>';
  }
  function vDrivers() {
    const busy = (d) => S.orders.filter((o) => o.driver_id === d.id && ['received', 'preparing', 'ready', 'on_the_way'].includes(o.status));
    return '<div class="panel">' + (S.drivers.length ? '<table><thead><tr><th>Livreur</th><th>Statut</th><th>Courses en cours</th><th></th></tr></thead><tbody>' + S.drivers.map((d) =>
      '<tr><td><div style="display:flex;align-items:center;gap:10px"><span class="avs">' + e(J.initial(d.full_name)) + '</span><div><b style="font:600 13.5px Sora">' + e(d.full_name) + '</b><div class="muted" style="font-size:12px">' + e(J.prettyPhone(d.phone)) + '</div></div></div></td>' +
      '<td><span class="badge2 ' + (d.is_online ? 'on-b' : 'off-b') + '"><i class="ph-fill ph-circle" style="font-size:8px"></i>' + (d.is_online ? 'En ligne' : 'Hors ligne') + '</span></td><td>' + (busy(d).map((o) => e(o.code)).join(', ') || '—') + '</td>' +
      '<td><button class="mini" data-act="call" data-v="' + e(d.phone) + '" aria-label="Appeler"><i class="ph ph-phone"></i></button></td></tr>').join('') + '</tbody></table>'
      : '<div class="emptyv"><i class="ph ph-moped"></i><p>Aucun livreur.<br>Le livreur crée son compte dans l’appli Livreur, puis vous lui donnez le rôle « Livreur » dans Comptes & rôles.</p></div>') + '</div>';
  }

  function vCatalog() {
    const cn = (id) => (S.cats.find((c) => c.id === id) || {}).name || '—';
    return '<div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-hamburger"></i>Produits (' + S.products.length + ')</h2><button class="btn btn-g" data-act="editProd"><i class="ph-bold ph-plus"></i>Ajouter</button></div>' +
      '<table><thead><tr><th>Produit</th><th>Catégorie</th><th>Prix (F)</th><th>Disponible</th><th></th></tr></thead><tbody>' + S.products.map((p) =>
        '<tr><td><div style="display:flex;align-items:center;gap:11px"><div class="pthumb">' + (p.photo_url ? '<img src="' + e(J.photo(p.photo_url)) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:10px">' : '<i class="ph-fill ph-image"></i>') + '</div><div><b style="font:600 13.5px Sora">' + e(p.name) + '</b>' + (p.daily ? ' <span class="badge2" style="background:#e8f5ec;color:#2f7a48">Du jour</span>' : '') + '<div class="muted" style="font-size:12px">★ ' + p.rating + ' · ' + p.prep_min + ' min</div></div></div></td>' +
        '<td><span class="chipcat">' + (p.category_id ? e(cn(p.category_id)) : 'Menu du jour') + '</span></td><td><input class="iprice" type="number" min="0" step="50" value="' + p.price + '" data-change="price" data-id="' + p.id + '"></td>' +
        '<td><button class="tog' + (p.available ? ' on' : '') + '" data-act="avail" data-id="' + p.id + '" aria-label="Disponible"></button></td><td><button class="mini" data-act="editProd" data-id="' + p.id + '" aria-label="Modifier"><i class="ph ph-pencil-simple"></i></button></td></tr>').join('') + '</tbody></table></div>';
  }
  function vDailyPage() {
    const cn = (id) => (S.cats.find((c) => c.id === id) || {}).name || '—';
    const on = S.products.filter((p) => p.daily), q = (f.dq || '').toLowerCase();
    const match = (p) => !q || (p.name + ' ' + cn(p.category_id) + ' ' + (p.description || '')).toLowerCase().includes(q);
    const mine = S.products.filter((p) => !p.daily && !p.category_id && match(p));
    const others = S.products.filter((p) => !p.daily && p.category_id && match(p));
    const row = (p) => '<div class="frow"><div class="pthumb">' + (p.photo_url ? '<img src="' + e(J.photo(p.photo_url)) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:10px">' : '<i class="ph-fill ph-bowl-food"></i>') + '</div><div class="fl" style="min-width:0"><b>' + e(p.name) + '</b><span>' + (p.category_id ? e(cn(p.category_id)) : 'Plat du jour') + ' · ' + J.money(p.price) + (p.available ? '' : ' · <b style="color:var(--red)">épuisé</b>') + '</span>' + (p.description ? '<span class="ddsc">' + e(p.description) + '</span>' : '') + '</div>' +
      '<button class="mini" data-act="editProd" data-id="' + p.id + '" aria-label="Modifier"><i class="ph ph-pencil-simple"></i></button>' +
      (!p.category_id && !p.daily ? '<button class="mini" data-act="delDaily" data-id="' + p.id + '" aria-label="Supprimer"><i class="ph ph-trash"></i></button>' : '') +
      '<button class="tog' + (p.daily ? ' on' : '') + '" data-act="daily" data-id="' + p.id + '" aria-label="Au menu du jour"></button></div>';
    const sub = (t) => '<div class="lbl" style="font:700 11.5px Sora;letter-spacing:.06em;text-transform:uppercase;color:var(--taupe);margin:14px 0 4px">' + t + '</div>';
    return '<div class="grid2"><div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-chef-hat"></i>Aujourd’hui (' + on.length + ')</h2><button class="btn btn-g" data-act="newDaily"><i class="ph-bold ph-plus"></i>Créer un plat</button></div>' +
      (on.length ? on.map(row).join('') + '<button class="btn btn-o" data-act="clearDaily" style="margin-top:10px"><i class="ph ph-broom"></i>Tout retirer du menu</button>' : '<p class="muted" style="padding:10px 0">Aucun plat du jour. Cliquez sur <b>Créer un plat</b> pour ajouter un plat avec sa photo, son prix et son descriptif, ou activez un plat existant dans la liste à côté.</p>') +
      (isAdmin() ? '<div class="frow" style="margin-top:12px"><div class="fl"><b>Message affiché</b><span>Ex. « Servi de 11h à 15h »</span></div><input class="inp" style="width:min(320px,100%)" data-f="daily_note" value="' + e(S.settings.daily_note || '') + '"><button class="btn btn-g" data-act="saveDailyNote" aria-label="Enregistrer"><i class="ph-bold ph-floppy-disk"></i></button></div>' : '') +
      '<p class="muted" style="font-size:12px;margin-top:10px">Les plats créés ici n’apparaissent que dans le menu du jour. Retirés du menu, ils restent enregistrés à côté pour un autre jour.</p></div>' +
      '<div class="panel"><div class="ph"><input class="inp" data-f="dq" data-live="daily" placeholder="Rechercher un plat…" style="flex:1"></div><div id="dlist">' +
      (mine.length ? sub('Mes plats du jour enregistrés') + mine.map(row).join('') : '') + (others.length ? sub('Produits du catalogue') + others.map(row).join('') : '') + '</div></div></div>';
  }
  function vCats() {
    return '<div class="panel">' + S.cats.map((c, i) => '<div class="frow"><span class="slidepos">' + (i + 1) + '</span><input class="inp" style="flex:1" value="' + e(c.name) + '" data-change="catName" data-id="' + c.id + '">' +
      '<button class="mini" data-act="moveCat" data-id="' + c.id + '" data-v="-1" aria-label="Monter"><i class="ph ph-arrow-up"></i></button><button class="mini" data-act="moveCat" data-id="' + c.id + '" data-v="1" aria-label="Descendre"><i class="ph ph-arrow-down"></i></button>' +
      '<button class="tog' + (c.active ? ' on' : '') + '" data-act="toggleCat" data-id="' + c.id + '" aria-label="Visible"></button></div>').join('') +
      '<div class="frow"><input class="inp" style="flex:1" data-f="newcat" placeholder="Nouvelle catégorie"><button class="btn btn-g" data-act="addCat"><i class="ph-bold ph-plus"></i>Ajouter</button></div></div>';
  }
  function vSlides() {
    return '<div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-image"></i>Bannières (' + S.slides.length + ')</h2><button class="btn btn-g" data-act="editSlide"><i class="ph-bold ph-plus"></i>Nouvelle</button></div>' +
      S.slides.map((s, i) => '<div class="slidecard"><span class="slidepos">' + (i + 1) + '</span><div class="slidethumb">' + (s.image_url ? '<img src="' + e(J.photo(s.image_url)) + '" alt="" style="width:100%;height:100%;object-fit:cover">' : '') + '</div>' +
        '<div class="slidemeta"><div class="eb2">' + e(s.eyebrow) + '</div><div class="ti">' + e(s.title) + '</div><div class="su">' + e(s.subtitle) + '</div><div class="tg"><span class="chipcat">' + e(s.cta) + '</span><span class="chipcat">→ ' + e(s.target_cat) + '</span>' + (s.active ? '' : '<span class="badge2 off-b">masquée</span>') + '</div></div>' +
        '<div class="slideacts"><button class="mini" data-act="moveSlide" data-id="' + s.id + '" data-v="-1" aria-label="Monter"><i class="ph ph-arrow-up"></i></button><button class="mini" data-act="moveSlide" data-id="' + s.id + '" data-v="1" aria-label="Descendre"><i class="ph ph-arrow-down"></i></button>' +
        '<button class="mini" data-act="toggleSlide" data-id="' + s.id + '" aria-label="Afficher ou masquer"><i class="ph ' + (s.active ? 'ph-eye' : 'ph-eye-slash') + '"></i></button><button class="mini" data-act="editSlide" data-id="' + s.id + '" aria-label="Modifier"><i class="ph ph-pencil-simple"></i></button><button class="mini" data-act="delSlide" data-id="' + s.id + '" aria-label="Supprimer"><i class="ph ph-trash"></i></button></div></div>').join('') + '</div>';
  }
  function vUsers() {
    const q = (f.userq || '').toLowerCase();
    const list = S.users.filter((u) => !q || (u.full_name + ' ' + u.phone).toLowerCase().includes(q));
 const reqs = S.pwReq.length ? '<div class="panel" style="border:2px solid #F26A1B"><div class="ph"><h2 class="disp"><i class="ph ph-key"></i>Mots de passe oubliés (' + S.pwReq.length + ')</h2></div>' + S.pwReq.map((r) =>
      '<div class="frow"><div class="fl"><b>' + e(r.p.full_name || '—') + '</b><span>' + e(J.prettyPhone(r.phone)) + ' · demandé ' + J.time(r.created_at) + '</span></div><button class="btn btn-g" data-act="resetPw" data-id="' + r.user_id + '"><i class="ph ph-key"></i>Mot de passe provisoire</button><button class="mini" data-act="dismissPw" data-id="' + r.id + '" aria-label="Ignorer"><i class="ph ph-x"></i></button></div>').join('') +
      '<p class="muted" style="font-size:12px;margin-top:8px">Avant d’envoyer, assurez-vous que la personne est bien la titulaire du numéro (appel ou message depuis ce numéro).</p></div>' : '';
    return reqs + '<div class="panel"><div class="ph"><input class="inp" data-f="userq" data-live="users" placeholder="Rechercher un nom ou un numéro" style="flex:1"></div><div id="ulist">' + usersTable(list) + '</div></div>';
  }
  function usersTable(list) {
    return '<table class="utable"><thead><tr><th>Compte</th><th>Rôle</th></tr></thead><tbody>' + list.map((u) =>
      '<tr><td><div style="display:flex;align-items:center;gap:10px"><span class="avs">' + e(J.initial(u.full_name)) + '</span><div><b style="font:600 13.5px Sora">' + e(u.full_name || '—') + '</b><div class="muted" style="font-size:12px">' + e(J.prettyPhone(u.phone)) + ' · inscrit le ' + J.date(u.created_at) + '</div></div></div></td>' +
      '<td><div style="display:flex;gap:6px;align-items:center"><select class="inp" data-change="role" data-id="' + u.id + '"' + (u.id === S.me.id ? ' disabled' : '') + '>' + Object.entries(ROLES).map(([k, l]) => '<option value="' + k + '"' + (u.role === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' + (u.id === S.me.id ? '' : '<button class="mini" data-act="resetPw" data-id="' + u.id + '" aria-label="Réinitialiser le mot de passe" title="Mot de passe provisoire"><i class="ph ph-key"></i></button>') + '</div></td></tr>').join('') + '</tbody></table>';
  }
  function vSettings() {
    const s = S.settings, tog = (k, l, sub) => '<div class="frow"><div class="fl"><b>' + l + '</b><span>' + sub + '</span></div><button class="tog' + (s[k] ? ' on' : '') + '" data-act="setBool" data-k="' + k + '" aria-label="' + l + '"></button></div>';
    const inp = (k, l, sub, type, ph) => '<div class="frow"><div class="fl"><b>' + l + '</b><span>' + sub + '</span></div><input class="inp" style="width:min(320px,100%)" type="' + (type || 'text') + '" data-f="' + k + '" value="' + e(s[k]) + '" placeholder="' + (ph || '') + '"></div>';
    return '<div class="grid2"><div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-storefront"></i>Boutique & paiements</h2></div>' +
      tog('shop_open', 'Boutique ouverte', 'Fermée : le menu reste visible mais on ne peut plus commander') +
      tog('pay_wave', 'Wave', 'Paiement par lien marchand Wave') + inp('wave_link', 'Lien de paiement Wave', 'Copié depuis Wave Business', 'url', 'https://pay.wave.com/…') +
      tog('pay_om', 'Orange Money', 'Paiement par lien marchand Orange Money') + inp('om_link', 'Lien de paiement Orange Money', 'Copié depuis OM Business', 'url', 'https://…') +
      tog('pay_cash', 'Espèces', 'À la livraison ou au comptoir') +
      tog('handover_unconfirmed', 'Remise sans attendre ma confirmation', 'Si le client paie par Wave / Orange Money au livreur : désactivé, le livreur attend que vous confirmiez le paiement') +
      inp('promo_code', 'Code promo', 'Laisser vide pour désactiver') + inp('promo_pct', 'Réduction du code (%)', '', 'number') +
      inp('free_delivery_min', 'Livraison offerte dès (F)', '0 = jamais offerte', 'number') + inp('tva_pct', 'TVA (%)', '0 si non applicable', 'number') +
      inp('support_phone', 'Téléphone de la boutique', 'Affiché aux clients', 'tel') +
      '<button class="btn btn-g" data-act="saveSettings" style="margin-top:14px"><i class="ph-bold ph-floppy-disk"></i>Enregistrer</button></div>' +
      '<div class="panel"><div class="ph"><h2 class="disp"><i class="ph ph-map-pin"></i>Zones de livraison</h2></div>' + S.zones.map((z) =>
        '<div class="frow"><div class="fl"><b>' + e(z.name) + '</b></div><input class="iprice" type="number" min="0" step="250" value="' + z.fee + '" data-change="zoneFee" data-id="' + z.id + '"><button class="tog' + (z.active ? ' on' : '') + '" data-act="toggleZone" data-id="' + z.id + '" aria-label="Active"></button></div>').join('') +
      '<div class="frow"><input class="inp" style="flex:1;min-width:0" data-f="zname" placeholder="Nouvelle zone"><input class="iprice" type="number" data-f="zfee" placeholder="Tarif"><button class="btn btn-g" data-act="addZone" aria-label="Ajouter"><i class="ph-bold ph-plus"></i></button></div></div></div>' +
      '<div class="panel" style="margin-top:16px"><div class="ph"><h2 class="disp"><i class="ph ph-flask"></i>Données de test</h2></div><p class="muted" style="font-size:13px;margin:0 0 12px">Efface les commandes et réclamations passées avec les comptes de test (Client Test, Livreur Test). Les vraies commandes ne sont pas touchées.</p><button class="btn btn-o" data-act="purgeTest" style="color:var(--red)"><i class="ph ph-trash"></i>Effacer les données de test</button></div>';
  }

  function vModal() {
    if (!S.edit) return '';
    const { kind, d } = S.edit;
    const field = (k, l, type, extra) => '<div class="mfield"><label>' + l + '</label><input data-e="' + k + '" type="' + (type || 'text') + '" value="' + e(d[k] == null ? '' : d[k]) + '" ' + (extra || '') + '></div>';
    const img = kind === 'prod' ? d.photo_url : d.image_url;
    let body = '<div class="mfield"><label>Photo</label><div style="display:flex;gap:12px;align-items:center"><div class="pthumb" style="width:84px;height:64px">' + (img ? '<img src="' + e(J.photo(img)) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:10px">' : '<i class="ph ph-image"></i>') + '</div><label class="btn btn-o" style="cursor:pointer"><i class="ph ph-upload-simple"></i>Choisir une photo<input type="file" accept="image/*" data-change="photo" style="display:none"></label></div></div>';
    if (kind === 'prod') {
      body += field('name', 'Nom du plat') + '<div class="mfield"><label>Où l’afficher</label><select data-e="category_id"><option value=""' + (d.category_id ? '' : ' selected') + '>Menu du jour uniquement</option>' + S.cats.map((c) => '<option value="' + c.id + '"' + (c.id == d.category_id ? ' selected' : '') + '>Catalogue · ' + e(c.name) + '</option>').join('') + '</select></div>' +
        '<div class="mrow2">' + field('price', 'Prix (F)', 'number', 'min="0" step="50"') + field('prep_min', 'Préparation (min)', 'number', 'min="1"') + '</div>' +
        '<div class="mfield"><label>Descriptif</label><textarea data-e="description" rows="4" placeholder="Ex. Riz gras au poulet braisé, alloco et sauce piment maison. Servi avec une boisson.">' + e(d.description || '') + '</textarea></div>' +
        '<div class="mrow2">' + field('tag', 'Badge (ex. Best-seller)') + field('kcal', 'Calories', 'number') + '</div>' +
        '<div class="mtogrow" style="margin-bottom:10px"><span>Au menu du jour</span><input type="checkbox" data-e="daily"' + (d.daily ? ' checked' : '') + '></div>' +
        '<div class="mtogrow" style="margin-bottom:10px"><span>Dans « Populaires »</span><input type="checkbox" data-e="popular"' + (d.popular ? ' checked' : '') + '></div>' +
        '<div class="mtogrow"><span>Disponible</span><input type="checkbox" data-e="available"' + (d.available ? ' checked' : '') + '></div>';
    } else {
      body += field('eyebrow', 'Sur-titre') + field('title', 'Titre') + field('subtitle', 'Texte') + '<div class="mrow2">' + field('cta', 'Bouton') +
        '<div class="mfield"><label>Ouvre la catégorie</label><select data-e="target_cat">' + ['Populaires'].concat(S.cats.map((c) => c.name)).map((c) => '<option' + (c === d.target_cat ? ' selected' : '') + '>' + e(c) + '</option>').join('') + '</select></div></div>' +
        '<div class="mtogrow"><span>Visible</span><input type="checkbox" data-e="active"' + (d.active ? ' checked' : '') + '></div>';
    }
    return '<div class="modalov show" data-act="closeEdit"></div><div class="modalcard show"><h3>' + (d.id ? 'Modifier' : 'Ajouter') + (kind === 'prod' ? (S.edit.daily ? ' un plat du jour' : ' un produit') : ' une bannière') + '</h3><div class="msub">Les changements apparaissent immédiatement dans l’appli client.</div>' + body +
      '<div class="mactions">' + (kind === 'prod' && d.id ? '<button class="btn btn-o" data-act="delProd" style="color:var(--red)"><i class="ph ph-trash"></i></button>' : '') + '<button class="btn btn-o" data-act="closeEdit">Annuler</button><button class="btn btn-g" data-act="saveEdit">Enregistrer</button></div></div>';
  }

  // ---------- évènements ----------
  root.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT') return;
    if (el.tagName === 'A') ev.preventDefault();
    if (el.classList.contains('modalov') && ev.target !== el) return;
    const fn = A[el.dataset.act]; if (fn) fn(el);
  });
  root.addEventListener('input', (ev) => {
    const el = ev.target; if (el.dataset.f) f[el.dataset.f] = el.value;
    if (el.dataset.live === 'daily') { const g = document.createElement('div'); g.innerHTML = vDailyPage(); const n = g.querySelector('#dlist'), o = document.getElementById('dlist'); if (n && o) o.innerHTML = n.innerHTML; }
    if (el.dataset.live === 'users') { const q = el.value.toLowerCase(); document.getElementById('ulist').innerHTML = usersTable(S.users.filter((u) => !q || (u.full_name + ' ' + u.phone).toLowerCase().includes(q))); }
  });
  root.addEventListener('change', (ev) => { const el = ev.target; if (el.dataset.change && A[el.dataset.change]) A[el.dataset.change](el); });
  root.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && S.view === 'auth') A.auth(); });
  boot();
})();
