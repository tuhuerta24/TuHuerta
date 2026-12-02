// ==== Tu Huerta · Opción 8 — Catálogo con precios reales ====
// Los productos viven en products-data.js (fuente compartida con el panel de admin).
const PRODUCTS = loadProducts();
const WHATSAPP = '59895064328';
// URL del Web App de Apps Script (Implementar → Nueva implementación en el editor
// de Apps Script de la planilla "Pedidos"). Pegar acá una vez publicada.
const ORDERS_WEBHOOK = 'https://script.google.com/macros/s/AKfycbwL_Tlbdvo_6DPdBh5wbW531p7Xmy4GYNSkyhKSZhwpY2b7_R13CYk58hiRpbOGnPr3/exec';

// ---------- Opciones por peso (unidad / medio kilo / kilo) ----------
// Productos frescos que se venden por peso: les agregamos 3 presentaciones
// calculadas a partir del precio de referencia por kilo (el que carga el admin).
// - "1 kg"     = precio por kilo (referencia).
// - "1/2 kg"   = la mitad del precio por kilo.
// - "Unidad"   = estimado de ¼ kg (1 kg en piezas grandes); se cobra según el peso real,
//                y por eso al agregarla mostramos un aviso (ver showApproxPopup).
// Se calcula en el sitio (no en products-data.js) para que el admin siga editando
// un solo precio y las tres opciones se recalculen solas.
const WEIGHT_OPTION_IDS = new Set([
  // Frutas (todas menos palta, mango, arándanos y ananá)
  'banana', 'banana-ecuador', 'manzana-roja', 'manzana-verde', 'manzana-pl', 'naranja',
  'limon', 'mandarina', 'pera', 'durazno', 'pomelo', 'kiwi', 'lima', 'frutilla', 'melon', 'uva',
  'ciruela-blue-oxi-dream', 'pelon',
  // Verduras vendidas por peso (excluye las de c/u, atado o bolsa)
  'boniato-criollo', 'boniato-zanahoria', 'berenjena', 'cebolla', 'cebolla-colorada',
  'calabacin', 'tomate-cherry', 'chaucha', 'jengibre', 'morron-rojo', 'morron-verde',
  'morron-amarillo', 'papa', 'pepino', 'tomate', 'tomate-perita', 'zapallo-cabutia',
  'zapallito', 'zanahoria', 'zucchini',
]);

// Peso estimado de una unidad para calcular su precio orientativo. Usar el kilo
// entero asustaba a los clientes: el total del carrito quedaba muy por encima de lo real.
const UNIT_REFERENCE_KG = 0.25;
// Piezas grandes: una unidad pesa 1 kg o más, así que ¼ kg quedaría muy por debajo.
const UNIT_REFERENCE_KG_BY_ID = {'melon': 1, 'zapallo-cabutia': 1, 'calabacin': 1};

// Precio por kilo de referencia según la unidad original con que viene cargado.
function perKiloPrice(p) {
  const u = (p.unit || '').toLowerCase().trim();
  if (u === '1/2 kg' || u === '½ kg') return p.price * 2;
  if (u === '100 g') return p.price * 10;
  return p.price; // ya viene por kilo
}

function applyWeightOptions(products) {
  products.forEach(p => {
    if (!WEIGHT_OPTION_IDS.has(p.id)) return;
    if (Array.isArray(p.variants) || Array.isArray(p.variantGroups)) return;
    const perKilo = perKiloPrice(p);
    p.variants = [
      { key: 'unidad', label: 'Unidad', unit: 'unidad', price: Math.round(perKilo * (UNIT_REFERENCE_KG_BY_ID[p.id] ?? UNIT_REFERENCE_KG)), approx: true },
      { key: 'medio',  label: '½ kg',   unit: '½ kg',   price: Math.round(perKilo / 2) },
      { key: 'kilo',   label: '1 kg',   unit: 'kg',     price: Math.round(perKilo) },
    ];
    p.defaultVariant = 'kilo';
  });
}
applyWeightOptions(PRODUCTS);

let cart = {};            // cartKey -> cantidad
// productId -> selección de variante. String para productos con "variants" (una sola
// opción, ej.: tamaño de especia). Objeto {grupo: opción} para productos con
// "variantGroups" (varias opciones independientes, ej.: cantidad + calidad de huevos).
let selectedVariant = {};
let search = '';
let lastFocused = null;

const $ = id => document.getElementById(id);
const productById = id => PRODUCTS.find(p => p.id === id);
// Normaliza texto para buscar sin importar tildes ni mayúsculas (tomate = Tomáte, limon = Limón).
const normalizeText = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const matches = p => normalizeText(p.name).includes(search);

// ---------- Variantes de una sola opción (ej.: especias por tamaño) ----------
function activeVariantKey(p) {
  if (!p.variants) return null;
  return selectedVariant[p.id] || p.defaultVariant || p.variants[0].key;
}

function activeVariant(p) {
  const key = activeVariantKey(p);
  return key ? p.variants.find(v => v.key === key) : null;
}

// ---------- Variantes de varios grupos independientes (ej.: huevos por cantidad y calidad) ----------
function selectedGroupOptions(p) {
  const sel = (selectedVariant[p.id] && typeof selectedVariant[p.id] === 'object') ? selectedVariant[p.id] : {};
  const result = {};
  p.variantGroups.forEach(g => { result[g.key] = sel[g.key] || g.default || g.options[0].key; });
  return result;
}

function groupPriceKey(p, options) {
  return p.variantGroups.map(g => options[g.key]).join('|');
}

function cartKeyFor(p) {
  if (Array.isArray(p.variantGroups)) {
    return `${p.id}::${groupPriceKey(p, selectedGroupOptions(p))}`;
  }
  const key = activeVariantKey(p);
  return key ? `${p.id}::${key}` : p.id;
}

// Resuelve una clave del carrito (con o sin variante) a sus datos de nombre/unidad/precio.
function resolveCartLine(cartKey) {
  const sep = cartKey.indexOf('::');
  const pid = sep === -1 ? cartKey : cartKey.slice(0, sep);
  const rest = sep === -1 ? null : cartKey.slice(sep + 2);
  const p = productById(pid);

  if (rest !== null && Array.isArray(p.variantGroups)) {
    const parts = rest.split('|');
    const labels = p.variantGroups.map((g, i) => {
      const opt = g.options.find(o => o.key === parts[i]);
      return opt ? opt.label : parts[i];
    });
    return { product: p, name: p.name, unit: `${p.unit} · ${labels.join(', ')}`, price: p.prices[rest] };
  }

  const variant = rest !== null ? p.variants.find(v => v.key === rest) : null;
  return {
    product: p,
    name: p.name,
    unit: variant ? variant.unit : p.unit,
    price: variant ? variant.price : p.price,
  };
}

// ---------- Render del catálogo ----------
function renderGrids() {
  document.querySelectorAll('.product-grid').forEach(grid => {
    const list = PRODUCTS.filter(p => p.cat === grid.dataset.cat && matches(p));
    list.sort((x, y) => x.name.localeCompare(y.name, 'es', { sensitivity: 'base', numeric: true }));
    grid.innerHTML = list.map(cardHTML).join('');
  });
  bindCards();
  toggleEmptyState();
}

function cardHTML(p) {
  const hasGroups = Array.isArray(p.variantGroups) && p.variantGroups.length > 0;
  const hasVariants = !hasGroups && Array.isArray(p.variants) && p.variants.length > 0;
  const variant = hasVariants ? activeVariant(p) : null;
  const groupSelection = hasGroups ? selectedGroupOptions(p) : null;
  const cartKey = cartKeyFor(p);
  const price = hasGroups ? p.prices[groupPriceKey(p, groupSelection)] : (hasVariants ? variant.price : p.price);
  const unit = hasVariants ? variant.unit : p.unit;
  const qty = cart[cartKey] || 0;

  const parent = p.parentId ? productById(p.parentId) : null;
  const parentUnitPrice = parent
    ? (Array.isArray(parent.variants) && parent.variants.length
        ? (parent.variants.find(v => v.key === parent.defaultVariant) || parent.variants[0]).price
        : parent.price)
    : 0;
  const originalPrice = parent ? parentUnitPrice * (p.parentQty || 1) : 0;
  const priceWasHTML = (originalPrice > price)
    ? `<span class="price-was">$${originalPrice}</span>` : '';

  const priceHTML = price > 0
    ? `${priceWasHTML}<span class="price">$${price}</span>`
    : `<span class="price consult">Precio a consultar</span>`;

  const ofertaBadge = p.cat === 'ofertas' ? `<span class="oferta-badge">Oferta</span>` : '';

  const action = p.sinStock
    ? `<button type="button" class="add-btn" disabled>Sin stock</button>`
    : qty > 0
    ? `<div class="qty-control" role="group" aria-label="Cantidad de ${p.name}">
         <button type="button" data-id="${cartKey}" data-d="-1" aria-label="Quitar una unidad de ${p.name}">−</button>
         <span class="qty" aria-live="polite">${qty}</span>
         <button type="button" data-id="${cartKey}" data-d="1" aria-label="Agregar una unidad de ${p.name}">+</button>
       </div>`
    : `<button type="button" class="add-btn" data-add="${cartKey}">Agregar<span class="visually-hidden"> ${p.name} al pedido</span></button>`;

  const visual = p.image
    ? `<img class="card-img" src="${p.image}" alt="" loading="lazy">`
    : `<span class="emoji" aria-hidden="true">${p.emoji}</span>`;
  const desc = p.desc ? `<p class="card-desc">${p.desc}</p>` : '';
  const approxNote = (hasVariants && variant && variant.approx)
    ? `<p class="approx-note">Precio estimado por unidad · se cobra según el peso real</p>`
    : '';

  let variantOptions = '';
  if (hasVariants) {
    variantOptions = `
      <div class="variant-options" role="radiogroup" aria-label="Presentación de ${p.name}">
        ${p.variants.map(v => `
          <label class="variant-option">
            <input type="radio" name="variant-${p.id}" value="${v.key}" data-variant-product="${p.id}" ${v.key === variant.key ? 'checked' : ''}>
            <span>${v.label}</span>
          </label>`).join('')}
      </div>`;
  } else if (hasGroups) {
    variantOptions = p.variantGroups.map(g => `
      <div class="variant-options" role="radiogroup" aria-label="${g.label} de ${p.name}">
        <span class="variant-group-label">${g.label}:</span>
        ${g.options.map(o => `
          <label class="variant-option">
            <input type="radio" name="variant-${p.id}-${g.key}" value="${o.key}"
              data-variant-product="${p.id}" data-variant-group="${g.key}"
              ${groupSelection[g.key] === o.key ? 'checked' : ''}>
            <span>${o.label}</span>
          </label>`).join('')}
      </div>`).join('');
  }

  return `
    <li class="card${p.sinStock ? ' sin-stock' : ''}">
      ${p.sinStock ? `<span class="oferta-badge sin-stock-badge">Sin stock</span>` : ofertaBadge}
      ${visual}
      <h3>${p.name}</h3>
      <span class="unit">por ${unit}</span>
      ${desc}
      ${variantOptions}
      ${priceHTML}
      ${approxNote}
      <div class="card-action">${action}</div>
    </li>`;
}

function bindCards() {
  document.querySelectorAll('[data-add]').forEach(b =>
    b.addEventListener('click', () => {
      const key = b.dataset.add;
      cart[key] = 1;
      refresh();
      if (key.endsWith('::unidad')) showApproxPopup(key);
    }));
  document.querySelectorAll('.card-action [data-d]').forEach(b =>
    b.addEventListener('click', () => changeQty(b.dataset.id, parseInt(b.dataset.d))));
  document.querySelectorAll('input[data-variant-product]').forEach(r =>
    r.addEventListener('change', () => {
      const pid = r.dataset.variantProduct;
      if (r.dataset.variantGroup) {
        selectedVariant[pid] = (selectedVariant[pid] && typeof selectedVariant[pid] === 'object') ? selectedVariant[pid] : {};
        selectedVariant[pid][r.dataset.variantGroup] = r.value;
      } else {
        selectedVariant[pid] = r.value;
      }
      renderGrids();
    }));
}

function changeQty(cartKey, d) {
  cart[cartKey] = (cart[cartKey] || 0) + d;
  if (cart[cartKey] <= 0) delete cart[cartKey];
  refresh();
}

function toggleEmptyState() {
  const visible = PRODUCTS.filter(matches);
  $('emptySearch').hidden = visible.length > 0;
  document.querySelectorAll('.cat-section').forEach(sec => {
    const cat = sec.querySelector('.product-grid').dataset.cat;
    sec.hidden = !PRODUCTS.some(p => p.cat === cat && matches(p));
  });
  $('resultCount').textContent = search
    ? `${visible.length} producto${visible.length === 1 ? '' : 's'} encontrado${visible.length === 1 ? '' : 's'}`
    : '';
}

// ---------- Carrito ----------
function updateCartUI() {
  const keys = Object.keys(cart);
  const count = keys.reduce((s, k) => s + cart[k], 0);
  $('cartCount').textContent = count;
  $('cartCountSr').textContent = `${count} producto${count === 1 ? '' : 's'} en el pedido`;

  const cont = $('cartItems');
  if (keys.length === 0) {
    cont.innerHTML = '<p class="empty-msg">Todavía no agregaste productos.<br>Volvé al catálogo y sumá lo que necesites.</p>';
  } else {
    cont.innerHTML = keys.map(key => {
      const line = resolveCartLine(key);
      const p = line.product;
      const visual = p.image
        ? `<img class="ci-img" src="${p.image}" alt="" loading="lazy">`
        : `<span class="ci-emoji" aria-hidden="true">${p.emoji}</span>`;
      return `
        <div class="cart-item">
          ${visual}
          <div class="ci-info">
            <h4>${line.name}</h4>
            <span>${line.price > 0 ? '$' + line.price : 'a consultar'} · por ${line.unit}</span>
            ${line.unit === 'unidad' ? '<span class="ci-approx">Precio estimado · se ajusta al peso</span>' : ''}
          </div>
          <div class="ci-controls">
            <button type="button" data-id="${key}" data-d="-1" aria-label="Quitar una unidad de ${line.name}">−</button>
            <span class="ci-qty">${cart[key]}</span>
            <button type="button" data-id="${key}" data-d="1" aria-label="Agregar una unidad de ${line.name}">+</button>
            <button type="button" class="ci-remove" data-remove="${key}" aria-label="Eliminar ${line.name} del pedido">✕</button>
          </div>
        </div>`;
    }).join('');
    cont.querySelectorAll('[data-d]').forEach(b =>
      b.addEventListener('click', () => changeQty(b.dataset.id, parseInt(b.dataset.d))));
    cont.querySelectorAll('[data-remove]').forEach(b =>
      b.addEventListener('click', () => { delete cart[b.dataset.remove]; refresh(); }));
  }

  const total = keys.reduce((s, k) => s + resolveCartLine(k).price * cart[k], 0);
  const hasConsult = keys.some(k => resolveCartLine(k).price === 0);
  $('cartTotal').textContent = '$' + total + (hasConsult ? ' +' : '');
  $('checkoutBtn').disabled = keys.length === 0;

  // Barra resumen (móvil)
  const bar = $('summaryBar');
  bar.hidden = keys.length === 0;
  $('summaryCount').textContent = `${count} producto${count === 1 ? '' : 's'}`;
  $('summaryTotal').textContent = '$' + total + (hasConsult ? ' +' : '');
}

function refresh() { renderGrids(); updateCartUI(); }

// ---------- Armar el mensaje de WhatsApp ----------
function buildOrderMessage({ nombre, direccion, notas, pago }) {
  const keys = Object.keys(cart);
  const total = keys.reduce((s, k) => s + resolveCartLine(k).price * cart[k], 0);

  let msg = `¡Hola Tu Huerta! Soy ${nombre} y quiero hacer este pedido:\n\n`;
  keys.forEach(k => {
    const line = resolveCartLine(k);
    const approx = line.unit === 'unidad' ? ' (estimado, se ajusta al peso)' : '';
    const sub = line.price > 0 ? ` — $${line.price * cart[k]}${approx}` : ' — a consultar';
    msg += `• ${cart[k]} x ${line.name} (${line.unit})${sub}\n`;
  });
  msg += `\nTotal aprox: $${total}\n`;
  msg += `\nMétodo de pago: ${pago}\n`;
  msg += `Entrega en: ${direccion}\n`;
  if (notas) msg += `Comentarios: ${notas}\n`;
  msg += `\n¿Coordinamos día y horario de entrega?`;
  return msg;
}

// ---------- Previsualización del pedido ----------
const previewOverlay = $('previewOverlay');
const previewModal = $('previewModal');
let previewLastFocused = null;
let pendingOrder = null; // datos de entrega confirmados por el form, listos para enviar

function openPreview(orderData) {
  pendingOrder = orderData;
  const keys = Object.keys(cart);
  const total = keys.reduce((s, k) => s + resolveCartLine(k).price * cart[k], 0);
  const hasConsult = keys.some(k => resolveCartLine(k).price === 0);

  $('previewItems').innerHTML = keys.map(k => {
    const line = resolveCartLine(k);
    const approx = line.unit === 'unidad' ? '<span class="ci-approx">Precio estimado · se ajusta al peso</span>' : '';
    const sub = line.price > 0 ? `$${line.price * cart[k]}` : 'a consultar';
    return `
      <li class="preview-item">
        <div class="ci-info">
          <h4>${cart[k]} x ${line.name}</h4>
          <span>por ${line.unit}</span>
          ${approx}
        </div>
        <strong>${sub}</strong>
      </li>`;
  }).join('');

  $('previewTotal').textContent = '$' + total + (hasConsult ? ' +' : '');

  const dl = $('previewDelivery');
  dl.innerHTML = `
    <dt>Nombre</dt><dd>${orderData.nombre}</dd>
    <dt>Dirección</dt><dd>${orderData.direccion}</dd>
    ${orderData.notas ? `<dt>Comentarios</dt><dd>${orderData.notas}</dd>` : ''}
    <dt>Pago</dt><dd>${orderData.pago}</dd>`;

  previewLastFocused = document.activeElement;
  previewOverlay.hidden = false;
  previewModal.hidden = false;
  $('previewClose').focus();
}

function closePreview() {
  previewOverlay.hidden = true;
  previewModal.hidden = true;
  if (previewLastFocused) previewLastFocused.focus();
}

$('previewClose').addEventListener('click', closePreview);
$('previewEdit').addEventListener('click', closePreview);
previewOverlay.addEventListener('click', closePreview);
document.addEventListener('keydown', e => {
  if (!previewModal.hidden && e.key === 'Escape') closePreview();
});

// ---------- Guardado del pedido en la planilla (además de WhatsApp) ----------
function sendOrderToSheet(orderData) {
  if (!ORDERS_WEBHOOK) return;
  const keys = Object.keys(cart);
  const total = keys.reduce((s, k) => s + resolveCartLine(k).price * cart[k], 0);
  const items = keys.map(k => {
    const line = resolveCartLine(k);
    return { qty: cart[k], name: line.name, unit: line.unit, price: line.price * cart[k] };
  });

  fetch(ORDERS_WEBHOOK, {
    method: 'POST',
    body: JSON.stringify({
      nombre: orderData.nombre,
      direccion: orderData.direccion,
      comentarios: orderData.notas || '',
      pago: orderData.pago,
      items,
      total
    })
  }).catch(err => console.warn('No se pudo guardar el pedido en la planilla:', err));
  // el fallo no debe interrumpir el envío por WhatsApp, por eso no se espera esta promesa
}

$('previewConfirm').addEventListener('click', () => {
  if (!pendingOrder) return;
  sendOrderToSheet(pendingOrder);
  const msg = buildOrderMessage(pendingOrder);
  window.open(`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  closePreview();
});

// ---------- Revisar pedido (paso previo al envío) ----------
$('orderForm').addEventListener('submit', e => {
  e.preventDefault();
  const keys = Object.keys(cart);
  if (keys.length === 0) return;

  openPreview({
    nombre: $('fName').value.trim(),
    direccion: $('fAddress').value.trim(),
    notas: $('fNotes').value.trim(),
    // El submit del form nativo ya exige que haya un método de pago elegido (required),
    // así que acá siempre hay uno seleccionado.
    pago: document.querySelector('input[name="pago"]:checked').value,
  });
});

// ---------- Presupuesto para empresas ----------
$('empresasForm').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  const gustos = f.gustos.value.trim();
  let msg = `¡Hola Tu Huerta! Soy ${f.contacto.value.trim()}, de ${f.empresa.value.trim()}. ` +
    `Quiero un presupuesto de fruta para la empresa.\n\nSomos ${f.personas.value} personas.`;
  if (gustos) msg += `\nFrutas que preferimos: ${gustos}`;
  window.open(`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
});

// ---------- Buscador ----------
// Al buscar, llevar la pantalla al primer resultado (sin esto, al achicarse la página
// el navegador quedaba al final, en la parte de empresas).
function scrollToFirstResult() {
  const first = Array.from(document.querySelectorAll('.cat-section')).find(sec => !sec.hidden);
  if (!first) return;
  let offset = 12;
  ['.site-header', '.cat-nav'].forEach(sel => {
    const el = document.querySelector(sel);
    if (el && getComputedStyle(el).position === 'sticky') offset += el.offsetHeight;
  });
  const top = first.getBoundingClientRect().top + window.scrollY - offset;
  window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}
let searchScrollTimer;
$('searchInput').addEventListener('input', e => {
  search = normalizeText(e.target.value).trim();
  renderGrids();
  clearTimeout(searchScrollTimer);
  if (search) searchScrollTimer = setTimeout(scrollToFirstResult, 250);
});

// ---------- Drawer accesible ----------
const drawer = $('cartDrawer');
const overlay = $('cartOverlay');

function openCart() {
  lastFocused = document.activeElement;
  drawer.hidden = false;
  overlay.hidden = false;
  document.body.style.overflow = 'hidden';
  $('closeCart').focus();
}
function closeCart() {
  drawer.hidden = true;
  overlay.hidden = true;
  document.body.style.overflow = '';
  if (lastFocused) lastFocused.focus();
}

$('cartBtn').addEventListener('click', openCart);
$('summaryOpen').addEventListener('click', openCart);
$('closeCart').addEventListener('click', closeCart);
overlay.addEventListener('click', closeCart);

document.addEventListener('keydown', e => {
  if (drawer.hidden) return;
  if (e.key === 'Escape') { closeCart(); return; }
  // Foco atrapado dentro del drawer
  if (e.key === 'Tab') {
    const focusables = drawer.querySelectorAll('button:not(:disabled), input, textarea, a[href]');
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

// ---------- Aviso "compra por unidad" ----------
// Al agregar una unidad, avisamos que el precio es un estimado y que al momento de
// pagar se cobra según el peso real de cada unidad.
const approxOverlay = $('approxOverlay');
const approxModal = $('approxModal');
let approxLastFocused = null;

function showApproxPopup(cartKey) {
  const line = resolveCartLine(cartKey);
  const priceTxt = line.price > 0
    ? `El precio que ves ($${line.price}) es un estimado para una unidad de tamaño promedio. `
    : '';
  $('approxTitle').textContent = `Agregaste ${line.name} por unidad`;
  $('approxText').textContent = `${priceTxt}Al entregarte el pedido te cobramos según el peso real de cada unidad, así que el total puede variar un poco.`;
  approxLastFocused = document.activeElement;
  approxOverlay.hidden = false;
  approxModal.hidden = false;
  $('approxOk').focus();
}

function closeApproxPopup() {
  approxOverlay.hidden = true;
  approxModal.hidden = true;
  if (approxLastFocused) approxLastFocused.focus();
}

$('approxOk').addEventListener('click', closeApproxPopup);
approxOverlay.addEventListener('click', closeApproxPopup);
document.addEventListener('keydown', e => {
  if (!approxModal.hidden && e.key === 'Escape') closeApproxPopup();
});

refresh();
