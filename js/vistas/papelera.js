// Papelera: registros eliminados lógicamente de la empresa activa. Restaurar requiere el permiso
// "eliminar" del módulo; borrar definitivamente, ser administrador.
import { encabezado, renderTabla, toast, confirmar, cargando, estadoVacio, opciones, boton } from "../ui.js";
import { esc, fmtFechaHora, fmtNum } from "../utils.js";
import { MODULOS } from "../modulos.js";
import { traducirError } from "../auth.js";

const NOMBRES = {
  terceros: "Clientes y proveedores", productos: "Productos y servicios", cuentasFinancieras: "Bancos y cajas", depositos: "Depósitos", centrosCosto: "Centros de costo",
  pedidosCompra: "Pedidos de compra", facturasCompra: "Facturas de compra", pedidosVenta: "Pedidos de venta", facturasVenta: "Facturas de venta",
  pagos: "Pagos", cobros: "Cobros", lotesPago: "Lotes de pago", retenciones: "Retenciones", cuentas: "Plan de cuentas", asientos: "Asientos",
  movimientosStock: "Movimientos de stock", empleados: "Empleados", liquidaciones: "Liquidaciones", reglasAprobacion: "Reglas de aprobación", formatosBanco: "Formatos bancarios",
};

const resumen = (d) =>
  [d.numero, d.razonSocial || d.terceroNombre || d.nombre || d.descripcion || d.cuenta || d.codigo, d.total ? `Total ${fmtNum(d.total)}` : ""].filter(Boolean).join(" · ") || d.id;

export default {
  async render(contenedor, ctx) {
    const colecciones = MODULOS.filter((m) => ctx.moduloActivo(m.id) && (ctx.puede(`${m.id}.eliminar`) || ctx.esAdmin))
      .flatMap((m) => m.colecciones.filter((c) => !["auditoria", "contadores"].includes(c)).map((c) => ({ id: c, modulo: m.id, nombre: NOMBRES[c] || c })));
    if (!colecciones.length) {
      contenedor.innerHTML = `${encabezado("Papelera")}${estadoVacio("Sin acceso", "Tu rol no puede eliminar ni restaurar registros en ningún módulo.")}`;
      return;
    }
    let sel = sessionStorage.getItem("p02:papelera");
    if (!colecciones.some((c) => c.id === sel)) sel = colecciones[0].id;
    contenedor.innerHTML = `
      ${encabezado("Papelera", `Registros eliminados de ${esc(ctx.empresa.nombre)}. ${ctx.esAdmin ? "Como administrador podés restaurarlos o borrarlos definitivamente." : "Podés restaurarlos; sólo un administrador puede borrarlos definitivamente."}`)}
      <div class="filtros card"><label>Ver <select data-col>${opciones(colecciones.map((c) => ({ value: c.id, label: c.nombre })), sel)}</select></label>
        ${ctx.esAdmin ? boton("Vaciar esta lista", { icono: "trash", clase: "btn-peligro", accion: "vaciar" }) : ""}</div>
      <div class="card" data-tabla>${cargando()}</div>`;
    const zona = contenedor.querySelector("[data-tabla]");
    let filas = [];
    const ruta = () => ctx.rutaEmpresa(sel);

    async function cargar() {
      zona.innerHTML = cargando();
      try {
        filas = (await ctx.db.listar(ruta(), { soloEliminados: true, fresco: true })).sort((a, b) => String(b.eliminadoEn).localeCompare(String(a.eliminadoEn)));
      } catch (e) {
        zona.innerHTML = estadoVacio("No se pudo leer la papelera", traducirError(e));
        return;
      }
      renderTabla(zona, {
        columnas: [
          { titulo: "Eliminado", campo: "eliminadoEn", formato: fmtFechaHora },
          { titulo: "Por", campo: "eliminadoPor" },
          { titulo: "Registro", valor: resumen },
          { titulo: "Motivo", campo: "motivoEliminacion", formato: (v) => (v ? esc(v) : '<span class="ayuda">—</span>') },
          { titulo: "Cargado por", campo: "createdBy" },
        ],
        filas,
        vacio: "La papelera está vacía.",
        acciones: [
          { icono: "undo", titulo: "Restaurar", onClick: (d) => restaurar(d) },
          ...(ctx.esAdmin ? [{ icono: "trash", titulo: "Borrar definitivamente", peligro: true, onClick: (d) => purgar(d) }] : []),
        ],
      });
    }

    async function restaurar(d) {
      try {
        await ctx.db.restaurar(ruta(), d.id, resumen(d));
      } catch (e) {
        return toast(traducirError(e), "error", 6000);
      }
      toast("Registro restaurado.");
      await cargar();
    }

    async function purgar(d) {
      if (!(await confirmar(`Se borrará para siempre: ${resumen(d)}. No se puede deshacer.`, { titulo: "Borrar definitivamente", peligro: true, textoOk: "Borrar para siempre" }))) return;
      await ctx.db.purgar(ruta(), d.id, resumen(d));
      toast("Borrado definitivamente.");
      await cargar();
    }

    contenedor.querySelector("[data-col]").addEventListener("change", (e) => {
      sel = e.target.value;
      sessionStorage.setItem("p02:papelera", sel);
      cargar();
    });
    contenedor.querySelector('[data-accion="vaciar"]')?.addEventListener("click", async () => {
      if (!filas.length) return toast("No hay nada para borrar.", "info");
      if (!(await confirmar(`Se borrarán para siempre ${filas.length} registro(s). No se puede deshacer.`, { titulo: "Vaciar papelera", peligro: true, textoOk: "Borrar todo" }))) return;
      await ctx.db.eliminarLote(ruta(), filas.map((d) => d.id));
      toast("Papelera vaciada.");
      await cargar();
    });
    await cargar();
  },
};
