// Clientes y proveedores (un mismo tercero puede ser ambos). Incluye las cuentas bancarias que
// usa Tesorería para las transferencias y los archivos de pago masivo.
import { vistaABM, insignia, opciones, icon, el } from "../ui.js";
import { esc, formatearRuc, compararCuentas } from "../utils.js";
import { TIPOS_IDENTIFICACION, CONDICIONES, MONEDAS, BANCOS, TIPOS_CUENTA_BANCARIA } from "../config.js";

export function conPermisosDe(ctx, modulo) {
  const c = Object.create(ctx);
  c.puede = (p) => ctx.puede(p === "eliminar" ? `${modulo}.eliminar` : p);
  return c;
}

export async function opcionesCuentas(ctx) {
  if (!ctx.moduloActivo("contabilidad")) return [];
  try {
    return (await ctx.db.listar(ctx.rutaEmpresa("cuentas")))
      .filter((c) => c.asentable)
      .sort((a, b) => compararCuentas(a.cuenta, b.cuenta))
      .map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` }));
  } catch {
    return [];
  }
}

const FILTROS = [
  { id: "todos", texto: "Todos", filtro: () => true },
  { id: "clientes", texto: "Clientes", filtro: (f) => f.esCliente },
  { id: "proveedores", texto: "Proveedores", filtro: (f) => f.esProveedor },
];

function filaCuenta(c = {}) {
  return `<tr>
    <td><select data-k="banco">${opciones(BANCOS, c.banco, { vacio: "—" })}</select></td>
    <td><input data-k="codigoBanco" value="${esc(c.codigoBanco || "")}" placeholder="Código"></td>
    <td><input data-k="numero" value="${esc(c.numero || "")}" placeholder="N° de cuenta"></td>
    <td><select data-k="tipo">${opciones(TIPOS_CUENTA_BANCARIA, c.tipo || "CA")}</select></td>
    <td><select data-k="moneda">${opciones(MONEDAS.map((m) => ({ value: m.codigo, label: m.codigo })), c.moneda || "PYG")}</select></td>
    <td><input data-k="titular" value="${esc(c.titular || "")}" placeholder="Titular"></td>
    <td><input data-k="documento" value="${esc(c.documento || "")}" placeholder="RUC/CI titular"></td>
    <td><input data-k="email" value="${esc(c.email || "")}" placeholder="Correo"></td>
    <td><input type="radio" name="cb-principal" data-k="principal" ${c.principal ? "checked" : ""} title="Cuenta principal"></td>
    <td><button type="button" class="btn-icon peligro" data-quitar title="Quitar">${icon("trash")}</button></td>
  </tr>`;
}

function leerCuentas(form) {
  return [...form.querySelectorAll("[data-cuentas] tbody tr")]
    .map((tr) => {
      const o = {};
      tr.querySelectorAll("[data-k]").forEach((i) => (o[i.dataset.k] = i.type === "radio" ? i.checked : i.value.trim()));
      return o;
    })
    .filter((c) => c.numero);
}

export default {
  async render(contenedor, ctx) {
    const c2 = conPermisosDe(ctx, "maestros");
    const cuentas = await opcionesCuentas(ctx);
    let filtro = sessionStorage.getItem("p02:terceros") || "todos";
    contenedor.innerHTML = `<div class="filtros card" data-chips></div><div data-abm></div>`;
    const chips = contenedor.querySelector("[data-chips]");
    const zona = contenedor.querySelector("[data-abm]");
    const tiposId = TIPOS_IDENTIFICACION.map((t) => ({ value: t.codigo, label: `${t.codigo} · ${t.nombre}` }));
    const campoCuenta = (nombre, etiqueta, ayuda) => ({ nombre, etiqueta, tipo: "datalist", opciones: cuentas, ayuda, oculto: !cuentas.length });

    const pintar = () => {
      chips.innerHTML = FILTROS.map((f) => `<button class="chip ${f.id === filtro ? "activo" : ""}" data-f="${f.id}">${esc(f.texto)}</button>`).join("");
      chips.querySelectorAll("[data-f]").forEach((b) => b.addEventListener("click", () => {
        filtro = b.dataset.f;
        sessionStorage.setItem("p02:terceros", filtro);
        pintar();
      }));
      vistaABM(zona, c2, {
        titulo: "Clientes y proveedores",
        subtitulo: `Padrón de ${esc(ctx.empresa.nombre)}. El dígito verificador del RUC se calcula solo.`,
        tituloRegistro: "tercero",
        ruta: () => ctx.rutaEmpresa("terceros"),
        anchoModal: "xl",
        permisoCrear: "maestros.crear",
        permisoEditar: "maestros.editar",
        filtro: FILTROS.find((f) => f.id === filtro).filtro,
        campos: [
          { tipo: "titulo", etiqueta: "Identificación" },
          { nombre: "razonSocial", etiqueta: "Razón social / Nombre", requerido: true, ancho: 2, mayusculas: true },
          { nombre: "nombreFantasia", etiqueta: "Nombre de fantasía" },
          { nombre: "tipoIdentificacion", etiqueta: "Tipo de identificación", tipo: "select", opciones: tiposId, defecto: "11", requerido: true },
          { nombre: "ruc", etiqueta: "RUC / Documento", tipo: "ruc", campoDv: "dv", requerido: true, placeholder: "80012345-6" },
          { nombre: "esCliente", tipo: "checkbox", textoCheck: "Es cliente" },
          { nombre: "esProveedor", tipo: "checkbox", textoCheck: "Es proveedor" },
          { nombre: "email", etiqueta: "Correo", tipo: "email" },
          { nombre: "telefono", etiqueta: "Teléfono" },
          { nombre: "direccion", etiqueta: "Dirección", ancho: 2 },
          { nombre: "ciudad", etiqueta: "Ciudad" },
          { tipo: "titulo", etiqueta: "Condiciones comerciales" },
          { nombre: "condicion", etiqueta: "Condición habitual", tipo: "select", opciones: CONDICIONES, defecto: "contado" },
          { nombre: "plazoDias", etiqueta: "Plazo (días)", tipo: "numero", min: 0, defecto: 0 },
          { nombre: "moneda", etiqueta: "Moneda", tipo: "select", opciones: MONEDAS.map((m) => ({ value: m.codigo, label: `${m.codigo} · ${m.nombre}` })), defecto: "PYG" },
          { nombre: "limiteCredito", etiqueta: "Límite de crédito", tipo: "dinero" },
          { nombre: "exentoRetencion", tipo: "checkbox", textoCheck: "No se le practican retenciones" },
          ...(cuentas.length ? [{ tipo: "titulo", etiqueta: "Contabilidad (opcional: si se deja vacío se usa la configuración)" }] : []),
          campoCuenta("cuentaGasto", "Cuenta de gasto habitual", "Para facturas de compra sin cuenta en el producto."),
          campoCuenta("cuentaProveedor", "Cuenta del proveedor"),
          campoCuenta("cuentaCliente", "Cuenta del cliente"),
          { nombre: "observaciones", etiqueta: "Observaciones", tipo: "textarea", ancho: "full" },
          { nombre: "activo", tipo: "checkbox", textoCheck: "Activo", defecto: true },
        ],
        extraForm: () => `
          <div class="form-titulo span-full">Cuentas bancarias (para transferencias y pagos masivos)</div>
          <div class="span-full tabla-scroll" data-cuentas>
            <table class="tabla tabla-editable"><thead><tr><th>Banco</th><th>Código</th><th>Cuenta</th><th>Tipo</th><th>Moneda</th><th>Titular</th><th>Documento</th><th>Correo</th><th title="Principal">Princ.</th><th></th></tr></thead><tbody></tbody></table>
            <button type="button" class="btn btn-secundario btn-chico" data-agregar-cuenta>${icon("plus")}<span>Agregar cuenta</span></button>
          </div>`,
        alMontarForm: (form, fila) => {
          const tbody = form.querySelector("[data-cuentas] tbody");
          const agregar = (c) => {
            const tr = el(`<table><tbody>${filaCuenta(c)}</tbody></table>`).querySelector("tr");
            tr.querySelector("[data-quitar]").addEventListener("click", () => tr.remove());
            tbody.appendChild(tr);
          };
          (fila?.cuentasBancarias || []).forEach(agregar);
          form.querySelector("[data-agregar-cuenta]").addEventListener("click", () => agregar({ principal: !tbody.children.length, titular: form.querySelector('[name="razonSocial"]').value }));
        },
        ordenar: (a, b) => String(a.razonSocial).localeCompare(String(b.razonSocial), "es"),
        columnas: [
          { titulo: "Razón social", campo: "razonSocial", formato: (v, f) => `<strong>${esc(v)}</strong>${f?.nombreFantasia ? `<br><small class="ayuda">${esc(f.nombreFantasia)}</small>` : ""}` },
          { titulo: "RUC / Doc.", valor: (f) => (f.tipoIdentificacion === "11" ? formatearRuc(f.ruc, f.dv) : f.ruc) },
          { titulo: "Tipo", valor: (f) => [f.esCliente ? "Cliente" : "", f.esProveedor ? "Proveedor" : ""].filter(Boolean).join(" y "), formato: (v, f) => (f?.esCliente ? insignia("Cliente", "ok") : "") + " " + (f?.esProveedor ? insignia("Proveedor", "info") : "") },
          { titulo: "Condición", valor: (f) => (f.condicion === "credito" ? `Crédito ${f.plazoDias || 0} d` : "Contado") },
          { titulo: "Cuentas", valor: (f) => (f.cuentasBancarias || []).length, alinear: "der" },
          { titulo: "Teléfono", campo: "telefono" },
          { titulo: "Estado", valor: (f) => (f.activo === false ? "Inactivo" : "Activo"), formato: (v) => insignia(v, v === "Activo" ? "ok" : "neutro") },
        ],
        normalizarAntes: async (datos, fila, filas, form) => {
          if (!datos.esCliente && !datos.esProveedor) throw new Error("Marcá si es cliente, proveedor o ambos.");
          if (datos.tipoIdentificacion !== "11") datos.dv = null;
          const dup = filas.find((f) => f.ruc === datos.ruc && f.id !== fila?.id);
          if (dup) throw new Error(`Ya existe un tercero con ese documento: ${dup.razonSocial}.`);
          const cb = leerCuentas(form);
          if (cb.length && !cb.some((c) => c.principal)) cb[0].principal = true;
          for (const c of cb) if (!c.documento) c.documento = datos.tipoIdentificacion === "11" && datos.dv !== null && datos.dv !== undefined ? `${datos.ruc}-${datos.dv}` : datos.ruc;
          datos.cuentasBancarias = cb;
          return datos;
        },
      });
    };
    pintar();
  },
};
