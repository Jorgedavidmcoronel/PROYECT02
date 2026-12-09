// Libros fiscales del periodo: Libro IVA ventas y compras, resumen de IVA, archivo RG 90 y
// retenciones emitidas. Todo en guaraníes, a partir de las facturas confirmadas.
import { encabezado, boton, renderTabla, kpis, toast, cargando, icon, insignia, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, formatearRuc, toCSV, descargarCSV, descargar, crearZip, redondear } from "../utils.js";
import { libroIVA, resumenIVA, filaRG90, validarRG90, COLUMNAS_RG90, nombreArchivoRG90 } from "../erp/fiscal.js";
import { RG90_DEFECTO } from "../config.js";
import { traducirError } from "../auth.js";

const PESTANAS = [
  { id: "ventas", texto: "Libro IVA Ventas", icono: "receipt" },
  { id: "compras", texto: "Libro IVA Compras", icono: "cart" },
  { id: "resumen", texto: "Resumen IVA", icono: "shield" },
  { id: "rg90", texto: "RG 90 Marangatu", icono: "upload" },
  { id: "retenciones", texto: "Retenciones emitidas", icono: "file" },
];

const gs = (m, d) => redondear((Number(m) || 0) * (d.moneda && d.moneda !== "PYG" ? Number(d.cotizacion) || 1 : 1), 0);

const COLS_LIBRO = [
  { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
  { titulo: "Comprobante", campo: "tipoNombre", formato: (v, r) => `${esc(v)}<br><span class="mono">${esc(r?.numero || "")}</span>` , buscar: (r) => `${r.tipoNombre} ${r.numero}` },
  { titulo: "Timbrado", campo: "timbrado", clase: "mono" },
  { titulo: "RUC", valor: (r) => (r.dv !== "" && r.dv !== null && r.dv !== undefined ? formatearRuc(r.ruc, r.dv) : r.ruc), clase: "mono" },
  { titulo: "Razón social", campo: "razonSocial" },
  { titulo: "Gravado 10%", campo: "gravado10", alinear: "der", formato: (v) => fmtNum(v), total: true },
  { titulo: "IVA 10%", campo: "iva10", alinear: "der", formato: (v) => fmtNum(v), total: true },
  { titulo: "Gravado 5%", campo: "gravado5", alinear: "der", formato: (v) => fmtNum(v), total: true },
  { titulo: "IVA 5%", campo: "iva5", alinear: "der", formato: (v) => fmtNum(v), total: true },
  { titulo: "Exenta", campo: "exenta", alinear: "der", formato: (v) => fmtNum(v), total: true },
  { titulo: "Total", campo: "total", alinear: "der", formato: (v) => fmtNum(v), total: true },
];

const CSV_LIBRO = [
  { campo: "fecha", titulo: "Fecha" }, { campo: "tipoNombre", titulo: "Comprobante" }, { campo: "numero", titulo: "Número" }, { campo: "timbrado", titulo: "Timbrado" },
  { campo: "ruc", titulo: "RUC" }, { campo: "dv", titulo: "DV" }, { campo: "razonSocial", titulo: "Razón social" }, { campo: "condicion", titulo: "Condición" },
  { campo: "gravado10", titulo: "Gravado 10%" }, { campo: "iva10", titulo: "IVA 10%" }, { campo: "gravado5", titulo: "Gravado 5%" }, { campo: "iva5", titulo: "IVA 5%" },
  { campo: "exenta", titulo: "Exenta" }, { campo: "total", titulo: "Total" },
];

export default {
  async render(contenedor, ctx) {
    let pestana = sessionStorage.getItem("p02:fiscal") || "ventas";
    const exporta = ctx.puede("fiscal.exportar");
    const rg = { ...RG90_DEFECTO, ...(ctx.params.rg90 || {}) };
    const sufijo = ctx.empresa.ruc || ctx.empresa.id;
    contenedor.innerHTML = `
      ${encabezado("Libro IVA y RG 90", `Periodo <strong>${esc(fmtPeriodo(ctx.periodo))}</strong>. Incluye sólo facturas y notas de crédito confirmadas; las notas de crédito restan.`)}
      <div class="tabs tabs-scroll">${PESTANAS.map((p) => `<button class="tab" data-tab="${p.id}">${icon(p.icono)}<span>${esc(p.texto)}</span></button>`).join("")}</div>
      <div data-zona></div>`;
    const zona = contenedor.querySelector("[data-zona]");
    let datos = null;
    const cargarDatos = async () => {
      if (datos) return datos;
      const [ventas, compras, cobros, retenciones] = await Promise.all([
        ctx.moduloActivo("ventas") ? libroIVA(ctx, "venta", ctx.periodo) : [],
        ctx.moduloActivo("compras") ? libroIVA(ctx, "compra", ctx.periodo) : [],
        ctx.moduloActivo("tesoreria") ? ctx.db.listar(ctx.rutaEmpresa("cobros")).catch(() => []) : [],
        ctx.moduloActivo("tesoreria") ? ctx.db.listar(ctx.rutaEmpresa("retenciones")).catch(() => []) : [],
      ]);
      const retRecibidas = cobros.filter((c) => c.estado === "emitido" && c.periodo === ctx.periodo).reduce((s, c) => s + gs(c.totales?.retIva, c), 0);
      datos = { ventas, compras, retRecibidas, retenciones: retenciones.filter((r) => r.periodo === ctx.periodo).sort((a, b) => String(a.numero).localeCompare(String(b.numero))) };
      return datos;
    };

    const libro = async (lado) => {
      const d = await cargarDatos();
      const filas = lado === "venta" ? d.ventas : d.compras;
      zona.innerHTML = `<div class="filtros card"><span class="ayuda flex-1">${filas.length} comprobante(s) · total ${fmtGs(filas.reduce((s, r) => s + r.total, 0))}</span>${exporta ? boton("Exportar CSV", { icono: "download", accion: "csv" }) : ""}</div><div class="card" data-t></div>`;
      renderTabla(zona.querySelector("[data-t]"), { columnas: COLS_LIBRO, filas, totales: true, porPagina: 1000, filaClase: (r) => (r.signo < 0 ? "fila-error" : ""), vacio: "No hay comprobantes confirmados en el periodo." });
      zona.querySelector('[data-accion="csv"]')?.addEventListener("click", () => {
        if (!filas.length) return toast("No hay comprobantes.", "aviso");
        descargarCSV(`libro_iva_${lado === "venta" ? "ventas" : "compras"}_${sufijo}_${ctx.periodo}.csv`, toCSV(filas, CSV_LIBRO, rg.separador || ";"));
      });
    };

    const vistas = {
      ventas: () => libro("venta"),
      compras: () => libro("compra"),

      async resumen() {
        const d = await cargarDatos();
        const r = resumenIVA(d.compras, d.ventas, d.retRecibidas);
        zona.innerHTML = `${kpis([
          { titulo: "IVA débito (ventas)", valor: fmtGs(r.debito), icono: "up", tono: "info" },
          { titulo: "IVA crédito (compras)", valor: fmtGs(r.credito), icono: "down", tono: "info" },
          { titulo: "Retenciones recibidas", valor: fmtGs(r.retencionesRecibidas), icono: "shield" },
          { titulo: r.saldo >= 0 ? "Saldo a pagar" : "Saldo a favor", valor: fmtGs(Math.abs(r.saldo)), icono: "wallet", tono: r.saldo >= 0 ? "aviso" : "ok" },
        ])}<div class="card" data-t></div><p class="ayuda">Resumen orientativo para el formulario 120. Verificá los rubros con la normativa vigente de la DNIT antes de presentar. Sólo se consideran los comprobantes marcados como "imputa IVA".</p>`;
        const filas = [
          { concepto: "Ventas gravadas 10% (IVA incluido)", importe: r.ventasGravadas10 },
          { concepto: "Ventas gravadas 5% (IVA incluido)", importe: r.ventasGravadas5 },
          { concepto: "Ventas exentas", importe: r.ventasExentas },
          { concepto: "IVA débito fiscal", importe: r.debito, grupo: true },
          { concepto: "Compras gravadas 10% (IVA incluido)", importe: r.comprasGravadas10 },
          { concepto: "Compras gravadas 5% (IVA incluido)", importe: r.comprasGravadas5 },
          { concepto: "Compras exentas", importe: r.comprasExentas },
          { concepto: "IVA crédito fiscal", importe: r.credito, grupo: true },
          { concepto: "Retenciones de IVA recibidas", importe: r.retencionesRecibidas },
          { concepto: r.saldo >= 0 ? "SALDO A PAGAR" : "SALDO A FAVOR DEL CONTRIBUYENTE", importe: Math.abs(r.saldo), resultado: true },
        ];
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [{ titulo: "Concepto", campo: "concepto", ordenable: false }, { titulo: "Importe", campo: "importe", alinear: "der", formato: (v) => fmtNum(v), ordenable: false }],
          filas, buscar: false, filaClase: (f) => (f.resultado ? "fila-resultado" : f.grupo ? "fila-grupo" : ""),
        });
      },

      async rg90() {
        const d = await cargarDatos();
        const todos = [...d.ventas.map((r) => ({ ...r, lado: "venta" })), ...d.compras.map((r) => ({ ...r, lado: "compra" }))];
        const conErrores = todos.map((r) => ({ ...r, errores: validarRG90(r) })).filter((r) => r.errores.length);
        const nombre = nombreArchivoRG90(rg.nombreArchivo, ctx.empresa, ctx.periodo);
        zona.innerHTML = `
          ${kpis([
            { titulo: "Ventas", valor: fmtNum(d.ventas.length), icono: "receipt" },
            { titulo: "Compras", valor: fmtNum(d.compras.length), icono: "cart" },
            { titulo: "Con errores", valor: fmtNum(conErrores.length), icono: conErrores.length ? "alert" : "check", tono: conErrores.length ? "error" : "ok" },
          ])}
          <div class="filtros card">
            <span class="ayuda flex-1">Archivo: <span class="mono">${esc(nombre)}.zip</span> · separador "${esc(rg.separador)}" · ${rg.encabezado ? "con" : "sin"} encabezado (Configuración → Libros fiscales).</span>
            ${exporta ? `${boton("Sólo ventas", { icono: "download", accion: "ventas" })}${boton("Sólo compras", { icono: "download", accion: "compras" })}${boton("Generar archivo", { icono: "upload", clase: "btn-primario", accion: "todo" })}` : `<span class="ayuda">Tu usuario no tiene permiso para exportar.</span>`}
          </div>
          <div class="card" data-t></div>`;
        if (conErrores.length) {
          renderTabla(zona.querySelector("[data-t]"), {
            columnas: [
              { titulo: "Lado", campo: "lado", formato: (v) => insignia(v === "venta" ? "Venta" : "Compra", "neutro") },
              { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
              { titulo: "Número", campo: "numero", clase: "mono" },
              { titulo: "Razón social", campo: "razonSocial" },
              { titulo: "Errores", valor: (r) => r.errores.join(" · "), formato: (v) => `<span class="texto-error">${esc(v)}</span>` },
            ],
            filas: conErrores,
          });
        } else zona.querySelector("[data-t]").innerHTML = `<div class="alerta alerta-ok">${icon("check")}<span>Todos los comprobantes del periodo pasan la validación.</span></div>`;
        const exportar = (lista, suf = "") => {
          if (!lista.length) return toast("No hay comprobantes para exportar.", "aviso");
          if (lista.some((r) => validarRG90(r).length)) toast("Hay comprobantes con errores: Marangatu puede rechazar el archivo.", "aviso", 6000);
          const csv = toCSV(lista.map((r) => filaRG90(r, r.lado, rg)), COLUMNAS_RG90, rg.separador || ";", Boolean(rg.encabezado));
          const archivo = `${nombre}${suf}`;
          descargar(`${archivo}.zip`, crearZip([{ nombre: `${archivo}.csv`, datos: csv }]));
          toast(`Archivo generado con ${lista.length} comprobantes.`);
        };
        zona.querySelector('[data-accion="todo"]')?.addEventListener("click", () => exportar(todos));
        zona.querySelector('[data-accion="ventas"]')?.addEventListener("click", () => exportar(todos.filter((r) => r.lado === "venta"), "_VENTAS"));
        zona.querySelector('[data-accion="compras"]')?.addEventListener("click", () => exportar(todos.filter((r) => r.lado === "compra"), "_COMPRAS"));
      },

      async retenciones() {
        const d = await cargarDatos();
        const filas = d.retenciones.map((r) => ({ ...r, retIvaGs: gs(r.retIva, r), retRentaGs: gs(r.retRenta, r), totalGs: gs(r.total, r) }));
        const vigentes = filas.filter((r) => r.estado !== "anulado");
        zona.innerHTML = `${kpis([
          { titulo: "Comprobantes", valor: fmtNum(vigentes.length), icono: "file" },
          { titulo: "Retención IVA", valor: fmtGs(vigentes.reduce((s, r) => s + r.retIvaGs, 0)), icono: "shield" },
          { titulo: "Retención renta", valor: fmtGs(vigentes.reduce((s, r) => s + r.retRentaGs, 0)), icono: "shield" },
        ])}<div class="filtros card"><span class="ayuda flex-1">Retenciones practicadas a proveedores al confirmar pagos.</span>${exporta ? boton("Exportar CSV", { icono: "download", accion: "csv" }) : ""}</div><div class="card" data-t></div>`;
        renderTabla(zona.querySelector("[data-t]"), {
          columnas: [
            { titulo: "Número", campo: "numero", clase: "mono" },
            { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
            { titulo: "Proveedor", campo: "terceroNombre" },
            { titulo: "RUC", campo: "terceroRuc", clase: "mono" },
            { titulo: "Facturas", valor: (r) => (r.detalle || []).map((x) => x.numero).join(", ") },
            { titulo: "Pago", campo: "pagoNumero", clase: "mono" },
            { titulo: "Estado", campo: "estado", formato: (v) => insignia(v === "anulado" ? "Anulada" : "Emitida", v === "anulado" ? "error" : "ok") },
            { titulo: "Ret. IVA", campo: "retIvaGs", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Ret. renta", campo: "retRentaGs", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Total", campo: "totalGs", alinear: "der", formato: (v) => fmtNum(v), total: true },
          ],
          filas,
          totales: true,
          vacio: "No hay retenciones emitidas en el periodo.",
        });
        zona.querySelector('[data-accion="csv"]')?.addEventListener("click", () => {
          if (!filas.length) return toast("No hay retenciones.", "aviso");
          descargarCSV(`retenciones_${sufijo}_${ctx.periodo}.csv`, toCSV(filas, [
            { campo: "numero", titulo: "Número" }, { campo: "timbrado", titulo: "Timbrado" }, { campo: "fecha", titulo: "Fecha" }, { campo: "terceroNombre", titulo: "Proveedor" },
            { campo: "terceroRuc", titulo: "RUC" }, { campo: "estado", titulo: "Estado" }, { campo: "retIvaGs", titulo: "Retención IVA" }, { campo: "retRentaGs", titulo: "Retención renta" }, { campo: "totalGs", titulo: "Total" },
          ], rg.separador || ";"));
        });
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
      sessionStorage.setItem("p02:fiscal", pestana);
      pintar();
    }));
    await pintar();
  },
};
