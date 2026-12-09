// Auditoría: quién hizo qué y cuándo en la empresa activa (altas, cambios, bajas y restauraciones).
import { encabezado, renderTabla, cargando, estadoVacio, opciones, insignia, boton } from "../ui.js";
import { esc, fmtFechaHora, hoyISO, toCSV, descargarCSV } from "../utils.js";
import { traducirError } from "../auth.js";

const TONO = { alta: "ok", "modificación": "info", baja: "error", "restauración": "acento", "borrado definitivo": "error" };

export default {
  async render(contenedor, ctx) {
    const hoy = hoyISO();
    const hace30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    contenedor.innerHTML = `
      ${encabezado("Auditoría", `Registro de cambios en ${esc(ctx.empresa.nombre)}. Se activa o desactiva por empresa en Configuración.`, boton("Exportar CSV", { icono: "download", accion: "csv" }))}
      <div class="filtros card">
        <label>Desde <input type="date" data-f="desde" value="${hace30}"></label>
        <label>Hasta <input type="date" data-f="hasta" value="${hoy}"></label>
        <label>Usuario <select data-f="usuario"></select></label>
        <label>Colección <select data-f="coleccion"></select></label>
        <label>Operación <select data-f="operacion">${opciones(Object.keys(TONO), "", { vacio: "Todas" })}</select></label>
      </div>
      <div class="card" data-tabla>${cargando()}</div>`;
    const zona = contenedor.querySelector("[data-tabla]");
    const f = (k) => contenedor.querySelector(`[data-f="${k}"]`);
    let todos;
    try {
      todos = (await ctx.db.listar(ctx.rutaEmpresa("auditoria"), { fresco: true })).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    } catch (e) {
      zona.innerHTML = estadoVacio("No se pudo leer la auditoría", traducirError(e));
      return;
    }
    const unicos = (k) => [...new Set(todos.map((x) => x[k]).filter(Boolean))].sort();
    f("usuario").innerHTML = opciones(unicos("usuario"), "", { vacio: "Todos" });
    f("coleccion").innerHTML = opciones(unicos("coleccion"), "", { vacio: "Todas" });
    const filtrar = () => {
      const desde = f("desde").value, hasta = f("hasta").value, u = f("usuario").value, c = f("coleccion").value, o = f("operacion").value;
      return todos.filter((x) => {
        const dia = String(x.fecha).slice(0, 10);
        return (!desde || dia >= desde) && (!hasta || dia <= hasta) && (!u || x.usuario === u) && (!c || x.coleccion === c) && (!o || x.operacion === o);
      });
    };
    const tabla = renderTabla(zona, {
      columnas: [
        { titulo: "Fecha", campo: "fecha", formato: fmtFechaHora },
        { titulo: "Usuario", campo: "usuario" },
        { titulo: "Operación", campo: "operacion", formato: (v) => insignia(v, TONO[v] || "neutro") },
        { titulo: "Colección", campo: "coleccion" },
        { titulo: "Registro", valor: (x) => x.resumen || x.registro },
      ],
      filas: filtrar(),
      vacio: "Sin movimientos en el rango elegido.",
    });
    contenedor.querySelectorAll("[data-f]").forEach((i) => i.addEventListener("change", () => tabla.setFilas(filtrar())));
    contenedor.querySelector('[data-accion="csv"]').addEventListener("click", () => {
      const csv = toCSV(tabla.filtrados(), [
        { campo: "fecha", titulo: "Fecha" }, { campo: "usuario", titulo: "Usuario" }, { campo: "operacion", titulo: "Operación" },
        { campo: "coleccion", titulo: "Colección" }, { campo: "registro", titulo: "Id" }, { campo: "resumen", titulo: "Registro" },
      ]);
      descargarCSV(`auditoria_${ctx.empresa.ruc || ctx.empresa.id}.csv`, csv);
    });
  },
};
