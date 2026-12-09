// Cuentas bancarias y cajas de la empresa, con el saldo según los pagos y cobros confirmados.
import { vistaABM, insignia } from "../ui.js";
import { esc, fmtNum } from "../utils.js";
import { BANCOS, TIPOS_CUENTA_BANCARIA, MONEDAS } from "../config.js";
import { conPermisosDe, opcionesCuentas } from "./terceros.js";

async function movimientosPorCuenta(ctx) {
  const mapa = {};
  if (!ctx.moduloActivo("tesoreria") || !ctx.puede("tesoreria.ver")) return null;
  for (const [col, signo] of [["cobros", 1], ["pagos", -1]]) {
    let lista = [];
    try {
      lista = await ctx.db.listar(ctx.rutaEmpresa(col));
    } catch {
      continue;
    }
    for (const m of lista) {
      if (m.estado !== "emitido" || !m.cuentaFinancieraId) continue;
      mapa[m.cuentaFinancieraId] = (mapa[m.cuentaFinancieraId] || 0) + signo * (Number(m.totales?.neto) || 0);
    }
  }
  return mapa;
}

export default {
  async render(contenedor, ctx) {
    const c2 = conPermisosDe(ctx, "maestros");
    const [cuentas, movs] = await Promise.all([opcionesCuentas(ctx), movimientosPorCuenta(ctx)]);
    const saldo = (f) => (Number(f.saldoInicial) || 0) + (movs?.[f.id] || 0);
    vistaABM(contenedor, c2, {
      titulo: "Bancos y cajas",
      subtitulo: `Cuentas de ${esc(ctx.empresa.nombre)} desde las que se paga y donde se cobra.${movs ? " El saldo suma el saldo inicial, los cobros y resta los pagos confirmados." : ""}`,
      tituloRegistro: "cuenta",
      ruta: () => ctx.rutaEmpresa("cuentasFinancieras"),
      anchoModal: "lg",
      permisoCrear: "maestros.crear",
      permisoEditar: "maestros.editar",
      campos: [
        { nombre: "nombre", etiqueta: "Nombre", requerido: true, ancho: 2, placeholder: "Ej.: Itaú cuenta corriente Gs." },
        { nombre: "tipo", etiqueta: "Tipo", tipo: "select", opciones: [{ value: "banco", label: "Cuenta bancaria" }, { value: "caja", label: "Caja" }], defecto: "banco" },
        { nombre: "banco", etiqueta: "Banco", tipo: "select", opciones: BANCOS, vacio: "—" },
        { nombre: "numero", etiqueta: "Número de cuenta" },
        { nombre: "tipoCuenta", etiqueta: "Tipo de cuenta", tipo: "select", opciones: TIPOS_CUENTA_BANCARIA, vacio: "—" },
        { nombre: "moneda", etiqueta: "Moneda", tipo: "select", opciones: MONEDAS.map((m) => ({ value: m.codigo, label: `${m.codigo} · ${m.nombre}` })), defecto: "PYG" },
        { nombre: "cuentaContable", etiqueta: "Cuenta contable", tipo: "datalist", opciones: cuentas, oculto: !cuentas.length, ayuda: "Vacío: se usa Caja o Bancos de la configuración." },
        { nombre: "saldoInicial", etiqueta: "Saldo inicial", tipo: "dinero" },
        { nombre: "activo", tipo: "checkbox", textoCheck: "Activa", defecto: true },
      ],
      ordenar: (a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"),
      columnas: [
        { titulo: "Nombre", campo: "nombre", formato: (v) => `<strong>${esc(v)}</strong>` },
        { titulo: "Tipo", campo: "tipo", formato: (v) => insignia(v === "caja" ? "Caja" : "Banco", v === "caja" ? "acento" : "info") },
        { titulo: "Banco", campo: "banco" },
        { titulo: "N° de cuenta", campo: "numero", clase: "mono" },
        { titulo: "Moneda", campo: "moneda" },
        { titulo: "Cuenta contable", campo: "cuentaContable", clase: "mono" },
        ...(movs ? [{ titulo: "Saldo", valor: saldo, alinear: "der", formato: (v) => fmtNum(v, 0) }] : []),
        { titulo: "Estado", valor: (f) => (f.activo === false ? "Inactiva" : "Activa"), formato: (v) => insignia(v, v === "Activa" ? "ok" : "neutro") },
      ],
      normalizarAntes: (d) => {
        if (d.tipo === "banco" && !d.banco) throw new Error("Elegí el banco.");
        if (d.tipo === "caja") Object.assign(d, { banco: "", numero: "", tipoCuenta: "" });
        return d;
      },
    });
  },
};
