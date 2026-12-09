// Liquidación mensual de sueldos: haberes, bonificación familiar, IPS obrero y patronal.
// Flujo: borrador → (aprobación, si una regla "liquidacion" lo pide) → aprobado → confirmado
// ("emitido", con asiento). Los porcentajes salen de Configuración → Personal (params.rrhh).
import { RRHH_DEFECTO } from "../config.js";
import { redondear, uid } from "../utils.js";
import { tomarNumero } from "./documentos.js";
import { reglaPara, iniciarAprobacion } from "./aprobaciones.js";
import { asientoDeLiquidacion, opsAsiento, opsAnularAsiento } from "./contabilidad.js";

export const parametrosRRHH = (ctx) => ({ ...RRHH_DEFECTO, ...(ctx.params.rrhh || {}) });

const ruta = (ctx) => ctx.rutaEmpresa("liquidaciones");

// Línea inicial para un empleado (los importes variables quedan en cero para completar).
export function lineaDeEmpleado(ctx, e) {
  return calcularLinea(ctx, {
    id: uid(),
    empleadoId: e.id,
    nombre: e.nombre,
    ci: e.ci || "",
    ipsNumero: e.ipsNumero || "",
    cargo: e.cargo || "",
    tipoSalario: e.tipoSalario || "mensual",
    salario: Number(e.salario) || 0,
    hijosMenores: Number(e.hijosMenores) || 0,
    aportaIPS: e.aportaIPS !== false,
    diasTrabajados: 30,
    horasExtra: 0,
    otrosHaberes: 0,
    anticipos: 0,
    otrosDescuentos: 0,
    banco: e.banco || "",
    cuenta: e.cuenta || "",
  });
}

export function calcularLinea(ctx, l) {
  const p = parametrosRRHH(ctx);
  const dias = Math.max(0, Math.min(31, Number(l.diasTrabajados) || 0));
  const salario = Number(l.salario) || 0;
  // Mensual: proporcional a 30 días. Jornal: salario diario × días trabajados.
  const salarioPeriodo = redondear(l.tipoSalario === "jornal" ? salario * dias : (salario * Math.min(dias, 30)) / 30, 0);
  const bonificacionFamiliar = redondear((Number(l.hijosMenores) || 0) * (Number(p.bonificacionHijo) || 0) / 100 * (Number(p.salarioMinimo) || 0), 0);
  const horasExtra = Number(l.horasExtra) || 0;
  const otrosHaberes = Number(l.otrosHaberes) || 0;
  const imponible = salarioPeriodo + horasExtra + otrosHaberes; // la bonificación familiar no aporta al IPS
  const ipsObrero = l.aportaIPS === false ? 0 : redondear((imponible * (Number(p.ipsObrero) || 0)) / 100, 0);
  const ipsPatronal = l.aportaIPS === false ? 0 : redondear((imponible * (Number(p.ipsPatronal) || 0)) / 100, 0);
  const haberes = salarioPeriodo + bonificacionFamiliar + horasExtra + otrosHaberes;
  const descuentos = ipsObrero + (Number(l.anticipos) || 0) + (Number(l.otrosDescuentos) || 0);
  return { ...l, diasTrabajados: dias, salarioPeriodo, bonificacionFamiliar, imponible, ipsObrero, ipsPatronal, haberes, descuentos, neto: haberes - descuentos };
}

export function calcularTotales(lineas) {
  const s = (k) => lineas.reduce((t, l) => t + (Number(l[k]) || 0), 0);
  return { haberes: s("haberes"), ipsObrero: s("ipsObrero"), ipsPatronal: s("ipsPatronal"), descuentos: s("descuentos"), neto: s("neto"), empleados: lineas.length };
}

export function prepararLiquidacion(ctx, datos) {
  const lineas = (datos.lineas || []).map((l) => calcularLinea(ctx, l));
  const totales = calcularTotales(lineas);
  return { ...datos, lineas, totales, total: totales.neto, totalGs: totales.neto };
}

export async function guardarLiquidacion(ctx, datos, id = null) {
  if (!datos.periodo) throw new Error("Falta el periodo.");
  if (!datos.fecha) throw new Error("Falta la fecha.");
  if (!(datos.lineas || []).length) throw new Error("La liquidación no tiene empleados.");
  if (id) {
    const actual = await ctx.db.obtener(ruta(ctx), id);
    if (actual && !["borrador", "rechazado"].includes(actual.estado)) throw new Error("Sólo se modifican liquidaciones en borrador o rechazadas.");
  } else {
    const otra = (await ctx.db.listar(ruta(ctx))).find((x) => x.periodo === datos.periodo && x.estado !== "anulado" && (x.tipoLiquidacion || "mensual") === (datos.tipoLiquidacion || "mensual"));
    if (otra) throw new Error(`Ya existe la liquidación ${otra.numero} de ${datos.periodo}. Anulala o editala.`);
  }
  const doc = prepararLiquidacion(ctx, datos);
  if (!id) Object.assign(doc, await tomarNumero(ctx, "liquidacion"));
  doc.estado = "borrador";
  return ctx.db.guardar(ruta(ctx), doc, id);
}

export async function enviarLiquidacion(ctx, liq) {
  if (!["borrador", "rechazado"].includes(liq.estado)) throw new Error("Sólo se envían liquidaciones en borrador.");
  const regla = await reglaPara(ctx, "liquidacion", { ...liq, totalGs: liq.totales?.neto || 0 });
  if (regla) {
    await ctx.db.guardar(ruta(ctx), { estado: "pendiente", aprobacion: iniciarAprobacion(ctx, regla) }, liq.id);
    return "pendiente";
  }
  await ctx.db.guardar(ruta(ctx), { estado: "aprobado", aprobacion: null }, liq.id);
  return "aprobado";
}

// Lo llama "Mis aprobaciones" cuando firma la última instancia.
export async function alAprobarLiquidacion(ctx, liq) {
  await ctx.db.guardar(ruta(ctx), { estado: "aprobado" }, liq.id);
}

export async function confirmarLiquidacion(ctx, liq) {
  if (liq.estado !== "aprobado") throw new Error("Sólo se confirman liquidaciones aprobadas.");
  const cambios = { estado: "emitido", confirmadoEn: new Date().toISOString(), confirmadoPor: ctx.usuario?.email || "" };
  const ops = [];
  if (ctx.params.asientoAutomatico && ctx.moduloActivo("contabilidad")) {
    const { ops: opsA, id } = await opsAsiento(ctx, asientoDeLiquidacion(ctx, liq));
    ops.push(...opsA);
    cambios.asientoId = id;
  }
  ops.unshift({ ruta: ruta(ctx), id: liq.id, doc: cambios });
  await ctx.db.escribirVarios(ops);
  return cambios;
}

export async function anularLiquidacion(ctx, liq, motivo = "") {
  if (liq.estado === "anulado") throw new Error("Ya está anulada.");
  const ops = [{ ruta: ruta(ctx), id: liq.id, doc: { estado: "anulado", anuladoEn: new Date().toISOString(), anuladoPor: ctx.usuario?.email || "", motivoAnulacion: motivo } }];
  if (liq.asientoId) ops.push(...opsAnularAsiento(ctx, liq.asientoId, motivo));
  await ctx.db.escribirVarios(ops);
}
