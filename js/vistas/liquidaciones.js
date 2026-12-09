// Liquidación mensual de sueldos: planilla editable, aprobación, confirmación con asiento,
// impresión de la planilla y de los recibos de salario.
import { encabezado, boton, renderTabla, kpis, toast, cargando, abrirModal, insignia, icon, el, pedirMotivo, confirmar, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, hoyISO, parseNum, toCSV, descargarCSV } from "../utils.js";
import { estadoInfo } from "../erp/documentos.js";
import { resumenAprobacion } from "../erp/aprobaciones.js";
import { lineaDeEmpleado, calcularLinea, calcularTotales, guardarLiquidacion, enviarLiquidacion, confirmarLiquidacion, anularLiquidacion, parametrosRRHH } from "../erp/rrhh.js";
import { traducirError } from "../auth.js";

const EDITABLES = [
  { campo: "diasTrabajados", titulo: "Días" },
  { campo: "horasExtra", titulo: "Horas extra (Gs.)" },
  { campo: "otrosHaberes", titulo: "Otros haberes" },
  { campo: "anticipos", titulo: "Anticipos" },
  { campo: "otrosDescuentos", titulo: "Otros desc." },
];

const COLS_CSV = [
  { campo: "nombre", titulo: "Empleado" }, { campo: "ci", titulo: "C.I." }, { campo: "ipsNumero", titulo: "N° IPS" }, { campo: "diasTrabajados", titulo: "Días" },
  { campo: "salarioPeriodo", titulo: "Salario" }, { campo: "bonificacionFamiliar", titulo: "Bonif. familiar" }, { campo: "horasExtra", titulo: "Horas extra" },
  { campo: "otrosHaberes", titulo: "Otros haberes" }, { campo: "haberes", titulo: "Total haberes" }, { campo: "ipsObrero", titulo: "IPS obrero" },
  { campo: "anticipos", titulo: "Anticipos" }, { campo: "otrosDescuentos", titulo: "Otros descuentos" }, { campo: "neto", titulo: "Neto a cobrar" },
  { campo: "ipsPatronal", titulo: "IPS patronal" }, { campo: "banco", titulo: "Banco" }, { campo: "cuenta", titulo: "Cuenta" },
];

function htmlPlanilla(liq) {
  const t = liq.totales || calcularTotales(liq.lineas);
  return `
    <div class="ficha"><div><span>Liquidación</span>${esc(liq.numero || "")}</div><div><span>Periodo</span>${esc(fmtPeriodo(liq.periodo))}</div><div><span>Fecha</span>${fmtFecha(liq.fecha)}</div></div>
    <table class="tabla"><thead><tr><th>Empleado</th><th>C.I.</th><th class="der">Días</th><th class="der">Salario</th><th class="der">Bonif.</th><th class="der">H. extra / otros</th><th class="der">Haberes</th><th class="der">IPS obrero</th><th class="der">Desc.</th><th class="der">Neto</th><th class="der">IPS patronal</th></tr></thead>
    <tbody>${liq.lineas.map((l) => `<tr><td>${esc(l.nombre)}</td><td class="mono">${esc(l.ci)}</td><td class="der num">${l.diasTrabajados}</td><td class="der num">${fmtNum(l.salarioPeriodo)}</td><td class="der num">${fmtNum(l.bonificacionFamiliar)}</td><td class="der num">${fmtNum(l.horasExtra + l.otrosHaberes)}</td><td class="der num">${fmtNum(l.haberes)}</td><td class="der num">${fmtNum(l.ipsObrero)}</td><td class="der num">${fmtNum((l.anticipos || 0) + (l.otrosDescuentos || 0))}</td><td class="der num"><strong>${fmtNum(l.neto)}</strong></td><td class="der num">${fmtNum(l.ipsPatronal)}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="6">Totales (${t.empleados ?? liq.lineas.length} empleados)</td><td class="der num">${fmtNum(t.haberes)}</td><td class="der num">${fmtNum(t.ipsObrero)}</td><td class="der num">${fmtNum(t.descuentos - t.ipsObrero)}</td><td class="der num">${fmtNum(t.neto)}</td><td class="der num">${fmtNum(t.ipsPatronal)}</td></tr></tfoot></table>
    <p class="ayuda">Total a depositar en IPS: ${fmtGs(t.ipsObrero + t.ipsPatronal)}.</p>`;
}

function htmlRecibos(liq, empresa) {
  return liq.lineas.map((l, i) => `
    <div style="${i ? "page-break-before: always;" : ""}">
      <h2>Recibo de salario · ${esc(fmtPeriodo(liq.periodo))}</h2>
      <div class="ficha"><div><span>Empleado</span>${esc(l.nombre)}</div><div><span>C.I.</span>${esc(l.ci)}</div><div><span>N° IPS</span>${esc(l.ipsNumero || "—")}</div><div><span>Cargo</span>${esc(l.cargo || "—")}</div><div><span>Días trabajados</span>${l.diasTrabajados}</div><div><span>Liquidación</span>${esc(liq.numero || "")}</div></div>
      <table class="tabla"><thead><tr><th>Concepto</th><th class="der">Haberes</th><th class="der">Descuentos</th></tr></thead><tbody>
        <tr><td>Salario${l.tipoSalario === "jornal" ? " (jornales)" : ""}</td><td class="der num">${fmtNum(l.salarioPeriodo)}</td><td></td></tr>
        ${l.bonificacionFamiliar ? `<tr><td>Bonificación familiar (${l.hijosMenores} hijo/s)</td><td class="der num">${fmtNum(l.bonificacionFamiliar)}</td><td></td></tr>` : ""}
        ${l.horasExtra ? `<tr><td>Horas extra</td><td class="der num">${fmtNum(l.horasExtra)}</td><td></td></tr>` : ""}
        ${l.otrosHaberes ? `<tr><td>Otros haberes</td><td class="der num">${fmtNum(l.otrosHaberes)}</td><td></td></tr>` : ""}
        ${l.ipsObrero ? `<tr><td>Aporte IPS</td><td></td><td class="der num">${fmtNum(l.ipsObrero)}</td></tr>` : ""}
        ${l.anticipos ? `<tr><td>Anticipos</td><td></td><td class="der num">${fmtNum(l.anticipos)}</td></tr>` : ""}
        ${l.otrosDescuentos ? `<tr><td>Otros descuentos</td><td></td><td class="der num">${fmtNum(l.otrosDescuentos)}</td></tr>` : ""}
      </tbody><tfoot><tr><td>Totales</td><td class="der num">${fmtNum(l.haberes)}</td><td class="der num">${fmtNum(l.descuentos)}</td></tr>
      <tr class="fila-total"><td colspan="2">NETO A COBRAR</td><td class="der num">${fmtNum(l.neto)}</td></tr></tfoot></table>
      <p>Recibí de ${esc(empresa?.razonSocial || empresa?.nombre || "")} la suma de ${fmtGs(l.neto)} en concepto de salario del periodo indicado.</p>
      <div class="firmas"><div class="firma"><div class="trazo"></div><div class="linea"></div><strong>${esc(l.nombre)}</strong><span>C.I. ${esc(l.ci)}</span></div><div class="firma"><div class="trazo"></div><div class="linea"></div><strong>Empleador</strong></div></div>
    </div>`).join("");
}

export default {
  async render(contenedor, ctx) {
    const rutaLiq = ctx.rutaEmpresa("liquidaciones");
    const puede = (a) => ctx.puede(`rrhh.${a}`);
    contenedor.innerHTML = `
      ${encabezado("Sueldos", "Liquidación mensual con bonificación familiar e IPS. Al confirmarla se registra el asiento de sueldos.",
        puede("crear") ? boton(`Liquidar ${fmtPeriodo(ctx.periodo)}`, { icono: "plus", clase: "btn-primario", accion: "nueva" }) : "")}
      <div data-kpis></div>
      <div class="card" data-tabla>${cargando()}</div>`;
    let tabla, lista = [];

    const cargar = async () => {
      lista = (await ctx.db.listar(rutaLiq, { fresco: true })).sort((a, b) => String(b.periodo).localeCompare(String(a.periodo)));
      const actual = lista.find((l) => l.periodo === ctx.periodo && l.estado !== "anulado");
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: `Liquidación ${fmtPeriodo(ctx.periodo)}`, valor: actual ? estadoInfo(actual.estado).nombre : "Sin liquidar", icono: "calendar", tono: actual ? "info" : "aviso" },
        { titulo: "Neto a pagar", valor: fmtGs(actual?.totales?.neto || 0), icono: "wallet" },
        { titulo: "IPS a depositar", valor: fmtGs((actual?.totales?.ipsObrero || 0) + (actual?.totales?.ipsPatronal || 0)), icono: "shield" },
      ]);
      const opts = {
        columnas: [
          { titulo: "Número", campo: "numero", clase: "mono" },
          { titulo: "Periodo", campo: "periodo", formato: (v) => esc(fmtPeriodo(v)) },
          { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
          { titulo: "Empleados", valor: (l) => (l.lineas || []).length, alinear: "der" },
          { titulo: "Estado", campo: "estado", formato: (v) => insignia(estadoInfo(v).nombre, estadoInfo(v).tono) },
          { titulo: "Haberes", valor: (l) => l.totales?.haberes || 0, alinear: "der", formato: (v) => fmtNum(v) },
          { titulo: "IPS total", valor: (l) => (l.totales?.ipsObrero || 0) + (l.totales?.ipsPatronal || 0), alinear: "der", formato: (v) => fmtNum(v) },
          { titulo: "Neto", valor: (l) => l.totales?.neto || 0, alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>` },
        ],
        filas: lista,
        vacio: "Todavía no hay liquidaciones.",
        acciones: [{ icono: "eye", titulo: "Abrir", onClick: (l) => abrir(l) }],
        alClick: (l) => abrir(l),
      };
      if (!tabla) tabla = renderTabla(contenedor.querySelector("[data-tabla]"), opts);
      else tabla.setFilas(lista);
    };

    async function nueva() {
      if (lista.some((l) => l.periodo === ctx.periodo && l.estado !== "anulado")) return toast(`Ya hay una liquidación de ${fmtPeriodo(ctx.periodo)}.`, "aviso");
      const empleados = (await ctx.db.listar(ctx.rutaEmpresa("empleados"))).filter((e) => e.activo !== false && (!e.fechaIngreso || e.fechaIngreso <= `${ctx.periodo}-31`));
      if (!empleados.length) return toast("No hay empleados activos (Personal → Empleados).", "aviso", 5000);
      const [a, m] = ctx.periodo.split("-").map(Number);
      const fin = `${ctx.periodo}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
      editor({ periodo: ctx.periodo, fecha: fin < hoyISO() ? fin : hoyISO(), lineas: empleados.sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), "es")).map((e) => lineaDeEmpleado(ctx, e)), estado: "borrador" });
    }

    function editor(liq) {
      const lineas = liq.lineas.map((l) => ({ ...l }));
      const p = parametrosRRHH(ctx);
      const form = el(`
        <div>
          <div class="form-grid">
            <div class="campo"><label>Periodo</label><input type="month" value="${esc(liq.periodo)}" readonly></div>
            <div class="campo"><label>Fecha de pago</label><input type="date" data-fecha value="${esc(liq.fecha)}"></div>
            <div class="campo span-2"><small class="ayuda">IPS obrero ${p.ipsObrero}% · patronal ${p.ipsPatronal}% · bonificación ${p.bonificacionHijo}% del salario mínimo (${fmtGs(p.salarioMinimo)}) por hijo. Se cambian en Configuración.</small></div>
          </div>
          <div class="tabla-scroll"><table class="tabla tabla-lineas"><thead><tr><th>Empleado</th><th class="der">Salario</th><th class="der">Bonif.</th>${EDITABLES.map((c) => `<th class="der">${esc(c.titulo)}</th>`).join("")}<th class="der">IPS</th><th class="der">Neto</th><th></th></tr></thead><tbody></tbody>
          <tfoot><tr><td colspan="3"><strong>Totales</strong></td><td colspan="${EDITABLES.length}"></td><td class="der num" data-tips></td><td class="der num" data-tneto></td><td></td></tr></tfoot></table></div>
        </div>`);
      const tbody = form.querySelector("tbody");
      const totales = () => {
        const t = calcularTotales(lineas);
        form.querySelector("[data-tips]").textContent = fmtNum(t.ipsObrero);
        form.querySelector("[data-tneto]").textContent = fmtNum(t.neto);
      };
      const pintar = () => {
        tbody.innerHTML = lineas.map((l, i) => `<tr data-i="${i}">
          <td>${esc(l.nombre)}<br><small class="ayuda">C.I. ${esc(l.ci)}</small></td>
          <td class="der num" data-o="salarioPeriodo">${fmtNum(l.salarioPeriodo)}</td>
          <td class="der num">${fmtNum(l.bonificacionFamiliar)}</td>
          ${EDITABLES.map((c) => `<td><input class="der" inputmode="decimal" data-c="${c.campo}" value="${l[c.campo] ? fmtNum(l[c.campo]) : c.campo === "diasTrabajados" ? "0" : ""}"></td>`).join("")}
          <td class="der num" data-o="ipsObrero">${fmtNum(l.ipsObrero)}</td>
          <td class="der num" data-o="neto"><strong>${fmtNum(l.neto)}</strong></td>
          <td><button type="button" class="btn-icon peligro" data-quitar title="Quitar de esta liquidación">${icon("x")}</button></td></tr>`).join("");
        totales();
      };
      tbody.addEventListener("input", (e) => {
        const tr = e.target.closest("tr");
        const i = Number(tr.dataset.i);
        lineas[i] = calcularLinea(ctx, { ...lineas[i], [e.target.dataset.c]: parseNum(e.target.value) });
        for (const k of ["salarioPeriodo", "ipsObrero", "neto"]) tr.querySelector(`[data-o="${k}"]`).innerHTML = k === "neto" ? `<strong>${fmtNum(lineas[i][k])}</strong>` : fmtNum(lineas[i][k]);
        totales();
      });
      tbody.addEventListener("click", (e) => {
        if (!e.target.closest("[data-quitar]")) return;
        lineas.splice(Number(e.target.closest("tr").dataset.i), 1);
        pintar();
      });
      pintar();
      abrirModal({
        titulo: `${liq.id ? "Editar" : "Nueva"} liquidación · ${fmtPeriodo(liq.periodo)}`,
        ancho: "xl",
        contenido: form,
        acciones: [
          { texto: "Cancelar" },
          {
            texto: "Guardar borrador",
            clase: "btn-primario",
            icono: "check",
            onClick: async () => {
              const { id, estado, aprobacion, totales: _t, ...resto } = liq;
              await guardarLiquidacion(ctx, { ...resto, fecha: form.querySelector("[data-fecha]").value, lineas }, id || null);
              toast("Liquidación guardada.");
              await cargar();
            },
          },
        ],
      });
    }

    function abrir(liq) {
      const pasos = resumenAprobacion(liq);
      const acciones = [{ texto: "Cerrar" }];
      const hacer = (fn, msg) => async () => { await fn(); toast(msg); await cargar(); };
      if (["borrador", "rechazado"].includes(liq.estado) && puede("editar")) acciones.push({ texto: "Editar", icono: "edit", onClick: () => editor(liq) });
      if (["borrador", "rechazado"].includes(liq.estado) && puede("crear")) acciones.push({ texto: "Enviar", clase: "btn-primario", icono: "send", onClick: hacer(async () => { const r = await enviarLiquidacion(ctx, liq); if (r === "pendiente") toast("Quedó pendiente de aprobación.", "info"); }, "Liquidación enviada.") });
      if (liq.estado === "aprobado" && (puede("editar") || puede("aprobar"))) acciones.push({ texto: "Confirmar y contabilizar", clase: "btn-primario", icono: "check", onClick: async () => { if (!(await confirmar(`¿Confirmar la liquidación ${liq.numero}? Se registra el asiento de sueldos.`))) return false; await hacer(() => confirmarLiquidacion(ctx, liq), "Liquidación confirmada.")(); } });
      if (liq.estado !== "anulado" && liq.estado !== "pendiente" && puede("anular")) acciones.push({ texto: "Anular", clase: "btn-peligro", icono: "ban", onClick: async () => { const m = await pedirMotivo(`¿Anular la liquidación ${liq.numero}?${liq.asientoId ? " También se anula su asiento." : ""}`, { titulo: "Anular liquidación", textoOk: "Anular", obligatorio: true }); if (m === null) return false; await hacer(() => anularLiquidacion(ctx, liq, m), "Liquidación anulada.")(); } });
      const imprimir = async (tipo) => {
        const { imprimirDocumento } = await import("../imprimir.js");
        if (tipo === "planilla") imprimirDocumento(ctx, { titulo: "Planilla de sueldos", subtitulo: `${fmtPeriodo(liq.periodo)} · ${liq.numero || ""}`, cuerpo: htmlPlanilla(liq), tipo: "listado", orientacion: "horizontal" });
        else imprimirDocumento(ctx, { titulo: "Recibos de salario", subtitulo: fmtPeriodo(liq.periodo), cuerpo: htmlRecibos(liq, ctx.empresa), tipo: "recibo" });
        return false;
      };
      acciones.splice(1, 0,
        { texto: "Planilla", icono: "printer", cierra: false, onClick: () => imprimir("planilla") },
        { texto: "Recibos", icono: "printer", cierra: false, onClick: () => imprimir("recibos") },
        { texto: "CSV", icono: "download", cierra: false, onClick: () => { descargarCSV(`planilla_${liq.periodo}_${ctx.empresa.ruc || ctx.empresa.id}.csv`, toCSV(liq.lineas, COLS_CSV)); return false; } });
      abrirModal({
        titulo: `Liquidación ${liq.numero || ""} · ${fmtPeriodo(liq.periodo)}`,
        ancho: "xl",
        contenido: `
          <p>${insignia(estadoInfo(liq.estado).nombre, estadoInfo(liq.estado).tono)} ${liq.motivoAnulacion ? `<span class="ayuda">Motivo: ${esc(liq.motivoAnulacion)}</span>` : ""}</p>
          ${liq.estado === "pendiente" ? `<div class="alerta alerta-info">${icon("info")}<span>Esperando aprobación: se firma desde "Mis aprobaciones".</span></div>` : ""}
          ${pasos.length ? `<ul class="linea-tiempo">${pasos.map((p) => `<li class="${p.estado}"><div><strong>${esc(p.nombre)}</strong><small>${esc(p.quien)} · ${p.firmas.length}/${p.requeridas} firma(s)${p.firmas.length ? ` · ${p.firmas.map((f) => esc(f.nombre || f.email)).join(", ")}` : ""}</small></div></li>`).join("")}</ul>` : ""}
          ${htmlPlanilla(liq)}`,
        acciones,
      });
    }

    contenedor.querySelector('[data-accion="nueva"]')?.addEventListener("click", () => nueva().catch((e) => toast(e, "error")));
    try {
      await cargar();
    } catch (e) {
      contenedor.querySelector("[data-tabla]").innerHTML = estadoVacio("No se pudo cargar", traducirError(e));
    }
  },
};
