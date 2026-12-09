// Genera el archivo de pago masivo de un banco a partir de un formato configurable
// (empresas/{id}/formatosBanco): delimitado (CSV/TXT con separador) o de ancho fijo,
// con línea de cabecera y de totales opcionales.
import { redondear } from "../utils.js";

const sinAcentos = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ñ/g, "n").replace(/Ñ/g, "N");

function valorCampo(campo, p, ctx, i, col) {
  const cd = p.cuentaDestino || {};
  const fecha = String(p.fechaPago || p.fecha || "");
  switch (campo) {
    case "secuencia": return String(i + 1);
    case "fecha": return fecha.replace(/-/g, "");
    case "fechaDMY": return fecha ? fecha.split("-").reverse().join("/") : "";
    case "documento": return String(cd.documento || p.terceroRuc || "").split("-")[0];
    case "documentoDv": return String(cd.documento || p.terceroRuc || "");
    case "tipoDocumento": return cd.tipoDocumento || (String(p.terceroRuc || "").includes("-") ? "RUC" : "CI");
    case "nombre": return cd.titular || p.terceroNombre || "";
    case "banco": return cd.banco || "";
    case "codigoBanco": return cd.codigoBanco || "";
    case "cuenta": return String(cd.numero || "").replace(/[^\dA-Za-z]/g, "");
    case "tipoCuenta": return cd.tipo || "";
    case "moneda": return p.moneda || "PYG";
    case "importe": return String(Math.round(Number(p.totales?.neto) || 0));
    case "importe2": return (Number(p.totales?.neto) || 0).toFixed(2);
    case "importeCentavos": return String(Math.round((Number(p.totales?.neto) || 0) * 100));
    case "referencia": return p.numero || "";
    case "concepto": return p.concepto || `Pago ${p.numero || ""}`;
    case "email": return cd.email || "";
    case "cuentaDebito": return ctx.cuentaDebito || "";
    case "rucEmpresa": return String(ctx.empresa?.ruc || "");
    case "fijo": return col.valor || "";
    default: return "";
  }
}

function ajustar(texto, col) {
  const ancho = Number(col.ancho) || 0;
  let t = col.mayusculas === false ? String(texto) : sinAcentos(texto).toUpperCase();
  if (!ancho) return t;
  if (t.length > ancho) return col.alinear === "der" ? t.slice(-ancho) : t.slice(0, ancho);
  const relleno = (col.relleno ?? " ").slice(0, 1) || " ";
  return col.alinear === "der" ? t.padStart(ancho, relleno) : t.padEnd(ancho, relleno);
}

function escaparDelimitado(t, sep) {
  const s = String(t);
  return sep && (s.includes(sep) || s.includes('"') || s.includes("\n")) ? `"${s.replace(/"/g, '""')}"` : s;
}

function reemplazarMarcas(plantilla, datos) {
  return String(plantilla || "").replace(/\{(\w+)\}/g, (_, k) => (datos[k] ?? ""));
}

// pagos: movimientos con cuentaDestino. ctx: { empresa, cuentaDebito }.
export function generarArchivo(formato, pagos, ctx) {
  const sep = formato.tipo === "delimitado" ? (formato.separador === "\\t" ? "\t" : formato.separador ?? ";") : "";
  const lineas = [];
  const total = redondear(pagos.reduce((s, p) => s + (Number(p.totales?.neto) || 0), 0), 2);
  const marcas = {
    FECHA: String(ctx.fechaPago || "").replace(/-/g, ""),
    CANTIDAD: String(pagos.length),
    TOTAL: String(Math.round(total)),
    TOTAL2: total.toFixed(2),
    RUC: String(ctx.empresa?.ruc || ""),
    CUENTA: ctx.cuentaDebito || "",
    LOTE: ctx.lote || "",
  };
  if (formato.cabecera) lineas.push(reemplazarMarcas(formato.cabecera, marcas));
  if (formato.tipo === "delimitado" && formato.encabezado) lineas.push(formato.columnas.map((c) => escaparDelimitado(c.titulo || c.campo, sep)).join(sep));
  pagos.forEach((p, i) => {
    const celdas = formato.columnas.map((c) => {
      const v = valorCampo(c.campo, { ...p, fechaPago: ctx.fechaPago }, ctx, i, c);
      return formato.tipo === "ancho_fijo" ? ajustar(v, c) : escaparDelimitado(c.ancho ? ajustar(v, c) : v, sep);
    });
    lineas.push(celdas.join(formato.tipo === "ancho_fijo" ? "" : sep));
  });
  if (formato.pie) lineas.push(reemplazarMarcas(formato.pie, marcas));
  const fin = formato.finLinea === "LF" ? "\n" : "\r\n";
  const nombre = reemplazarMarcas(formato.nombreArchivo || `pagos_{FECHA}_{LOTE}.${formato.extension || "txt"}`, marcas);
  return { contenido: lineas.join(fin) + fin, nombre, total, cantidad: pagos.length };
}

// Errores que impedirían que el banco acepte el archivo.
export function validarParaArchivo(formato, pagos) {
  const errores = [];
  const usa = (campo) => formato.columnas.some((c) => c.campo === campo);
  for (const p of pagos) {
    const cd = p.cuentaDestino || {};
    if (usa("cuenta") && !cd.numero) errores.push(`${p.numero} · ${p.terceroNombre}: sin cuenta bancaria de destino.`);
    if (usa("documento") && !(cd.documento || p.terceroRuc)) errores.push(`${p.numero} · ${p.terceroNombre}: sin documento del beneficiario.`);
    if (!(Number(p.totales?.neto) > 0)) errores.push(`${p.numero}: importe cero.`);
    if (formato.banco && formato.soloMismoBanco && cd.banco && cd.banco !== formato.banco) errores.push(`${p.numero}: la cuenta destino es de ${cd.banco} y el formato es sólo para ${formato.banco}.`);
  }
  return errores;
}
