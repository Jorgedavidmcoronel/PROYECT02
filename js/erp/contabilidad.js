// Asientos automáticos. Las cuentas salen de Configuración → Contabilización, de la ficha del
// producto (cuenta de compra/venta), del proveedor (cuenta de gasto habitual) y de la cuenta
// bancaria o caja usada. Todos los importes del asiento están en guaraníes.
import { TIPOS_DOC, TIPOS_MOVIMIENTO } from "../config.js";
import { redondear, uid } from "../utils.js";

const gs = (monto, doc) => redondear((Number(monto) || 0) * (doc?.moneda && doc.moneda !== "PYG" ? Number(doc.cotizacion) || 1 : 1), 0);

function linea(cuenta, debe, haber, descripcion = "") {
  return { cuenta, descripcion, debe: redondear(debe, 0), haber: redondear(haber, 0) };
}

// Junta líneas de la misma cuenta y lado, quita las vacías y ajusta el redondeo a la última línea.
function compactar(lineas) {
  const mapa = new Map();
  for (const l of lineas) {
    if (!l.cuenta || (!l.debe && !l.haber)) continue;
    const k = `${l.cuenta}|${l.debe ? "D" : "H"}`;
    const prev = mapa.get(k);
    if (prev) { prev.debe += l.debe; prev.haber += l.haber; }
    else mapa.set(k, { ...l });
  }
  const out = [...mapa.values()];
  const dif = redondear(out.reduce((s, l) => s + l.debe - l.haber, 0), 0);
  if (dif && out.length) {
    const ajuste = dif > 0 ? out.filter((l) => l.haber).pop() : out.filter((l) => l.debe).pop();
    if (ajuste) dif > 0 ? (ajuste.haber += dif) : (ajuste.debe -= dif);
  }
  return out;
}

export async function asientoDeFactura(ctx, tipo, doc) {
  const def = TIPOS_DOC[tipo];
  const c = ctx.params.cuentas;
  const tercero = doc.terceroId ? await ctx.db.obtener(ctx.rutaEmpresa("terceros"), doc.terceroId) : null;
  const lineas = [];
  const nc = (def.signo || 1) < 0;
  const D = (cta, m, d) => lineas.push(nc ? linea(cta, 0, m, d) : linea(cta, m, 0, d));
  const H = (cta, m, d) => lineas.push(nc ? linea(cta, m, 0, d) : linea(cta, 0, m, d));
  const t = doc.totales;
  if (def.lado === "compra") {
    for (const l of doc.lineas) D(l.cuenta || tercero?.cuentaGasto || c.compras, gs(l.base, doc), l.descripcion);
    D(c.ivaCredito10, gs(t.iva10, doc), "IVA crédito 10%");
    D(c.ivaCredito5, gs(t.iva5, doc), "IVA crédito 5%");
    H(tercero?.cuentaProveedor || c.proveedores, gs(t.total, doc), doc.terceroNombre);
  } else {
    D(tercero?.cuentaCliente || c.clientes, gs(t.total, doc), doc.terceroNombre);
    for (const l of doc.lineas) {
      const cuenta = l.cuenta || (l.tasa === 10 ? c.ventas10 : l.tasa === 5 ? c.ventas5 : c.ventasExentas);
      H(cuenta, gs(l.base, doc), l.descripcion);
    }
    H(c.ivaDebito10, gs(t.iva10, doc), "IVA débito 10%");
    H(c.ivaDebito5, gs(t.iva5, doc), "IVA débito 5%");
  }
  return {
    fecha: doc.fecha,
    concepto: `${def.nombre} ${doc.numero || ""} · ${doc.terceroNombre || ""}`.trim(),
    origen: { tipo, id: doc.id, numero: doc.numero || "" },
    lineas: compactar(lineas),
  };
}

// Pago: Debe proveedores / Haber banco (neto) y retenciones a pagar. Cobro: al revés.
export async function asientoDeMovimiento(ctx, tipo, mov) {
  const def = TIPOS_MOVIMIENTO[tipo];
  const c = ctx.params.cuentas;
  const tercero = mov.terceroId ? await ctx.db.obtener(ctx.rutaEmpresa("terceros"), mov.terceroId) : null;
  const cf = mov.cuentaFinancieraId ? await ctx.db.obtener(ctx.rutaEmpresa("cuentasFinancieras"), mov.cuentaFinancieraId) : null;
  const ctaFondos = cf?.cuentaContable || (cf?.tipo === "caja" ? c.caja : c.banco);
  const t = mov.totales;
  const lineas = [];
  if (tipo === "pago") {
    lineas.push(linea(tercero?.cuentaProveedor || c.proveedores, gs(t.aplicado, mov), 0, mov.terceroNombre));
    if (t.anticipo) lineas.push(linea(c.anticiposProveedores, gs(t.anticipo, mov), 0, "Anticipo"));
    lineas.push(linea(ctaFondos, 0, gs(t.neto, mov), cf?.nombre || "Fondos"));
    lineas.push(linea(c.retencionesAPagar, 0, gs(t.retenciones, mov), "Retenciones practicadas"));
  } else {
    lineas.push(linea(ctaFondos, gs(t.neto, mov), 0, cf?.nombre || "Fondos"));
    lineas.push(linea(c.retencionesRecibidas, gs(t.retenciones, mov), 0, "Retenciones recibidas"));
    lineas.push(linea(tercero?.cuentaCliente || c.clientes, 0, gs(t.aplicado + (t.anticipo || 0), mov), mov.terceroNombre));
  }
  return {
    fecha: mov.fecha,
    concepto: `${def.nombre} ${mov.numero || ""} · ${mov.terceroNombre || ""}`.trim(),
    origen: { tipo, id: mov.id, numero: mov.numero || "" },
    lineas: compactar(lineas),
  };
}

export function asientoDeLiquidacion(ctx, liq) {
  const c = ctx.params.cuentas;
  const t = liq.totales;
  return {
    fecha: liq.fecha,
    concepto: `Liquidación de sueldos ${liq.periodo}`,
    origen: { tipo: "liquidacion", id: liq.id, numero: liq.numero || liq.periodo },
    lineas: compactar([
      linea(c.sueldos, t.haberes, 0, "Sueldos y bonificaciones"),
      linea(c.cargasSociales, t.ipsPatronal, 0, "Aporte patronal IPS"),
      linea(c.ipsAPagar, 0, t.ipsObrero + t.ipsPatronal, "IPS a pagar"),
      linea(c.sueldosAPagar, 0, t.haberes - t.ipsObrero, "Neto a pagar"),
    ]),
  };
}

export function validarAsiento(a) {
  if (!a.fecha) throw new Error("El asiento necesita fecha.");
  if ((a.lineas || []).length < 2) throw new Error("El asiento necesita al menos dos líneas.");
  const debe = redondear(a.lineas.reduce((s, l) => s + (Number(l.debe) || 0), 0), 0);
  const haber = redondear(a.lineas.reduce((s, l) => s + (Number(l.haber) || 0), 0), 0);
  if (debe !== haber) throw new Error(`El asiento no balancea: Debe ${debe} · Haber ${haber}.`);
  if (a.lineas.some((l) => !l.cuenta)) throw new Error("Hay líneas sin cuenta contable (revisá Configuración → Contabilización).");
  return { debe, haber };
}

// Operaciones de lote para crear el asiento (numerado por ejercicio).
export async function opsAsiento(ctx, asiento) {
  const { debe, haber } = validarAsiento(asiento);
  const anio = String(asiento.fecha).slice(0, 4);
  const n = await ctx.db.siguienteNumero(ctx.rutaEmpresa("contadores"), `asiento${anio}`, 1);
  const id = uid();
  return {
    id,
    ops: [{ ruta: ctx.rutaEmpresa("asientos"), id, nuevo: true, doc: { ...asiento, numero: n, ejercicio: anio, periodo: String(asiento.fecha).slice(0, 7), totalDebe: debe, totalHaber: haber, estado: "registrado", automatico: Boolean(asiento.origen) } }],
  };
}

export function opsAnularAsiento(ctx, asientoId, motivo = "") {
  return [{ ruta: ctx.rutaEmpresa("asientos"), id: asientoId, doc: { estado: "anulado", anuladoEn: new Date().toISOString(), anuladoPor: ctx.usuario?.email || "", motivoAnulacion: motivo } }];
}

// ---------- Libros ----------
export async function asientosRango(ctx, desde, hasta) {
  return (await ctx.db.listar(ctx.rutaEmpresa("asientos")))
    .filter((a) => a.estado !== "anulado" && a.fecha >= desde && a.fecha <= hasta)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.numero || 0) - (b.numero || 0));
}

export function mayorDeCuenta(asientos, cuenta) {
  let saldo = 0;
  const filas = [];
  for (const a of asientos) for (const l of a.lineas) {
    if (l.cuenta !== cuenta) continue;
    saldo += (Number(l.debe) || 0) - (Number(l.haber) || 0);
    filas.push({ fecha: a.fecha, numero: a.numero, concepto: l.descripcion || a.concepto, debe: Number(l.debe) || 0, haber: Number(l.haber) || 0, saldo });
  }
  return filas;
}

// Balance de sumas y saldos con totales por cuenta madre.
export function sumasYSaldos(cuentas, asientos) {
  const mov = new Map();
  for (const a of asientos) for (const l of a.lineas) {
    const m = mov.get(l.cuenta) || { debe: 0, haber: 0 };
    m.debe += Number(l.debe) || 0;
    m.haber += Number(l.haber) || 0;
    mov.set(l.cuenta, m);
  }
  return cuentas
    .map((c) => {
      let debe = 0, haber = 0;
      for (const [cta, m] of mov) if (cta === c.cuenta || cta.startsWith(`${c.cuenta}.`)) { debe += m.debe; haber += m.haber; }
      return { ...c, debe, haber, deudor: Math.max(0, debe - haber), acreedor: Math.max(0, haber - debe) };
    })
    .filter((c) => c.debe || c.haber);
}
