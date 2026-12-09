// Reportes de gestión: cuentas a pagar y a cobrar con antigüedad, compras y ventas por tercero,
// ventas por producto, pedidos pendientes y flujo de vencimientos. Importes en guaraníes.
import { encabezado, boton, renderTabla, kpis, toast, cargando, icon, insignia, estadoVacio, abrirModal } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, hoyISO, diasEntre, toCSV, descargarCSV, redondear } from "../utils.js";
import { TIPOS_DOC } from "../config.js";
import { estadoInfo } from "../erp/documentos.js";
import { traducirError } from "../auth.js";

const PESTANAS = [
  { id: "cxp", texto: "Cuentas a pagar", icono: "send", modulo: "compras" },
  { id: "cxc", texto: "Cuentas a cobrar", icono: "dollar", modulo: "ventas" },
  { id: "compras", texto: "Compras por proveedor", icono: "cart", modulo: "compras" },
  { id: "ventas", texto: "Ventas por cliente", icono: "receipt", modulo: "ventas" },
  { id: "productos", texto: "Ventas por producto", icono: "box", modulo: "ventas" },
  { id: "pedidos", texto: "Pedidos pendientes", icono: "file", modulo: null },
  { id: "flujo", texto: "Flujo de vencimientos", icono: "calendar", modulo: null },
];

const CONFIRMADOS = ["emitido", "pagadoParcial", "pagado"];
const gs = (m, d) => redondear((Number(m) || 0) * (d?.moneda && d.moneda !== "PYG" ? Number(d.cotizacion) || 1 : 1), 0);
const signo = (d) => TIPOS_DOC[d.tipo]?.signo || 1;
const TRAMOS = [
  { id: "porVencer", titulo: "Por vencer", ok: (d) => d <= 0 },
  { id: "t30", titulo: "1-30 días", ok: (d) => d >= 1 && d <= 30 },
  { id: "t60", titulo: "31-60", ok: (d) => d >= 31 && d <= 60 },
  { id: "t90", titulo: "61-90", ok: (d) => d >= 61 && d <= 90 },
  { id: "mas90", titulo: "+90", ok: (d) => d > 90 },
];

export default {
  async render(contenedor, ctx) {
    const visibles = PESTANAS.filter((p) => !p.modulo || ctx.moduloActivo(p.modulo));
    if (!visibles.length) {
      contenedor.innerHTML = estadoVacio("Sin reportes", "Activá Compras o Ventas para ver reportes.");
      return;
    }
    let pestana = sessionStorage.getItem("p02:reporte");
    if (!visibles.some((p) => p.id === pestana)) pestana = visibles[0].id;
    const exporta = ctx.puede("reportes.exportar");
    const [pa, pm] = ctx.periodo.split("-").map(Number);
    const rango = { desde: `${ctx.periodo}-01`, hasta: `${ctx.periodo}-${String(new Date(pa, pm, 0).getDate()).padStart(2, "0")}` };
    contenedor.innerHTML = `
      ${encabezado("Reportes", "Información de gestión en guaraníes (los documentos en otra moneda se convierten con su cotización).")}
      <div class="tabs tabs-scroll">${visibles.map((p) => `<button class="tab" data-tab="${p.id}">${icon(p.icono)}<span>${esc(p.texto)}</span></button>`).join("")}</div>
      <div data-zona></div>`;
    const zona = contenedor.querySelector("[data-zona]");
    const cache = {};
    const leer = async (col) => (cache[col] ||= ctx.db.listar(ctx.rutaEmpresa(col)).catch(() => []));
    const sufijo = ctx.empresa.ruc || ctx.empresa.id;

    const barra = (texto, conRango = false) => `
      <div class="filtros card">
        ${conRango ? `<label>Desde <input type="date" data-desde value="${rango.desde}"></label><label>Hasta <input type="date" data-hasta value="${rango.hasta}"></label>` : ""}
        <span class="ayuda flex-1">${texto}</span>
        ${exporta ? boton("Exportar CSV", { icono: "download", accion: "csv" }) : ""}
      </div>`;
    const conectar = (filas, columnas, nombre) => {
      zona.querySelector("[data-desde]")?.addEventListener("change", (e) => { rango.desde = e.target.value; pintar(); });
      zona.querySelector("[data-hasta]")?.addEventListener("change", (e) => { rango.hasta = e.target.value; pintar(); });
      zona.querySelector('[data-accion="csv"]')?.addEventListener("click", () => {
        if (!filas.length) return toast("No hay datos para exportar.", "aviso");
        descargarCSV(`${nombre}_${sufijo}_${hoyISO()}.csv`, toCSV(filas, columnas.map((c) => ({ titulo: c.titulo, campo: c.campo, valor: c.valor }))));
      });
    };

    // Antigüedad de saldos por tercero.
    async function antiguedad(coleccion, rotulo) {
      const hoy = hoyISO();
      const docs = (await leer(coleccion)).filter((d) => CONFIRMADOS.includes(d.estado) && Math.abs(Number(d.saldo) || 0) > 0);
      const mapa = new Map();
      for (const d of docs) {
        const t = mapa.get(d.terceroId) || { terceroId: d.terceroId, tercero: d.terceroNombre || "", docs: [], total: 0, ...Object.fromEntries(TRAMOS.map((x) => [x.id, 0])) };
        const saldo = signo(d) * gs(d.saldo, d);
        const dias = diasEntre(d.vencimiento || d.fecha, hoy);
        const tramo = TRAMOS.find((x) => x.ok(dias));
        t[tramo.id] += saldo;
        t.total += saldo;
        t.docs.push({ ...d, saldoGs: saldo, dias });
        mapa.set(d.terceroId, t);
      }
      const filas = [...mapa.values()].sort((a, b) => b.total - a.total);
      const vencido = filas.reduce((s, f) => s + f.total - f.porVencer, 0);
      const total = filas.reduce((s, f) => s + f.total, 0);
      const columnas = [
        { titulo: rotulo, campo: "tercero" },
        { titulo: "Docs.", valor: (f) => f.docs.length, alinear: "der" },
        ...TRAMOS.map((x) => ({ titulo: x.titulo, campo: x.id, alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), total: true })),
        { titulo: "Total", campo: "total", alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>`, total: true },
      ];
      zona.innerHTML = `${kpis([
        { titulo: "Saldo total", valor: fmtGs(total), icono: "wallet", tono: "info" },
        { titulo: "Vencido", valor: fmtGs(vencido), icono: "alert", tono: vencido > 0 ? "error" : "ok", detalle: total ? `${Math.round((vencido / total) * 100)}% del saldo` : "" },
        { titulo: `${rotulo}s con saldo`, valor: fmtNum(filas.length), icono: "users" },
      ])}${barra("Antigüedad según la fecha de vencimiento de cada factura. Hacé clic en una fila para ver el detalle.")}<div class="card" data-t></div>`;
      renderTabla(zona.querySelector("[data-t]"), { columnas, filas, totales: true, vacio: "No hay saldos pendientes.", alClick: (f) => detalleSaldos(f, rotulo) });
      conectar(filas, columnas, coleccion === "facturasCompra" ? "cuentas_a_pagar" : "cuentas_a_cobrar");
    }

    function detalleSaldos(f, rotulo) {
      const cont = document.createElement("div");
      abrirModal({ titulo: `${rotulo}: ${f.tercero}`, ancho: "lg", contenido: cont, acciones: [{ texto: "Cerrar" }] });
      renderTabla(cont, {
        columnas: [
          { titulo: "Comprobante", valor: (d) => `${TIPOS_DOC[d.tipo]?.nombre || d.tipo} ${d.numero || ""}` },
          { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
          { titulo: "Vence", campo: "vencimiento", formato: fmtFecha },
          { titulo: "Días", campo: "dias", alinear: "der", formato: (v) => (v > 0 ? `<span class="texto-error">${v}</span>` : String(v)) },
          { titulo: "Saldo Gs.", campo: "saldoGs", alinear: "der", formato: (v) => fmtNum(v), total: true },
        ],
        filas: f.docs.sort((a, b) => String(a.vencimiento).localeCompare(String(b.vencimiento))),
        totales: true,
        buscar: false,
      });
    }

    // Compras o ventas agrupadas por tercero en el rango.
    async function porTercero(coleccion, rotulo) {
      const docs = (await leer(coleccion)).filter((d) => CONFIRMADOS.includes(d.estado) && d.fecha >= rango.desde && d.fecha <= rango.hasta);
      const mapa = new Map();
      for (const d of docs) {
        const s = signo(d);
        const t = mapa.get(d.terceroId) || { tercero: d.terceroNombre || "", ruc: d.terceroRuc || "", cantidad: 0, base: 0, iva: 0, total: 0 };
        t.cantidad += 1;
        t.base += s * gs(d.totales?.base, d);
        t.iva += s * gs(d.totales?.iva, d);
        t.total += s * gs(d.totales?.total ?? d.total, d);
        mapa.set(d.terceroId, t);
      }
      const filas = [...mapa.values()].sort((a, b) => b.total - a.total);
      const total = filas.reduce((s, f) => s + f.total, 0);
      const columnas = [
        { titulo: rotulo, campo: "tercero" },
        { titulo: "RUC", campo: "ruc", clase: "mono" },
        { titulo: "Comprob.", campo: "cantidad", alinear: "der" },
        { titulo: "Neto (sin IVA)", campo: "base", alinear: "der", formato: (v) => fmtNum(v), total: true },
        { titulo: "IVA", campo: "iva", alinear: "der", formato: (v) => fmtNum(v), total: true },
        { titulo: "Total", campo: "total", alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>`, total: true },
        { titulo: "% del total", valor: (f) => (total ? (f.total / total) * 100 : 0), alinear: "der", formato: (v) => `${fmtNum(v, 1)}%` },
      ];
      zona.innerHTML = `${barra("Facturas confirmadas en el rango; las notas de crédito restan.", true)}<div class="card" data-t></div>`;
      renderTabla(zona.querySelector("[data-t]"), { columnas, filas, totales: true, vacio: "Sin comprobantes en el rango." });
      conectar(filas, columnas, coleccion === "facturasCompra" ? "compras_por_proveedor" : "ventas_por_cliente");
    }

    const vistas = {
      cxp: () => antiguedad("facturasCompra", "Proveedor"),
      cxc: () => antiguedad("facturasVenta", "Cliente"),
      compras: () => porTercero("facturasCompra", "Proveedor"),
      ventas: () => porTercero("facturasVenta", "Cliente"),

      async productos() {
        const docs = (await leer("facturasVenta")).filter((d) => CONFIRMADOS.includes(d.estado) && d.fecha >= rango.desde && d.fecha <= rango.hasta);
        const mapa = new Map();
        for (const d of docs) for (const l of d.lineas || []) {
          const s = signo(d);
          const k = l.productoId || `txt:${l.descripcion}`;
          const p = mapa.get(k) || { codigo: l.codigo || "", descripcion: l.descripcion || "", cantidad: 0, base: 0, total: 0 };
          p.cantidad += s * (Number(l.cantidad) || 0);
          p.base += s * gs(l.base, d);
          p.total += s * gs(l.total, d);
          mapa.set(k, p);
        }
        const filas = [...mapa.values()].map((p) => ({ ...p, precioPromedio: p.cantidad ? p.total / p.cantidad : 0 })).sort((a, b) => b.total - a.total);
        const columnas = [
          { titulo: "Código", campo: "codigo", clase: "mono" },
          { titulo: "Producto o servicio", campo: "descripcion" },
          { titulo: "Cantidad", campo: "cantidad", alinear: "der", formato: (v) => fmtNum(v, 2).replace(/,00$/, "") },
          { titulo: "Precio prom.", campo: "precioPromedio", alinear: "der", formato: (v) => fmtNum(v) },
          { titulo: "Neto (sin IVA)", campo: "base", alinear: "der", formato: (v) => fmtNum(v), total: true },
          { titulo: "Total", campo: "total", alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>`, total: true },
        ];
        zona.innerHTML = `${barra("Líneas de facturas de venta confirmadas en el rango.", true)}<div class="card" data-t></div>`;
        renderTabla(zona.querySelector("[data-t]"), { columnas, filas, totales: true, vacio: "Sin ventas en el rango." });
        conectar(filas, columnas, "ventas_por_producto");
      },

      async pedidos() {
        const fuentes = [
          ...(ctx.moduloActivo("compras") ? [{ col: "pedidosCompra", lado: "Compra" }] : []),
          ...(ctx.moduloActivo("ventas") ? [{ col: "pedidosVenta", lado: "Venta" }] : []),
        ];
        const filas = [];
        for (const f of fuentes) for (const d of await leer(f.col)) {
          if (!["aprobado", "parcial", "pendiente"].includes(d.estado)) continue;
          for (const l of d.lineas || []) {
            const pendiente = (Number(l.cantidad) || 0) - (Number(l.atendida) || 0);
            if (pendiente <= 0) continue;
            filas.push({ lado: f.lado, numero: d.numero, fecha: d.fecha, estado: d.estado, tercero: d.terceroNombre || "", descripcion: l.descripcion, pedida: l.cantidad, atendida: Number(l.atendida) || 0, pendiente, importe: gs((Number(l.precio) || 0) * pendiente * (1 - (Number(l.descuento) || 0) / 100), d), dias: diasEntre(d.fecha, hoyISO()) });
          }
        }
        filas.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        const columnas = [
          { titulo: "Tipo", campo: "lado", formato: (v) => insignia(v, v === "Compra" ? "info" : "acento") },
          { titulo: "Pedido", campo: "numero", clase: "mono" },
          { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
          { titulo: "Estado", campo: "estado", formato: (v) => insignia(estadoInfo(v).nombre, estadoInfo(v).tono) },
          { titulo: "Tercero", campo: "tercero" },
          { titulo: "Ítem", campo: "descripcion" },
          { titulo: "Pedido", campo: "pedida", alinear: "der" },
          { titulo: "Atendido", campo: "atendida", alinear: "der" },
          { titulo: "Pendiente", campo: "pendiente", alinear: "der", formato: (v) => `<strong>${fmtNum(v, 2).replace(/,00$/, "")}</strong>` },
          { titulo: "Importe pend.", campo: "importe", alinear: "der", formato: (v) => fmtNum(v), total: true },
          { titulo: "Antigüedad", campo: "dias", alinear: "der", formato: (v) => `${v} d` },
        ];
        zona.innerHTML = `${kpis([
          { titulo: "Pendiente de recibir (compras)", valor: fmtGs(filas.filter((f) => f.lado === "Compra").reduce((s, f) => s + f.importe, 0)), icono: "cart" },
          { titulo: "Pendiente de facturar (ventas)", valor: fmtGs(filas.filter((f) => f.lado === "Venta").reduce((s, f) => s + f.importe, 0)), icono: "receipt" },
        ])}${barra("Líneas de pedidos aprobados o en aprobación que todavía no se facturaron por completo.")}<div class="card" data-t></div>`;
        renderTabla(zona.querySelector("[data-t]"), { columnas, filas, totales: true, vacio: "No hay pedidos pendientes." });
        conectar(filas, columnas, "pedidos_pendientes");
      },

      async flujo() {
        const hoy = hoyISO();
        const lunes = new Date(`${hoy}T12:00:00`);
        lunes.setDate(lunes.getDate() - ((lunes.getDay() + 6) % 7));
        const semanas = Array.from({ length: 8 }, (_, i) => {
          const d = new Date(lunes);
          d.setDate(d.getDate() + i * 7);
          const fin = new Date(d);
          fin.setDate(fin.getDate() + 6);
          return { desde: d.toISOString().slice(0, 10), hasta: fin.toISOString().slice(0, 10), pagar: 0, cobrar: 0 };
        });
        const vencidoAntes = { pagar: 0, cobrar: 0 };
        const sumar = async (col, campo) => {
          if (!ctx.moduloActivo(col === "facturasCompra" ? "compras" : "ventas")) return;
          for (const d of await leer(col)) {
            if (!CONFIRMADOS.includes(d.estado) || !(Math.abs(Number(d.saldo) || 0) > 0)) continue;
            const v = d.vencimiento || d.fecha;
            const monto = signo(d) * gs(d.saldo, d);
            if (v < semanas[0].desde) { vencidoAntes[campo] += monto; continue; }
            const s = semanas.find((x) => v >= x.desde && v <= x.hasta);
            if (s) s[campo] += monto;
          }
        };
        await sumar("facturasCompra", "pagar");
        await sumar("facturasVenta", "cobrar");
        let acumulado = 0;
        const filas = [
          { semana: "Vencido (antes de esta semana)", ...vencidoAntes },
          ...semanas.map((s) => ({ semana: `${fmtFecha(s.desde)} al ${fmtFecha(s.hasta)}`, pagar: s.pagar, cobrar: s.cobrar })),
        ].map((f) => { const neto = f.cobrar - f.pagar; acumulado += neto; return { ...f, neto, acumulado }; });
        const columnas = [
          { titulo: "Semana", campo: "semana", ordenable: false },
          { titulo: "A cobrar", campo: "cobrar", alinear: "der", formato: (v) => fmtNum(v), total: true, ordenable: false },
          { titulo: "A pagar", campo: "pagar", alinear: "der", formato: (v) => fmtNum(v), total: true, ordenable: false },
          { titulo: "Neto", campo: "neto", alinear: "der", formato: (v) => (v < 0 ? `<span class="texto-error">${fmtNum(v)}</span>` : fmtNum(v)), total: true, ordenable: false },
          { titulo: "Acumulado", campo: "acumulado", alinear: "der", formato: (v, f) => (f ? (v < 0 ? `<span class="texto-error">${fmtNum(v)}</span>` : fmtNum(v)) : ""), ordenable: false },
        ];
        zona.innerHTML = `${barra("Saldos de facturas confirmadas según su vencimiento. No incluye pagos o cobros todavía no registrados.")}<div class="card" data-t></div>`;
        renderTabla(zona.querySelector("[data-t]"), { columnas, filas, totales: true, buscar: false });
        conectar(filas, columnas, "flujo_vencimientos");
      },
    };

    async function pintar() {
      contenedor.querySelectorAll(".tab").forEach((t) => t.classList.toggle("activo", t.dataset.tab === pestana));
      zona.innerHTML = cargando();
      try {
        await vistas[pestana]();
      } catch (e) {
        zona.innerHTML = estadoVacio("No se pudo armar el reporte", traducirError(e));
      }
    }
    contenedor.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
      pestana = t.dataset.tab;
      sessionStorage.setItem("p02:reporte", pestana);
      pintar();
    }));
    await pintar();
  },
};
