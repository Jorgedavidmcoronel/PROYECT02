// Tablero de la empresa activa: saldos a pagar y a cobrar, vencidos, movimiento del periodo,
// pendientes de aprobación, próximos vencimientos y pedidos sin facturar.
import { encabezado, kpis, renderTabla, insignia, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtFecha, fmtPeriodo, hoyISO } from "../utils.js";
import { TIPOS_DOC } from "../config.js";
import { pendientesDeUsuario } from "../erp/aprobaciones.js";

const CONFIRMADOS = ["emitido", "pagadoParcial", "pagado"];
const enGs = (m, d) => (Number(m) || 0) * (d.moneda && d.moneda !== "PYG" ? Number(d.cotizacion) || 1 : 1);
const signo = (d) => TIPOS_DOC[d.tipo]?.signo || 1;

export default {
  async render(contenedor, ctx) {
    const hoy = hoyISO();
    const en15 = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
    const activo = (m) => ctx.moduloActivo(m) && ctx.puede(`${m}.ver`);
    const leer = async (col) => {
      try {
        return await ctx.db.listar(ctx.rutaEmpresa(col));
      } catch {
        return [];
      }
    };
    const [fc, fv, pc, pv, pendientes] = await Promise.all([
      activo("compras") ? leer("facturasCompra") : [],
      activo("ventas") ? leer("facturasVenta") : [],
      activo("compras") ? leer("pedidosCompra") : [],
      activo("ventas") ? leer("pedidosVenta") : [],
      pendientesDeUsuario(ctx).catch(() => []),
    ]);

    const conSaldo = (l) => l.filter((d) => ["emitido", "pagadoParcial"].includes(d.estado) && Number(d.saldo) > 0);
    const sumaSaldo = (l) => l.reduce((s, d) => s + signo(d) * enGs(d.saldo, d), 0);
    const vencidos = (l) => l.filter((d) => signo(d) > 0 && d.vencimiento && d.vencimiento < hoy);
    const delPeriodo = (l) => l.filter((d) => d.periodo === ctx.periodo && CONFIRMADOS.includes(d.estado)).reduce((s, d) => s + signo(d) * enGs(d.total, d), 0);
    const aPagar = conSaldo(fc);
    const aCobrar = conSaldo(fv);

    const tarjetas = [];
    if (activo("compras")) {
      tarjetas.push({ titulo: "Cuentas a pagar", valor: fmtNum(sumaSaldo(aPagar)), detalle: `${aPagar.length} comprobante(s)`, icono: "cart", tono: "info" });
      const v = vencidos(aPagar);
      tarjetas.push({ titulo: "Vencido a pagar", valor: fmtNum(sumaSaldo(v)), detalle: `${v.length} vencido(s)`, icono: "alert", tono: v.length ? "error" : "ok" });
    }
    if (activo("ventas")) {
      tarjetas.push({ titulo: "Cuentas a cobrar", valor: fmtNum(sumaSaldo(aCobrar)), detalle: `${aCobrar.length} comprobante(s)`, icono: "receipt", tono: "info" });
      const v = vencidos(aCobrar);
      tarjetas.push({ titulo: "Vencido a cobrar", valor: fmtNum(sumaSaldo(v)), detalle: `${v.length} vencido(s)`, icono: "alert", tono: v.length ? "aviso" : "ok" });
      tarjetas.push({ titulo: `Ventas ${fmtPeriodo(ctx.periodo)}`, valor: fmtNum(delPeriodo(fv)), detalle: "IVA incluido, en Gs.", icono: "up", tono: "ok" });
    }
    if (activo("compras")) tarjetas.push({ titulo: `Compras ${fmtPeriodo(ctx.periodo)}`, valor: fmtNum(delPeriodo(fc)), detalle: "IVA incluido, en Gs.", icono: "down" });
    tarjetas.push({ titulo: "Pendientes de tu aprobación", valor: `<a href="#/aprobaciones">${pendientes.length}</a>`, detalle: pendientes.length ? "Revisalos en Mis aprobaciones" : "Nada por firmar", icono: "check2", tono: pendientes.length ? "aviso" : "ok" });

    const pasos = ["Pedido", "Aprobación", "Factura", "Pago / Cobro", "Asiento", "Libro IVA"];
    contenedor.innerHTML = `
      ${encabezado(`Hola, ${esc(String(ctx.usuario?.nombre || "").split(" ")[0])}`, `${esc(ctx.empresa.nombre)} · montos en guaraníes`)}
      <div class="card"><div class="flujo">${pasos.map((p, i) => `<span class="paso-flujo ${i === 0 ? "actual" : "hecho"}">${esc(p)}</span>${i < pasos.length - 1 ? "<span>→</span>" : ""}`).join("")}</div>
        <p class="ayuda">Cada pedido pasa por las aprobaciones configuradas, se convierte en factura, se paga o cobra (total o parcial, con retenciones) y genera su asiento y su registro en el libro IVA.</p></div>
      ${kpis(tarjetas)}
      <div class="grid-2">
        <div class="card"><div class="card-cabecera"><h3 class="card-titulo">Próximos vencimientos (15 días)</h3></div><div data-venc></div></div>
        <div class="card"><div class="card-cabecera"><h3 class="card-titulo">Pedidos aprobados sin facturar</h3></div><div data-pedidos></div></div>
      </div>`;

    if (!activo("compras") && !activo("ventas")) {
      contenedor.querySelector(".grid-2").innerHTML = estadoVacio("Sin módulos comerciales", "Activá Compras o Ventas en Configuración → Módulos para ver saldos y vencimientos.");
      return;
    }
    const venc = [
      ...aPagar.map((d) => ({ ...d, lado: "Pagar", ruta: "facturasCompra" })),
      ...aCobrar.map((d) => ({ ...d, lado: "Cobrar", ruta: "facturasVenta" })),
    ].filter((d) => signo(d) > 0 && d.vencimiento && d.vencimiento <= en15).sort((a, b) => String(a.vencimiento).localeCompare(String(b.vencimiento)));
    renderTabla(contenedor.querySelector("[data-venc]"), {
      buscar: false,
      porPagina: 10,
      columnas: [
        { titulo: "Vence", campo: "vencimiento", formato: (v) => (v < hoy ? `<span class="texto-error">${fmtFecha(v)}</span>` : fmtFecha(v)) },
        { titulo: "", campo: "lado", formato: (v) => insignia(v, v === "Pagar" ? "error" : "ok") },
        { titulo: "Tercero", campo: "terceroNombre" },
        { titulo: "Comprobante", campo: "numero", clase: "mono" },
        { titulo: "Saldo", valor: (d) => enGs(d.saldo, d), alinear: "der", formato: (v) => fmtNum(v) },
      ],
      filas: venc,
      vacio: "No hay vencimientos en los próximos 15 días.",
      alClick: (d) => ctx.navegar(d.ruta),
    });
    const pedidos = [
      ...pc.map((d) => ({ ...d, lado: "Compra", ruta: "pedidosCompra" })),
      ...pv.map((d) => ({ ...d, lado: "Venta", ruta: "pedidosVenta" })),
    ].filter((d) => ["aprobado", "parcial"].includes(d.estado)).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    renderTabla(contenedor.querySelector("[data-pedidos]"), {
      buscar: false,
      porPagina: 10,
      columnas: [
        { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
        { titulo: "", campo: "lado", formato: (v) => insignia(v, v === "Compra" ? "info" : "acento") },
        { titulo: "Pedido", campo: "numero", clase: "mono" },
        { titulo: "Tercero", campo: "terceroNombre" },
        { titulo: "Estado", campo: "estado", formato: (v) => insignia(v === "parcial" ? "Parcial" : "Aprobado", v === "parcial" ? "acento" : "info") },
        { titulo: "Total", valor: (d) => enGs(d.total, d), alinear: "der", formato: (v) => fmtNum(v) },
      ],
      filas: pedidos,
      vacio: "No hay pedidos pendientes de facturar.",
      alClick: (d) => ctx.navegar(d.ruta),
    });
  },
};
