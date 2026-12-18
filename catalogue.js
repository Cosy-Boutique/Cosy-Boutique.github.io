/* ============================================================
   COSY — CATALOGUE.JS
   Lit le catalogue dans Supabase (produits, collections, catégories, tuiles d'accueil,
   essentiels, stock) et le branche sur le site.
   À charger EN DERNIER : après univers.js, wedding.js et variantes.js
   <script src="catalogue.js?v=1"></script>
   Si la base est vide ou injoignable, le site continue avec ses données actuelles.
   ============================================================ */
(function () {
    'use strict';
    if (typeof supabaseClient === 'undefined' || typeof PRODUCTS === 'undefined') return;
    const db = supabaseClient;
    const R = (x) => !x ? '' : (/^https?:|\//.test(x) ? x : CLOUDINARY_BASE_URL + x);   // nom Cloudinary -> URL
    let stockMap = {};                                                                   // sku -> disponible ?

    const inStock = (id) => stockMap[id] !== false;
    function isOut(r, variants) {
        if (r.out_of_stock || !inStock(r.id)) return true;
        return variants.length > 0 && variants.every((v) => stockMap[v.id] === false);
    }
    function toProduct(r) {
        const vs = (r.variants || []).map((v) => Object.assign({}, v, { image: R(v.image), localImage: true }));
        const imgs = (r.images || []).map(R);
        const p = { id: r.id, name: r.name, category: r.category.length > 1 ? r.category : r.category[0], price: Number(r.price),
            image: R(r.image || imgs[0]), localImage: true, univers: r.univers, style: r.style, outOfStock: isOut(r, vs), _manualOut: !!r.out_of_stock };
        if (r.collection) p.collection = r.collection;
        if (r.subtitle) p.subtitle = r.subtitle;
        if (r.is_new) p.isNew = true;
        if (vs.length) p.variants = vs;
        if (imgs.length > 1) p.images = imgs;
        return p;
    }
    function toEssential(r) {
        const o = r.essential_opts || {}, imgs = (r.images || []).map(R);
        const e = { id: r.id, name: r.name, subtitle: r.subtitle || '', price: Number(r.price), localImage: true, image: R(r.image || imgs[0]), outOfStock: r.out_of_stock || !inStock(r.id) };
        if (imgs.length > 1) e.images = imgs;
        if ((o.sizes || []).length) e.sizes = o.sizes.map((s) => Object.assign({}, s, { image: R(s.image) }));
        if ((o.colors || []).length) e.colors = o.colors.map((c) => Object.assign({}, c, { image: R(c.image) }));
        if (o.sizeGuide) e.sizeGuide = R(o.sizeGuide);
        return e;
    }

    function applyCollections(rows) {
        const keep = {}; Object.keys(COLLECTIONS).forEach((k) => { keep[k] = COLLECTIONS[k]; delete COLLECTIONS[k]; });
        rows.forEach((c) => {
            const base = keep[c.slug] || {};
            const upd = { slug: c.slug, name: c.name, eyebrow: c.eyebrow || '', quote: c.quote || '', tileImage: R(c.tile_image) };
            if (c.slug !== 'wedding') Object.assign(upd, { backgroundVideo: c.background_video || '', backgroundImage: R(c.background_image || c.tile_image), overlayGradient: c.overlay_gradient || base.overlayGradient });
            COLLECTIONS[c.slug] = Object.assign(base, upd);       // wedding : seul l'habillage de la vignette est piloté ici
        });
        const wedTxt = (document.querySelector('.collection-tile[data-collection="wedding"] .collection-tile-caption p') || {}).textContent;
        if (typeof renderCollectionsGallery === 'function') renderCollectionsGallery();
        const w = document.querySelector('.collection-tile[data-collection="wedding"] .collection-tile-caption p');
        if (w && wedTxt) w.textContent = wedTxt;
    }

    function applyHome(cats, tiles) {
        const cfg = window.COSY_CFG; if (!cfg) return;           // fourni par univers.js (voir les 2 lignes à ajouter)
        ['femme', 'homme'].forEach((u) => {
            const list = cats.filter((c) => c.univers.includes(u)).map((c) => ({ key: c.key, label: (u === 'homme' && c.label_homme) || c.label }));
            if (list.length) cfg.UNIVERS[u].categories = list;
            const t = tiles && tiles[u]; if (t) { cfg.UNIVERS[u].tileTitle = t.title || cfg.UNIVERS[u].tileTitle; cfg.UNIVERS[u].tagline = t.tagline || cfg.UNIVERS[u].tagline; if (t.image) cfg.UNIVERS[u].tileImage = { src: R(t.image), local: true }; }
            const tile = document.querySelector('.univers-tile[data-univers="' + u + '"]'); if (!tile) return;
            const c = cfg.UNIVERS[u]; tile.querySelector('img').src = getImageUrl(c.tileImage.src, c.tileImage.local);
            tile.querySelector('.univers-tile-title').textContent = c.tileTitle;
            tile.querySelector('.univers-chips').innerHTML = c.categories.map((k) => '<button class="univers-chip" data-univers="' + u + '" data-cat="' + k.key + '">' + k.label + '</button>').join('');
        });
    }

    async function loadStock() {
        const r = await db.rpc('get_stock'); if (r.error) return;
        stockMap = {}; (r.data || []).forEach((x) => { stockMap[x.sku] = x.in_stock; });
    }
    async function refreshStock() {        // après un refus de commande : met à jour les ruptures affichées
        await loadStock();
        PRODUCTS.forEach((p) => { const vs = p.variants || []; p.outOfStock = !!p._manualOut || !inStock(p.id) || (vs.length > 0 && vs.every((v) => stockMap[v.id] === false)); });
        if (typeof displayProducts === 'function') displayProducts(typeof currentFilter !== 'undefined' ? currentFilter : 'all');
    }

    async function boot() {
        try {
            const q = (t) => db.from(t).select('*').eq('active', true).order('sort', { ascending: true });
            const [pr, ca, co, se] = await Promise.all([q('products'), q('categories'), q('collections'), db.from('site_settings').select('*')]);
            if (pr.error || !pr.data || !pr.data.length) return;                 // base vide ou injoignable : on garde le site tel quel
            await loadStock();
            PRODUCTS.splice(0, PRODUCTS.length, ...pr.data.filter((r) => !r.is_essential).map(toProduct));
            window.COSY_ESSENTIALS = pr.data.filter((r) => r.is_essential).map(toEssential);
            if (!co.error && co.data && co.data.length) applyCollections(co.data);
            const tiles = ((se.data || []).find((s) => s.key === 'home_tiles') || {}).value;
            applyHome(!ca.error && ca.data ? ca.data : [], tiles);
            if (typeof displayProducts === 'function') displayProducts(typeof currentFilter !== 'undefined' ? currentFilter : 'all');
        } catch (e) { console.warn('catalogue.js : repli sur les données du site', e); }
    }

    // La commande envoie l'id de chaque article (pour décrémenter le stock) ; message clair si stock insuffisant
    const _rpc = db.rpc.bind(db);
    db.rpc = function (name, params, opts) {
        if (name === 'submit_order' && params && Array.isArray(params.p_items) && typeof cart !== 'undefined') {
            params = Object.assign({}, params, { p_items: params.p_items.map((it, i) => (cart[i] && cart[i].id) ? Object.assign({ id: String(cart[i].id).trim() }, it) : it) });
        }
        const res = _rpc(name, params, opts);
        if (name !== 'submit_order') return res;
        return Promise.resolve(res).then((r) => {
            if (r && r.error && /stock_insufficient/.test(r.error.message || '')) {
                const sku = ((r.error.message.match(/stock_insufficient:(\S+)/) || [])[1] || '').trim();
                const it = (typeof cart !== 'undefined' ? cart : []).find((c) => String(c.id).trim() === sku);
                setTimeout(() => showToast((it ? it.name : 'Un article') + ' n\u2019est plus disponible en quantité suffisante'), 200);
                refreshStock();
            }
            return r;
        });
    };

    boot();
})();
