/* Caja Clínica · Clínica Podológica Fernández Vega
 * Registro rápido de cobros. Funciona sin conexión: todo se guarda primero en el
 * iPhone y se envía a la hoja de Google cuando hay Internet. Sin nombres de pacientes:
 * en los bonos solo se guarda el nº de historia y las iniciales. */
'use strict';
const VERSION = '1.5.0';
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
  mat: leer('mat', null),
  movs: leer('movs', {}),
  pedidosMat: leer('pedidosMat', {}),
  ajustesMat: leer('ajustesMat', {}),
  matFiltro: 'pedir', matBuscar: '', matInventario: false, recibir: null, matError: null,
  bonosSrv: leer('bonosSrv', null), bonoBuscar: '', bonosError: null,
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
const pendientes = () => Object.values(S.ops).filter((o) => o.v !== o.sv).length + Object.values(S.cierres).filter((c) => c.v !== c.sv).length + pendientesMat();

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
  const nAct = bonosActuales().filter((b) => b.estado === 'Activo').length;
  $('grid').innerHTML = `<button class="srv bono" onclick="App.usarBono()"><b>Quiropodia con bono</b><span>${nAct ? nAct + (nAct === 1 ? ' bono activo' : ' bonos activos') : 'Descuenta una sesión'}</span>${cuenta['Quiropodia (bono)'] ? `<i class="n">${cuenta['Quiropodia (bono)']}</i>` : ''}</button>` + S.tarifas.map((t, i) =>
    `<button class="srv" onclick="App.anadir(${i})"><b>${esc(t.nombre)}</b><span>${t.precio != null ? eur(t.precio) + (t.porCantidad ? ' / paciente' : '') : 'Importe libre'}</span>${cuenta[t.nombre] ? `<i class="n">${cuenta[t.nombre]}</i>` : ''}</button>`).join('');
}

function pintarTicket() {
  const T = S.ticket;
  $('ticket').innerHTML = T.lineas.length ? T.lineas.map((l, i) => `
    <div class="ln"><div class="nm">${esc(nombreLinea(l))}</div>
      ${l.bono ? '<span class="bq">1</span>' : `<button class="q" onclick="App.cant(${i},-1)">−</button><span class="qv">${l.cantidad}</span><button class="q" onclick="App.cant(${i},1)">+</button>`}
      <button class="pr ${l.precio == null ? 'falta' : ''}" ${l.bono ? 'disabled' : `onclick="App.editarPrecio(${i})"`}>${l.precio == null ? 'Importe' : eur(l.precio * l.cantidad)}</button>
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
      <div class="s">${esc(o.lineas.map((l) => (l.cantidad > 1 ? l.cantidad + ' × ' : '') + nombreLinea(l)).join(' + '))}<small>${o.pago === 'Pendiente' ? '<b style="color:#B06000">Pendiente de cobro</b>' : etPago(o.pago)}${o.pagador ? ' · ' + esc(o.pagador) : ''}${o.factura ? ' · con factura' : ''}${o.nuevo ? ' · <b style="color:#1D6FA5">nuevo</b> (' + esc(o.canal || 'sin indicar') + ')' : ''}${o.pago !== 'Pendiente' && o.fechaCobro && o.fechaCobro !== o.fecha ? ' · cobrado el ' + fechaBonita(o.fechaCobro) : ''}</small></div>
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
  if (S.vista === 'material') pintarMaterial();
  if (S.vista === 'bonos') pintarBonos();
}

/* ---------- teclado numérico ---------- */
let KB = null;
function kbAbrir(titulo, valor, cb, sufijo) {
  clearTimeout(toastT); $('toast').className = '';
  KB = { txt: valor != null ? String(valor).replace('.', ',') : '', cb, nuevo: true, sufijo: sufijo || ' €' };
  $('kb-t').textContent = titulo;
  const teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'];
  $('kb-g').innerHTML = teclas.map((t) => `<button onclick="App.kbTecla('${t}')">${t}</button>`).join('') +
    '<button onclick="App.kbCerrar()" style="font-size:17px">Cancelar</button><button class="okk" style="grid-column:span 2" onclick="App.kbOk()">OK</button>';
  kbPintar(); $('kb').className = 'on';
}
function kbPintar() { $('kb-v').textContent = (KB.txt || '0') + KB.sufijo; }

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
  const movs = Object.values(S.movs).filter((m) => m.v !== m.sv).slice(0, 200);
  const pedidos = Object.values(S.pedidosMat).filter((p) => p.v !== p.sv);
  const ajustes = Object.values(S.ajustesMat).filter((a) => a.v !== a.sv);
  const pideMat = S.vista === 'material' || !S.mat || movs.length + pedidos.length + ajustes.length > 0;
  S.sincronizando = true; pintarCabecera();
  try {
    const res = await fetch(S.cfg.url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'sync', key: S.cfg.key, ops: ops.map(opParaEnviar), cierres, fechaResumen: S.vista === 'hoy' ? S.diaVista : hoyStr(),
        movs: movs.map((m) => ({ id: m.id, v: m.v, fecha: m.fecha, prod: m.prod, nombre: m.nombre, tipo: m.tipo, cant: m.cant, eliminada: !!m.eliminada })),
        pedidos: pedidos.map((p) => ({ id: p.id, v: p.v, fecha: p.fecha, prov: p.prov, num: p.num, total: p.total, promo: p.promo, eliminada: !!p.eliminada, lineas: p.lineas })),
        ajustes: ajustes.map((a) => ({ prod: a.prod, v: a.v, min: a.min, obj: a.obj })), material: pideMat,
        bonos: !S.bonosSrv || S.vista === 'bonos' || ops.some((o) => o.lineas.some((l) => l.bono)) }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || 'Error del servidor');
    (j.ops || []).forEach((x) => { const o = S.ops[x.id]; if (o && o.v === x.v) o.sv = x.v; });
    (j.cierres || []).forEach((x) => { const c = S.cierres[x.fecha]; if (c && c.v === x.v) c.sv = x.v; });
    if (j.dia) S.servidorDia = j.dia;
    (j.movs || []).forEach((x) => { const m = S.movs[x.id]; if (m && m.v === x.v) m.sv = x.v; });
    (j.pedidos || []).forEach((x) => { const p = S.pedidosMat[x.id]; if (p && p.v === x.v) p.sv = x.v; });
    (j.ajustes || []).forEach((x) => { const a = S.ajustesMat[x.prod]; if (a && a.v === x.v) a.sv = x.v; });
    if (j.material && j.material.ok) {
      S.mat = j.material; S.matError = null;
      // lo ya enviado está incluido en la foto del servidor: se limpia del iPhone
      [S.movs, S.pedidosMat, S.ajustesMat].forEach((o) => Object.keys(o).forEach((k) => { if (o[k].v === o[k].sv) delete o[k]; }));
    } else if (j.material) S.matError = j.material.error;
    if (j.bonos && j.bonos.ok) { S.bonosSrv = j.bonos.bonos; S.bonosError = null; escribir('bonosSrv', S.bonosSrv); }
    else if (j.bonos) S.bonosError = j.bonos.error;
    guardarMat();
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
    lineas: o.lineas.map((l) => (l.bono ? { servicio: l.servicio, cantidad: 1, precio: l.precio, bono: l.bono } : { servicio: l.servicio, cantidad: l.cantidad, precio: l.precio })) };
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


/* ====================== MATERIAL ====================== */
/* ---------- Material: lógica de reposición (idéntica en la app y en el servidor) ---------- */
var MAT_PRIO = { 'Agotado': 0, 'Pedir': 1, 'Pronto': 2, 'OK': 5, 'Sin mínimo': 7, 'Sin contar': 8, 'Inactivo': 9 };
/** p: {stock, min, obj, consumo (unidades/mes o null), contado, activo, precio}. Devuelve estado, cantidad a pedir e importe. */
function matEstado(p) {
  var min = (p.min === '' || p.min === null || p.min === undefined) ? null : Number(p.min);
  var obj = (p.obj === '' || p.obj === null || p.obj === undefined) ? null : Number(p.obj);
  var c = p.consumo > 0 ? Number(p.consumo) : 0;
  var e;
  if (!p.activo) e = 'Inactivo';
  else if (!p.contado) e = 'Sin contar';
  else if (min === null) e = 'Sin mínimo';
  else if (p.stock <= 0) e = 'Agotado';
  else if (p.stock <= min) e = 'Pedir';
  else if (c && p.stock - min <= c * 1.5) e = 'Pronto'; // llegará al mínimo en unas 6 semanas
  else e = 'OK';
  var cant = 0;
  if (MAT_PRIO[e] <= 2) {
    var objetivo = Math.max(obj !== null ? obj : Math.max(min * 2, 1), c ? min + c * 2 : 0); // cubrir unos 2 meses por encima del mínimo
    cant = Math.max(1, Math.ceil(objetivo - p.stock - 1e-9));
  }
  return { estado: e, prio: MAT_PRIO[e], cantidad: cant, importe: Math.round(cant * (Number(p.precio) || 0) * 100) / 100,
    cobertura: c ? Math.round(p.stock / c * 10) / 10 : null };
}
function matDias(desde, hasta) {
  var a = desde.split('-').map(Number), b = hasta.split('-').map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5);
}
/** Próxima promoción (en curso o futura) que aplica a un proveedor ('' = cualquiera). */
function matPromo(promos, prov, hoy) {
  var mejor = null;
  (promos || []).forEach(function (x) {
    if (!x.desde) return;
    var hasta = x.hasta || x.desde;
    if (hasta < hoy) return;
    if (prov && x.prov && x.prov !== 'Todos' && x.prov !== prov) return;
    var dias = Math.max(0, matDias(hoy, x.desde));
    if (!mejor || dias < mejor.dias) mejor = { nombre: x.nombre, desde: x.desde, hasta: hasta, prov: x.prov, nota: x.nota || '', dias: dias };
  });
  return mejor;
}
function matEur(n) { return (Math.round((n || 0) * 100) / 100).toFixed(2).replace('.', ',').replace(/,00$/, '') + ' €'; }
/** Agrupa lo pendiente por proveedor y da una recomendación para cada uno. prods ya llevan su matEstado en p.r */
function matGrupos(prods, provs, promos, hoy) {
  var g = {}, orden = [];
  prods.forEach(function (p) {
    if (p.r.prio > 2) return;
    var k = p.prov || 'Sin proveedor';
    if (!g[k]) { g[k] = { prov: k, items: [], nNec: 0, agotados: 0, impNec: 0, impTot: 0 }; orden.push(k); }
    var x = g[k];
    x.items.push(p);
    x.impTot += p.r.importe;
    if (p.r.prio <= 1) { x.nNec++; x.impNec += p.r.importe; }
    if (p.r.prio === 0) x.agotados++;
  });
  return orden.map(function (k) {
    var x = g[k], pv = (provs || []).filter(function (v) { return v.nombre === k; })[0] || {};
    x.minimo = pv.minimo > 0 ? Number(pv.minimo) : null;
    x.impTot = Math.round(x.impTot * 100) / 100; x.impNec = Math.round(x.impNec * 100) / 100;
    x.falta = x.minimo ? Math.max(0, Math.round((x.minimo - x.impTot) * 100) / 100) : 0;
    x.promo = matPromo(promos, k, hoy);
    x.items.sort(function (a, b) { return a.r.prio - b.r.prio || a.nombre.localeCompare(b.nombre); });
    var envio = x.minimo ? (x.falta ? ' Llevas ' + matEur(x.impTot) + ' de ' + matEur(x.minimo) + ' para el envío gratis.' : ' Llegas al envío gratis.') : '';
    var aguanta = x.items.every(function (p) {
      if (p.r.prio > 1) return true;
      if (p.stock <= 0) return false;
      return p.consumo > 0 ? (p.stock / p.consumo * 30.4) > (x.promo ? x.promo.dias : 0) + 7 : (x.promo ? x.promo.dias <= 14 : false);
    });
    if (x.agotados) {
      x.nivel = 'urgente';
      x.texto = 'Pide ya: hay ' + (x.agotados === 1 ? 'un producto agotado' : x.agotados + ' productos agotados') + '.' +
        (x.falta ? ' Faltan ' + matEur(x.falta) + ' para el envío gratis: añade lo que vayas a gastar pronto o asume los portes.' : envio);
    } else if (x.nNec && x.promo && x.promo.dias <= 21 && aguanta) {
      x.nivel = 'espera';
      x.texto = (x.promo.dias ? 'Puedes esperar a «' + x.promo.nombre + '» (en ' + x.promo.dias + (x.promo.dias === 1 ? ' día' : ' días') + '): tienes reserva.' : '«' + x.promo.nombre + '» es ahora: buen momento para pedir.') + envio;
    } else if (x.nNec && !x.falta) {
      x.nivel = 'pedir';
      x.texto = 'Haz el pedido: ' + matEur(x.impTot) + ' sin IVA.' + envio;
    } else if (x.nNec) {
      x.nivel = 'casi';
      x.texto = 'Hay que reponer, pero aún no llegas al mínimo.' + envio + ' Tienes reserva: espera unos días o añade lo que gastarás pronto.';
    } else {
      x.nivel = 'nada';
      x.texto = 'Nada urgente: entrará en el próximo pedido.' + (x.promo && x.promo.dias <= 30 ? ' Si aprovechas «' + x.promo.nombre + '», inclúyelo.' : '');
    }
    return x;
  }).sort(function (a, b) { var o = { urgente: 0, pedir: 1, espera: 2, casi: 3, nada: 4 }; return o[a.nivel] - o[b.nivel]; });
}
/* ---------- fin de la lógica compartida ---------- */

const MAT_CATS = ['Consumo frecuente', 'Esterilización', 'Cirugía', 'Instrumental', 'Extraordinario'];
const MAT_CLASE = { 'Agotado': 'e0', 'Pedir': 'e1', 'Pronto': 'e2', 'OK': 'e5', 'Sin mínimo': 'e7', 'Sin contar': 'e8', 'Inactivo': 'e9' };
const nuevoId = (pre) => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Productos con el stock del servidor más los cambios de este iPhone que aún no se han enviado. */
function matProductos() {
  const base = (S.mat && S.mat.prods) || [];
  const delta = {}, contadoLocal = {};
  Object.values(S.movs).forEach((m) => {
    if (m.v === m.sv) return;
    if (!m.eliminada && !m.sv) { delta[m.prod] = (delta[m.prod] || 0) + m.cant; contadoLocal[m.prod] = true; }
    if (m.eliminada && m.sv) delta[m.prod] = (delta[m.prod] || 0) - m.cant;
  });
  Object.values(S.pedidosMat).forEach((p) => {
    if (p.v === p.sv) return;
    const signo = !p.eliminada && !p.sv ? 1 : p.eliminada && p.sv ? -1 : 0;
    if (signo) p.lineas.forEach((l) => { delta[l.prod] = (delta[l.prod] || 0) + signo * l.cant; contadoLocal[l.prod] = true; });
  });
  return base.map((p0) => {
    const a = S.ajustesMat[p0.id];
    const p = Object.assign({}, p0, a && a.v !== a.sv ? { min: a.min !== undefined ? a.min : p0.min, obj: a.obj !== undefined ? a.obj : p0.obj } : {});
    p.stock = Math.round(((p0.stock || 0) + (delta[p.id] || 0)) * 100) / 100;
    p.contado = p0.contado || !!contadoLocal[p.id];
    p.r = matEstado(p);
    return p;
  });
}
function matGruposLocal(prods) { return matGrupos(prods, (S.mat && S.mat.provs) || [], (S.mat && S.mat.promos) || [], hoyStr()); }
const pendientesMat = () => Object.values(S.movs).filter((m) => m.v !== m.sv).length + Object.values(S.pedidosMat).filter((p) => p.v !== p.sv).length +
  Object.values(S.ajustesMat).filter((a) => a.v !== a.sv).length;
function guardarMat() { escribir('movs', S.movs); escribir('pedidosMat', S.pedidosMat); escribir('ajustesMat', S.ajustesMat); escribir('mat', S.mat); }

function pintarMaterial() {
  const v = $('v-material');
  if (!S.mat) {
    v.innerHTML = `<div class="card"><h3>Material</h3><div class="vacio">${!S.cfg.url ? 'Conecta la app con la hoja en Ajustes.' : S.matError ? esc(S.matError) : 'Cargando el inventario…'}</div>
      ${S.cfg.url ? '<button class="btn sec" onclick="App.sincronizar(true)">Cargar ahora</button>' : ''}
      <div class="peq" style="margin-top:8px">Si es la primera vez, en la hoja ejecuta <b>Clínica › Instalar material y compras</b>.</div></div>`;
    return;
  }
  if (S.recibir) return pintarRecibir();
  const prods = matProductos(), grupos = matGruposLocal(prods), hoy = hoyStr();
  const sinContar = prods.filter((p) => p.activo && !p.contado).length, activos = prods.filter((p) => p.activo).length;
  const promo = matPromo(S.mat.promos, '', hoy);
  let h = '';
  if (sinContar) h += `<div class="aviso"><b>Recuento inicial:</b> llevas ${activos - sinContar} de ${activos} productos contados. Pulsa «Recuento» y escribe cuántas unidades de compra (cajas, botes, rollos…) tienes de cada uno.</div>`;
  h += `<div class="card"><h3>Para pedir</h3>`;
  if (promo && promo.dias <= 45) h += `<div class="promo">🏷 <b>${esc(promo.nombre)}</b> · ${fechaBonita(promo.desde)}${promo.dias ? ' · en ' + promo.dias + (promo.dias === 1 ? ' día' : ' días') : ' · <b>es ahora</b>'}${promo.nota ? '<small>' + esc(promo.nota) + '</small>' : ''}</div>`;
  if (!grupos.length) h += `<div class="okmsg">Todo en orden: no hace falta pedir nada.</div>`;
  grupos.forEach((g) => {
    const pct = g.minimo ? Math.min(100, Math.round(g.impTot / g.minimo * 100)) : 100;
    h += `<div class="grp n-${g.nivel}"><div class="kv"><b>${esc(g.prov)}</b><span>${g.items.length} ${g.items.length === 1 ? 'producto' : 'productos'} · ${eur(g.impTot)}</span></div>
      ${g.minimo ? `<div class="barra"><i style="width:${pct}%"></i></div><div class="peq">${eur(g.impTot)} de ${eur(g.minimo)} sin IVA para el envío gratis</div>` : ''}
      <div class="reco">${esc(g.texto)}</div>
      <details><summary>Ver lista</summary>${g.items.map((p) => `<div class="kv"><span><i class="pt ${MAT_CLASE[p.r.estado]}"></i>${esc(p.nombre)}</span><b>${p.r.cantidad} · ${eur(p.r.importe)}</b></div>`).join('')}
      <button class="btn sec" onclick="App.copiarPedido('${esc(g.prov)}')">Copiar la lista</button></details></div>`;
  });
  h += `<button class="btn" onclick="App.recibirPedido()">He recibido un pedido</button></div>`;
  // lista de productos
  const f = S.matFiltro || 'pedir', q = (S.matBuscar || '').toLowerCase();
  const chips = [['pedir', 'Para pedir'], ['todos', 'Todos'], ...MAT_CATS.map((c) => [c, c === 'Consumo frecuente' ? 'Consumo' : c])];
  let lista = prods.filter((p) => p.activo || f === 'todos');
  if (q) lista = lista.filter((p) => (p.nombre + ' ' + p.prov + ' ' + p.formato).toLowerCase().includes(q));
  else if (f === 'pedir') lista = lista.filter((p) => p.r.prio <= 2 || (S.matInventario && !p.contado));
  else if (f !== 'todos') lista = lista.filter((p) => p.cat === f);
  lista.sort((a, b) => (f === 'pedir' && !q ? a.r.prio - b.r.prio : MAT_CATS.indexOf(a.cat) - MAT_CATS.indexOf(b.cat)) || a.nombre.localeCompare(b.nombre));
  h += `<div class="card"><div class="fila" style="margin-top:0"><input type="text" id="m-buscar" placeholder="Buscar producto…" value="${esc(S.matBuscar || '')}" oninput="App.matBuscar(this.value)">
      <button class="seg rec ${S.matInventario ? 'on' : ''}" onclick="App.matInventario()">Recuento</button></div>
    <div class="fila chips">${chips.map(([k, et]) => `<button class="chip ${f === k ? 'on' : ''}" onclick="App.matFiltro('${k}')">${esc(et)}</button>`).join('')}</div>
    <div id="m-lista">${matLista(lista)}</div>
    <div class="peq" style="margin-top:8px">${S.matInventario ? 'Toca el número para escribir cuántas unidades tienes.' : 'Pulsa «−» cuando termines una unidad (caja, bote, rollo…). Toca el nombre para ver o cambiar el mínimo.'} Los productos nuevos se añaden en la hoja, pestaña «Material».</div></div>`;
  if (S.mat.gasto) h += `<div class="card"><h3>Gasto en material</h3><div class="kv"><span>Este mes</span><b>${eur(S.mat.gasto.mes)}</b></div>
    <div class="kv"><span>Este año</span><b>${eur(S.mat.gasto.ano)}</b></div><div class="kv"><span>Media mensual (12 meses)</span><b>${eur(S.mat.gasto.media12)}</b></div>
    <div class="peq">IVA incluido, por fecha de pedido. Detalle por proveedor y mes en la pestaña «Material · Gasto».</div></div>`;
  v.innerHTML = h;
}
function matLista(lista) {
  if (!lista.length) return '<div class="vacio">' + (S.matFiltro === 'pedir' || !S.matFiltro ? 'Nada pendiente de pedir.' : 'Sin productos') + '</div>';
  return lista.map((p) => `<div class="mt"><div class="mn" onclick="App.matFicha('${p.id}')"><b>${esc(p.nombre)}</b><small>${esc(p.formato)} · ${esc(p.prov || 'sin proveedor')}${p.min !== '' && p.min !== null ? ' · mín. ' + p.min : ''}</small></div>
    ${S.matInventario ? `<button class="pr ${p.contado ? '' : 'falta'}" onclick="App.matRecuento('${p.id}')">${p.contado ? p.stock : 'Contar'}</button>`
      : `<span class="st ${MAT_CLASE[p.r.estado]}" title="${p.r.estado}">${p.contado ? p.stock : '?'}</span><button class="q" onclick="App.matSalida('${p.id}')" aria-label="Dar salida">−</button>`}</div>`).join('');
}
function pintarRecibir() {
  const R = S.recibir, prods = matProductos();
  const provs = [...new Set(prods.map((p) => p.prov).filter(Boolean))];
  let lista = prods.filter((p) => p.activo && (R.todos || p.prov === R.prov));
  lista.sort((a, b) => (R.lineas[b.id] ? 1 : 0) - (R.lineas[a.id] ? 1 : 0) || a.r.prio - b.r.prio || a.nombre.localeCompare(b.nombre));
  const n = Object.values(R.lineas).filter((x) => x > 0).length;
  const base = Object.entries(R.lineas).reduce((a, [id, c]) => { const p = prods.find((x) => x.id === id); return a + (p ? c * p.precio : 0); }, 0);
  const promos = ((S.mat && S.mat.promos) || []).map((x) => x.nombre);
  $('v-material').innerHTML = `<div class="card"><div class="dnav" style="margin:0 0 8px"><b>Pedido recibido</b><button class="lnk" onclick="App.cancelarRecibir()">Cancelar</button></div>
    <div class="peq">Proveedor</div><div class="fila chips" style="margin-top:4px">${provs.map((pv) => `<button class="chip ${R.prov === pv ? 'on' : ''}" onclick="App.recibirProv('${esc(pv)}')">${esc(pv)}</button>`).join('')}</div>
    <div class="peq" style="margin-top:10px">Marca lo que ha llegado (en unidades de compra). Ya vienen puestas las cantidades sugeridas.</div>
    ${lista.map((p) => `<div class="mt"><div class="mn"><b>${esc(p.nombre)}</b><small>${esc(p.formato)} · ${eur(p.precio)} · tienes ${p.contado ? p.stock : '?'}</small></div>
      <button class="q" onclick="App.recibirCant('${p.id}',-1)">−</button><span class="qv">${R.lineas[p.id] || 0}</span><button class="q" onclick="App.recibirCant('${p.id}',1)">+</button></div>`).join('') || '<div class="vacio">Sin productos de este proveedor</div>'}
    <button class="lnk" onclick="App.recibirTodos()">${R.todos ? 'Ver solo este proveedor' : 'Ver productos de todos los proveedores'}</button>
    <div class="kv" style="margin-top:8px"><span>Base estimada (precios de la hoja)</span><b>${eur(base)}</b></div>
    <div class="fila"><button class="seg" onclick="App.recibirTotal()">${R.total ? 'Pagado: ' + eur(R.total) : 'Total pagado (opcional)'}</button></div>
    <div class="peq" style="margin-top:8px">¿Promoción?</div><div class="fila chips" style="margin-top:4px">${['Ninguna', ...promos, 'Otra'].map((x) => `<button class="chip ${(R.promo || 'Ninguna') === x ? 'on' : ''}" onclick="App.recibirPromo('${esc(x)}')">${esc(x)}</button>`).join('')}</div>
    <button class="btn verde" ${n ? '' : 'disabled style="opacity:.5"'} onclick="App.guardarRecibido()">Guardar pedido · ${n} ${n === 1 ? 'producto' : 'productos'}</button>
    <div class="peq" style="margin-top:6px">Suma el stock y lo apunta en «Material · Pedidos». Si no pones el total, se estima con un 21 % de IVA; corrígelo luego con la factura.</div></div>`;
}

const AppMat = {
  matFiltro(k) { S.matFiltro = k; pintarMaterial(); },
  matBuscar(t) { S.matBuscar = t; const prods = matProductos(); const q = t.toLowerCase();
    const l = prods.filter((p) => p.activo && (!q || (p.nombre + ' ' + p.prov + ' ' + p.formato).toLowerCase().includes(q)));
    $('m-lista').innerHTML = matLista(q ? l : l.filter((p) => S.matFiltro === 'todos' || (S.matFiltro && S.matFiltro !== 'pedir' ? p.cat === S.matFiltro : p.r.prio <= 2))); },
  matInventario() { S.matInventario = !S.matInventario; if (S.matInventario && (S.matFiltro || 'pedir') === 'pedir') S.matFiltro = 'todos'; pintarMaterial(); },
  matSalida(id, n) {
    const p = matProductos().find((x) => x.id === id); if (!p) return;
    const m = { id: nuevoId('s'), fecha: hoyStr(), prod: id, nombre: p.nombre, tipo: 'Salida', cant: -(n || 1), v: 1, sv: 0 };
    S.movs[m.id] = m; guardarMat(); pintarMaterial(); pintarCabecera();
    const q = matProductos().find((x) => x.id === id);
    toast(`${p.nombre}: quedan ${q.stock}${q.r.prio <= 1 ? ' · ' + q.r.estado.toLowerCase() : ''}`, () => { m.eliminada = true; m.v++; S.movs[m.id] = m; guardarMat(); pintarMaterial(); sincronizar(false); });
    setTimeout(() => sincronizar(false), 1500);
  },
  matRecuento(id) {
    const p = matProductos().find((x) => x.id === id); if (!p) return;
    kbAbrir(p.nombre + ' · ¿cuántas tienes?', p.contado ? p.stock : null, (v) => {
      const m = { id: nuevoId('r'), fecha: hoyStr(), prod: id, nombre: p.nombre, tipo: 'Recuento', cant: Math.round((v - (p.contado ? p.stock : 0)) * 100) / 100, v: 1, sv: 0 };
      S.movs[m.id] = m; guardarMat(); pintarMaterial(); setTimeout(() => sincronizar(false), 800);
    }, ' ud.');
  },
  matFicha(id) {
    const p = matProductos().find((x) => x.id === id); if (!p) return;
    $('dlg-t').textContent = p.nombre;
    $('dlg-c').innerHTML = `<div class="peq">${esc(p.cat)} · ${esc(p.prov || 'sin proveedor')} · ${esc(p.formato)} · ${eur(p.precio)} sin IVA</div>
      <div class="kv"><span>Stock</span><b>${p.contado ? p.stock : 'sin contar'}</b></div>
      <div class="kv"><span>Estado</span><b>${p.r.estado}${p.r.cantidad ? ' · pedir ' + p.r.cantidad : ''}</b></div>
      <div class="kv"><span>Consumo</span><b>${p.consumo ? String(p.consumo).replace('.', ',') + ' / mes' : 'aún sin datos'}</b></div>
      ${p.r.cobertura !== null ? `<div class="kv"><span>Te dura</span><b>${String(p.r.cobertura).replace('.', ',')} meses</b></div>` : ''}
      ${p.ultPed ? `<div class="kv"><span>Último pedido</span><b>${fechaBonita(p.ultPed)}</b></div>` : ''}
      <div class="fila"><button class="btn sec" onclick="App.matCambiar('${id}','min')">Mínimo: ${p.min === '' || p.min === null ? '—' : p.min}</button>
        <button class="btn sec" onclick="App.matCambiar('${id}','obj')">Pedir hasta: ${p.obj === '' || p.obj === null ? 'auto' : p.obj}</button></div>
      <div class="fila"><button class="btn sec" onclick="$('dlg').close();App.matRecuento('${id}')">Recontar</button>
        <button class="btn sec" onclick="$('dlg').close();App.matSalida('${id}')">Dar salida 1</button></div>
      <p class="peq">Mínimo = cuándo avisar. Con 1 funciona como «dos cajas»: avisa al abrir la de reserva. «Pedir hasta» en auto = el doble del mínimo o dos meses de consumo.</p>`;
    $('dlg-si').style.display = 'none'; $('dlg-no').textContent = 'Cerrar';
    $('dlg-no').onclick = () => { $('dlg').close(); $('dlg-si').style.display = ''; $('dlg-no').textContent = 'Cancelar'; };
    $('dlg').showModal();
  },
  matCambiar(id, campo) {
    $('dlg').close(); $('dlg-si').style.display = ''; $('dlg-no').textContent = 'Cancelar';
    const p = matProductos().find((x) => x.id === id);
    kbAbrir(p.nombre + (campo === 'min' ? ' · mínimo (aviso)' : ' · pedir hasta (0 = auto)'), p[campo] === '' ? null : p[campo], (v) => {
      const a = S.ajustesMat[id] || { prod: id, v: 0, sv: 0 };
      a[campo] = campo === 'obj' && !v ? '' : v; a.v++; S.ajustesMat[id] = a;
      if (S.mat) S.mat.prods.forEach((x) => { if (x.id === id) x[campo] = a[campo]; });
      guardarMat(); pintarMaterial(); setTimeout(() => sincronizar(false), 800);
    }, ' ud.');
  },
  copiarPedido(prov) {
    const g = matGruposLocal(matProductos()).find((x) => x.prov === prov); if (!g) return;
    const txt = 'Pedido ' + prov + ' (' + fechaBonita(hoyStr()) + ')\n' + g.items.map((p) => '- ' + p.r.cantidad + ' × ' + p.nombre + ' (' + p.formato + ')').join('\n') + '\nTotal estimado: ' + eur(g.impTot) + ' sin IVA';
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast('Lista copiada'), () => toast('No se pudo copiar'));
  },
  recibirPedido() {
    const prods = matProductos(), g = matGruposLocal(prods)[0];
    const prov = g ? g.prov : 'Herbitas', lineas = {};
    prods.forEach((p) => { if (p.prov === prov && p.r.cantidad) lineas[p.id] = p.r.cantidad; });
    const promo = matPromo((S.mat && S.mat.promos) || [], prov, hoyStr());
    S.recibir = { prov, lineas, total: null, promo: promo && promo.dias === 0 ? promo.nombre : '', todos: false };
    pintarMaterial(); document.querySelector('main').scrollTop = 0;
  },
  recibirProv(pv) { const prods = matProductos(); S.recibir.prov = pv; S.recibir.lineas = {};
    prods.forEach((p) => { if (p.prov === pv && p.r.cantidad) S.recibir.lineas[p.id] = p.r.cantidad; }); pintarRecibir(); },
  recibirTodos() { S.recibir.todos = !S.recibir.todos; pintarRecibir(); },
  recibirCant(id, d) { const L = S.recibir.lineas; L[id] = Math.max(0, (L[id] || 0) + d); if (!L[id]) delete L[id]; pintarRecibir(); },
  recibirTotal() { kbAbrir('Total pagado (IVA incluido)', S.recibir.total, (v) => { S.recibir.total = v || null; pintarRecibir(); }); },
  recibirPromo(x) { S.recibir.promo = x === 'Ninguna' ? '' : x; pintarRecibir(); },
  cancelarRecibir() { S.recibir = null; pintarMaterial(); },
  guardarRecibido() {
    const R = S.recibir, prods = matProductos();
    const lineas = Object.entries(R.lineas).filter(([, c]) => c > 0).map(([id, c]) => { const p = prods.find((x) => x.id === id); return { prod: id, nombre: p.nombre, cant: c, precio: p.precio }; });
    if (!lineas.length) return;
    const p = { id: nuevoId('p'), fecha: hoyStr(), prov: R.prov, num: '', total: R.total || 0, promo: R.promo || '', lineas, v: 1, sv: 0 };
    S.pedidosMat[p.id] = p; S.recibir = null; guardarMat();
    hecho('Pedido guardado', lineas.length + ' productos · ' + R.prov);
    pintarMaterial(); pintarCabecera(); setTimeout(() => sincronizar(false), 300);
    toast('Pedido guardado', () => { p.eliminada = true; p.v++; S.pedidosMat[p.id] = p; guardarMat(); pintarMaterial(); sincronizar(false); });
  },
};

/* ====================== BONOS ====================== */
const BONO_MESES = 12;
const sesionesTarifa = (nombre) => { const m = /^bono (\d+)/i.exec(nombre || ''); return m ? Number(m[1]) : 0; };
const nombreLinea = (l) => (l.bono ? (l.bono.accion === 'Venta' ? l.servicio + ' · ' + l.bono.num : 'Quiropodia (bono ' + l.bono.num + ')') : l.servicio);
function sumaMeses(txt, n) {
  const [y, m, d] = txt.split('-').map(Number); let f = new Date(y, m - 1 + n, d);
  if (f.getDate() !== d) f = new Date(y, m + n, 0);
  return fechaStr(f);
}
const fechaCorta = (s) => { if (!s) return '—'; const [y, m, d] = s.split('-').map(Number); return d + ' ' + MESES[m - 1] + ' ' + y; };
/** Bonos del servidor + lo que este iPhone ha cambiado (cada cobro del iPhone manda sobre sus propias líneas). */
function bonosActuales() {
  const mapa = {};
  (S.bonosSrv || []).forEach((b) => (mapa[b.num] = { ...b, usos: (b.usos || []).slice() }));
  const ops = Object.values(S.ops);
  ops.forEach((o) => {
    Object.values(mapa).forEach((b) => { b.usos = b.usos.filter((u) => u.op !== o.id); if (b.opVenta === o.id) b.opVenta = ''; });
  });
  ops.forEach((o) => {
    if (o.eliminada) return;
    o.lineas.forEach((l) => {
      if (!l.bono || !l.bono.num) return;
      const b = mapa[l.bono.num] || (mapa[l.bono.num] = { num: l.bono.num, hist: '', ini: '', ses: 0, compra: '', precio: 0, pago: '', opVenta: '', usos: [] });
      if (l.bono.accion === 'Venta') Object.assign(b, { hist: l.bono.hist, ini: l.bono.ini, ses: l.bono.ses, compra: o.fecha, precio: l.precio, pago: o.pago, opVenta: o.id });
      else b.usos.push({ op: o.id, fecha: o.fecha });
    });
  });
  const hoy = hoyStr();
  return Object.values(mapa).filter((b) => b.opVenta || b.usos.length).map((b) => {
    b.usos.sort((a, c) => a.fecha.localeCompare(c.fecha));
    b.cad = b.compra ? sumaMeses(b.compra, BONO_MESES) : '';
    b.usadas = b.usos.length; b.quedan = b.ses - b.usadas;
    b.estado = !b.opVenta ? 'Sin venta registrada' : b.quedan <= 0 ? 'Agotado' : b.cad && b.cad < hoy ? 'Caducado' : 'Activo';
    b.diasCad = b.cad ? matDias(hoy, b.cad) : null;
    return b;
  }).sort((a, b) => a.num.localeCompare(b.num));
}
function siguienteNumBono() {
  let max = 0;
  const ver = (n) => { const m = /^B-?(\d+)$/.exec(n || ''); if (m) max = Math.max(max, Number(m[1])); };
  (S.bonosSrv || []).forEach((b) => ver(b.num));
  Object.values(S.ops).forEach((o) => o.lineas.forEach((l) => l.bono && ver(l.bono.num)));
  S.ticket.lineas.forEach((l) => l.bono && ver(l.bono.num));
  return 'B-' + String(max + 1).padStart(3, '0');
}
const filaBono = (b, clic) => `<div class="bn ${b.estado === 'Activo' ? '' : 'off'}" onclick="${clic}('${b.num}')">
  <div class="bt"><b>${esc(b.num)} · nº ${esc(b.hist || '?')}${b.ini ? ' · ' + esc(b.ini) : ''}</b><small>${b.estado === 'Activo' ? 'Caduca el ' + fechaCorta(b.cad) + (b.diasCad <= 30 ? ' · <b class="w">en ' + b.diasCad + (b.diasCad === 1 ? ' día' : ' días') + '</b>' : '') : esc(b.estado) + (b.estado === 'Caducado' ? ' el ' + fechaCorta(b.cad) : '')}</small></div>
  <span class="bq ${b.quedan <= 1 && b.estado === 'Activo' ? 'w' : ''}">${Math.max(0, b.quedan)}/${b.ses}</span></div>`;
function buscaBonos(lista, q) {
  q = (q || '').toLowerCase().replace(/\s|\./g, '');
  return !q ? lista : lista.filter((b) => (b.num + b.hist + b.ini).toLowerCase().replace(/\s|\.|-/g, '').includes(q.replace(/-/g, '')));
}
function pintarBonos() {
  const v = $('v-bonos'), todos = bonosActuales(), act = todos.filter((b) => b.estado === 'Activo');
  const avisos = act.filter((b) => b.diasCad <= 30 || b.quedan === 1);
  const q = S.bonoBuscar || '';
  let h = '';
  if (S.bonosSrv === null && !todos.length) h += `<div class="aviso">${!S.cfg.url ? 'Conecta la app con la hoja en Ajustes.' : S.bonosError ? esc(S.bonosError) : 'Cargando los bonos…'} Si es la primera vez, en la hoja ejecuta <b>Clínica › Instalar bonos</b>.</div>`;
  if (avisos.length) h += `<div class="card" style="border-left:4px solid #E09000"><h3 style="color:#B06000">Para ofrecer renovar (${avisos.length})</h3>${avisos.map((b) => filaBono(b, 'App.fichaBono')).join('')}
    <div class="peq" style="margin-top:6px">Bonos con una sola sesión o que caducan en 30 días o menos.</div></div>`;
  const lista = buscaBonos(q ? todos : act, q);
  h += `<div class="card"><h3>${q ? 'Resultados' : 'Bonos activos (' + act.length + ')'}</h3>
    <input type="text" id="b-buscar" placeholder="Buscar por nº de historia, iniciales o nº de bono" value="${esc(q)}" oninput="App.bonoBuscar(this.value)" autocomplete="off">
    <div id="b-lista" style="margin-top:6px">${lista.length ? lista.map((b) => filaBono(b, 'App.fichaBono')).join('') : '<div class="vacio">' + (q ? 'Ningún bono coincide' : 'Aún no hay bonos activos') + '</div>'}</div>
    <div class="peq" style="margin-top:8px">Para vender un bono: pestaña Cobrar › «Bono 5 quiropodias» o «Bono 10 quiropodias». Para gastar una sesión: Cobrar › «Quiropodia con bono».</div></div>`;
  const viejos = todos.filter((b) => b.estado !== 'Activo');
  if (viejos.length && !q) h += `<div class="card"><details><summary class="sm">Terminados o caducados (${viejos.length})</summary>${viejos.map((b) => filaBono(b, 'App.fichaBono')).join('')}</details></div>`;
  const pend = act.reduce((a, b) => a + (b.ses ? b.precio / b.ses * b.quedan : 0), 0);
  if (act.length) h += `<div class="card"><h3>Resumen</h3><div class="kv"><span>Bonos activos</span><b>${act.length}</b></div>
    <div class="kv"><span>Sesiones pendientes de dar</span><b>${act.reduce((a, b) => a + b.quedan, 0)}</b></div>
    <div class="kv"><span>Valor de esas sesiones</span><b>${eur(pend)}</b></div>
    <div class="peq">Es dinero ya cobrado por sesiones que aún debes. El detalle está en la pestaña «Bonos» de la hoja.</div></div>`;
  v.innerHTML = h;
}
function dlgInfo(titulo, html) {
  $('dlg-t').textContent = titulo; $('dlg-c').innerHTML = html;
  $('dlg-si').style.display = 'none'; $('dlg-no').textContent = 'Cerrar';
  $('dlg-no').onclick = () => cerrarDlg();
  $('dlg').showModal();
}
function cerrarDlg() { $('dlg').close(); $('dlg-si').style.display = ''; $('dlg-no').textContent = 'Cancelar'; }

const AppBonos = {
  bonoBuscar(t) {
    S.bonoBuscar = t; const todos = bonosActuales();
    const l = buscaBonos(t ? todos : todos.filter((b) => b.estado === 'Activo'), t);
    $('b-lista').innerHTML = l.length ? l.map((b) => filaBono(b, 'App.fichaBono')).join('') : '<div class="vacio">Ningún bono coincide</div>';
  },
  fichaBono(num) {
    const b = bonosActuales().find((x) => x.num === num); if (!b) return;
    dlgInfo('Bono ' + b.num, `<div class="peq">Nº de historia ${esc(b.hist || '?')}${b.ini ? ' · ' + esc(b.ini) : ''}</div>
      <div class="kv"><span>Estado</span><b>${esc(b.estado)}</b></div>
      <div class="kv"><span>Sesiones</span><b>${b.usadas} usadas · quedan ${Math.max(0, b.quedan)} de ${b.ses}</b></div>
      <div class="kv"><span>Comprado</span><b>${fechaCorta(b.compra)} · ${eur(b.precio)}</b></div>
      <div class="kv"><span>Caduca</span><b>${fechaCorta(b.cad)}</b></div>
      <div class="peq" style="margin-top:8px">Sesiones usadas</div>
      ${b.usos.length ? b.usos.map((u, i) => `<div class="kv"><span>${i + 1}ª</span><b>${fechaBonita(u.fecha)} ${u.fecha.slice(0, 4)}</b></div>`).join('') : '<div class="vacio">Ninguna todavía</div>'}
      ${b.estado === 'Activo' ? `<button class="btn verde" onclick="App.elegirBono('${b.num}')">Usar una sesión ahora</button>` : ''}`);
  },
  usarBono() {
    if (S.ticket.lineas.some((l) => l.bono && l.bono.accion === 'Uso')) { toast('Este cobro ya descuenta una sesión de bono'); return; }
    const lista = bonosActuales().filter((b) => b.estado === 'Activo' || b.estado === 'Caducado');
    dlgInfo('¿De qué bono?', `<input type="text" id="bp-buscar" placeholder="Nº de historia, iniciales o nº de bono" autocomplete="off" oninput="App.filtrarPicker(this.value)">
      <div id="bp-lista" style="max-height:46vh;overflow:auto;margin-top:6px">${lista.length ? lista.map((b) => filaBono(b, 'App.elegirBono')).join('') : '<div class="vacio">No hay bonos activos. Véndelo primero con «Bono 5» o «Bono 10».</div>'}</div>`);
  },
  filtrarPicker(t) {
    const l = buscaBonos(bonosActuales().filter((b) => b.estado === 'Activo' || b.estado === 'Caducado'), t);
    $('bp-lista').innerHTML = l.length ? l.map((b) => filaBono(b, 'App.elegirBono')).join('') : '<div class="vacio">Ningún bono coincide</div>';
  },
  elegirBono(num, forzar) {
    const b = bonosActuales().find((x) => x.num === num); if (!b) return;
    if (b.quedan <= 0) { toast('El bono ' + num + ' no tiene sesiones'); return; }
    if (b.estado === 'Caducado' && !forzar) {
      cerrarDlg();
      confirmar('Bono caducado', `El bono ${esc(num)} caducó el <b>${fechaCorta(b.cad)}</b> y le quedan ${b.quedan} sesiones. ¿Usarlo igualmente?`, () => App.elegirBono(num, true), 'Usar igualmente');
      return;
    }
    if ($('dlg').open) cerrarDlg();
    if (S.vista !== 'cobrar') App.ir('cobrar');
    S.ticket.lineas.push({ servicio: 'Quiropodia (bono)', cantidad: 1, precio: 0, bono: { num, accion: 'Uso' } });
    pintarTicket();
    toast('Bono ' + num + ' · nº ' + b.hist + (b.ini ? ' · ' + b.ini : '') + ': tras esta, quedarán ' + (b.quedan - 1) + ' de ' + b.ses);
  },
  bonoHist(v) {
    const h = (v || '').trim(), prev = h ? bonosActuales().filter((b) => b.hist === h) : [];
    const ini = (prev.find((b) => b.ini) || {}).ini || '';
    if (ini && !$('bv-ini').value) $('bv-ini').value = ini;
    $('bv-prev').textContent = prev.length ? 'Este paciente ya ha tenido ' + (prev.length === 1 ? 'el bono ' : 'los bonos ') + prev.map((b) => b.num + ' (' + (b.estado === 'Activo' ? 'quedan ' + b.quedan : b.estado.toLowerCase()) + ')').join(', ') : '';
  },
  venderBono(i) {
    const t = S.tarifas[i], ses = sesionesTarifa(t.nombre);
    if (S.ticket.lineas.some((l) => l.bono && l.bono.accion === 'Venta')) { toast('Este cobro ya incluye la venta de un bono'); return; }
    const num = siguienteNumBono();
    $('dlg-t').textContent = t.nombre + ' · ' + num;
    $('dlg-c').innerHTML = `<label>Nº de historia (QClinicas)</label><input type="text" id="bv-hist" inputmode="numeric" autocomplete="off" maxlength="12" oninput="App.bonoHist(this.value)">
      <div id="bv-prev" class="peq" style="margin-top:4px"></div>
      <label>Iniciales <span style="opacity:.75">(opcional, para reconocerlo)</span></label><input type="text" id="bv-ini" autocomplete="off" autocapitalize="characters" maxlength="6">
      <label class="chk"><input type="checkbox" id="bv-usar" checked> Usar hoy la primera sesión</label>
      <div class="peq">${ses} sesiones · ${t.precio != null ? eur(t.precio) : 'importe libre'} · válido ${BONO_MESES} meses (hasta el ${fechaCorta(sumaMeses(S.ticket.fecha || hoyStr(), BONO_MESES))}).</div>
      <div id="bv-err" class="aviso" style="display:none"></div>`;
    $('dlg-si').textContent = 'Añadir bono';
    $('dlg-no').onclick = () => $('dlg').close();
    $('dlg-si').onclick = () => {
      const hist = $('bv-hist').value.trim().replace(/[^A-Za-z0-9-]/g, ''), ini = $('bv-ini').value.trim().toUpperCase().replace(/[^A-ZÁÉÍÓÚÑÜ]/g, '');
      if (!hist) { $('bv-err').style.display = ''; $('bv-err').textContent = 'Escribe el nº de historia del paciente.'; return; }
      $('dlg').close();
      S.ticket.lineas.push({ servicio: t.nombre, cantidad: 1, precio: t.precio, bono: { num, accion: 'Venta', hist, ini, ses } });
      if ($('bv-usar').checked) S.ticket.lineas.push({ servicio: 'Quiropodia (bono)', cantidad: 1, precio: 0, bono: { num, accion: 'Uso' } });
      pintarTicket();
      if (t.precio == null) App.editarPrecio(S.ticket.lineas.findIndex((l) => l.bono && l.bono.accion === 'Venta'));
    };
    $('dlg').showModal();
    setTimeout(() => $('bv-hist').focus(), 50);
  },
};

/* ---------- acciones ---------- */
const App = {
  ir(v) {
    S.vista = v; if (v !== 'ajustes') S.msgAjustes = '';
    document.querySelectorAll('.view').forEach((x) => x.classList.toggle('on', x.id === 'v-' + v));
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    if (v === 'hoy' || v === 'material' || v === 'bonos') sincronizar(false);
    if (v !== 'material') S.recibir = null;
    pintar();
  },
  anadir(i) {
    const t = S.tarifas[i], L = S.ticket.lineas;
    if (sesionesTarifa(t.nombre)) return App.venderBono(i);
    const ex = L.findIndex((l) => l.servicio === t.nombre);
    if (ex >= 0 && t.precio != null) { L[ex].cantidad++; pintarTicket(); return; }
    L.push({ servicio: t.nombre, cantidad: 1, precio: t.precio });
    pintarTicket();
    if (t.precio == null) App.editarPrecio(L.length - 1);
  },
  cant(i, d) { const l = S.ticket.lineas[i]; if (l.bono) return; l.cantidad = Math.max(1, l.cantidad + d); pintarTicket(); },
  quitar(i) {
    const L = S.ticket.lineas, l = L[i];
    L.splice(i, 1);
    if (l.bono && l.bono.accion === 'Venta') S.ticket.lineas = L.filter((x) => !(x.bono && x.bono.num === l.bono.num));
    pintarTicket();
  },
  editarPrecio(i) {
    const l = S.ticket.lineas[i]; if (l.bono && l.bono.accion === 'Uso') return;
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
    const lineas = T.lineas.map((l) => (l.bono ? { servicio: l.servicio, cantidad: 1, precio: l.precio, bono: { ...l.bono } } : { servicio: l.servicio, cantidad: l.cantidad, precio: l.precio }));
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
    const bl = lineas.find((l) => l.bono), bAhora = bl ? bonosActuales().find((b) => b.num === bl.bono.num) : null;
    const txtBono = bAhora ? ' · bono ' + bAhora.num + ': quedan ' + bAhora.quedan + ' de ' + bAhora.ses : '';
    toast((eraEdicion ? 'Cobro corregido' : 'Cobro guardado · ' + eur(total)) + txtBono, () => {
      if (previo) { S.ops[op.id] = Object.assign(previo, { v: op.v + 1, sv: op.sv }); }
      else { op.eliminada = true; op.v++; }
      guardarEstado(); pintar(); sincronizar(false); toast('Deshecho');
    });
    setTimeout(() => sincronizar(false), 300);
    if (eraEdicion) App.ir('hoy');
  },
  editar(id) {
    const o = S.ops[id];
    S.ticket = { lineas: o.lineas.map((l) => ({ ...l, bono: l.bono ? { ...l.bono } : undefined })), pago: o.pago, factura: !!o.factura, pagador: o.pagador || '', nuevo: !!o.nuevo, canal: o.canal || '', editId: id, fecha: o.fecha };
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
    const filas = [['ID operación', 'Fecha', 'Hora', 'Servicio', 'Cantidad', 'Precio unidad', 'Importe', 'Forma de pago', 'Factura', 'Pagador', 'Fecha de cobro', 'Paciente nuevo', 'Cómo nos conoció', 'Nº bono', 'Bono', 'Eliminado', 'Enviado']];
    Object.values(S.ops).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora)).forEach((o) =>
      o.lineas.forEach((l) => filas.push([o.id, o.fecha, o.hora, l.servicio, l.cantidad, String(l.precio).replace('.', ','), String(l.precio * l.cantidad).replace('.', ','), o.pago, o.factura ? 'Sí' : 'No', o.pagador || '', o.fechaCobro || '', o.nuevo ? 'Sí' : 'No', o.nuevo ? (o.canal || 'Sin indicar') : '', l.bono ? l.bono.num : '', l.bono ? l.bono.accion : '', o.eliminada ? 'Sí' : 'No', o.v === o.sv ? 'Sí' : 'No'])));
    const csv = '\ufeff' + filas.map((f) => f.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(';')).join('\n');
    const nombre = 'caja-clinica-' + hoyStr() + '.csv';
    const file = new File([csv], nombre, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: nombre }).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = nombre; a.click(); }
  },
};
Object.assign(App, AppMat, AppBonos);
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
