// Bandeja "Mis aprobaciones": todo lo que espera la firma del usuario en los módulos activos.
import { encabezado, renderTabla, insignia, toast, pedirMotivo, abrirModal, el, cargando, estadoVacio, icon } from "../ui.js";
import { esc, fmtNum, fmtFecha, fmtFechaHora } from "../utils.js";
import { pendientesDeUsuario, firmar, nivelActual } from "../erp/aprobaciones.js";
import { decimalesMoneda } from "../erp/documentos.js";

export default {
  async render(contenedor, ctx) {
    contenedor.innerHTML = `${encabezado("Mis aprobaciones", "Documentos que esperan tu firma en el nivel actual de su regla de aprobación.")}<div class="card" data-tabla>${cargando()}</div>`;
    const zona = contenedor.querySelector("[data-tabla]");
    let tabla;
    const cargar = async () => {
      const filas = await pendientesDeUsuario(ctx);
      if (!filas.length) { tabla = null; zona.innerHTML = estadoVacio("Nada pendiente", "Cuando un pedido, factura, pago o liquidación necesite tu firma, aparece acá."); return; }
      const cols = [
        { titulo: "Tipo", valor: (f) => f._tipo.label },
        { titulo: "Número", campo: "numero", clase: "mono" },
        { titulo: "Fecha", campo: "fecha", formato: (v) => fmtFecha(v) },
        { titulo: "Tercero", valor: (f) => f.terceroNombre || f.periodo || "" },
        { titulo: "Monto", valor: (f) => f.total ?? f.totales?.neto ?? 0, alinear: "der", formato: (v, f) => `${esc(f?.moneda || "PYG")} ${fmtNum(v, decimalesMoneda(f?.moneda))}` },
        { titulo: "Nivel", valor: (f) => nivelActual(f)?.nombre || `Nivel ${(f.aprobacion?.nivelActual || 0) + 1}` },
        { titulo: "Cargado por", campo: "createdBy" },
      ];
      if (!tabla) tabla = renderTabla(zona, { columnas: cols, filas, alClick: (f) => decidir(f) });
      else tabla.setFilas(filas);
    };

    async function decidir(doc) {
      const t = doc._tipo;
      const historial = (doc.aprobacion?.historial || []).map((h) => `<li>${esc(h.accion)} · ${esc(h.nombre || h.email)} · ${fmtFechaHora(h.fecha)}${h.comentario ? ` · “${esc(h.comentario)}”` : ""}</li>`).join("");
      const cuerpo = el(`<div>
        <p><strong>${esc(t.label)} ${esc(doc.numero || "")}</strong> · ${esc(doc.terceroNombre || doc.periodo || "")} · ${fmtFecha(doc.fecha)}</p>
        <p>Monto: <strong>${esc(doc.moneda || "PYG")} ${fmtNum(doc.total ?? doc.totales?.neto ?? 0, decimalesMoneda(doc.moneda))}</strong> · Regla: ${esc(doc.aprobacion?.reglaNombre || "")}</p>
        ${(doc.lineas || []).length ? `<table class="tabla tabla-compacta"><thead><tr><th>Descripción</th><th class="der">Cant.</th><th class="der">Total</th></tr></thead><tbody>${doc.lineas.slice(0, 30).map((l) => `<tr><td>${esc(l.descripcion || l.nombre || "")}</td><td class="der num">${fmtNum(l.cantidad ?? 1, 2).replace(/,00$/, "")}</td><td class="der num">${fmtNum(l.total ?? l.neto ?? 0, decimalesMoneda(doc.moneda))}</td></tr>`).join("")}</tbody></table>` : ""}
        ${(doc.aplicaciones || []).length ? `<p class="ayuda">Facturas: ${doc.aplicaciones.map((a) => esc(a.numero)).join(", ")}</p>` : ""}
        <ul class="ayuda">${historial}</ul>
        <div class="campo"><label for="coment">Comentario (opcional)</label><input id="coment" maxlength="200"></div>
        <p class="ayuda"><a href="#/${t.ruta}">${icon("link")} Abrir en ${esc(t.label.toLowerCase())}s</a></p>
      </div>`);
      abrirModal({
        titulo: "Aprobar o rechazar",
        ancho: "lg",
        contenido: cuerpo,
        acciones: [
          { texto: "Cerrar" },
          {
            texto: "Rechazar", icono: "ban", clase: "btn-peligro",
            onClick: async () => {
              const m = cuerpo.querySelector("#coment").value.trim() || (await pedirMotivo("Indicá el motivo del rechazo.", { titulo: "Rechazar", textoOk: "Rechazar", obligatorio: true }));
              if (!m) return false;
              const { aprobacion } = firmar(ctx, doc, "rechazado", m);
              await ctx.db.guardar(ctx.rutaEmpresa(t.coleccion), { estado: "rechazado", aprobacion }, doc.id);
              toast("Rechazado.");
              await cargar();
            },
          },
          {
            texto: "Aprobar", icono: "check", clase: "btn-primario",
            onClick: async () => {
              const comentario = cuerpo.querySelector("#coment").value.trim();
              await aprobarSegunTipo(ctx, t.value, doc, comentario);
              await cargar();
              ctx.repintarMenu?.();
            },
          },
        ],
      });
    }

    await cargar();
  },
};

async function aprobarSegunTipo(ctx, tipo, doc, comentario) {
  if (tipo === "pago") {
    const { aprobarMov } = await import("./movimientos.js");
    return aprobarMov(ctx, "pago", doc, comentario);
  }
  if (tipo === "liquidacion") {
    const { aprobacion, completo } = firmar(ctx, doc, "aprobado", comentario);
    await ctx.db.guardar(ctx.rutaEmpresa("liquidaciones"), { aprobacion }, doc.id);
    if (completo) {
      const { alAprobarLiquidacion } = await import("../erp/rrhh.js");
      await alAprobarLiquidacion(ctx, { ...doc, aprobacion });
    }
    return toast(completo ? "Liquidación aprobada." : "Firma registrada.");
  }
  const { aprobarDoc } = await import("./documentos.js");
  return aprobarDoc(ctx, tipo, doc, comentario);
}
