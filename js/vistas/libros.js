// Libros contables: diario, mayor, sumas y saldos, estado de resultados y balance general.
// Todo sale de los asientos registrados (los anulados no suman).
import { encabezado, boton, renderTabla, kpis, toast, cargando, icon, opciones, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, toCSV, descargarCSV, compararCuentas, nivelCuenta } from "../utils.js";
import { asientosRango, mayorDeCuenta, sumasYSaldos } from "../erp/contabilidad.js";
import { origenTexto } from "./asientos.js";
import { traducirError } from "../auth.js";

const PESTANAS = [
  { id: "diario", texto: "Libro diario", icono: "journal" },
  { id: "mayor", texto: "Libro mayor", icono: "book" },
  { id: "sumas", texto: "Sumas y saldos", icono: "layers" },
  { id: "resultados", texto: "Estado de resultados", icono: "chart" },
  { id: "general", texto: "Balance general", icono: "building" },
];

const finDeMes = (periodo) => {
  const [a, m] = periodo.split("-").map(Number);
  return `${periodo}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
};

const colCuenta = { titulo: "Cuenta", campo: "cuenta", ordenable: false, formato: (v) => `<span class="mono cuenta-nivel" style="--nivel:${nivelCuenta(v) - 1}">${esc(v)}</span>` };
const colDesc = { titulo: "Descripción", campo: "descripcion", ordenable: false, formato: (v, c) => (c?.asentable ? esc(v) : `<strong>${esc(v)}</strong>`) };

export default {
  async render(contenedor, ctx) {
    let pestana = sessionStorage.getItem("p02:libro") || "diario";
    const anio = ctx.periodo.slice(0, 4);
    const rango = {
      diario: { desde: `${ctx.periodo}-01`, hasta: finDeMes(ctx.periodo) },
      acumulado: { desde: `${anio}-01-01`, hasta: finDeMes(ctx.periodo) },
    };
    contenedor.innerHTML = `
      ${encabezado("Diario, mayor y balance", "Libros contables a partir de los asientos registrados. Usá el botón de imprimir de la barra superior para obtener el libro en PDF.")}
      <div class="tabs tabs-scroll">${PESTANAS.map((p) => `<button class="tab" data-tab="${p.id}">${icon(p.icono)}<span>${esc(p.texto)}</span></button>`).join("")}</div>
      <div data-zona></div>`;
    const zona = contenedor.querySelector("[data-zona]");
    const cuentas = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    const descCuenta = new Map(cuentas.map((c) => [c.cuenta, c.descripcion]));
    const exportar = ctx.puede("contabilidad.ver");

    const filtrosHtml = (r, extra = "") => `
      <div class="filtros card">
        <label>Desde <input type="date" data-desde value="${r.desde}"></label>
        <label>Hasta <input type="date" data-hasta value="${r.hasta}"></label>
        ${extra}
        <span class="flex-1"></span>
        ${exportar ? boton("Exportar CSV", { icono: "download", accion: "csv" }) : ""}
      </div>`;
    const conectarRango = (r) => {
      zona.querySelector("[data-desde]").addEventListener("change", (e) => { r.desde = e.target.value; pintar(); });
      zona.querySelector("[data-hasta]").addEventListener("change", (e) => { r.hasta = e.target.value; pintar(); });
    };
    const csv = (nombre, filas, columnas) => zona.querySelector('[data-accion="csv"]')?.addEventListener("click", () => {
      if (!filas.length) return toast("No hay datos para exportar.", "aviso");
      descargarCSV(`${nombre}_${ctx.empresa.ruc || ctx.empresa.id}.csv`, toCSV(filas, columnas));
    });

    const vistas = {
      async diario() {
        const r = rango.diario;
        zona.innerHTML = `${filtrosHtml(r)}<div class="card" data-t>${cargando()}</div>`;
        conectarRango(r);
        const asientos = await asientosRango(ctx, r.desde, r.hasta);
        const filas = [];
        for (const a of asientos) {
          a.lineas.forEach((l, i) => filas.push({ numero: i === 0 ? a.numero : "", fecha: i === 0 ? a.fecha : "", concepto: i === 0 ? `${a.concepto}${a.automatico ? ` (${origenTexto(a)})` : ""}` : "", cuenta: l.cuenta, descripcion: descCuenta.get(l.cuenta) || "", detalle: l.descripcion || "", debe: Number(l.debe) || 0, haber: Number(l.haber) || 0, primera: i === 0 }));
        }
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [
            { titulo: "Nº", campo: "numero", alinear: "der", ordenable: false },
            { titulo: "Fecha", campo: "fecha", ordenable: false, formato: (v) => (v ? fmtFecha(v) : "") },
            { titulo: "Concepto", campo: "concepto", ordenable: false },
            { titulo: "Cuenta", campo: "cuenta", ordenable: false, formato: (v) => `<span class="mono">${esc(v)}</span>` },
            { titulo: "Descripción", campo: "descripcion", ordenable: false },
            { titulo: "Detalle", campo: "detalle", ordenable: false },
            { titulo: "Debe", campo: "debe", alinear: "der", ordenable: false, formato: (v) => (v ? fmtNum(v) : ""), total: true },
            { titulo: "Haber", campo: "haber", alinear: "der", ordenable: false, formato: (v) => (v ? fmtNum(v) : ""), total: true },
          ],
          filas,
          totales: true,
          porPagina: 1000,
          vacio: "No hay asientos en el rango.",
        });
        csv("libro_diario", filas, [
          { campo: "numero", titulo: "Asiento" }, { campo: "fecha", titulo: "Fecha" }, { campo: "concepto", titulo: "Concepto" }, { campo: "cuenta", titulo: "Cuenta" },
          { campo: "descripcion", titulo: "Descripción" }, { campo: "detalle", titulo: "Detalle" }, { campo: "debe", titulo: "Debe" }, { campo: "haber", titulo: "Haber" },
        ]);
      },

      async mayor() {
        const r = rango.acumulado;
        const asientos = await asientosRango(ctx, r.desde, r.hasta);
        const usadas = new Set(asientos.flatMap((a) => a.lineas.map((l) => l.cuenta)));
        const conMov = cuentas.filter((c) => usadas.has(c.cuenta));
        let sel = sessionStorage.getItem("p02:mayor");
        if (!conMov.some((c) => c.cuenta === sel)) sel = conMov[0]?.cuenta || "";
        zona.innerHTML = `${filtrosHtml(r, `<label class="flex-1">Cuenta <select data-cuenta>${opciones(conMov.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` })), sel, { vacio: conMov.length ? null : "Sin movimientos en el rango" })}</select></label>`)}<div data-k></div><div class="card" data-t></div>`;
        conectarRango(r);
        zona.querySelector("[data-cuenta]").addEventListener("change", (e) => { sessionStorage.setItem("p02:mayor", e.target.value); pintar(); });
        const filas = sel ? mayorDeCuenta(asientos, sel) : [];
        const debe = filas.reduce((s, f) => s + f.debe, 0);
        const haber = filas.reduce((s, f) => s + f.haber, 0);
        zona.querySelector("[data-k]").innerHTML = kpis([
          { titulo: "Debe", valor: fmtGs(debe), icono: "up" },
          { titulo: "Haber", valor: fmtGs(haber), icono: "down" },
          { titulo: "Saldo", valor: fmtGs(debe - haber), icono: "wallet", tono: "info", detalle: debe - haber >= 0 ? "deudor" : "acreedor" },
        ]);
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [
            { titulo: "Fecha", campo: "fecha", formato: fmtFecha, ordenable: false },
            { titulo: "Asiento", campo: "numero", alinear: "der", ordenable: false },
            { titulo: "Concepto", campo: "concepto", ordenable: false },
            { titulo: "Debe", campo: "debe", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), total: true, ordenable: false },
            { titulo: "Haber", campo: "haber", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), total: true, ordenable: false },
            { titulo: "Saldo", campo: "saldo", alinear: "der", formato: (v, f) => (f ? fmtNum(v) : ""), ordenable: false },
          ],
          filas,
          totales: true,
          porPagina: 1000,
          vacio: "Elegí una cuenta con movimientos.",
        });
        csv(`mayor_${sel}`, filas, [{ campo: "fecha", titulo: "Fecha" }, { campo: "numero", titulo: "Asiento" }, { campo: "concepto", titulo: "Concepto" }, { campo: "debe", titulo: "Debe" }, { campo: "haber", titulo: "Haber" }, { campo: "saldo", titulo: "Saldo" }]);
      },

      async sumas() {
        const r = rango.acumulado;
        zona.innerHTML = `${filtrosHtml(r)}<div data-k></div><div class="card" data-t>${cargando()}</div>`;
        conectarRango(r);
        const filas = sumasYSaldos(cuentas, await asientosRango(ctx, r.desde, r.hasta));
        const hojas = filas.filter((c) => c.asentable);
        const td = hojas.reduce((s, c) => s + c.debe, 0);
        const th = hojas.reduce((s, c) => s + c.haber, 0);
        zona.querySelector("[data-k]").innerHTML = kpis([
          { titulo: "Sumas debe", valor: fmtGs(td), icono: "up" },
          { titulo: "Sumas haber", valor: fmtGs(th), icono: "down" },
          { titulo: "Diferencia", valor: fmtGs(td - th), icono: td === th ? "check" : "alert", tono: Math.round(td - th) ? "error" : "ok" },
        ]);
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [colCuenta, colDesc,
            { titulo: "Debe", campo: "debe", alinear: "der", formato: (v) => fmtNum(v), ordenable: false },
            { titulo: "Haber", campo: "haber", alinear: "der", formato: (v) => fmtNum(v), ordenable: false },
            { titulo: "Saldo deudor", campo: "deudor", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), ordenable: false },
            { titulo: "Saldo acreedor", campo: "acreedor", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), ordenable: false },
          ],
          filas,
          porPagina: 1000,
          vacio: "No hay movimientos en el rango.",
        });
        csv("sumas_y_saldos", filas, [{ campo: "cuenta", titulo: "Cuenta" }, { campo: "descripcion", titulo: "Descripción" }, { campo: "debe", titulo: "Debe" }, { campo: "haber", titulo: "Haber" }, { campo: "deudor", titulo: "Saldo deudor" }, { campo: "acreedor", titulo: "Saldo acreedor" }]);
      },

      async resultados() {
        const r = rango.acumulado;
        zona.innerHTML = `${filtrosHtml(r)}<div data-k></div><div class="card" data-t>${cargando()}</div>`;
        conectarRango(r);
        const todas = sumasYSaldos(cuentas, await asientosRango(ctx, r.desde, r.hasta));
        const filas = todas.filter((c) => /^[45](\.|$)/.test(c.cuenta)).map((c) => ({ ...c, importe: c.cuenta.startsWith("4") ? c.haber - c.debe : c.debe - c.haber }));
        const ingresos = todas.find((c) => c.cuenta === "4");
        const egresos = todas.find((c) => c.cuenta === "5");
        const ti = ingresos ? ingresos.haber - ingresos.debe : 0;
        const te = egresos ? egresos.debe - egresos.haber : 0;
        zona.querySelector("[data-k]").innerHTML = kpis([
          { titulo: "Ingresos", valor: fmtGs(ti), icono: "up", tono: "ok" },
          { titulo: "Egresos", valor: fmtGs(te), icono: "down", tono: "aviso" },
          { titulo: ti - te >= 0 ? "Ganancia" : "Pérdida", valor: fmtGs(ti - te), icono: "chart", tono: ti - te >= 0 ? "ok" : "error" },
        ]);
        filas.push({ cuenta: "", descripcion: "RESULTADO DEL PERIODO", importe: ti - te, asentable: false, resultado: true });
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [{ ...colCuenta, formato: (v) => (v ? colCuenta.formato(v) : "") }, colDesc, { titulo: "Importe", campo: "importe", alinear: "der", formato: (v) => fmtNum(v), ordenable: false }],
          filas,
          buscar: false,
          porPagina: 1000,
          filaClase: (f) => (f.resultado ? "fila-resultado" : ""),
          vacio: "No hay ingresos ni egresos en el rango.",
        });
        csv("estado_resultados", filas, [{ campo: "cuenta", titulo: "Cuenta" }, { campo: "descripcion", titulo: "Descripción" }, { campo: "importe", titulo: "Importe" }]);
      },

      async general() {
        const r = rango.acumulado;
        zona.innerHTML = `${filtrosHtml(r)}<div data-k></div><div class="card" data-t>${cargando()}</div>`;
        conectarRango(r);
        const todas = sumasYSaldos(cuentas, await asientosRango(ctx, r.desde, r.hasta));
        const saldo = (c) => (c.cuenta.startsWith("1") ? c.debe - c.haber : c.haber - c.debe);
        const filas = todas.filter((c) => /^[123](\.|$)/.test(c.cuenta)).map((c) => ({ ...c, importe: saldo(c) }));
        const g = (cod) => { const c = todas.find((x) => x.cuenta === cod); return c ? saldo(c) : 0; };
        const res = (() => { const i = todas.find((c) => c.cuenta === "4"); const e = todas.find((c) => c.cuenta === "5"); return (i ? i.haber - i.debe : 0) - (e ? e.debe - e.haber : 0); })();
        const activo = g("1"), pasivo = g("2"), pn = g("3") + res;
        zona.querySelector("[data-k]").innerHTML = kpis([
          { titulo: "Activo", valor: fmtGs(activo), icono: "wallet" },
          { titulo: "Pasivo", valor: fmtGs(pasivo), icono: "down" },
          { titulo: "Patrimonio neto (con resultado)", valor: fmtGs(pn), icono: "building" },
          { titulo: "Control A − (P + PN)", valor: fmtGs(activo - pasivo - pn), icono: Math.round(activo - pasivo - pn) ? "alert" : "check", tono: Math.round(activo - pasivo - pn) ? "error" : "ok" },
        ]);
        filas.push({ cuenta: "", descripcion: "Resultado del ejercicio (no cerrado)", importe: res, asentable: true });
        filas.push({ cuenta: "", descripcion: "TOTAL PASIVO + PATRIMONIO NETO", importe: pasivo + pn, asentable: false, resultado: true });
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [{ ...colCuenta, formato: (v) => (v ? colCuenta.formato(v) : "") }, colDesc, { titulo: "Importe", campo: "importe", alinear: "der", formato: (v) => fmtNum(v), ordenable: false }],
          filas,
          buscar: false,
          porPagina: 1000,
          filaClase: (f) => (f.resultado ? "fila-resultado" : ""),
          vacio: "No hay movimientos patrimoniales en el rango.",
        });
        csv("balance_general", filas, [{ campo: "cuenta", titulo: "Cuenta" }, { campo: "descripcion", titulo: "Descripción" }, { campo: "importe", titulo: "Importe" }]);
      },
    };

    async function pintar() {
      contenedor.querySelectorAll(".tab").forEach((t) => t.classList.toggle("activo", t.dataset.tab === pestana));
      zona.innerHTML = cargando();
      try {
        await vistas[pestana]();
      } catch (e) {
        zona.innerHTML = estadoVacio("No se pudo armar el libro", traducirError(e));
      }
    }
    contenedor.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
      pestana = t.dataset.tab;
      sessionStorage.setItem("p02:libro", pestana);
      pintar();
    }));
    if (!cuentas.length) {
      zona.innerHTML = estadoVacio("No hay plan de cuentas", "Cargá el plan de cuentas para ver los libros.", '<a class="btn btn-primario" href="#/cuentas">Ir al plan de cuentas</a>');
      return;
    }
    await pintar();
  },
};
