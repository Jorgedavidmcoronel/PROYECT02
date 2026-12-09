// Aprobaciones configurables. Una regla (empresas/{id}/reglasAprobacion) dice: para tal tipo de
// documento, entre tal y tal monto (en guaraníes), hacen falta estos niveles en orden; cada nivel
// lo firman correos concretos o cualquier usuario de un rol, y puede exigir más de una firma.

export const TIPOS_APROBABLES = [
  { value: "pedidoCompra", label: "Pedido de compra", coleccion: "pedidosCompra", modulo: "compras", ruta: "pedidosCompra" },
  { value: "facturaCompra", label: "Factura de compra", coleccion: "facturasCompra", modulo: "compras", ruta: "facturasCompra" },
  { value: "pedidoVenta", label: "Pedido de venta", coleccion: "pedidosVenta", modulo: "ventas", ruta: "pedidosVenta" },
  { value: "facturaVenta", label: "Factura de venta", coleccion: "facturasVenta", modulo: "ventas", ruta: "facturasVenta" },
  { value: "pago", label: "Pago a proveedor", coleccion: "pagos", modulo: "tesoreria", ruta: "pagos" },
  { value: "liquidacion", label: "Liquidación de sueldos", coleccion: "liquidaciones", modulo: "rrhh", ruta: "liquidaciones" },
];

const lista = (texto) => String(texto || "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);

export async function reglasActivas(ctx) {
  return (await ctx.db.listar(ctx.rutaEmpresa("reglasAprobacion"))).filter((r) => r.activo !== false);
}

// La regla más específica que aplica (mayor "desde" dentro del rango).
export async function reglaPara(ctx, tipo, doc) {
  const monto = Number(doc.totalGs ?? doc.total) || 0;
  const candidatas = (await reglasActivas(ctx)).filter((r) => {
    if (r.tipoDoc !== tipo) return false;
    if (monto < (Number(r.montoDesde) || 0)) return false;
    if (Number(r.montoHasta) > 0 && monto > Number(r.montoHasta)) return false;
    if (r.centroCosto && r.centroCosto !== doc.centroCosto) return false;
    return (r.niveles || []).length > 0;
  });
  candidatas.sort((a, b) => (Number(b.montoDesde) || 0) - (Number(a.montoDesde) || 0));
  return candidatas[0] || null;
}

export function iniciarAprobacion(ctx, regla) {
  return {
    reglaId: regla.id,
    reglaNombre: regla.nombre || "",
    noAutoaprobar: regla.noAutoaprobar !== false,
    mismoAprobador: regla.mismoAprobador === true,
    niveles: regla.niveles.map((n) => ({ nombre: n.nombre || "", aprobadores: lista(n.aprobadores), rol: n.rol || "", cantidad: Math.max(1, Number(n.cantidad) || 1), firmas: [] })),
    nivelActual: 0,
    historial: [{ accion: "enviado", email: ctx.usuario?.email || "", fecha: new Date().toISOString(), comentario: "" }],
  };
}

export function nivelActual(doc) {
  const a = doc.aprobacion;
  return a?.niveles?.[a.nivelActual] || null;
}

// ¿El usuario puede firmar el nivel en curso?
export function puedeAprobar(ctx, doc, modulo) {
  if (doc.estado !== "pendiente" || !doc.aprobacion) return false;
  const nivel = nivelActual(doc);
  if (!nivel) return false;
  const email = String(ctx.usuario?.email || "").toLowerCase();
  // Segregación: una persona firma un solo nivel de cada documento (ni siquiera un administrador
  // puede cubrir dos niveles), salvo que la regla lo permita expresamente.
  if (doc.aprobacion.niveles.some((n) => n.firmas.some((f) => f.email === email)) && !doc.aprobacion.mismoAprobador) return false;
  if (doc.aprobacion.noAutoaprobar && doc.createdBy === email && !ctx.esAdmin) return false;
  if (ctx.esAdmin) return true;
  if (!ctx.puede(`${modulo}.aprobar`)) return false;
  if (nivel.aprobadores.length && nivel.aprobadores.includes(email)) return true;
  if (nivel.rol && nivel.rol === ctx.rol) return true;
  return !nivel.aprobadores.length && !nivel.rol;
}

// Devuelve { aprobacion, completo } sin guardar: quien llama decide qué pasa al completar.
export function firmar(ctx, doc, decision, comentario = "") {
  const a = structuredClone(doc.aprobacion);
  const email = String(ctx.usuario?.email || "").toLowerCase();
  const fecha = new Date().toISOString();
  a.historial.push({ accion: decision, email, nombre: ctx.usuario?.nombre || "", fecha, comentario, nivel: a.niveles[a.nivelActual]?.nombre || a.nivelActual + 1 });
  if (decision === "rechazado") return { aprobacion: a, completo: false, rechazado: true };
  const nivel = a.niveles[a.nivelActual];
  nivel.firmas.push({ email, nombre: ctx.usuario?.nombre || "", fecha, comentario });
  if (nivel.firmas.length >= nivel.cantidad) a.nivelActual += 1;
  return { aprobacion: a, completo: a.nivelActual >= a.niveles.length, rechazado: false };
}

// Todo lo que espera la firma del usuario, en los módulos activos.
export async function pendientesDeUsuario(ctx) {
  const salida = [];
  for (const t of TIPOS_APROBABLES) {
    if (!ctx.moduloActivo(t.modulo) || !ctx.puede(`${t.modulo}.ver`)) continue;
    let docs;
    try {
      docs = await ctx.db.listar(ctx.rutaEmpresa(t.coleccion), { donde: [["estado", "==", "pendiente"]] });
    } catch {
      continue;
    }
    for (const d of docs) if ((d.tipo || t.value) === t.value && puedeAprobar(ctx, d, t.modulo)) salida.push({ ...d, _tipo: t });
  }
  return salida.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}

// Línea de tiempo legible para mostrar en la ficha del documento.
export function resumenAprobacion(doc) {
  const a = doc.aprobacion;
  if (!a) return [];
  return a.niveles.map((n, i) => ({
    nombre: n.nombre || `Nivel ${i + 1}`,
    quien: n.aprobadores.length ? n.aprobadores.join(", ") : n.rol ? `rol ${n.rol}` : "cualquier aprobador",
    requeridas: n.cantidad,
    firmas: n.firmas,
    estado: i < a.nivelActual ? "ok" : i === a.nivelActual && doc.estado === "pendiente" ? "actual" : "espera",
  }));
}
