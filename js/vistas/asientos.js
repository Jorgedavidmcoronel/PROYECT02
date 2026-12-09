// Asientos del periodo: los automáticos vienen de facturas, pagos, cobros y sueldos (se anulan
// desde su documento de origen); los manuales se cargan y anulan acá.
import { encabezado, boton, kpis, renderTabla, insignia, abrirModal, toast, cargando, icon, el, pedirMotivo, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, hoyISO, parseNum, sumBy, redondear, compararCuentas } from "../utils.js";
import { opsAsiento, opsAnularAsiento, validarAsiento } from "../erp/contabilidad.js";
import { traducirError } from "../auth.js";

const NOMBRES_ORIGEN = {
  facturaCompra: "Factura de compra", notaCreditoCompra: "NC de compra", facturaVenta: "Factura de venta", notaCreditoVenta: "NC de venta",
  pago: "Pago", cobro: "Cobro", liquidacion: "Sueldos",
};

export const origenTexto = (a) => (a.origen?.tipo ? `${NOMBRES_ORIGEN[a.origen.tipo] || a.origen.tipo} ${a.origen.numero || ""}`.trim() : "Manual");

export function htmlAsiento(a, cuentas = []) {
  const desc = new Map(cuentas.map((c) => [c.cuenta, c.descripcion]));
  return `
    <div class="ficha"><div><span>Número</span>${esc(a.numero ?? "")}</div><div><span>Fecha</span>${fmtFecha(a.fecha)}</div><div><span>Origen</span>${esc(origenTexto(a))}</div>
    <div class="ancho"><span>Concepto</span>${esc(a.concepto || "")}</div></div>
    ${a.estado === "anulado" ? `<p class="texto-error">ANULADO${a.motivoAnulacion ? ` · ${esc(a.motivoAnulacion)}` : ""}</p>` : ""}
    <table class="tabla"><thead><tr><th>Cuenta</th><th>Descripción de la cuenta</th><th>Detalle</th><th class="der">Debe</th><th class="der">Haber</th></tr></thead>
    <tbody>${(a.lineas || []).map((l) => `<tr><td class="mono">${esc(l.cuenta)}</td><td>${esc(desc.get(l.cuenta) || "")}</td><td>${esc(l.descripcion || "")}</td><td class="der num">${l.debe ? fmtNum(l.debe) : ""}</td><td class="der num">${l.haber ? fmtNum(l.haber) : ""}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="3">Totales</td><td class="der num">${fmtNum(sumBy(a.lineas || [], "debe"))}</td><td class="der num">${fmtNum(sumBy(a.lineas || [], "haber"))}</td></tr></tfoot></table>
    <p class="ayuda">Registrado por ${esc(a.createdBy || "—")}.</p>`;
}

export default {
  async render(contenedor, ctx) {
    const ruta = ctx.rutaEmpresa("asientos");
    const puede = (a) => ctx.puede(`contabilidad.${a}`);
    contenedor.innerHTML = `
      ${encabezado("Asientos", `Asientos de <strong>${esc(fmtPeriodo(ctx.periodo))}</strong>. Los automáticos se generan al confirmar facturas, pagos, cobros y sueldos.`,
        puede("crear") ? boton("Nuevo asiento", { icono: "plus", clase: "btn-primario", accion: "nuevo" }) : "")}
      <div data-kpis></div>
      <div class="card" data-tabla>${cargando()}</div>`;

    const cuentas = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    const asentables = cuentas.filter((c) => c.asentable);
    const descCuenta = new Map(cuentas.map((c) => [c.cuenta, c.descripcion]));
    let tabla;

    const cargar = async () => {
      const asientos = (await ctx.db.listar(ruta, { donde: [["periodo", "==", ctx.periodo]], fresco: true })).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.numero || 0) - (b.numero || 0));
      const vigentes = asientos.filter((a) => a.estado !== "anulado");
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: "Asientos vigentes", valor: fmtNum(vigentes.length), icono: "journal", detalle: `${vigentes.filter((a) => !a.automatico).length} manuales` },
        { titulo: "Total debe", valor: fmtGs(sumBy(vigentes, "totalDebe")), icono: "up", tono: "info" },
        { titulo: "Total haber", valor: fmtGs(sumBy(vigentes, "totalHaber")), icono: "down", tono: "info" },
        { titulo: "Anulados", valor: fmtNum(asientos.length - vigentes.length), icono: "ban", tono: asientos.length - vigentes.length ? "aviso" : "ok" },
      ]);
      if (!tabla) {
        tabla = renderTabla(contenedor.querySelector("[data-tabla]"), {
          columnas: [
            { titulo: "Nº", campo: "numero", alinear: "der", formato: (v) => `<strong>${esc(v ?? "")}</strong>` },
            { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
            { titulo: "Concepto", campo: "concepto", buscar: (a) => `${a.concepto} ${(a.lineas || []).map((l) => `${l.cuenta} ${descCuenta.get(l.cuenta) || ""}`).join(" ")}` },
            { titulo: "Origen", valor: (a) => origenTexto(a), formato: (v, a) => insignia(v, a.automatico ? "neutro" : "acento") },
            { titulo: "Estado", campo: "estado", formato: (v) => insignia(v === "anulado" ? "Anulado" : "Registrado", v === "anulado" ? "error" : "ok") },
            { titulo: "Debe", campo: "totalDebe", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Haber", campo: "totalHaber", alinear: "der", formato: (v) => fmtNum(v), total: true },
          ],
          filas: asientos,
          totales: true,
          vacio: `No hay asientos en ${fmtPeriodo(ctx.periodo)}.`,
          acciones: [
            { icono: "eye", titulo: "Ver", onClick: (a) => ver(a) },
            { icono: "printer", titulo: "Imprimir", onClick: (a) => imprimir(a) },
            ...(puede("anular") ? [{ icono: "ban", titulo: "Anular", peligro: true, visible: (a) => !a.automatico && a.estado !== "anulado", onClick: (a) => anular(a) }] : []),
          ],
          alClick: (a) => ver(a),
        });
      } else tabla.setFilas(asientos);
    };

    function ver(a) {
      abrirModal({
        titulo: `Asiento ${a.numero ?? ""}`,
        ancho: "lg",
        contenido: `${a.automatico && a.estado !== "anulado" ? `<div class="alerta alerta-info">${icon("info")}<span>Asiento automático: para anularlo, anulá el documento de origen (${esc(origenTexto(a))}).</span></div>` : ""}${htmlAsiento(a, cuentas)}`,
        acciones: [
          { texto: "Cerrar" },
          { texto: "Imprimir", icono: "printer", onClick: () => imprimir(a) },
          ...(puede("anular") && !a.automatico && a.estado !== "anulado" ? [{ texto: "Anular", clase: "btn-peligro", icono: "ban", onClick: () => anular(a) }] : []),
        ],
      });
    }

    async function imprimir(a) {
      const { imprimirDocumento } = await import("../imprimir.js");
      imprimirDocumento(ctx, { titulo: `Asiento N° ${a.numero ?? ""}`, subtitulo: fmtFecha(a.fecha), cuerpo: htmlAsiento(a, cuentas), tipo: "libro" });
    }

    async function anular(a) {
      const motivo = await pedirMotivo(`¿Anular el asiento ${a.numero}? Queda registrado como anulado y no suma en los libros.`, { titulo: "Anular asiento", textoOk: "Anular", obligatorio: true });
      if (motivo === null) return;
      await ctx.db.escribirVarios(opsAnularAsiento(ctx, a.id, motivo));
      toast("Asiento anulado.");
      await cargar();
    }

    function nuevo() {
      if (!asentables.length) return toast("Primero cargá el plan de cuentas (Contabilidad → Plan de cuentas).", "aviso", 6000);
      const lineas = [{ cuenta: "", descripcion: "", debe: 0, haber: 0 }, { cuenta: "", descripcion: "", debe: 0, haber: 0 }];
      const fechaDef = ctx.periodo === hoyISO().slice(0, 7) ? hoyISO() : `${ctx.periodo}-01`;
      const form = el(`
        <form class="editor-asiento" novalidate>
          <div class="form-grid">
            <div class="campo"><label>Fecha <span class="req">*</span></label><input type="date" name="fecha" value="${fechaDef}" required></div>
            <div class="campo span-2"><label>Concepto <span class="req">*</span></label><input type="text" name="concepto" required placeholder="Concepto del asiento"></div>
          </div>
          <datalist id="dl-cuentas-asiento">${asentables.map((c) => `<option value="${esc(c.cuenta)}">${esc(c.descripcion)}</option>`).join("")}</datalist>
          <div class="tabla-scroll">
            <table class="tabla tabla-lineas">
              <thead><tr><th>Cuenta</th><th>Descripción</th><th>Detalle</th><th class="der">Debe</th><th class="der">Haber</th><th></th></tr></thead>
              <tbody></tbody>
              <tfoot><tr><td colspan="3"><strong>Totales</strong> <span data-dif></span></td><td class="der num" data-tdebe></td><td class="der num" data-thaber></td><td></td></tr></tfoot>
            </table>
          </div>
          <button type="button" class="btn btn-fantasma" data-agregar>${icon("plus")}<span>Agregar línea</span></button>
        </form>`);
      const tbody = form.querySelector("tbody");
      const totales = () => {
        const d = sumBy(lineas, "debe");
        const h = sumBy(lineas, "haber");
        form.querySelector("[data-tdebe]").textContent = fmtNum(d);
        form.querySelector("[data-thaber]").textContent = fmtNum(h);
        const dif = redondear(d - h);
        form.querySelector("[data-dif]").innerHTML = dif ? insignia(`Diferencia ${fmtNum(dif)}`, "error") : insignia("Balanceado", "ok");
      };
      const pintar = () => {
        tbody.innerHTML = lineas.map((l, i) => `
          <tr data-i="${i}">
            <td><input class="mono" list="dl-cuentas-asiento" data-c="cuenta" value="${esc(l.cuenta)}" placeholder="1.1.1.01"></td>
            <td class="desc-cuenta">${esc(descCuenta.get(l.cuenta) || "")}</td>
            <td><input data-c="descripcion" value="${esc(l.descripcion)}"></td>
            <td><input class="der" inputmode="decimal" data-c="debe" value="${l.debe ? fmtNum(l.debe) : ""}"></td>
            <td><input class="der" inputmode="decimal" data-c="haber" value="${l.haber ? fmtNum(l.haber) : ""}"></td>
            <td><button type="button" class="btn-icon peligro" data-quitar title="Quitar">${icon("x")}</button></td>
          </tr>`).join("");
        totales();
      };
      tbody.addEventListener("input", (e) => {
        const tr = e.target.closest("tr");
        const i = Number(tr.dataset.i);
        const c = e.target.dataset.c;
        if (c === "debe" || c === "haber") {
          lineas[i][c] = parseNum(e.target.value);
          if (lineas[i][c]) {
            const otro = c === "debe" ? "haber" : "debe";
            lineas[i][otro] = 0;
            tr.querySelector(`[data-c="${otro}"]`).value = "";
          }
          totales();
        } else {
          lineas[i][c] = e.target.value.trim();
          if (c === "cuenta") tr.querySelector(".desc-cuenta").textContent = descCuenta.get(lineas[i].cuenta) || "";
        }
      });
      tbody.addEventListener("focusout", (e) => {
        if ((e.target.dataset.c === "debe" || e.target.dataset.c === "haber") && e.target.value) e.target.value = fmtNum(parseNum(e.target.value));
      });
      tbody.addEventListener("click", (e) => {
        if (!e.target.closest("[data-quitar]")) return;
        if (lineas.length <= 2) return toast("El asiento necesita al menos dos líneas.", "aviso");
        lineas.splice(Number(e.target.closest("tr").dataset.i), 1);
        pintar();
      });
      form.querySelector("[data-agregar]").addEventListener("click", () => {
        const d = redondear(sumBy(lineas, "debe") - sumBy(lineas, "haber"));
        lineas.push({ cuenta: "", descripcion: "", debe: d < 0 ? -d : 0, haber: d > 0 ? d : 0 });
        pintar();
      });
      pintar();
      abrirModal({
        titulo: "Nuevo asiento manual",
        ancho: "xl",
        contenido: form,
        acciones: [
          { texto: "Cancelar" },
          {
            texto: "Registrar",
            clase: "btn-primario",
            icono: "check",
            onClick: async () => {
              const fecha = form.querySelector('[name="fecha"]').value;
              const concepto = form.querySelector('[name="concepto"]').value.trim();
              if (!concepto) throw new Error("Escribí el concepto.");
              const usadas = lineas.filter((l) => l.cuenta || l.debe || l.haber).map((l) => ({ cuenta: l.cuenta, descripcion: l.descripcion, debe: redondear(l.debe || 0), haber: redondear(l.haber || 0) }));
              const malas = usadas.filter((l) => !asentables.some((c) => c.cuenta === l.cuenta));
              if (malas.length) throw new Error(`La cuenta "${malas[0].cuenta || "(vacía)"}" no existe o no es asentable.`);
              const asiento = { fecha, concepto, origen: null, lineas: usadas };
              validarAsiento(asiento);
              const { ops } = await opsAsiento(ctx, asiento);
              await ctx.db.escribirVarios(ops);
              toast("Asiento registrado.");
              if (fecha.slice(0, 7) !== ctx.periodo) toast(`El asiento quedó en ${fmtPeriodo(fecha.slice(0, 7))}.`, "info");
              await cargar();
            },
          },
        ],
      });
    }

    contenedor.querySelector('[data-accion="nuevo"]')?.addEventListener("click", nuevo);
    try {
      await cargar();
    } catch (e) {
      contenedor.querySelector("[data-tabla]").innerHTML = estadoVacio("No se pudo cargar", traducirError(e));
    }
  },
};
