// Existencias por producto y depósito, calculadas de los movimientos de stock que generan las
// facturas confirmadas (compras suman, ventas restan) y de los ajustes manuales.
import { encabezado, boton, renderTabla, kpis, toast, cargando, abrirModal, abrirFormulario, insignia, opciones, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, hoyISO, toCSV, descargarCSV, redondear } from "../utils.js";
import { traducirError } from "../auth.js";

const NOMBRES_ORIGEN = { facturaCompra: "Factura de compra", notaCreditoCompra: "NC de compra", facturaVenta: "Factura de venta", notaCreditoVenta: "NC de venta", ajuste: "Ajuste manual" };

export default {
  async render(contenedor, ctx) {
    const ruta = ctx.rutaEmpresa("movimientosStock");
    let deposito = sessionStorage.getItem("p02:deposito") || "";
    contenedor.innerHTML = `
      ${encabezado("Existencias", "Stock de los productos de tipo <strong>bien</strong>, a partir de las compras y ventas confirmadas y de los ajustes manuales.",
        `${boton("Exportar CSV", { icono: "download", accion: "csv" })}${ctx.puede("inventario.crear") ? boton("Ajuste de stock", { icono: "plus", clase: "btn-primario", accion: "ajuste" }) : ""}`)}
      <div class="filtros card" data-filtros></div>
      <div data-kpis></div>
      <div class="card" data-tabla>${cargando()}</div>`;

    let productos = [], depositos = [], movs = [], filas = [], tabla;
    const nombreDep = (id) => depositos.find((d) => d.id === id)?.nombre || (id ? id : "Sin depósito");

    const calcular = () => {
      const mapa = new Map();
      for (const m of movs) {
        if (deposito && (m.depositoId || "") !== deposito) continue;
        const p = mapa.get(m.productoId) || { entradas: 0, salidas: 0, costoTotal: 0, cantCosto: 0, ultimo: "" };
        const c = Number(m.cantidad) || 0;
        if (c > 0) p.entradas += c; else p.salidas -= c;
        if (c > 0 && m.costo !== null && m.costo !== undefined && m.origen?.tipo === "facturaCompra") { p.costoTotal += c * Number(m.costo); p.cantCosto += c; }
        if (String(m.fecha) > p.ultimo) p.ultimo = m.fecha;
        mapa.set(m.productoId, p);
      }
      filas = productos
        .filter((p) => p.tipo === "bien")
        .map((p) => {
          const x = mapa.get(p.id) || { entradas: 0, salidas: 0, costoTotal: 0, cantCosto: 0, ultimo: "" };
          const saldo = redondear(x.entradas - x.salidas, 3);
          const costo = x.cantCosto ? x.costoTotal / x.cantCosto : Number(p.costo) || 0;
          return { ...p, entradas: x.entradas, salidas: x.salidas, saldo, costoPromedio: redondear(costo, 0), valorizado: redondear(saldo * costo, 0), ultimo: x.ultimo };
        })
        .sort((a, b) => String(a.codigo || a.descripcion).localeCompare(String(b.codigo || b.descripcion), "es", { numeric: true }));
    };

    const pintar = () => {
      calcular();
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: "Productos con stock", valor: fmtNum(filas.filter((f) => f.saldo > 0).length), icono: "box" },
        { titulo: "Sin stock o negativo", valor: fmtNum(filas.filter((f) => f.saldo <= 0).length), icono: "alert", tono: filas.some((f) => f.saldo < 0) ? "error" : "neutro" },
        { titulo: "Valorizado (costo promedio)", valor: fmtGs(filas.reduce((s, f) => s + Math.max(0, f.valorizado), 0)), icono: "wallet", tono: "info" },
      ]);
      const opts = {
        columnas: [
          { titulo: "Código", campo: "codigo", clase: "mono" },
          { titulo: "Producto", campo: "descripcion" },
          { titulo: "Unidad", campo: "unidad" },
          { titulo: "Entradas", campo: "entradas", alinear: "der", formato: (v) => fmtNum(v, 2).replace(/,00$/, "") },
          { titulo: "Salidas", campo: "salidas", alinear: "der", formato: (v) => fmtNum(v, 2).replace(/,00$/, "") },
          { titulo: "Saldo", campo: "saldo", alinear: "der", formato: (v) => (v < 0 ? `<span class="texto-error">${fmtNum(v, 2).replace(/,00$/, "")}</span>` : `<strong>${fmtNum(v, 2).replace(/,00$/, "")}</strong>`) },
          { titulo: "Costo prom.", campo: "costoPromedio", alinear: "der", formato: (v) => fmtNum(v) },
          { titulo: "Valorizado", campo: "valorizado", alinear: "der", formato: (v) => fmtNum(v), total: true },
          { titulo: "Último mov.", campo: "ultimo", formato: (v) => (v ? fmtFecha(v) : "—") },
        ],
        filas,
        totales: true,
        vacio: productos.some((p) => p.tipo === "bien") ? "Sin movimientos." : "No hay productos de tipo bien (Maestros → Productos y servicios).",
        acciones: [
          { icono: "list", titulo: "Kardex", onClick: (p) => kardex(p) },
          ...(ctx.puede("inventario.crear") ? [{ icono: "edit", titulo: "Ajustar stock", onClick: (p) => ajuste(p) }] : []),
        ],
        alClick: (p) => kardex(p),
      };
      if (!tabla) tabla = renderTabla(contenedor.querySelector("[data-tabla]"), opts);
      else tabla.setFilas(filas);
    };

    const cargar = async () => {
      [productos, depositos, movs] = await Promise.all([
        ctx.db.listar(ctx.rutaEmpresa("productos")),
        ctx.db.listar(ctx.rutaEmpresa("depositos")).catch(() => []),
        ctx.db.listar(ruta, { fresco: true }),
      ]);
      movs = movs.filter((m) => !m.anulado);
      contenedor.querySelector("[data-filtros]").innerHTML = `<label>Depósito <select data-dep>${opciones(depositos.map((d) => ({ value: d.id, label: d.nombre })), deposito, { vacio: "Todos los depósitos" })}</select></label><span class="ayuda flex-1">El costo promedio pondera las compras confirmadas; si un producto no tiene compras se usa el costo de su ficha.</span>`;
      contenedor.querySelector("[data-dep]").addEventListener("change", (e) => {
        deposito = e.target.value;
        sessionStorage.setItem("p02:deposito", deposito);
        pintar();
      });
      pintar();
    };

    function kardex(p) {
      let saldo = 0;
      const lista = movs
        .filter((m) => m.productoId === p.id && (!deposito || (m.depositoId || "") === deposito))
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
        .map((m) => { saldo += Number(m.cantidad) || 0; return { ...m, saldo: redondear(saldo, 3) }; });
      const cont = document.createElement("div");
      abrirModal({ titulo: `Kardex · ${p.codigo ? `${p.codigo} · ` : ""}${p.descripcion}`, ancho: "xl", contenido: cont, acciones: [{ texto: "Cerrar" }] });
      renderTabla(cont, {
        columnas: [
          { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
          { titulo: "Origen", valor: (m) => `${NOMBRES_ORIGEN[m.origen?.tipo] || m.origen?.tipo || ""} ${m.origen?.numero || ""}`.trim() },
          { titulo: "Depósito", valor: (m) => nombreDep(m.depositoId) },
          { titulo: "Detalle", valor: (m) => m.motivo || m.descripcion || "" },
          { titulo: "Entrada", valor: (m) => (m.cantidad > 0 ? m.cantidad : 0), alinear: "der", formato: (v) => (v ? fmtNum(v, 2).replace(/,00$/, "") : "") },
          { titulo: "Salida", valor: (m) => (m.cantidad < 0 ? -m.cantidad : 0), alinear: "der", formato: (v) => (v ? fmtNum(v, 2).replace(/,00$/, "") : "") },
          { titulo: "Saldo", campo: "saldo", alinear: "der", formato: (v) => fmtNum(v, 2).replace(/,00$/, "") },
        ],
        filas: lista,
        vacio: "Sin movimientos.",
      });
    }

    function ajuste(prod = null) {
      const bienes = productos.filter((p) => p.tipo === "bien" && p.activo !== false);
      if (!bienes.length) return toast("No hay productos de tipo bien.", "aviso");
      abrirFormulario({
        titulo: "Ajuste de stock",
        campos: [
          { nombre: "productoId", etiqueta: "Producto", tipo: "select", requerido: true, ancho: 2, opciones: bienes.map((p) => ({ value: p.id, label: `${p.codigo ? `${p.codigo} · ` : ""}${p.descripcion}` })) },
          { nombre: "depositoId", etiqueta: "Depósito", tipo: "select", opciones: depositos.map((d) => ({ value: d.id, label: d.nombre })), vacio: "Sin depósito" },
          { nombre: "fecha", etiqueta: "Fecha", tipo: "date", requerido: true },
          { nombre: "sentido", etiqueta: "Tipo", tipo: "select", requerido: true, opciones: [{ value: "1", label: "Entrada (suma)" }, { value: "-1", label: "Salida (resta)" }] },
          { nombre: "cantidad", etiqueta: "Cantidad", tipo: "numero", requerido: true, min: 0, validar: (v) => (Number(v) > 0 ? "" : "Debe ser mayor a cero.") },
          { nombre: "costo", etiqueta: "Costo unitario (opcional)", tipo: "dinero" },
          { nombre: "motivo", etiqueta: "Motivo", requerido: true, ancho: 2, placeholder: "Ej.: inventario físico, rotura, muestra" },
        ],
        valores: { productoId: prod?.id || "", depositoId: deposito, fecha: hoyISO(), sentido: "1" },
        alGuardar: async (d) => {
          const p = productos.find((x) => x.id === d.productoId);
          await ctx.db.guardar(ruta, {
            fecha: d.fecha, periodo: d.fecha.slice(0, 7), productoId: d.productoId, descripcion: p?.descripcion || "", depositoId: d.depositoId || "",
            cantidad: Number(d.sentido) * Number(d.cantidad), costo: d.costo ? Number(d.costo) : null, motivo: d.motivo, origen: { tipo: "ajuste", id: "", numero: "" },
          });
          toast("Ajuste registrado.");
          await cargar();
        },
      });
    }

    contenedor.querySelector('[data-accion="ajuste"]')?.addEventListener("click", () => ajuste());
    contenedor.querySelector('[data-accion="csv"]').addEventListener("click", () => {
      if (!filas.length) return toast("No hay datos.", "aviso");
      descargarCSV(`existencias_${ctx.empresa.ruc || ctx.empresa.id}_${hoyISO()}.csv`, toCSV(filas, [
        { campo: "codigo", titulo: "Código" }, { campo: "descripcion", titulo: "Producto" }, { campo: "unidad", titulo: "Unidad" }, { campo: "entradas", titulo: "Entradas" },
        { campo: "salidas", titulo: "Salidas" }, { campo: "saldo", titulo: "Saldo" }, { campo: "costoPromedio", titulo: "Costo promedio" }, { campo: "valorizado", titulo: "Valorizado" },
      ]));
    });
    try {
      await cargar();
    } catch (e) {
      contenedor.querySelector("[data-tabla]").innerHTML = estadoVacio("No se pudo cargar", traducirError(e));
    }
  },
};
