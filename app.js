/* Caja Clínica · Clínica Podológica Fernández Vega
 * Registro rápido de cobros. Funciona sin conexión: todo se guarda primero en el
 * iPhone y se envía a la hoja de Google cuando hay Internet. Sin datos de pacientes. */
'use strict';
const VERSION = '1.3.0';
const PAGOS = [['Efectivo', 'Efectivo'], ['Tarjeta', 'Tarjeta'], ['Transferencia/Bizum', 'Transf. / Bizum'], ['Pendiente', 'Pendiente']];
const CANALES_INICIALES = ['Familia o amigo', 'Boca a boca (otro paciente)', 'Google o internet', 'Pasaba por delante', 'Médico o enfermera',
  'Otro profesional (fisio, peluquera…)', 'Residencia o domicilio', 'Peregrino', 'Redes sociales', 'Otro'];
const PAGADORES_INICIALES = ['Residencia San Francisco de Asís', 'Residencia Prazadiel', 'Residencia Catedral', 'Cosamai'];
const etPago = (p) => (p === 'Transferencia/Bizum' ? 'Transf./Bizum' : p === 'Pendiente' ? 'Pendiente de cobro' : p);
const TARIFAS_INICIALES = [
  { nombre: 'Quiropodia', precio: 30 }, { nombre: 'Quiropodia diabético', precio: 26 },
  { nombre: 'Papiloma', precio: 30 }, { nombre: 'Estudio biomecánico', precio: 60 },
  { nombre: 'Plantillas (pago completo)', precio: 180 }, { nombre: 'Plantillas · señal', precio: 50 },
  { nombre: 'Plantillas · entrega', precio: 130 }, { nombre: 'Silicona', precio: 40 },
  { nombre: 'Infiltración', precio: null }, { nombre: 'Revisión', precio: null },
  { nombre: 'Cirugía ungueal', precio: null }, { nombre: 'Domicilio', precio: 50 },
  { nombre: 'Residencia (por paciente)', precio: 25, porCantidad: true },
  { nombre: 'Producto (cremas, talco…)', precio: 10 }, { nombre: 'Otros', precio: null },
];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const $ = (id) => document.getElementById(id);
const leer = (k, d) => { try { const v = localStorage.getItem('caja.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const escribir = (k, v) => localStorage.setItem('caja.' + k, JSON.stringify(v));
const eur = (n) => (Math.round((n || 0) * 100) / 100).toLocaleString('es-ES', { minimumFractionDigits: Number.isInteger(Math.round((n || 0) * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 }) + ' €';
const dos = (n) => String(n).padStart(2, '0');
const fechaStr = (d) => d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate());
const hoyStr = () => fechaStr(new Date());
const horaStr = () => { const d = new Date(); return dos(d.getHours()) + ':' + dos(d.getMinutes()); };
const fechaBonita = (s) => { const [y, m, d] = s.split('-').map(Number); const f = new Date(y, m - 1, d); return DIAS[f.getDay()] + ' ' + d + ' ' + MESES[m - 1]; };
const sumaDias = (s, n) => { const [y, m, d] = s.split('-').map(Number); return fechaStr(new Date(y, m - 1, d + n)); };
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const S = {
  cfg: leer('cfg', { url: '', key: '' }),
  tarifas: leer('tarifas', TARIFAS_INICIALES),
  pagadores: leer('pagadores', PAGADORES_INICIALES),
  canales: leer('canales', CANALES_INICIALES),
  ops: leer('ops', {}),
  cierres: leer('cierres', {}),
  ultimoPago: leer('ultimoPago', 'Efectivo'),
  servidorDia: leer('servidorDia', null),
  ultimaSync: leer('ultimaSync', null),
  error: null,
  sincronizando: false,
  vista: 'cobrar',
  diaVista: hoyStr(),
  ticket: null,
};
function nuevoTicket(fecha) { return { lineas: [], pago: S.ultimoPago, factura: false, pagador: '', nuevo: false, canal: '', editId: null, fecha: fecha || null }; }
S.ticket = nuevoTicket();
function guardarEstado() {
  escribir('ops', S.ops); escribir('cierres', S.cierres); escribir('ultimoPago', S.ultimoPago);
  escribir('servidorDia', S.servidorDia); escribir('ultimaSync', S.ultimaSync);
}

/* ---------- cálculos ---------- */
const tarifa = (nombre) => S.tarifas.find((t) => t.nombre === nombre);
const totalLineas = (ls) => ls.reduce((a, l) => a + (Number(l.precio) || 0) * l.cantidad, 0);
function pacientesOp(op) {
  let n = 0;
  op.lineas.forEach((l) => { const t = tarifa(l.servicio); if (t && t.porCantidad) n += l.cantidad; });
  return n > 0 ? n : 1;
}
function opsDelDia(fecha) {
  return Object.values(S.ops).filter((o) => o.fecha === fecha && !o.eliminada).sort((a, b) => (a.hora + a.id).localeCompare(b.hora + b.id));
}
function resumen(fecha) {
  const r = { pacientes: 0, total: 0, factura: 0, nuevos: 0, pago: {} };
  PAGOS.forEach(([p]) => (r.pago[p] = 0));
  opsDelDia(fecha).forEach((o) => {
    const t = totalLineas(o.lineas);
    r.pacientes += pacientesOp(o); r.total += t; r.pago[o.pago] = (r.pago[o.pago] || 0) + t;
    if (o.factura) r.factura += t;
    if (o.nuevo) r.nuevos++;
  });
  return r;
}
const pendientes = () => Object.values(S.ops).filter((o) => o.v !== o.sv).length + Object.values(S.cierres).filter((c) => c.v !== c.sv).length;

/* ---------- pintar ---------- */
function pintarCabecera() {
  const r = resumen(hoyStr());
  $('h-fecha').textContent = 'Hoy, ' + fechaBonita(hoyStr());
  $('h-kpi').textContent = r.pacientes + (r.pacientes === 1 ? ' paciente · ' : ' pacientes · ') + eur(r.total);
  const s = $('sync'), n = pendientes();
  let cls = '', txt = 'Sincronizado';
  if (!S.cfg.url) { cls = 'off'; txt = 'Sin conectar'; }
  else if (S.sincronizando) { cls = 'pend'; txt = 'Enviando…'; }
  else if (S.error && n) { cls = 'err'; txt = n + ' sin enviar'; }
  else if (n) { cls = navigator.onLine ? 'pend' : 'off'; txt = navigator.onLine ? n + ' por enviar' : 'Sin conexión · ' + n; }
  s.className = cls; s.querySelector('span').textContent = txt;
}

function pintarGrid() {
  const cuenta = {};
  S.ticket.lineas.forEach((l) => (cuenta[l.servicio] = (cuenta[l.servicio] || 0) + l.cantidad));
  $('grid').innerHTML = S.tarifas.map((t, i) =>
    `<button class="srv" onclick="App.anadir(${i})"><b>${esc(t.nombre)}</b><span>${t.precio != null ? eur(t.precio) + (t.porCantidad ? ' / paciente' : '') : 'Importe libre'}</span>${cuenta[t.nombre] ? `<i class="n">${cuenta[t.nombre]}</i>` : ''}</button>`).join('');
}

function pintarTicket() {
  const T = S.ticket;
  $('ticket').innerHTML = T.lineas.length ? T.lineas.map((l, i) => `
    <div class="ln"><div class="nm">${esc(l.servicio)}</div>
      <button class="q" onclick="App.cant(${i},-1)">−</button><span class="qv">${l.cantidad}</span><button class="q" onclick="App.cant(${i},1)">+</button>
      <button class="pr ${l.precio == null ? 'falta' : ''}" onclick="App.editarPrecio(${i})">${l.precio == null ? 'Importe' : eur(l.precio * l.cantidad)}</button>
      <button class="x" onclick="App.quitar(${i})" aria-label="Quitar">✕</button></div>`).join('')
    : '<div class="vacio">Toca un servicio para empezar</div>';
  $('pagos').innerHTML = PAGOS.map(([p, et]) => `<button class="seg ${T.pago === p ? 'on' : ''} ${p === 'Pendiente' ? 'pend' : ''}" onclick="App.pago('${p}')">${et}</button>`).join('');
  $('pagadores').style.display = T.pago === 'Pendiente' ? 'flex' : 'none';
  $('pagadores').innerHTML = T.pago === 'Pendiente' ? '<span class="peq" style="width:100%">¿Quién paga? (opcional)</span>' + S.pagadores.map((n, i) =>
    `<button class="chip ${T.pagador === n ? 'on' : ''}" onclick="App.pagador(${i})">${esc(n)}</button>`).join('') : '';
  $('nuevo').className = 'seg nuevo' + (T.nuevo ? ' on' : '');
  $('nuevo').textContent = T.nuevo ? 'Nuevo ✓' : 'Paciente nuevo';
  const cv = $('canales'), scroll = cv.querySelector('.cg') ? cv.querySelector('.cg').scrollLeft : 0;
  cv.style.display = T.nuevo ? 'block' : 'none';
  cv.innerHTML = T.nuevo ? '<div class="peq">¿Cómo nos ha conocido? <span style="opacity:.7">(desliza →)</span></div><div class="cg">' + S.canales.map((n, i) =>
    `<button class="chip ${T.canal === n ? 'on' : ''}" onclick="App.canal(${i})">${esc(n)}</button>`).join('') + '</div>' : '';
  if (T.nuevo && scroll) cv.querySelector('.cg').scrollLeft = scroll;
  $('fac').className = 'seg fac' + (T.factura ? ' on' : '');
  $('fac').textContent = 'Factura: ' + (T.factura ? 'Sí' : 'No');
  const falta = T.lineas.some((l) => l.precio == null);
  const g = $('guardar');
  g.disabled = !T.lineas.length || falta;
  g.textContent = !T.lineas.length ? 'Guardar' : falta ? 'Falta un importe' : (T.editId ? 'Guardar cambios · ' : 'Guardar · ') + eur(totalLineas(T.lineas));
  $('borrar-ticket').style.visibility = T.lineas.length && !T.editId ? 'visible' : 'hidden';
  $('ed').className = T.editId ? 'on' : '';
  if (T.editId) {
    const o = S.ops[T.editId];
    $('ed-t').innerHTML = `Editando cobro de ${o.hora}${o.fecha !== hoyStr() ? ' (' + fechaBonita(o.fecha) + ')' : ''} · <button class="lnk" onclick="App.eliminar()">Eliminar</button>`;
  }
  const otra = !T.editId && T.fecha && T.fecha !== hoyStr();
  $('fecha-otra').className = otra ? 'on' : '';
  if (otra) $('fo-t').textContent = 'Añadiendo cobro al ' + fechaBonita(T.fecha);
  pintarGrid();
}

function pintarHoy() {
  const f = S.diaVista, r = resumen(f), ops = opsDelDia(f), c = S.cierres[f];
  const esHoy = f === hoyStr();
  const cierreVivo = c && !c.anulado;
  const descuadre = cierreVivo && (c.pacientes !== r.pacientes || Math.abs(c.total - r.total) > 0.005);
  const sd = S.servidorDia && S.servidorDia.fecha === f ? S.servidorDia : null;
  const pend = Object.values(S.ops).filter((o) => o.pago === 'Pendiente' && !o.eliminada).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
  const pendHtml = pend.length ? `<div class="card" style="border-left:4px solid #E09000"><h3 style="color:#B06000">Pendientes de cobro (${pend.length} · ${eur(pend.reduce((a, o) => a + totalLineas(o.lineas), 0))})</h3>${pend.map((o) => `
    <div class="op"><div class="h" style="width:54px">${fechaBonita(o.fecha).replace(/^\S+ /, '')}</div>
      <div class="s">${esc(o.pagador || 'Sin indicar')}<small>${esc(o.lineas.map((l) => (l.cantidad > 1 ? l.cantidad + ' × ' : '') + l.servicio).join(' + '))}</small></div>
      <div style="text-align:right"><div class="i">${eur(totalLineas(o.lineas))}</div><button class="lnk" style="color:#1E8E4F" onclick="App.cobrarPendiente('${o.id}')">Cobrado ✓</button></div></div>`).join('')}</div>` : '';
  let html = pendHtml + `<div class="dnav"><button onclick="App.dia(-1)">‹</button><b>${esHoy ? 'Hoy, ' : ''}${fechaBonita(f)}</b><button onclick="App.dia(1)" ${esHoy ? 'style="visibility:hidden"' : ''}>›</button></div>
  <div class="card"><h3>Resumen del día</h3>
    <div class="kv"><span>Pacientes</span><b>${r.pacientes}</b></div>
    ${PAGOS.map(([p]) => `<div class="kv"><span>${etPago(p)}</span><b>${eur(r.pago[p])}</b></div>`).join('')}
    <div class="kv"><span>Pacientes nuevos</span><b>${r.nuevos}</b></div>
    <div class="kv"><span>Con factura</span><b>${eur(r.factura)}</b></div>
    <div class="kv"><span>Sin factura</span><b>${eur(r.total - r.factura)}</b></div>
    <div class="kv tot"><span>Total</span><b>${eur(r.total)}</b></div>
    ${sd ? (sd.pacientes === r.pacientes && Math.abs(sd.total - r.total) < 0.005
      ? `<div class="okmsg">✓ La hoja de Google tiene lo mismo: ${sd.pacientes} pacientes · ${eur(sd.total)}</div>`
      : pendientes() ? `<div class="peq">Hoja de Google: ${sd.pacientes} pacientes · ${eur(sd.total)} (faltan cambios por enviar)</div>`
      : `<div class="aviso">La hoja de Google tiene ${sd.pacientes} pacientes · ${eur(sd.total)}. Pulsa el indicador de arriba para volver a sincronizar.</div>`) : ''}
    ${cierreVivo ? `<div class="${descuadre ? 'aviso' : 'okmsg'}">${descuadre ? '⚠ Has cambiado cobros después de cerrar la caja (' + c.pacientes + ' pacientes · ' + eur(c.total) + '). Vuelve a cerrarla.' : '✓ Caja cerrada a las ' + c.hora + ' con ' + c.pacientes + ' pacientes · ' + eur(c.total)}</div>` : ''}
    <button class="btn ${cierreVivo && !descuadre ? 'sec' : 'verde'}" onclick="App.cerrarCaja()">${cierreVivo ? (descuadre ? 'Volver a cerrar caja' : 'Caja cerrada ✓') : 'Cerrar caja'}</button>
    ${!esHoy ? `<button class="btn sec" onclick="App.anadirEnDia()">+ Añadir un cobro a este día</button>` : ''}
  </div>
  <div class="card"><h3>Cobros (${ops.length})</h3>${ops.length ? ops.map((o) => `
    <div class="op" onclick="App.editar('${o.id}')"><div class="h">${o.hora}</div>
      <div class="s">${esc(o.lineas.map((l) => (l.cantidad > 1 ? l.cantidad + ' × ' : '') + l.servicio).join(' + '))}<small>${o.pago === 'Pendiente' ? '<b style="color:#B06000">Pendiente de cobro</b>' : etPago(o.pago)}${o.pagador ? ' · ' + esc(o.pagador) : ''}${o.factura ? ' · con factura' : ''}${o.nuevo ? ' · <b style="color:#1D6FA5">nuevo</b> (' + esc(o.canal || 'sin indicar') + ')' : ''}${o.pago !== 'Pendiente' && o.fechaCobro && o.fechaCobro !== o.fecha ? ' · cobrado el ' + fechaBonita(o.fechaCobro) : ''}</small></div>
      <div><div class="i">${eur(totalLineas(o.lineas))}</div><div class="st">${o.v === o.sv ? '✓ enviado' : '⏳ pendiente'}</div></div></div>`).join('')
    : '<div class="vacio">Sin cobros este día</div>'}
    ${ops.length ? '<div class="peq" style="margin-top:8px">Toca un cobro para corregirlo o eliminarlo.</div>' : ''}</div>
  ${ops.length || cierreVivo ? `<button class="btn rojo" onclick="App.borrarDia()">Borrar todos los cobros de este día</button>` : ''}`;
  html += tarjetaNuevosMes(f);
  $('v-hoy').innerHTML = html;
}

/** Pacientes nuevos del mes del día que se está viendo, por cómo nos conocieron (cobros guardados en este iPhone). */
function tarjetaNuevosMes(f) {
  const mes = f.slice(0, 7), por = {};
  let n = 0, imp = 0;
  Object.values(S.ops).forEach((o) => {
    if (o.eliminada || !o.nuevo || o.fecha.slice(0, 7) !== mes) return;
    const c = o.canal || 'Sin indicar', t = totalLineas(o.lineas);
    por[c] = por[c] || { n: 0, imp: 0 }; por[c].n++; por[c].imp += t; n++; imp += t;
  });
  const [y, m] = mes.split('-').map(Number);
  if (!n) return `<div class="card"><h3>Pacientes nuevos · ${MESES[m - 1]} ${y}</h3><div class="vacio">Aún no hay pacientes nuevos este mes</div></div>`;
  const filas = Object.entries(por).sort((a, b) => b[1].n - a[1].n || b[1].imp - a[1].imp);
  return `<div class="card"><h3>Pacientes nuevos · ${MESES[m - 1]} ${y} (${n})</h3>${filas.map(([c, x]) =>
    `<div class="kv"><span>${esc(c)}</span><b>${x.n} · ${eur(x.imp)}</b></div>`).join('')}
    <div class="kv tot"><span>Total</span><b>${n} · ${eur(imp)}</b></div>
    <div class="peq" style="margin-top:6px">Importe de la primera visita. El detalle de todo el año está en la pestaña «Captación» de la hoja.</div></div>`;
}

function pintarAjustes() {
  const n = pendientes();
  $('v-ajustes').innerHTML = `
  <div class="card"><h3>Conexión con la hoja de Google</h3>
    <label>Dirección del servidor (URL de la aplicación web de Apps Script)</label>
    <input type="url" id="a-url" value="${esc(S.cfg.url)}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off">
    <label>Clave de la app</label>
    <input type="text" id="a-key" value="${esc(S.cfg.key)}" autocapitalize="off" autocorrect="off" spellcheck="false">
    <button class="btn" onclick="App.guardarConexion()">Guardar y probar conexión</button>
    <div id="a-msg">${S.msgAjustes || ''}</div>
  </div>
  <div class="card"><h3>Estado</h3>
    <div class="kv"><span>Cobros sin enviar</span><b>${n}</b></div>
    <div class="kv"><span>Última sincronización</span><b>${S.ultimaSync ? new Date(S.ultimaSync).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</b></div>
    ${S.error ? `<div class="aviso">Último error: ${esc(S.error)}</div>` : ''}
    <button class="btn sec" onclick="App.sincronizar(true)">Sincronizar ahora</button>
    <button class="btn sec" onclick="App.actualizarTarifas(true)">Actualizar tarifas desde la hoja</button>
    <button class="btn sec" onclick="App.exportar()">Copia de seguridad (CSV)</button>
  </div>
  <div class="card"><h3>Tarifas en uso</h3>${S.tarifas.map((t) => `<div class="kv"><span>${esc(t.nombre)}</span><b>${t.precio != null ? eur(t.precio) : 'libre'}</b></div>`).join('')}
    <div class="peq" style="margin-top:6px">Se cambian en la pestaña «Configuración» de la hoja de Google.</div></div>
  <div class="peq" style="text-align:center">Caja Clínica v${VERSION} · Clínica Podológica Fernández Vega</div>`;
}

function pintar() {
  pintarCabecera();
  if (S.vista === 'cobrar') pintarTicket();
  if (S.vista === 'hoy') pintarHoy();
  if (S.vista === 'ajustes') pintarAjustes();
}

/* ---------- teclado numérico ---------- */
let KB = null;
function kbAbrir(titulo, valor, cb) {
  clearTimeout(toastT); $('toast').className = '';
  KB = { txt: valor != null ? String(valor).replace('.', ',') : '', cb, nuevo: true };
  $('kb-t').textContent = titulo;
  const teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'];
  $('kb-g').innerHTML = teclas.map((t) => `<button onclick="App.kbTecla('${t}')">${t}</button>`).join('') +
    '<button onclick="App.kbCerrar()" style="font-size:17px">Cancelar</button><button class="okk" style="grid-column:span 2" onclick="App.kbOk()">OK</button>';
  kbPintar(); $('kb').className = 'on';
}
function kbPintar() { $('kb-v').textContent = (KB.txt || '0') + ' €'; }

/* ---------- confirmación ---------- */
let toastT = null;
function hecho(a, b) {
  $('hecho-a').textContent = a; $('hecho-b').textContent = b; $('hecho').className = 'on';
  if (navigator.vibrate) navigator.vibrate(30);
  setTimeout(() => ($('hecho').className = ''), 900);
}
function toast(txt, deshacer) {
  clearTimeout(toastT);
  $('toast-t').textContent = txt; $('toast').className = 'on';
  $('toast-b').style.display = deshacer ? '' : 'none';
  $('toast-b').onclick = () => { $('toast').className = ''; deshacer(); };
  toastT = setTimeout(() => ($('toast').className = ''), 6000);
}
function confirmar(titulo, html, si, txtSi) {
  const d = $('dlg');
  $('dlg-t').textContent = titulo; $('dlg-c').innerHTML = html; $('dlg-si').textContent = txtSi || 'Aceptar';
  $('dlg-si').onclick = () => { d.close(); si(); };
  $('dlg-no').onclick = () => d.close();
  d.showModal();
}

/* ---------- sincronización ---------- */
async function sincronizar(manual) {
  if (!S.cfg.url || !S.cfg.key || S.sincronizando) { pintar(); return; }
  if (!navigator.onLine) { pintar(); if (manual) toast('Sin conexión: se enviará cuando vuelva Internet'); return; }
  const ops = Object.values(S.ops).filter((o) => o.v !== o.sv).slice(0, 60);
  const cierres = Object.values(S.cierres).filter((c) => c.v !== c.sv);
  S.sincronizando = true; pintarCabecera();
  try {
    const res = await fetch(S.cfg.url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'sync', key: S.cfg.key, ops: ops.map(opParaEnviar), cierres, fechaResumen: S.vista === 'hoy' ? S.diaVista : hoyStr() }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || 'Error del servidor');
    (j.ops || []).forEach((x) => { const o = S.ops[x.id]; if (o && o.v === x.v) o.sv = x.v; });
    (j.cierres || []).forEach((x) => { const c = S.cierres[x.fecha]; if (c && c.v === x.v) c.sv = x.v; });
    if (j.dia) S.servidorDia = j.dia;
    S.ultimaSync = Date.now(); S.error = null;
    guardarEstado();
    S.sincronizando = false;
    if (pendientes() && Object.values(S.ops).filter((o) => o.v !== o.sv).length && ops.length === 60) return sincronizar(false);
    if (manual) toast('Sincronizado ✓');
  } catch (e) {
    S.error = e.message === 'Failed to fetch' || e.name === 'TypeError' ? 'No se pudo conectar' : e.message;
    if (manual) toast('No se pudo sincronizar: ' + S.error);
  } finally {
    S.sincronizando = false; pintar();
  }
}
function opParaEnviar(o) {
  return { id: o.id, v: o.v, fecha: o.fecha, hora: o.hora, pago: o.pago, factura: !!o.factura, eliminada: !!o.eliminada,
    pagador: o.pagador || '', nuevo: !!o.nuevo, canal: o.nuevo ? (o.canal || 'Sin indicar') : '', fechaCobro: o.pago === 'Pendiente' ? '' : (o.fechaCobro || o.fecha),
    lineas: o.lineas.map((l) => ({ servicio: l.servicio, cantidad: l.cantidad, precio: l.precio })) };
}
async function actualizarTarifas(manual) {
  if (!S.cfg.url || !S.cfg.key || !navigator.onLine) { if (manual) toast('Sin conexión con la hoja'); return; }
  try {
    const u = S.cfg.url + (S.cfg.url.includes('?') ? '&' : '?') + 'action=config&key=' + encodeURIComponent(S.cfg.key);
    const j = await (await fetch(u, { redirect: 'follow' })).json();
    if (!j.ok) throw new Error(j.error);
    if (Array.isArray(j.servicios) && j.servicios.length) { S.tarifas = j.servicios; escribir('tarifas', S.tarifas); }
    if (Array.isArray(j.pagadores)) { S.pagadores = j.pagadores; escribir('pagadores', S.pagadores); }
    if (Array.isArray(j.canales) && j.canales.length) { S.canales = j.canales; escribir('canales', S.canales); }
    if (manual) toast('Tarifas actualizadas (' + S.tarifas.length + ' servicios)');
    pintar();
    return true;
  } catch (e) { if (manual) toast('No se pudieron leer las tarifas: ' + (e.message || e)); return false; }
}

/* ---------- acciones ---------- */
const App = {
  ir(v) {
    S.vista = v; if (v !== 'ajustes') S.msgAjustes = '';
    document.querySelectorAll('.view').forEach((x) => x.classList.toggle('on', x.id === 'v-' + v));
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    if (v === 'hoy') sincronizar(false);
    pintar();
  },
  anadir(i) {
    const t = S.tarifas[i], L = S.ticket.lineas;
    const ex = L.findIndex((l) => l.servicio === t.nombre);
    if (ex >= 0 && t.precio != null) { L[ex].cantidad++; pintarTicket(); return; }
    L.push({ servicio: t.nombre, cantidad: 1, precio: t.precio });
    pintarTicket();
    if (t.precio == null) App.editarPrecio(L.length - 1);
  },
  cant(i, d) { const l = S.ticket.lineas[i]; l.cantidad = Math.max(1, l.cantidad + d); pintarTicket(); },
  quitar(i) { S.ticket.lineas.splice(i, 1); pintarTicket(); },
  editarPrecio(i) {
    const l = S.ticket.lineas[i];
    kbAbrir(l.servicio + (l.cantidad > 1 ? ' · precio por unidad' : ''), l.precio, (v) => { l.precio = v; pintarTicket(); });
  },
  kbTecla(t) {
    if (KB.nuevo && t !== '⌫') KB.txt = '';
    KB.nuevo = false;
    if (t === '⌫') KB.txt = KB.txt.slice(0, -1);
    else if (t === ',') { if (!KB.txt.includes(',')) KB.txt = (KB.txt || '0') + ','; }
    else if (!(KB.txt.includes(',') && KB.txt.split(',')[1].length >= 2) && KB.txt.length < 7) KB.txt = (KB.txt === '0' ? '' : KB.txt) + t;
    kbPintar();
  },
  kbOk() { const v = parseFloat((KB.txt || '0').replace(',', '.')); $('kb').className = ''; if (isFinite(v)) KB.cb(Math.round(v * 100) / 100); },
  kbCerrar() { $('kb').className = ''; },
  pago(p) {
    const T = S.ticket;
    if (p === 'Pendiente' && T.pago !== 'Pendiente') T.factura = true; // a residencias y convenios se les factura
    T.pago = p; pintarTicket();
  },
  pagador(i) { const n = S.pagadores[i]; S.ticket.pagador = S.ticket.pagador === n ? '' : n; pintarTicket(); },
  toggleNuevo() { const T = S.ticket; T.nuevo = !T.nuevo; if (!T.nuevo) T.canal = ''; pintarTicket(); },
  canal(i) { const n = S.canales[i]; S.ticket.canal = S.ticket.canal === n ? '' : n; pintarTicket(); },
  toggleFactura() { S.ticket.factura = !S.ticket.factura; pintarTicket(); },
  vaciar() { S.ticket = nuevoTicket(S.ticket.fecha); pintarTicket(); },
  guardar() {
    const T = S.ticket;
    if (!T.lineas.length || T.lineas.some((l) => l.precio == null)) return;
    const lineas = T.lineas.map((l) => ({ servicio: l.servicio, cantidad: l.cantidad, precio: l.precio }));
    let op, previo = null;
    if (T.editId) {
      op = S.ops[T.editId]; previo = JSON.parse(JSON.stringify(op));
      const fechaCobro = T.pago === 'Pendiente' ? '' : (op.pago === T.pago && op.fechaCobro ? op.fechaCobro : op.fecha);
      Object.assign(op, { lineas, pago: T.pago, factura: T.factura, pagador: T.pago === 'Pendiente' || op.pagador ? T.pagador : '', nuevo: T.nuevo, canal: T.nuevo ? T.canal : '', fechaCobro, v: (op.v || 0) + 1 });
    } else {
      const fecha = T.fecha || hoyStr(), hora = horaStr();
      const id = fecha.replace(/-/g, '') + '-' + hora.replace(':', '') + '-' + Math.random().toString(36).slice(2, 7);
      op = { id, fecha, hora, lineas, pago: T.pago, factura: T.factura, pagador: T.pago === 'Pendiente' ? T.pagador : '', nuevo: T.nuevo, canal: T.nuevo ? T.canal : '', fechaCobro: T.pago === 'Pendiente' ? '' : fecha, v: 1, sv: 0, creado: Date.now() };
      S.ops[id] = op;
    }
    if (T.pago !== 'Pendiente') S.ultimoPago = T.pago;
    guardarEstado();
    const total = totalLineas(lineas), fechaVolver = T.editId ? null : T.fecha;
    hecho(eur(total), etPago(T.pago) + (T.pagador && T.pago === 'Pendiente' ? ' · ' + T.pagador : '') + (T.factura ? ' · con factura' : '') + (T.nuevo ? ' · nuevo' + (T.canal ? ' (' + T.canal + ')' : '') : '') + (T.editId ? ' · corregido' : ''));
    const eraEdicion = !!T.editId;
    S.ticket = nuevoTicket(fechaVolver);
    pintar();
    toast(eraEdicion ? 'Cobro corregido' : 'Cobro guardado · ' + eur(total), () => {
      if (previo) { S.ops[op.id] = Object.assign(previo, { v: op.v + 1, sv: op.sv }); }
      else { op.eliminada = true; op.v++; }
      guardarEstado(); pintar(); sincronizar(false); toast('Deshecho');
    });
    setTimeout(() => sincronizar(false), 300);
    if (eraEdicion) App.ir('hoy');
  },
  editar(id) {
    const o = S.ops[id];
    S.ticket = { lineas: o.lineas.map((l) => ({ ...l })), pago: o.pago, factura: !!o.factura, pagador: o.pagador || '', nuevo: !!o.nuevo, canal: o.canal || '', editId: id, fecha: o.fecha };
    App.ir('cobrar');
  },
  cancelarEdicion() { S.ticket = nuevoTicket(); App.ir('hoy'); },
  eliminar() {
    const o = S.ops[S.ticket.editId];
    confirmar('¿Eliminar este cobro?', `${o.hora} · ${esc(o.lineas.map((l) => l.servicio).join(' + '))} · <b>${eur(totalLineas(o.lineas))}</b>`, () => {
      o.eliminada = true; o.v++; guardarEstado();
      S.ticket = nuevoTicket(); App.ir('hoy'); sincronizar(false);
      toast('Cobro eliminado', () => { o.eliminada = false; o.v++; guardarEstado(); pintar(); sincronizar(false); });
    }, 'Eliminar');
  },
  cobrarPendiente(id) {
    const o = S.ops[id];
    $('dlg-t').textContent = '¿Cómo se ha cobrado?';
    $('dlg-c').innerHTML = `<p>${esc(o.pagador || 'Pendiente')} · ${fechaBonita(o.fecha)} · <b>${eur(totalLineas(o.lineas))}</b></p>
      <button class="btn verde" onclick="App.marcarCobrado('${id}','Transferencia/Bizum')">Transferencia / Bizum</button>
      <div class="fila"><button class="btn sec" onclick="App.marcarCobrado('${id}','Efectivo')">Efectivo</button><button class="btn sec" onclick="App.marcarCobrado('${id}','Tarjeta')">Tarjeta</button></div>
      <p class="peq">Se anota como cobrado hoy (${fechaBonita(hoyStr())}). El ingreso sigue contando en el día del servicio.</p>`;
    $('dlg-si').style.display = 'none'; $('dlg-no').onclick = () => { $('dlg').close(); $('dlg-si').style.display = ''; };
    $('dlg').showModal();
  },
  marcarCobrado(id, pago) {
    $('dlg').close(); $('dlg-si').style.display = '';
    const o = S.ops[id], previo = { pago: o.pago, fechaCobro: o.fechaCobro };
    o.pago = pago; o.fechaCobro = hoyStr(); o.v++;
    guardarEstado(); pintar(); sincronizar(false);
    hecho(eur(totalLineas(o.lineas)), 'Cobrado · ' + etPago(pago));
    toast('Marcado como cobrado', () => { o.pago = previo.pago; o.fechaCobro = previo.fechaCobro; o.v++; guardarEstado(); pintar(); sincronizar(false); });
  },
  borrarDia() {
    const f = S.diaVista, r = resumen(f), ops = opsDelDia(f);
    confirmar('¿Borrar todo el ' + fechaBonita(f) + '?',
      `Se eliminarán <b>${ops.length} cobros</b> (${r.pacientes} pacientes · ${eur(r.total)})${S.cierres[f] && !S.cierres[f].anulado ? ' y el cierre de caja' : ''}, también de la hoja de Google.<br><br>Útil para borrar pruebas. Durante unos segundos podrás deshacerlo.`, () => {
        const antes = ops.map((o) => o.id), cierrePrevio = S.cierres[f] ? { ...S.cierres[f] } : null;
        ops.forEach((o) => { o.eliminada = true; o.v++; });
        if (S.cierres[f] && !S.cierres[f].anulado) { S.cierres[f].anulado = true; S.cierres[f].v++; }
        guardarEstado(); pintar(); sincronizar(false);
        toast('Día borrado (' + antes.length + ' cobros)', () => {
          antes.forEach((id) => { const o = S.ops[id]; o.eliminada = false; o.v++; });
          if (cierrePrevio && S.cierres[f]) { S.cierres[f].anulado = false; S.cierres[f].v++; }
          guardarEstado(); pintar(); sincronizar(false); toast('Recuperado');
        });
      }, 'Borrar todo');
  },
  dia(n) { const f = sumaDias(S.diaVista, n); if (f > hoyStr()) return; S.diaVista = f; pintarHoy(); sincronizar(false); },
  anadirEnDia() { S.ticket = nuevoTicket(S.diaVista); App.ir('cobrar'); },
  volverAHoy() { S.ticket = nuevoTicket(); pintarTicket(); },
  cerrarCaja() {
    const f = S.diaVista, r = resumen(f);
    confirmar('Cerrar caja · ' + fechaBonita(f),
      `<p style="font-size:18px">Has registrado <b>${r.pacientes} ${r.pacientes === 1 ? 'paciente' : 'pacientes'}</b> por <b>${eur(r.total)}</b>.</p>
       <p class="peq">Efectivo ${eur(r.pago['Efectivo'])} · Tarjeta ${eur(r.pago['Tarjeta'])} · Transf./Bizum ${eur(r.pago['Transferencia/Bizum'])}${r.pago['Pendiente'] ? ' · Pendiente de cobro ' + eur(r.pago['Pendiente']) : ''}</p>
       <p>¿Coincide con los pacientes de la agenda?</p>`, () => {
        const prev = S.cierres[f];
        S.cierres[f] = { anulado: false, fecha: f, hora: horaStr(), pacientes: r.pacientes, total: Math.round(r.total * 100) / 100, v: (prev ? prev.v : 0) + 1, sv: prev ? prev.sv : 0 };
        guardarEstado(); pintar(); sincronizar(false);
        hecho('Caja cerrada', r.pacientes + ' pacientes · ' + eur(r.total));
      }, 'Sí, cerrar caja');
  },
  async guardarConexion() {
    S.cfg = { url: $('a-url').value.trim(), key: $('a-key').value.trim() };
    escribir('cfg', S.cfg);
    S.msgAjustes = '<div class="peq">Probando…</div>'; pintar();
    const ok = await actualizarTarifas(false);
    S.msgAjustes = ok ? '<div class="okmsg">✓ Conectado. Tarifas cargadas desde la hoja.</div>' : '<div class="aviso">No se pudo conectar. Revisa la dirección y la clave.</div>';
    pintar();
    if (ok) sincronizar(false);
  },
  sincronizar, actualizarTarifas,
  exportar() {
    const filas = [['ID operación', 'Fecha', 'Hora', 'Servicio', 'Cantidad', 'Precio unidad', 'Importe', 'Forma de pago', 'Factura', 'Pagador', 'Fecha de cobro', 'Paciente nuevo', 'Cómo nos conoció', 'Eliminado', 'Enviado']];
    Object.values(S.ops).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora)).forEach((o) =>
      o.lineas.forEach((l) => filas.push([o.id, o.fecha, o.hora, l.servicio, l.cantidad, String(l.precio).replace('.', ','), String(l.precio * l.cantidad).replace('.', ','), o.pago, o.factura ? 'Sí' : 'No', o.pagador || '', o.fechaCobro || '', o.nuevo ? 'Sí' : 'No', o.nuevo ? (o.canal || 'Sin indicar') : '', o.eliminada ? 'Sí' : 'No', o.v === o.sv ? 'Sí' : 'No'])));
    const csv = '\ufeff' + filas.map((f) => f.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(';')).join('\n');
    const nombre = 'caja-clinica-' + hoyStr() + '.csv';
    const file = new File([csv], nombre, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: nombre }).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = nombre; a.click(); }
  },
};
window.App = App;

/* ---------- arranque ---------- */
pintar();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
window.addEventListener('online', () => sincronizar(false));
window.addEventListener('offline', pintarCabecera);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (S.diaVista > hoyStr() || (S.vista !== 'hoy')) S.diaVista = hoyStr();
    pintar(); sincronizar(false);
  }
});
setInterval(() => { if (pendientes()) sincronizar(false); pintarCabecera(); }, 45000);
actualizarTarifas(false).then(() => sincronizar(false));
