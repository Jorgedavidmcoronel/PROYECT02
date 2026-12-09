// Pagos masivos: junta órdenes de pago aprobadas por transferencia de una misma cuenta de débito,
// genera el archivo del banco según el formato configurado, imprime las órdenes en lote y, cuando
// el banco acredita, confirma todos los pagos (saldos, retenciones y asientos) de una vez.
import { encabezado, boton, toast, icon, renderTabla, insignia, opciones, cargando, confirmar, estadoVacio, abrirModal, el } from "../ui.js";
import { esc, fmtNum, fmtFecha, hoyISO, descargar, sumBy } from "../utils.js";
import { generarArchivo, validarParaArchivo } from "../erp/bancos.js";
import { tomarNumero } from "../erp/documentos.js";
import { confirmarMovimiento } from "../erp/tesoreria.js";
import { imprimirDocumento } from "../imprimir.js";

const ESTADOS_LOTE = {
  generado: { nombre: "Archivo generado", tono: "info" },
  confirmado: { nombre: "Acreditado", tono: "ok" },
  parcial: { nombre: "Confirmado parcial", tono: "aviso" },
  anulado: { nombre: "Anulado", tono: "error" },
};

const monto = (n, moneda = "PYG") => fmtNum(n || 0, moneda === "PYG" ? 0 : 2);

// HTML de una orden de pago (se usa para imprimir el lote completo).
export function htmlOrdenPago(p, { cuenta } = {}) {
  const cd = p.cuentaDestino || {};
  const t = p.totales || {};
  return `
    <h2>Orden de pago ${esc(p.numero || "")}</h2>
    <div class="ficha">
      <div><span>Fecha</span>${esc(fmtFecha(p.fecha))}</div>
      <div><span>Beneficiario</span>${esc(p.terceroNombre || "")}</div>
      <div><span>RUC / CI</span>${esc(p.terceroRuc || cd.documento || "")}</div>
      <div><span>Medio</span>${esc(p.medio || "")}</div>
      <div><span>Cuenta de débito</span>${esc(cuenta?.nombre || "")}${cuenta?.numero ? ` · ${esc(cuenta.numero)}` : ""}</div>
      <div><span>Moneda</span>${esc(p.moneda || "PYG")}</div>
      <div class="ancho"><span>Cuenta destino</span>${esc([cd.banco, cd.tipo, cd.numero, cd.titular].filter(Boolean).join(" · ") || "—")}</div>
      ${p.concepto || p.observaciones ? `<div class="ancho"><span>Concepto</span>${esc(p.concepto || p.observaciones)}</div>` : ""}
    </div>
    <table class="tabla">
      <thead><tr><th>Comprobante</th><th>Fecha</th><th class="der">Total</th><th class="der">Aplicado</th><th class="der">Ret. IVA</th><th class="der">Ret. renta</th><th class="der">Neto</th></tr></thead>
      <tbody>${(p.aplicaciones || []).map((a) => `<tr><td>${esc(a.numero || "")}</td><td>${esc(fmtFecha(a.fecha))}</td><td class="num">${monto(a.total, p.moneda)}</td><td class="num">${monto(a.importe, p.moneda)}</td><td class="num">${monto(a.retIva, p.moneda)}</td><td class="num">${monto(a.retRenta, p.moneda)}</td><td class="num">${monto((Number(a.importe) || 0) - (Number(a.retIva) || 0) - (Number(a.retRenta) || 0), p.moneda)}</td></tr>`).join("")}
      ${t.anticipo ? `<tr><td colspan="6">Anticipo</td><td class="num">${monto(t.anticipo, p.moneda)}</td></tr>` : ""}</tbody>
      <tfoot><tr><td colspan="3">Totales</td><td class="num">${monto(t.aplicado, p.moneda)}</td><td class="num">${monto(t.retIva, p.moneda)}</td><td class="num">${monto(t.retRenta, p.moneda)}</td><td class="num">${monto(t.neto, p.moneda)}</td></tr></tfoot>
    </table>`;
}

export default {
  async render(contenedor, ctx) {
    const puedeOperar = ctx.puede("tesoreria.crear") || ctx.puede("tesoreria.editar");
    contenedor.innerHTML = `
      ${encabezado("Pagos masivos", "Archivos de transferencias por banco a partir de órdenes de pago aprobadas.", puedeOperar ? boton("Nuevo lote", { icono: "plus", clase: "btn-primario", accion: "nuevo" }) : "")}
      <div class="card" data-tabla>${cargando()}</div>`;
    const rutaLotes = ctx.rutaEmpresa("lotesPago");
    const rutaPagos = ctx.rutaEmpresa("pagos");
    let cuentas = [];
    let formatos = [];
    let tabla;

    const cargarMaestros = async () => {
      [cuentas, formatos] = await Promise.all([ctx.db.listar(ctx.rutaEmpresa("cuentasFinancieras")), ctx.db.listar(ctx.rutaEmpresa("formatosBanco"))]);
    };

    const pagosDeLote = async (lote) => {
      const todos = await ctx.db.listar(rutaPagos, { fresco: true });
      return (lote.pagoIds || []).map((id) => todos.find((p) => p.id === id)).filter(Boolean);
    };

    const cargar = async () => {
      await cargarMaestros();
      const lotes = (await ctx.db.listar(rutaLotes, { fresco: true })).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numero).localeCompare(String(a.numero)));
      const filas = lotes.map((l) => ({ ...l, cuentaNombre: cuentas.find((c) => c.id === l.cuentaFinancieraId)?.nombre || "" }));
      const opts = {
        columnas: [
          { titulo: "Lote", campo: "numero" },
          { titulo: "Generado", campo: "fecha", formato: (v) => esc(fmtFecha(v)) },
          { titulo: "Fecha de pago", campo: "fechaPago", formato: (v) => esc(fmtFecha(v)) },
          { titulo: "Cuenta de débito", campo: "cuentaNombre" },
          { titulo: "Formato", campo: "formatoNombre" },
          { titulo: "Pagos", campo: "cantidad", alinear: "der" },
          { titulo: "Total", campo: "total", alinear: "der", formato: (v) => fmtNum(v || 0), total: true },
          { titulo: "Estado", campo: "estado", formato: (v) => insignia(ESTADOS_LOTE[v]?.nombre || v, ESTADOS_LOTE[v]?.tono || "neutro") },
        ],
        filas,
        totales: true,
        acciones: [
          { icono: "download", titulo: "Descargar archivo", visible: (l) => l.estado !== "anulado", onClick: (l) => redescargar(l) },
          { icono: "printer", titulo: "Imprimir órdenes de pago", onClick: (l) => imprimirLote(l) },
          { icono: "check", titulo: "Confirmar acreditación", visible: (l) => puedeOperar && ["generado", "parcial"].includes(l.estado), onClick: (l) => confirmarLote(l) },
          { icono: "ban", titulo: "Anular lote", peligro: true, visible: (l) => puedeOperar && l.estado === "generado", onClick: (l) => anularLote(l) },
        ],
        alClick: (l) => verLote(l),
        vacio: "Todavía no hay lotes de pago.",
      };
      if (tabla) tabla.setFilas(filas);
      else tabla = renderTabla(contenedor.querySelector("[data-tabla]"), opts);
    };

    const redescargar = async (l) => {
      if (l.archivoContenido) return descargar(l.archivoNombre || `${l.numero}.txt`, l.archivoContenido);
      const formato = formatos.find((f) => f.id === l.formatoId);
      if (!formato) return toast("El formato usado ya no existe.", "aviso");
      const cuenta = cuentas.find((c) => c.id === l.cuentaFinancieraId);
      const r = generarArchivo(formato, await pagosDeLote(l), { empresa: ctx.empresa, cuentaDebito: cuenta?.numero || "", fechaPago: l.fechaPago, lote: l.numero });
      descargar(r.nombre, r.contenido);
    };

    const imprimirLote = async (l) => {
      const pagos = await pagosDeLote(l);
      if (!pagos.length) return toast("El lote no tiene pagos.", "aviso");
      const cuenta = cuentas.find((c) => c.id === l.cuentaFinancieraId);
      const cuerpo = pagos.map((p, i) => `<div style="${i < pagos.length - 1 ? "page-break-after:always;" : ""}">${htmlOrdenPago(p, { cuenta })}</div>`).join("");
      imprimirDocumento(ctx, { titulo: `Órdenes de pago · lote ${l.numero}`, subtitulo: `${pagos.length} órdenes · pago ${fmtFecha(l.fechaPago)} · total ${fmtNum(l.total)}`, cuerpo, tipo: "recibo" });
    };

    const verLote = async (l) => {
      const pagos = await pagosDeLote(l);
      const cont = el(`<div><p class="ayuda">${esc(l.formatoNombre || "")} · archivo ${esc(l.archivoNombre || "")}</p><div data-t></div></div>`);
      renderTabla(cont.querySelector("[data-t]"), {
        buscar: false,
        totales: true,
        columnas: [
          { titulo: "Orden", campo: "numero" },
          { titulo: "Beneficiario", campo: "terceroNombre" },
          { titulo: "Cuenta destino", valor: (p) => [p.cuentaDestino?.banco, p.cuentaDestino?.numero].filter(Boolean).join(" · ") },
          { titulo: "Neto", valor: (p) => p.totales?.neto || 0, alinear: "der", formato: (v) => fmtNum(v), total: true },
          { titulo: "Estado", campo: "estado", formato: (v) => insignia(v === "emitido" ? "Confirmado" : v === "aprobado" ? "Aprobado" : v, v === "emitido" ? "ok" : v === "anulado" ? "error" : "info") },
        ],
        filas: pagos,
      });
      abrirModal({ titulo: `Lote ${l.numero}`, ancho: "lg", contenido: cont, acciones: [{ texto: "Cerrar" }] });
    };

    const confirmarLote = async (l) => {
      const pagos = await pagosDeLote(l);
      const pendientes = pagos.filter((p) => p.estado === "aprobado");
      if (!pendientes.length) return toast("No quedan pagos por confirmar en este lote.", "aviso");
      if (!(await confirmar(`¿El banco acreditó las transferencias? Se confirmarán ${pendientes.length} pagos: baja el saldo de las facturas, se emiten las retenciones y se registran los asientos.`, { textoOk: "Confirmar acreditación" }))) return;
      const errores = [];
      let ok = 0;
      for (const p of pendientes) {
        try {
          await confirmarMovimiento(ctx, "pago", p, { loteId: l.id });
          ok += 1;
        } catch (e) {
          errores.push(`${p.numero}: ${e.message || e}`);
        }
      }
      const estado = errores.length ? "parcial" : "confirmado";
      await ctx.db.guardar(rutaLotes, { estado, confirmadoEn: new Date().toISOString(), confirmadoPor: ctx.usuario?.email || "", errores }, l.id);
      if (errores.length) toast(`Se confirmaron ${ok} pagos. Con error: ${errores.join(" · ")}`, "aviso", 12000);
      else toast(`Lote acreditado: ${ok} pagos confirmados.`);
      cargar();
    };

    const anularLote = async (l) => {
      if (!(await confirmar(`¿Anular el lote ${l.numero}? Los pagos vuelven a quedar disponibles para otro lote. Avisá al banco si ya subiste el archivo.`, { peligro: true, textoOk: "Anular lote" }))) return;
      const pagos = await pagosDeLote(l);
      await ctx.db.escribirVarios([
        { ruta: rutaLotes, id: l.id, doc: { estado: "anulado", anuladoEn: new Date().toISOString(), anuladoPor: ctx.usuario?.email || "" } },
        ...pagos.filter((p) => p.estado !== "emitido").map((p) => ({ ruta: rutaPagos, id: p.id, doc: { loteId: "" } })),
      ]);
      toast("Lote anulado.");
      cargar();
    };

    const nuevoLote = async () => {
      await cargarMaestros();
      const bancos = cuentas.filter((c) => c.tipo !== "caja" && c.activo !== false);
      if (!bancos.length) return toast("Primero cargá una cuenta bancaria en Bancos y cajas.", "aviso", 6000);
      if (!formatos.length) return toast("Primero configurá un formato bancario en Configuración → Formatos bancarios.", "aviso", 7000);
      const todos = await ctx.db.listar(rutaPagos, { fresco: true });
      const cont = el(`
        <div>
          <div class="filtros">
            <label>Cuenta de débito <select data-cuenta>${opciones(bancos.map((c) => ({ value: c.id, label: `${c.nombre}${c.numero ? ` · ${c.numero}` : ""}` })), bancos[0].id)}</select></label>
            <label>Formato <select data-formato>${opciones(formatos.map((f) => ({ value: f.id, label: f.nombre })), formatos.find((f) => f.banco === bancos[0].banco)?.id || formatos[0].id)}</select></label>
            <label>Fecha de pago <input type="date" data-fecha value="${hoyISO()}"></label>
          </div>
          <div data-lista></div>
          <div data-resumen class="resumen-montos"></div>
          <div data-errores></div>
        </div>`);
      let seleccion = new Set();
      let disponibles = [];
      const pintar = () => {
        const cuentaId = cont.querySelector("[data-cuenta]").value;
        disponibles = todos.filter((p) => p.estado === "aprobado" && p.medio === "transferencia" && p.cuentaFinancieraId === cuentaId && !p.loteId);
        seleccion = new Set([...seleccion].filter((id) => disponibles.some((p) => p.id === id)));
        const zona = cont.querySelector("[data-lista]");
        if (!disponibles.length) {
          zona.innerHTML = `<div class="alerta alerta-info">${icon("info")}<span>No hay órdenes de pago aprobadas por transferencia, sin lote, para esta cuenta.</span></div>`;
        } else {
          zona.innerHTML = `<div class="tabla-scroll"><table class="tabla tabla-compacta"><thead><tr><th><input type="checkbox" class="seleccion-fila" data-todos></th><th>Orden</th><th>Fecha</th><th>Beneficiario</th><th>Cuenta destino</th><th class="der">Neto</th></tr></thead><tbody>
            ${disponibles.map((p) => `<tr><td><input type="checkbox" class="seleccion-fila" data-sel="${esc(p.id)}" ${seleccion.has(p.id) ? "checked" : ""}></td><td>${esc(p.numero)}</td><td>${esc(fmtFecha(p.fecha))}</td><td>${esc(p.terceroNombre || "")}</td><td>${esc([p.cuentaDestino?.banco, p.cuentaDestino?.numero].filter(Boolean).join(" · ") || "—")}</td><td class="num">${monto(p.totales?.neto, p.moneda)}</td></tr>`).join("")}
            </tbody></table></div>`;
          zona.querySelector("[data-todos]").addEventListener("change", (e) => {
            seleccion = e.target.checked ? new Set(disponibles.map((p) => p.id)) : new Set();
            pintar();
          });
          zona.querySelectorAll("[data-sel]").forEach((c) => c.addEventListener("change", () => {
            c.checked ? seleccion.add(c.dataset.sel) : seleccion.delete(c.dataset.sel);
            resumen();
          }));
        }
        resumen();
      };
      const elegidos = () => disponibles.filter((p) => seleccion.has(p.id));
      const resumen = () => {
        const sel = elegidos();
        cont.querySelector("[data-resumen]").innerHTML = `<div><span>Pagos elegidos</span><strong>${sel.length}</strong></div><div class="resumen-total"><span>Total a transferir</span><strong>${fmtNum(sumBy(sel, (p) => p.totales?.neto || 0))}</strong></div>`;
        const formato = formatos.find((f) => f.id === cont.querySelector("[data-formato]").value);
        const errores = formato && sel.length ? validarParaArchivo(formato, sel) : [];
        cont.querySelector("[data-errores]").innerHTML = errores.length ? `<div class="alerta alerta-error">${icon("alert")}<span>${errores.map(esc).join("<br>")}</span></div>` : "";
      };
      cont.querySelector("[data-cuenta]").addEventListener("change", () => {
        const c = bancos.find((x) => x.id === cont.querySelector("[data-cuenta]").value);
        const f = formatos.find((x) => x.banco === c?.banco);
        if (f) cont.querySelector("[data-formato]").value = f.id;
        pintar();
      });
      cont.querySelector("[data-formato]").addEventListener("change", resumen);
      pintar();
      abrirModal({
        titulo: "Nuevo lote de pagos",
        ancho: "xl",
        contenido: cont,
        acciones: [
          { texto: "Cancelar" },
          {
            texto: "Generar archivo",
            clase: "btn-primario",
            icono: "download",
            onClick: async () => {
              const sel = elegidos();
              if (!sel.length) throw new Error("Elegí al menos un pago.");
              const formato = formatos.find((f) => f.id === cont.querySelector("[data-formato]").value);
              const cuenta = bancos.find((c) => c.id === cont.querySelector("[data-cuenta]").value);
              const fechaPago = cont.querySelector("[data-fecha]").value;
              if (!fechaPago) throw new Error("Indicá la fecha de pago.");
              const errores = validarParaArchivo(formato, sel);
              if (errores.length) throw new Error(`Corregí antes de generar: ${errores[0]}${errores.length > 1 ? ` (y ${errores.length - 1} más)` : ""}`);
              const { numero } = await tomarNumero(ctx, "lotePago");
              const r = generarArchivo(formato, sel, { empresa: ctx.empresa, cuentaDebito: cuenta.numero || "", fechaPago, lote: numero });
              const [loteId] = await ctx.db.escribirVarios([{
                ruta: rutaLotes, nuevo: true,
                doc: {
                  numero, fecha: hoyISO(), fechaPago, cuentaFinancieraId: cuenta.id, formatoId: formato.id, formatoNombre: formato.nombre,
                  pagoIds: sel.map((p) => p.id), cantidad: sel.length, total: r.total, estado: "generado", archivoNombre: r.nombre,
                  archivoContenido: r.contenido.length < 400000 ? r.contenido : "",
                },
              }]);
              await ctx.db.escribirVarios(sel.map((p) => ({ ruta: rutaPagos, id: p.id, doc: { loteId } })));
              descargar(r.nombre, r.contenido);
              toast(`Lote ${numero} generado: ${sel.length} pagos por ${fmtNum(r.total)}. Subí el archivo al banco y, cuando acredite, confirmá el lote.`, "ok", 9000);
              cargar();
            },
          },
        ],
      });
    };

    contenedor.querySelector('[data-accion="nuevo"]')?.addEventListener("click", () => nuevoLote().catch((e) => toast(e, "error")));
    try {
      await cargar();
    } catch (e) {
      contenedor.querySelector("[data-tabla]").innerHTML = estadoVacio("No se pudo cargar", e.message || String(e));
    }
  },
};
