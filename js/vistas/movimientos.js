// Pagos a proveedores (órdenes de pago) y cobros a clientes (recibos): ctx.tipo = pago | cobro.
// Un movimiento cancela total o parcialmente una o varias facturas; los pagos calculan retenciones.
import { TIPOS_MOVIMIENTO, MONEDAS, MEDIOS_PAGO } from "../config.js";
import { encabezado, boton, renderTabla, insignia, abrirModal, toast, pedirMotivo, opciones, icon, el, cargando } from "../ui.js";
import { esc, fmtNum, fmtFecha, fmtFechaHora, parseNum, hoyISO, formatearRuc } from "../utils.js";
import { estadoInfo, documentosConSaldo, decimalesMoneda } from "../erp/documentos.js";
import { comprometidos, calcularRetencion, calcularTotalesMov, guardarMovimiento, enviarMovimiento, confirmarMovimiento, anularMovimiento } from "../erp/tesoreria.js";
import { puedeAprobar, firmar, resumenAprobacion } from "../erp/aprobaciones.js";
import { imprimirDocumento } from "../imprimir.js";

const simbolo = (m) => MONEDAS.find((x) => x.codigo === (m || "PYG"))?.simbolo || m;
const dinero = (n, m = "PYG") => `${simbolo(m)} ${fmtNum(n, decimalesMoneda(m))}`;
const ESTADOS_MOV = { borrador: "Borrador", pendiente: "Pendiente de aprobación", rechazado: "Rechazado", aprobado: "Aprobado (a pagar)", emitido: "Confirmado", anulado: "Anulado" };
const infoMov = (e) => (e === "emitido" ? { nombre: "Confirmado", tono: "ok" } : e === "aprobado" ? { nombre: "Aprobado", tono: "info" } : estadoInfo(e));

export default {
  async render(contenedor, ctx) {
    const tipo = ctx.tipo;
    const def = TIPOS_MOVIMIENTO[tipo];
    const esPago = tipo === "pago";
    const puede = (a) => ctx.puede(`tesoreria.${a}`);
    let filtroEstado = "";
    let soloPeriodo = true;

    const [terceros, cuentasFin] = await Promise.all([
      ctx.db.listar(ctx.rutaEmpresa("terceros")),
      ctx.db.listar(ctx.rutaEmpresa("cuentasFinancieras")),
    ]);
    const tercerosLado = terceros.filter((t) => t.activo !== false && (esPago ? t.esProveedor : t.esCliente));
    const etiquetaTercero = (t) => `${t.razonSocial}${t.ruc ? ` · ${formatearRuc(t.ruc, t.dv)}` : ""}`;

    contenedor.innerHTML = `
      ${encabezado(def.plural, esPago ? "Órdenes de pago con retenciones · pagos parciales o totales" : "Recibos de cobro · cobros parciales o totales", puede("crear") ? boton(esPago ? "Nueva orden de pago" : "Nuevo cobro", { icono: "plus", clase: "btn-primario", accion: "nuevo" }) : "")}
      <div class="filtros card">
        <label>Estado <select data-estado>${opciones([{ value: "", label: "Todos" }, ...Object.entries(ESTADOS_MOV).map(([value, label]) => ({ value, label }))], "")}</select></label>
        <label>Rango <select data-rango>${opciones([{ value: "periodo", label: `Periodo ${ctx.periodo}` }, { value: "todo", label: "Todos los periodos" }], "periodo")}</select></label>
        <span class="ayuda flex-1">${esPago ? "Orden de pago → aprobación (si hay regla) → confirmación individual o por lote bancario (Pagos masivos) → baja el saldo, emite la retención y el asiento." : "Recibo → confirmación → baja el saldo del cliente y registra las retenciones recibidas."}</span>
      </div>
      <div class="card" data-tabla>${cargando()}</div>`;

    let tabla;
    const cargar = async () => {
      let filas = await ctx.db.listar(ctx.rutaEmpresa(def.coleccion));
      if (filtroEstado) filas = filas.filter((f) => f.estado === filtroEstado);
      if (soloPeriodo) filas = filas.filter((f) => f.periodo === ctx.periodo);
      filas.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numero).localeCompare(String(a.numero)));
      const cols = [
        { titulo: "Número", campo: "numero", clase: "mono" },
        { titulo: "Fecha", campo: "fecha", formato: (v) => fmtFecha(v) },
        { titulo: esPago ? "Proveedor" : "Cliente", campo: "terceroNombre" },
        { titulo: "Medio", campo: "medio", formato: (v) => esc(MEDIOS_PAGO.find((m) => m.value === v)?.label || v || "") },
        { titulo: "Facturas", valor: (f) => (f.aplicaciones || []).map((a) => a.numero).join(", ") },
        { titulo: "Retenciones", valor: (f) => f.totales?.retenciones || 0, alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), total: true },
        { titulo: "Neto", valor: (f) => f.totales?.neto || 0, alinear: "der", formato: (v, f) => (f ? dinero(v, f.moneda) : fmtNum(v)), total: true },
        { titulo: "Estado", campo: "estado", formato: (v, f) => `${insignia(infoMov(v).nombre, infoMov(v).tono)}${f?.loteId ? ` ${insignia("En lote", "acento")}` : ""}` },
      ];
      if (!tabla) tabla = renderTabla(contenedor.querySelector("[data-tabla]"), { columnas: cols, filas, totales: true, alClick: (f) => ficha(f), vacio: "No hay movimientos con estos filtros." });
      else tabla.setFilas(filas);
    };
    contenedor.querySelector("[data-estado]").addEventListener("change", (e) => { filtroEstado = e.target.value; cargar(); });
    contenedor.querySelector("[data-rango]").addEventListener("change", (e) => { soloPeriodo = e.target.value === "periodo"; cargar(); });
    contenedor.querySelector('[data-accion="nuevo"]')?.addEventListener("click", () => editor(null, { fecha: hoyISO(), moneda: "PYG", cotizacion: 1, medio: "transferencia", aplicaciones: [] }));

    // ---------- Ficha ----------
    async function ficha(m0) {
      const mov = (await ctx.db.obtener(ctx.rutaEmpresa(def.coleccion), m0.id)) || m0;
      const cf = cuentasFin.find((c) => c.id === mov.cuentaFinancieraId);
      const aprob = resumenAprobacion(mov);
      const cuerpo = el(`<div>
        <div class="ficha-doc">
          <div><span>Número</span><strong class="mono">${esc(mov.numero)}</strong></div>
          <div><span>Fecha</span>${fmtFecha(mov.fecha)}</div>
          <div><span>${esPago ? "Proveedor" : "Cliente"}</span>${esc(mov.terceroNombre)}<br><small class="ayuda">${esc(mov.terceroRuc || "")}</small></div>
          <div><span>Estado</span>${insignia(infoMov(mov.estado).nombre, infoMov(mov.estado).tono)}</div>
          <div><span>${esPago ? "Sale de" : "Ingresa a"}</span>${esc(cf?.nombre || "—")}</div>
          <div><span>Medio</span>${esc(MEDIOS_PAGO.find((m) => m.value === mov.medio)?.label || mov.medio || "")}${mov.referencia ? ` · ${esc(mov.referencia)}` : ""}</div>
          ${mov.cuentaDestino?.numero ? `<div><span>Cuenta destino</span>${esc(mov.cuentaDestino.banco || "")} · ${esc(mov.cuentaDestino.numero)}</div>` : ""}
          ${mov.loteId ? `<div><span>Lote bancario</span>${esc(mov.loteNumero || "asignado")}</div>` : ""}
          ${mov.concepto ? `<div style="grid-column:1/-1"><span>Concepto</span>${esc(mov.concepto)}</div>` : ""}
        </div>
        ${tablaAplicaciones(mov, esPago)}
        ${resumenMov(mov.totales, mov.moneda, esPago)}
        ${aprob.length ? `<h3 class="card-titulo" style="margin-top:14px">Aprobaciones</h3><ul class="linea-tiempo">${aprob.map((n) => `<li class="${n.estado}"><div>${icon(n.estado === "ok" ? "check2" : n.estado === "actual" ? "alert" : "info")}</div><div><strong>${esc(n.nombre)}</strong> <small>${esc(n.quien)} · ${n.firmas.length}/${n.requeridas}</small>${n.firmas.map((f) => `<small>✔ ${esc(f.nombre || f.email)} · ${fmtFechaHora(f.fecha)}</small>`).join("")}</div></li>`).join("")}</ul>` : ""}
        ${mov.motivoAnulacion ? `<div class="alerta alerta-error" style="margin-top:10px">${icon("ban")}<span>Anulado: ${esc(mov.motivoAnulacion)}</span></div>` : ""}
        <p class="ayuda" style="margin-top:10px">Cargado por ${esc(mov.createdBy || "—")} el ${fmtFechaHora(mov.createdAt)}${mov.confirmadoPor ? ` · confirmado por ${esc(mov.confirmadoPor)}` : ""}</p>
      </div>`);
      const acciones = [{ texto: "Cerrar" }];
      const hacer = (fn, msg) => async ({ cerrar }) => { await fn(); toast(msg); cerrar(); await cargar(); return false; };
      acciones.push({ texto: "Imprimir", icono: "printer", cierra: false, onClick: () => imprimirMov(ctx, tipo, mov, cf) });
      if (["borrador", "rechazado"].includes(mov.estado) && puede("editar")) acciones.push({ texto: "Editar", icono: "edit", onClick: () => editor(mov.id, mov) });
      if (["borrador", "rechazado"].includes(mov.estado) && (puede("crear") || puede("editar")))
        acciones.push({ texto: "Enviar", icono: "send", clase: "btn-primario", onClick: hacer(async () => { const r = await enviarMovimiento(ctx, tipo, mov); toast(r === "pendiente" ? "Enviado a aprobación." : "Aprobado: listo para pagar."); }, "Listo.") });
      if (puedeAprobar(ctx, mov, "tesoreria")) {
        acciones.push({ texto: "Rechazar", icono: "ban", clase: "btn-peligro", onClick: async ({ cerrar }) => { const m = await pedirMotivo("¿Rechazar este pago?", { titulo: "Rechazar", textoOk: "Rechazar", obligatorio: true }); if (m === null) return false; const { aprobacion } = firmar(ctx, mov, "rechazado", m); await ctx.db.guardar(ctx.rutaEmpresa(def.coleccion), { estado: "rechazado", aprobacion }, mov.id); toast("Rechazado."); cerrar(); await cargar(); return false; } });
        acciones.push({ texto: "Aprobar", icono: "check", clase: "btn-primario", onClick: hacer(() => aprobarMov(ctx, tipo, mov), "Firma registrada.") });
      }
      if (mov.estado === "aprobado" && (puede("crear") || puede("editar")))
        acciones.push({ texto: esPago ? "Confirmar pago" : "Confirmar cobro", icono: "check2", clase: "btn-primario", onClick: hacer(() => confirmarMovimiento(ctx, tipo, mov), esPago ? "Pago confirmado." : "Cobro confirmado.") });
      if (!["anulado", "borrador"].includes(mov.estado) && puede("anular"))
        acciones.push({ texto: "Anular", icono: "ban", clase: "btn-peligro", onClick: hacer(async () => { const m = await pedirMotivo("¿Anular? Si estaba confirmado se devuelve el saldo a las facturas y se anulan la retención y el asiento.", { titulo: "Anular", textoOk: "Anular", obligatorio: true }); if (m === null) throw new Error("Cancelado."); await anularMovimiento(ctx, tipo, mov, m); }, "Movimiento anulado.") });
      if (mov.estado === "borrador" && puede("eliminar"))
        acciones.push({ texto: "Eliminar", icono: "trash", clase: "btn-peligro", onClick: hacer(async () => { const m = await pedirMotivo("¿Enviar el borrador a la papelera?"); if (m === null) throw new Error("Cancelado."); await ctx.db.eliminar(ctx.rutaEmpresa(def.coleccion), mov.id, mov.numero, m); }, "Borrador eliminado.") });
      abrirModal({ titulo: `${def.nombre} ${mov.numero}`, ancho: "xl", contenido: cuerpo, acciones });
    }

    // ---------- Editor ----------
    function editor(id, datos) {
      const mov = structuredClone(datos);
      mov.aplicaciones = mov.aplicaciones || [];
      let tercero = terceros.find((t) => t.id === mov.terceroId) || null;
      let disponibles = [];
      const cuerpo = el(`<form class="form-grid" novalidate style="display:block">
        <datalist id="dl-ter-mov">${tercerosLado.map((t) => `<option value="${esc(etiquetaTercero(t))}"></option>`).join("")}</datalist>
        <div class="doc-cabecera">
          <div class="campo span-2"><label>${esPago ? "Proveedor" : "Cliente"} <span class="req">*</span></label><input name="tercero" list="dl-ter-mov" autocomplete="off" value="${esc(tercero ? etiquetaTercero(tercero) : "")}" placeholder="Escribí nombre o RUC…"></div>
          <div class="campo"><label>Fecha <span class="req">*</span></label><input type="date" name="fecha" value="${esc(mov.fecha || hoyISO())}"></div>
          <div class="campo"><label>Moneda</label><select name="moneda">${opciones(MONEDAS.map((m) => ({ value: m.codigo, label: m.codigo })), mov.moneda || "PYG")}</select></div>
          <div class="campo"><label>${esPago ? "Pagar desde" : "Ingresar en"} <span class="req">*</span></label><select name="cuentaFinancieraId"></select></div>
          <div class="campo"><label>Medio</label><select name="medio">${opciones(MEDIOS_PAGO, mov.medio || "transferencia")}</select></div>
          <div class="campo"><label>Referencia</label><input name="referencia" value="${esc(mov.referencia || "")}" placeholder="N° de cheque o transferencia"></div>
          <div class="campo"><label>Cotización</label><input name="cotizacion" inputmode="decimal" value="${esc(fmtNum(mov.cotizacion || 1, 2))}"></div>
          ${esPago ? `<div class="campo span-2" data-destino><label>Cuenta del proveedor (transferencia)</label><select name="cuentaDestino"></select></div>` : ""}
          <div class="campo span-2"><label>Concepto</label><input name="concepto" value="${esc(mov.concepto || "")}"></div>
        </div>
        <h3 class="card-titulo" style="margin-top:14px">Facturas con saldo</h3>
        <div data-facturas><p class="ayuda">Elegí el ${esPago ? "proveedor" : "cliente"} para ver sus facturas pendientes.</p></div>
        <div class="doc-cabecera" style="margin-top:10px"><div class="campo"><label>${esPago ? "Anticipo (sin factura)" : "Cobro a cuenta (sin factura)"}</label><input name="anticipo" inputmode="decimal" value="${esc(fmtNum(mov.anticipo || 0))}"></div></div>
        <div class="doc-pie"><div data-resumen class="flex-1"></div></div>
      </form>`);
      const q = (n) => cuerpo.querySelector(`[name="${n}"]`);

      const pintarCuentas = () => {
        const moneda = q("moneda").value;
        const lista = cuentasFin.filter((c) => c.activo !== false && (c.moneda || "PYG") === moneda);
        q("cuentaFinancieraId").innerHTML = opciones(lista.map((c) => ({ value: c.id, label: `${c.nombre}${c.numero ? ` · ${c.numero}` : ""}` })), mov.cuentaFinancieraId || lista[0]?.id || "", { vacio: lista.length ? null : "Sin cuentas en esta moneda (Maestros → Bancos y cajas)" });
        if (esPago) {
          const cuentasTer = (tercero?.cuentasBancarias || []).filter((c) => !c.moneda || c.moneda === moneda);
          const actual = mov.cuentaDestino?.numero || cuentasTer.find((c) => c.principal)?.numero || cuentasTer[0]?.numero || "";
          q("cuentaDestino").innerHTML = opciones(cuentasTer.map((c) => ({ value: c.numero, label: `${c.banco || ""} · ${c.numero} · ${c.titular || tercero?.razonSocial || ""}` })), actual, { vacio: cuentasTer.length ? "—" : "El proveedor no tiene cuentas cargadas" });
          cuerpo.querySelector("[data-destino]").style.display = q("medio").value === "transferencia" ? "" : "none";
        }
      };

      const cargarFacturas = async () => {
        const zona = cuerpo.querySelector("[data-facturas]");
        if (!tercero) { zona.innerHTML = `<p class="ayuda">Elegí el ${esPago ? "proveedor" : "cliente"} para ver sus facturas pendientes.</p>`; return pintarResumen(); }
        zona.innerHTML = cargando();
        const [docs, comp] = await Promise.all([documentosConSaldo(ctx, def.lado, tercero.id), comprometidos(ctx, tipo, id)]);
        const moneda = q("moneda").value;
        disponibles = docs.filter((d) => (d.moneda || "PYG") === moneda && (d.tipo || "").startsWith("factura")).map((d) => {
          const libre = Math.max(0, Number(d.saldo) - (comp[d.id] || 0));
          return { ...d, libre };
        }).filter((d) => d.libre > 0 || mov.aplicaciones.some((a) => a.docId === d.id));
        // Las aplicaciones ya cargadas (al editar) suman su propio importe a lo libre.
        if (!disponibles.length) { zona.innerHTML = `<p class="ayuda">No hay facturas en ${esc(moneda)} con saldo libre.</p>`; return pintarResumen(); }
        const dec = decimalesMoneda(moneda);
        zona.innerHTML = `<div class="tabla-scroll"><table class="tabla tabla-lineas doc-lineas"><thead><tr><th></th><th>Factura</th><th>Fecha</th><th>Vence</th><th class="der">Total</th><th class="der">Saldo libre</th><th class="der">A aplicar</th>${esPago ? '<th class="der">Ret. IVA</th><th class="der">Ret. renta</th>' : '<th class="der">Ret. IVA recibida</th><th>N° comprobante ret.</th>'}</tr></thead><tbody>
          ${disponibles.map((d, i) => { const a = mov.aplicaciones.find((x) => x.docId === d.id); return `<tr data-i="${i}">
            <td><input type="checkbox" class="seleccion-fila" data-sel ${a ? "checked" : ""}></td>
            <td class="mono">${esc(d.numero)}</td><td>${fmtFecha(d.fecha)}</td><td>${fmtFecha(d.vencimiento)}</td>
            <td class="der num">${fmtNum(d.total, dec)}</td><td class="der num">${fmtNum(d.libre, dec)}</td>
            <td class="num col-num"><input data-c="importe" inputmode="decimal" value="${a ? fmtNum(a.importe, dec) : ""}" ${a ? "" : "disabled"}></td>
            ${esPago ? `<td class="num col-num"><input data-c="retIva" inputmode="decimal" value="${a ? fmtNum(a.retIva || 0, dec) : ""}" ${a ? "" : "disabled"}></td><td class="num col-num"><input data-c="retRenta" inputmode="decimal" value="${a ? fmtNum(a.retRenta || 0, dec) : ""}" ${a ? "" : "disabled"}></td>`
              : `<td class="num col-num"><input data-c="retIva" inputmode="decimal" value="${a ? fmtNum(a.retIva || 0, dec) : ""}" ${a ? "" : "disabled"}></td><td class="col-num"><input data-c="comprobanteRetencion" value="${esc(a?.comprobanteRetencion || "")}" ${a ? "" : "disabled"}></td>`}
          </tr>`; }).join("")}
        </tbody></table></div>
        <div class="fila-botones" style="margin-top:6px"><button type="button" class="btn btn-fantasma btn-chico" data-todo>${icon("check2")}<span>Aplicar a todas por el saldo</span></button></div>`;
        const fila = (i) => zona.querySelector(`tr[data-i="${i}"]`);
        const aplicar = (i, importe) => {
          const d = disponibles[i];
          const tr = fila(i);
          tr.querySelectorAll("[data-c]").forEach((x) => (x.disabled = false));
          tr.querySelector("[data-sel]").checked = true;
          const imp = importe ?? d.libre;
          tr.querySelector('[data-c="importe"]').value = fmtNum(imp, dec);
          if (esPago) {
            const r = calcularRetencion(ctx, d, imp, tercero);
            tr.querySelector('[data-c="retIva"]').value = fmtNum(r.retIva, dec);
            tr.querySelector('[data-c="retRenta"]').value = fmtNum(r.retRenta, dec);
          }
        };
        zona.querySelectorAll("tr[data-i]").forEach((tr) => {
          const i = Number(tr.dataset.i);
          tr.querySelector("[data-sel]").addEventListener("change", (e) => {
            if (e.target.checked) aplicar(i);
            else tr.querySelectorAll("[data-c]").forEach((x) => { x.value = ""; x.disabled = true; });
            pintarResumen();
          });
          tr.querySelector('[data-c="importe"]').addEventListener("change", (e) => { aplicar(i, Math.min(parseNum(e.target.value), disponibles[i].libre)); pintarResumen(); });
          tr.querySelectorAll('[data-c="retIva"],[data-c="retRenta"],[data-c="comprobanteRetencion"]').forEach((x) => x.addEventListener("input", pintarResumen));
        });
        zona.querySelector("[data-todo]").addEventListener("click", () => { disponibles.forEach((_, i) => aplicar(i)); pintarResumen(); });
        pintarResumen();
      };

      const leerAplicaciones = () => {
        const salida = [];
        cuerpo.querySelectorAll("[data-facturas] tr[data-i]").forEach((tr) => {
          if (!tr.querySelector("[data-sel]").checked) return;
          const d = disponibles[Number(tr.dataset.i)];
          salida.push({
            docId: d.id, numero: d.numero, timbrado: d.timbrado || "", fecha: d.fecha, vencimiento: d.vencimiento, total: d.total, saldo: d.libre,
            importe: parseNum(tr.querySelector('[data-c="importe"]').value),
            retIva: parseNum(tr.querySelector('[data-c="retIva"]')?.value || 0),
            retRenta: parseNum(tr.querySelector('[data-c="retRenta"]')?.value || 0),
            ...(esPago ? {} : { comprobanteRetencion: tr.querySelector('[data-c="comprobanteRetencion"]')?.value.trim() || "" }),
          });
        });
        return salida;
      };
      const leer = () => {
        const destinoNum = esPago ? q("cuentaDestino").value : "";
        const cd = (tercero?.cuentasBancarias || []).find((c) => c.numero === destinoNum);
        return {
          ...mov,
          terceroId: tercero?.id || "",
          terceroNombre: tercero?.razonSocial || "",
          terceroRuc: tercero?.ruc ? formatearRuc(tercero.ruc, tercero.dv) : "",
          fecha: q("fecha").value,
          moneda: q("moneda").value,
          cotizacion: q("moneda").value === "PYG" ? 1 : parseNum(q("cotizacion").value),
          cuentaFinancieraId: q("cuentaFinancieraId").value,
          medio: q("medio").value,
          referencia: q("referencia").value.trim(),
          concepto: q("concepto").value.trim(),
          anticipo: parseNum(q("anticipo").value),
          cuentaDestino: esPago && q("medio").value === "transferencia" && cd ? { ...cd, documento: cd.documento || (tercero?.ruc ? formatearRuc(tercero.ruc, tercero.dv) : ""), titular: cd.titular || tercero?.razonSocial || "", email: cd.email || tercero?.email || "" } : null,
          aplicaciones: leerAplicaciones(),
        };
      };
      const pintarResumen = () => { const m = leer(); cuerpo.querySelector("[data-resumen]").innerHTML = resumenMov(calcularTotalesMov(m), m.moneda, esPago); };

      q("tercero").addEventListener("change", (e) => {
        tercero = tercerosLado.find((t) => etiquetaTercero(t) === e.target.value) || null;
        mov.aplicaciones = [];
        mov.cuentaDestino = null;
        pintarCuentas();
        cargarFacturas();
      });
      q("moneda").addEventListener("change", () => { mov.cuentaFinancieraId = ""; pintarCuentas(); cargarFacturas(); });
      q("medio").addEventListener("change", pintarCuentas);
      q("anticipo").addEventListener("input", pintarResumen);
      pintarCuentas();
      cargarFacturas();

      const guardar = async (yEnviar) => {
        const datos = leer();
        const nuevoId = await guardarMovimiento(ctx, tipo, datos, id);
        if (yEnviar) {
          const g = await ctx.db.obtener(ctx.rutaEmpresa(def.coleccion), nuevoId);
          const r = await enviarMovimiento(ctx, tipo, g);
          toast(r === "pendiente" ? "Guardado y enviado a aprobación." : "Guardado y aprobado: ya se puede confirmar o incluir en un lote.");
        } else toast("Borrador guardado.");
        await cargar();
      };
      abrirModal({
        titulo: `${id ? "Editar" : "Nuevo"}: ${def.nombre}`,
        ancho: "xl",
        contenido: cuerpo,
        acciones: [{ texto: "Cancelar" }, { texto: "Guardar borrador", icono: "check", onClick: () => guardar(false) }, { texto: "Guardar y enviar", icono: "send", clase: "btn-primario", onClick: () => guardar(true) }],
      });
    }

    await cargar();
  },
};

export async function aprobarMov(ctx, tipo, mov, comentario = "") {
  const def = TIPOS_MOVIMIENTO[tipo];
  const { aprobacion, completo } = firmar(ctx, mov, "aprobado", comentario);
  await ctx.db.guardar(ctx.rutaEmpresa(def.coleccion), { aprobacion, ...(completo ? { estado: "aprobado" } : {}) }, mov.id);
  toast(completo ? "Pago aprobado: listo para pagar." : "Firma registrada: pasa al siguiente nivel.");
}

function tablaAplicaciones(mov, esPago) {
  const dec = decimalesMoneda(mov.moneda);
  if (!(mov.aplicaciones || []).length) return `<p class="ayuda">Sin facturas aplicadas.</p>`;
  return `<div class="tabla-scroll"><table class="tabla tabla-compacta"><thead><tr><th>Factura</th><th>Timbrado</th><th>Fecha</th><th class="der">Total factura</th><th class="der">Aplicado</th><th class="der">Ret. IVA</th><th class="der">Ret. renta</th>${esPago ? "" : "<th>Comp. retención</th>"}</tr></thead><tbody>
    ${mov.aplicaciones.map((a) => `<tr><td class="mono">${esc(a.numero)}</td><td>${esc(a.timbrado || "")}</td><td>${fmtFecha(a.fecha)}</td><td class="der num">${fmtNum(a.total, dec)}</td><td class="der num">${fmtNum(a.importe, dec)}</td><td class="der num">${fmtNum(a.retIva || 0, dec)}</td><td class="der num">${fmtNum(a.retRenta || 0, dec)}</td>${esPago ? "" : `<td>${esc(a.comprobanteRetencion || "")}</td>`}</tr>`).join("")}
  </tbody></table></div>`;
}

function resumenMov(t = {}, moneda = "PYG", esPago = true) {
  const dec = decimalesMoneda(moneda);
  const f = (n) => fmtNum(n || 0, dec);
  return `<div class="resumen-montos">
    <div><span>Aplicado a facturas</span><strong>${f(t.aplicado)}</strong></div>
    <div><span>Retención IVA</span><strong>${f(t.retIva)}</strong></div>
    <div><span>Retención renta</span><strong>${f(t.retRenta)}</strong></div>
    <div><span>${esPago ? "Anticipo" : "A cuenta"}</span><strong>${f(t.anticipo)}</strong></div>
    <div class="resumen-total"><span>${esPago ? "Neto a pagar" : "Neto cobrado"} ${esc(simbolo(moneda))}</span><strong>${f(t.neto)}</strong></div>
  </div>`;
}

export async function imprimirMov(ctx, tipo, mov, cf) {
  const esPago = tipo === "pago";
  const def = TIPOS_MOVIMIENTO[tipo];
  const dec = decimalesMoneda(mov.moneda);
  const cuerpo = `
    <div class="ficha">
      <div><span>${esPago ? "Beneficiario" : "Recibimos de"}</span>${esc(mov.terceroNombre)}</div>
      <div><span>RUC</span>${esc(mov.terceroRuc || "")}</div>
      <div><span>Fecha</span>${fmtFecha(mov.fecha)}</div>
      <div><span>${esPago ? "Cuenta de débito" : "Depositado en"}</span>${esc(cf?.nombre || "")}</div>
      <div><span>Medio</span>${esc(MEDIOS_PAGO.find((m) => m.value === mov.medio)?.label || mov.medio || "")} ${esc(mov.referencia || "")}</div>
      ${mov.cuentaDestino?.numero ? `<div><span>Cuenta destino</span>${esc(mov.cuentaDestino.banco || "")} ${esc(mov.cuentaDestino.numero)}</div>` : ""}
      ${mov.concepto ? `<div class="ancho"><span>Concepto</span>${esc(mov.concepto)}</div>` : ""}
    </div>
    ${tablaAplicaciones(mov, esPago)}
    <table class="tabla" style="width:50%;margin-left:auto"><tbody>
      <tr><td>Aplicado</td><td class="der num">${fmtNum(mov.totales?.aplicado, dec)}</td></tr>
      ${mov.totales?.retenciones ? `<tr><td>(−) Retenciones</td><td class="der num">${fmtNum(mov.totales.retenciones, dec)}</td></tr>` : ""}
      ${mov.totales?.anticipo ? `<tr><td>${esPago ? "Anticipo" : "A cuenta"}</td><td class="der num">${fmtNum(mov.totales.anticipo, dec)}</td></tr>` : ""}
      <tr class="fila-total"><td>${esPago ? "Neto pagado" : "Neto cobrado"} ${esc(simbolo(mov.moneda))}</td><td class="der num">${fmtNum(mov.totales?.neto, dec)}</td></tr>
    </tbody></table>
    <p class="ayuda">Estado: ${esc(infoMov(mov.estado).nombre)} · cargado por ${esc(mov.createdBy || "")}${mov.confirmadoPor ? ` · confirmado por ${esc(mov.confirmadoPor)}` : ""}</p>`;
  return imprimirDocumento(ctx, { titulo: `${esPago ? "Orden de pago" : "Recibo"} ${mov.numero}`, subtitulo: fmtFecha(mov.fecha), cuerpo, tipo: "recibo" });
}

// Para el lote de pagos masivos (varias órdenes en un solo documento).
export function htmlOrdenPago(mov) {
  const dec = decimalesMoneda(mov.moneda);
  return `<h2>Orden de pago ${esc(mov.numero)} · ${fmtFecha(mov.fecha)}</h2>
    <p><strong>${esc(mov.terceroNombre)}</strong> · ${esc(mov.terceroRuc || "")}${mov.cuentaDestino?.numero ? ` · ${esc(mov.cuentaDestino.banco || "")} ${esc(mov.cuentaDestino.numero)}` : ""}</p>
    ${tablaAplicaciones(mov, true)}
    <p class="der"><strong>Neto ${esc(simbolo(mov.moneda))} ${fmtNum(mov.totales?.neto, dec)}</strong></p>`;
}
