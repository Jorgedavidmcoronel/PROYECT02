// Configuración del ERP: todo lo que es regla de negocio se ajusta desde acá, por empresa
// (empresa.parametros / empresa.modulos / colecciones reglasAprobacion y formatosBanco) o global
// (config/general: impresión).
import { encabezado, boton, toast, icon, el, renderCampos, conectarCampos, leerCampos, confirmar, cargando, insignia, opciones, renderTabla, abrirModal, estadoVacio } from "../ui.js";
import { esc, fmtNum, parseNum, compararCuentas, descargarJSON, leerArchivoTexto, fmtFechaHora, hoyISO } from "../utils.js";
import {
  APP, MONEDAS, NUMERACION_DEFECTO, RETENCIONES_DEFECTO, CUENTAS_DEFECTO, RG90_DEFECTO, RRHH_DEFECTO, BANCOS, CAMPOS_ARCHIVO_BANCO,
  FORMATOS_BANCO_EJEMPLO, IMPRESION_DEFECTO, TIPOS_DOCUMENTO_IMPRESION, FUNCIONES_RESPONSABLE, ACENTOS, APARIENCIA_DEFECTO,
} from "../config.js";
import { MODULOS, MODULOS_DEFECTO } from "../modulos.js";
import { TIPOS_APROBABLES } from "../erp/aprobaciones.js";
import { generarArchivo } from "../erp/bancos.js";

const PESTANAS = [
  { id: "modulos", texto: "Módulos", icono: "layers", empresa: true },
  { id: "flujo", texto: "Flujo y controles", icono: "check2", empresa: true },
  { id: "numeracion", texto: "Numeración", icono: "ticket", empresa: true },
  { id: "aprobaciones", texto: "Aprobaciones", icono: "shield", empresa: true },
  { id: "retenciones", texto: "Impuestos y retenciones", icono: "receipt", empresa: true },
  { id: "contabilizacion", texto: "Contabilización", icono: "journal", empresa: true },
  { id: "bancos", texto: "Formatos bancarios", icono: "wallet", empresa: true },
  { id: "rg90", texto: "RG 90", icono: "upload", empresa: true },
  { id: "personal", texto: "Personal", icono: "user", empresa: true },
  { id: "impresion", texto: "Impresión", icono: "printer" },
  { id: "apariencia", texto: "Apariencia", icono: "palette" },
  { id: "respaldo", texto: "Respaldo", icono: "database", empresa: true },
];

const SERIES = {
  pedidoCompra: "Pedidos de compra",
  pedidoVenta: "Pedidos de venta",
  facturaVenta: "Facturas de venta",
  notaCreditoVenta: "Notas de crédito de venta",
  pago: "Órdenes de pago",
  cobro: "Recibos de cobro",
  lotePago: "Lotes de pago masivo",
  liquidacion: "Liquidaciones de sueldos",
};
const SERIES_FISCALES = ["facturaVenta", "notaCreditoVenta"];

const ETIQUETAS_CUENTAS = {
  caja: "Caja", banco: "Bancos (si la cuenta bancaria no tiene cuenta propia)", clientes: "Clientes (deudores por ventas)",
  anticiposProveedores: "Anticipos a proveedores", ivaCredito10: "IVA crédito fiscal 10%", ivaCredito5: "IVA crédito fiscal 5%",
  retencionesRecibidas: "Retenciones de IVA recibidas", mercaderias: "Mercaderías", proveedores: "Proveedores",
  ivaDebito10: "IVA débito fiscal 10%", ivaDebito5: "IVA débito fiscal 5%", retencionesAPagar: "Retenciones a pagar (practicadas)",
  sueldosAPagar: "Sueldos a pagar", ipsAPagar: "IPS a pagar", ventas10: "Ventas gravadas 10%", ventas5: "Ventas gravadas 5%",
  ventasExentas: "Ventas exentas", compras: "Compras / gasto por defecto", sueldos: "Sueldos y jornales", cargasSociales: "Cargas sociales (IPS patronal)",
  diferenciaCambioPos: "Diferencia de cambio positiva", diferenciaCambioNeg: "Diferencia de cambio negativa", resultadoEjercicio: "Resultado del ejercicio",
};

const gs = (n) => `Gs. ${fmtNum(n || 0)}`;

// Formulario simple dentro de una tarjeta con botón Guardar.
function formulario(zona, { titulo = "", ayuda = "", campos, valores, alGuardar, extraArriba = "" }) {
  const form = el(`<form class="card form-grid" novalidate>${titulo ? `<div class="form-titulo span-full">${esc(titulo)}</div>` : ""}${ayuda ? `<p class="ayuda span-full">${ayuda}</p>` : ""}${extraArriba}${renderCampos(campos, valores)}<div class="span-full fila-botones fin">${boton("Guardar", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div></form>`);
  zona.innerHTML = "";
  zona.appendChild(form);
  conectarCampos(form);
  form.addEventListener("submit", (e) => e.preventDefault());
  form.querySelector('[data-accion="guardar"]').addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await alGuardar(leerCampos(form, campos), form);
      toast("Cambios guardados.");
    } catch (err) {
      toast(err, "error", 6000);
    } finally {
      b.disabled = false;
    }
  });
  return form;
}

function textoRegla(r) {
  const tipo = TIPOS_APROBABLES.find((t) => t.value === r.tipoDoc)?.label || r.tipoDoc;
  const rango = Number(r.montoHasta) > 0 ? `de ${gs(r.montoDesde)} a ${gs(r.montoHasta)}` : `desde ${gs(r.montoDesde)}`;
  const niveles = (r.niveles || [])
    .map((n, i) => {
      const quien = [n.aprobadores ? String(n.aprobadores).split(/[\s,;]+/).filter(Boolean).join(", ") : "", n.rol ? `rol ${n.rol}` : ""].filter(Boolean).join(" o ") || "cualquier aprobador";
      const firmas = Math.max(1, Number(n.cantidad) || 1);
      return `${i + 1}) ${n.nombre || `Nivel ${i + 1}`} (${quien}, ${firmas} firma${firmas === 1 ? "" : "s"})`;
    })
    .join(" → ");
  return `${tipo} ${rango}${r.centroCosto ? ` · centro de costo ${r.centroCosto}` : ""}: ${niveles || "sin niveles"}`;
}

const PAGOS_EJEMPLO = [
  { numero: "OP-000101", terceroNombre: "Proveedor Ejemplo S.A.", terceroRuc: "80012345-6", moneda: "PYG", totales: { neto: 1500000 }, cuentaDestino: { banco: "Banco Continental", numero: "1234567", tipo: "CC", titular: "Proveedor Ejemplo S.A.", documento: "80012345-6", email: "pagos@ejemplo.com.py" } },
  { numero: "OP-000102", terceroNombre: "Juan Pérez", terceroRuc: "1234567", moneda: "PYG", totales: { neto: 350000 }, cuentaDestino: { banco: "Banco Itaú Paraguay", numero: "98765-4", tipo: "CA", titular: "Juan Pérez", documento: "1234567" } },
];

export default {
  async render(contenedor, ctx) {
    if (!ctx.puede("sistema.configurar")) {
      contenedor.innerHTML = estadoVacio("Sin permiso", "Tu usuario no puede modificar la configuración.");
      return;
    }
    const guardada = sessionStorage.getItem("p02:config");
    let pestana = PESTANAS.some((p) => p.id === guardada) ? guardada : ctx.empresa ? "modulos" : "apariencia";
    contenedor.innerHTML = `
      ${encabezado("Configuración", ctx.empresa ? `Reglas del sistema para <strong>${esc(ctx.empresa.nombre)}</strong>. Lo marcado como global aplica a todas las empresas.` : "Seleccioná una empresa para configurar sus reglas.")}
      <div class="tabs tabs-scroll">${PESTANAS.map((p) => `<button class="tab" data-tab="${p.id}">${icon(p.icono)}<span>${esc(p.texto)}</span></button>`).join("")}</div>
      <div data-zona></div>`;
    const zona = contenedor.querySelector("[data-zona]");

    const vistas = {
      // ---------- a. Módulos ----------
      async modulos() {
        const activos = { ...MODULOS_DEFECTO, ...(ctx.empresa.modulos || {}) };
        zona.innerHTML = `
          <div class="card">
            <p class="ayuda">Activá sólo lo que la empresa usa: el menú, las pantallas y los permisos se ajustan solos. Desactivar un módulo no borra datos.</p>
            <div class="grid-modulos">${MODULOS.map((m) => `
              <div class="modulo-tarjeta">
                ${icon(m.icono)}
                <div style="flex:1">
                  <label class="switch"><input type="checkbox" data-mod="${m.id}" ${m.fijo || activos[m.id] ? "checked" : ""} ${m.fijo ? "disabled" : ""}><span class="switch-pista"></span><span class="switch-texto"><strong>${esc(m.nombre)}</strong>${m.fijo ? " · siempre activo" : ""}</span></label>
                  <p>${esc(m.descripcion)}</p>
                  ${m.depende ? `<p>Necesita: ${m.depende.map((d) => esc(MODULOS.find((x) => x.id === d)?.nombre || d)).join(" o ")}.</p>` : ""}
                </div>
              </div>`).join("")}</div>
            <div data-avisos></div>
            <div class="fila-botones fin">${boton("Guardar módulos", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div>
          </div>`;
        const leer = () => Object.fromEntries(MODULOS.filter((m) => !m.fijo).map((m) => [m.id, zona.querySelector(`[data-mod="${m.id}"]`).checked]));
        const avisar = () => {
          const sel = leer();
          const avisos = MODULOS.filter((m) => m.depende && sel[m.id] && !m.depende.some((d) => sel[d])).map((m) => `${m.nombre} necesita ${m.depende.map((d) => MODULOS.find((x) => x.id === d)?.nombre).join(" o ")} activo: no se mostrará hasta que lo actives.`);
          zona.querySelector("[data-avisos]").innerHTML = avisos.map((a) => `<div class="alerta alerta-aviso">${icon("alert")}<span>${esc(a)}</span></div>`).join("");
        };
        zona.querySelectorAll("[data-mod]").forEach((i) => i.addEventListener("change", avisar));
        avisar();
        zona.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
          try {
            await ctx.guardarEmpresa({ modulos: leer() });
            ctx.repintarMenu();
            toast("Módulos actualizados.");
          } catch (e) {
            toast(e, "error");
          }
        });
      },

      // ---------- b. Flujo y controles ----------
      async flujo() {
        const p = ctx.params;
        const campos = [
          { tipo: "titulo", etiqueta: "Circuito de compras y ventas" },
          { nombre: "exigirPedidoCompra", tipo: "checkbox", textoCheck: "Una factura de compra sólo se carga desde un pedido de compra aprobado" },
          { nombre: "exigirPedidoVenta", tipo: "checkbox", textoCheck: "Una factura de venta sólo se emite desde un pedido de venta aprobado" },
          { nombre: "toleranciaFacturaPedido", etiqueta: "Tolerancia de precio factura vs. pedido (%)", tipo: "numero", min: 0, ayuda: "Si la factura supera el precio del pedido en más de este porcentaje, el sistema avisa." },
          { tipo: "titulo", etiqueta: "Automatismos" },
          { nombre: "asientoAutomatico", tipo: "checkbox", textoCheck: "Generar asientos contables al confirmar facturas, pagos, cobros y sueldos" },
          { nombre: "controlStock", tipo: "checkbox", textoCheck: "Mover stock al confirmar facturas (productos de tipo bien)" },
          { nombre: "auditoria", tipo: "checkbox", textoCheck: "Registrar auditoría de altas, cambios y bajas" },
          { tipo: "titulo", etiqueta: "Varios" },
          { nombre: "diasAvisoVencimiento", etiqueta: "Avisar vencimientos con (días de anticipación)", tipo: "numero", min: 0 },
          { nombre: "monedaBase", etiqueta: "Moneda base", tipo: "select", requerido: true, opciones: MONEDAS.map((m) => ({ value: m.codigo, label: m.nombre })) },
        ];
        formulario(zona, {
          campos,
          valores: p,
          alGuardar: (d) => ctx.guardarParametros({ ...d, toleranciaFacturaPedido: Number(d.toleranciaFacturaPedido) || 0, diasAvisoVencimiento: Number(d.diasAvisoVencimiento) || 0 }),
        });
      },

      // ---------- c. Numeración ----------
      async numeracion() {
        const num = { ...structuredClone(NUMERACION_DEFECTO), ...(ctx.params.numeracion || {}) };
        const ret = { ...RETENCIONES_DEFECTO.numeracion, ...(ctx.params.retenciones?.numeracion || {}) };
        const celda = (k, campo, v, tipo = "text", extra = "") => `<td><input type="${tipo}" data-k="${k}" data-c="${campo}" value="${esc(v ?? "")}" ${extra}></td>`;
        zona.innerHTML = `
          <div class="card">
            <div class="alerta alerta-info">${icon("info")}<span>El contador real de cada serie vive en la empresa (<code>contadores</code>) y no repite ni salta números aunque dos usuarios guarden a la vez. “Próximo” funciona como <strong>mínimo</strong>: si lo subís, la serie salta a ese número (por ejemplo al empezar un timbrado nuevo); si lo bajás, no tiene efecto.</span></div>
            <div class="tabla-scroll"><table class="tabla tabla-editable">
              <thead><tr><th>Serie</th><th>Prefijo</th><th>Próximo</th><th>Dígitos</th><th>Timbrado</th><th>Vigencia desde</th><th>Vigencia hasta</th></tr></thead>
              <tbody>
                ${Object.keys(SERIES).map((k) => {
                  const s = num[k] || {};
                  const fiscal = SERIES_FISCALES.includes(k);
                  return `<tr><td><strong>${esc(SERIES[k])}</strong></td>${celda(k, "prefijo", s.prefijo)}${celda(k, "proximo", s.proximo, "number", 'min="1" style="width:110px"')}${celda(k, "digitos", s.digitos, "number", 'min="0" max="12" style="width:80px"')}${fiscal ? `${celda(k, "timbrado", s.timbrado, "text", 'maxlength="8" style="width:120px"')}${celda(k, "vigenciaDesde", s.vigenciaDesde, "date")}${celda(k, "vigenciaHasta", s.vigenciaHasta, "date")}` : "<td></td><td></td><td></td>"}</tr>`;
                }).join("")}
                <tr><td><strong>Comprobantes de retención</strong></td>${celda("_ret", "prefijo", ret.prefijo)}${celda("_ret", "proximo", ret.proximo, "number", 'min="1" style="width:110px"')}<td>7</td>${celda("_ret", "timbrado", ret.timbrado, "text", 'maxlength="8" style="width:120px"')}<td></td><td></td></tr>
              </tbody>
            </table></div>
            <p class="ayuda">Ejemplo: prefijo <code>001-001-</code> con 7 dígitos da <code>001-001-0000001</code>. Las facturas de venta no se emiten si falta el timbrado o si la fecha supera la vigencia.</p>
            <div class="fila-botones fin">${boton("Guardar numeración", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div>
          </div>`;
        zona.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
          try {
            const nueva = structuredClone(num);
            const nuevaRet = { ...ret };
            zona.querySelectorAll("[data-k]").forEach((i) => {
              const destino = i.dataset.k === "_ret" ? nuevaRet : (nueva[i.dataset.k] ||= {});
              const c = i.dataset.c;
              destino[c] = ["proximo", "digitos"].includes(c) ? Math.max(c === "proximo" ? 1 : 0, Number(i.value) || 0) : i.value.trim();
            });
            for (const k of SERIES_FISCALES) {
              const t = nueva[k].timbrado;
              if (t && !/^\d{8}$/.test(t)) throw new Error(`${SERIES[k]}: el timbrado debe tener 8 dígitos.`);
              if (nueva[k].vigenciaDesde && nueva[k].vigenciaHasta && nueva[k].vigenciaDesde > nueva[k].vigenciaHasta) throw new Error(`${SERIES[k]}: la vigencia está invertida.`);
            }
            if (nuevaRet.timbrado && !/^\d{8}$/.test(nuevaRet.timbrado)) throw new Error("Retenciones: el timbrado debe tener 8 dígitos.");
            await ctx.guardarParametros({ numeracion: nueva, retenciones: { numeracion: nuevaRet } });
            toast("Numeración guardada.");
          } catch (e) {
            toast(e, "error", 6000);
          }
        });
      },

      // ---------- d. Aprobaciones ----------
      async aprobaciones() {
        const ruta = ctx.rutaEmpresa("reglasAprobacion");
        const centros = await ctx.db.listar(ctx.rutaEmpresa("centrosCosto")).catch(() => []);
        const roles = Object.entries(ctx.roles || {}).map(([k, r]) => ({ value: k, label: r.nombre || k }));
        zona.innerHTML = `
          <div class="card">
            <div class="card-cabecera"><div><h3 class="card-titulo">Reglas de aprobación</h3><p class="ayuda">Cuando un documento se envía, se usa la regla activa de su tipo cuyo rango de monto (en guaraníes) lo incluye; si hay varias, la de mayor “desde”. Sin regla, el documento se aprueba solo.</p></div>
              <div class="fila-botones">${boton("Nueva regla", { icono: "plus", clase: "btn-primario", accion: "nueva" })}</div></div>
            <div data-tabla>${cargando()}</div>
          </div>`;
        let tabla;
        const cargar = async () => {
          const reglas = (await ctx.db.listar(ruta, { fresco: true })).sort((a, b) => String(a.tipoDoc).localeCompare(String(b.tipoDoc)) || (Number(a.montoDesde) || 0) - (Number(b.montoDesde) || 0));
          const opts = {
            columnas: [
              { titulo: "Regla", campo: "nombre", formato: (v, f) => `<div class="celda-doble"><strong>${esc(v || "(sin nombre)")}</strong><small>${esc(textoRegla(f))}</small></div>` },
              { titulo: "Documento", valor: (f) => TIPOS_APROBABLES.find((t) => t.value === f.tipoDoc)?.label || f.tipoDoc },
              { titulo: "Desde", campo: "montoDesde", alinear: "der", formato: (v) => fmtNum(v || 0) },
              { titulo: "Hasta", campo: "montoHasta", alinear: "der", formato: (v) => (Number(v) > 0 ? fmtNum(v) : "sin tope") },
              { titulo: "Niveles", valor: (f) => (f.niveles || []).length, alinear: "der" },
              { titulo: "Estado", campo: "activo", formato: (v) => (v === false ? insignia("Inactiva", "neutro") : insignia("Activa", "ok")) },
            ],
            filas: reglas,
            acciones: [
              { icono: "edit", titulo: "Editar", onClick: (f) => editar(f) },
              { icono: "copy", titulo: "Duplicar", onClick: (f) => { const { id, ...resto } = f; editar({ ...structuredClone(resto), nombre: `${f.nombre || ""} (copia)` }, true); } },
              { icono: "trash", titulo: "Eliminar", peligro: true, onClick: async (f) => { if (await confirmar(`¿Eliminar la regla "${f.nombre}"? Los documentos ya enviados siguen con la regla que tenían.`, { peligro: true, textoOk: "Eliminar" })) { await ctx.db.eliminar(ruta, f.id, f.nombre); toast("Regla eliminada."); cargar(); } } },
            ],
            alClick: (f) => editar(f),
            vacio: "No hay reglas: todos los documentos se aprueban al enviarlos.",
          };
          if (tabla) tabla.setFilas(reglas);
          else tabla = renderTabla(zona.querySelector("[data-tabla]"), opts);
        };
        const editar = (regla = null, copia = false) => {
          const r = regla ? structuredClone(regla) : { nombre: "", tipoDoc: "pedidoCompra", montoDesde: 0, montoHasta: 0, centroCosto: "", noAutoaprobar: true, activo: true, niveles: [{ nombre: "Jefe de área", aprobadores: "", rol: "", cantidad: 1 }] };
          let niveles = (r.niveles || []).map((n) => ({ ...n }));
          const campos = [
            { nombre: "nombre", etiqueta: "Nombre de la regla", requerido: true, ancho: "full", placeholder: "Ej.: Compras grandes" },
            { nombre: "tipoDoc", etiqueta: "Tipo de documento", tipo: "select", requerido: true, opciones: TIPOS_APROBABLES },
            { nombre: "centroCosto", etiqueta: "Centro de costo (opcional)", tipo: "select", opciones: centros.map((c) => ({ value: c.codigo || c.id, label: c.nombre || c.codigo })), vacio: "— Todos —" },
            { nombre: "montoDesde", etiqueta: "Monto desde (Gs.)", tipo: "dinero" },
            { nombre: "montoHasta", etiqueta: "Monto hasta (Gs., 0 = sin tope)", tipo: "dinero" },
            { nombre: "noAutoaprobar", tipo: "checkbox", textoCheck: "Quien carga el documento no puede aprobarlo" },
            { nombre: "mismoAprobador", tipo: "checkbox", textoCheck: "Permitir que una misma persona firme más de un nivel" },
            { nombre: "activo", tipo: "checkbox", textoCheck: "Regla activa" },
          ];
          const form = el(`<form class="form-grid" novalidate>${renderCampos(campos, r)}
            <div class="form-titulo span-full">Niveles de aprobación (en orden)</div>
            <p class="ayuda span-full">Cada nivel lo firman los correos indicados o cualquier usuario del rol elegido (con permiso de aprobar). Si no indicás ninguno, firma cualquier usuario con permiso de aprobar en el módulo.</p>
            <div class="span-full tabla-scroll"><table class="tabla tabla-editable"><thead><tr><th>Nivel</th><th>Correos de aprobadores</th><th>o rol</th><th>Firmas</th><th></th></tr></thead><tbody data-niveles></tbody></table></div>
            <div class="span-full fila-botones">${boton("Agregar nivel", { icono: "plus", accion: "nivel" })}</div>
            <div class="span-full alerta alerta-info" data-vista></div></form>`);
          conectarCampos(form);
          const tbody = form.querySelector("[data-niveles]");
          const leerNiveles = () => {
            tbody.querySelectorAll("tr").forEach((tr, i) => {
              tr.querySelectorAll("[data-c]").forEach((inp) => (niveles[i][inp.dataset.c] = inp.dataset.c === "cantidad" ? Math.max(1, Number(inp.value) || 1) : inp.value.trim()));
            });
          };
          const vista = () => {
            leerNiveles();
            const v = { ...r, tipoDoc: form.querySelector('[name="tipoDoc"]').value, montoDesde: parseNum(form.querySelector('[name="montoDesde"]').value), montoHasta: parseNum(form.querySelector('[name="montoHasta"]').value), centroCosto: form.querySelector('[name="centroCosto"]').value, niveles };
            form.querySelector("[data-vista]").innerHTML = `${icon("info")}<span>${esc(textoRegla(v))}</span>`;
          };
          const pintar = () => {
            tbody.innerHTML = niveles.map((n, i) => `<tr>
              <td><input data-c="nombre" value="${esc(n.nombre || "")}" placeholder="Nivel ${i + 1}"></td>
              <td><input data-c="aprobadores" value="${esc(n.aprobadores || "")}" placeholder="jefe@empresa.com.py, gerente@empresa.com.py"></td>
              <td><select data-c="rol">${opciones(roles, n.rol, { vacio: "—" })}</select></td>
              <td><input data-c="cantidad" type="number" min="1" value="${esc(n.cantidad || 1)}" style="width:70px"></td>
              <td class="acciones"><button type="button" class="btn-icon" data-sub="${i}" title="Subir">↑</button><button type="button" class="btn-icon" data-baj="${i}" title="Bajar">↓</button><button type="button" class="btn-icon peligro" data-quitar="${i}" title="Quitar">${icon("x")}</button></td></tr>`).join("") || `<tr><td colspan="5" class="vacio">Agregá al menos un nivel.</td></tr>`;
            vista();
          };
          tbody.addEventListener("click", (e) => {
            const b = e.target.closest("button");
            if (!b) return;
            leerNiveles();
            if (b.dataset.quitar !== undefined) niveles.splice(Number(b.dataset.quitar), 1);
            if (b.dataset.sub !== undefined && Number(b.dataset.sub) > 0) { const i = Number(b.dataset.sub); [niveles[i - 1], niveles[i]] = [niveles[i], niveles[i - 1]]; }
            if (b.dataset.baj !== undefined && Number(b.dataset.baj) < niveles.length - 1) { const i = Number(b.dataset.baj); [niveles[i + 1], niveles[i]] = [niveles[i], niveles[i + 1]]; }
            pintar();
          });
          form.addEventListener("input", vista);
          form.addEventListener("change", vista);
          form.querySelector('[data-accion="nivel"]').addEventListener("click", () => { leerNiveles(); niveles.push({ nombre: "", aprobadores: "", rol: "", cantidad: 1 }); pintar(); });
          form.addEventListener("submit", (e) => e.preventDefault());
          pintar();
          abrirModal({
            titulo: regla && !copia ? "Editar regla de aprobación" : "Nueva regla de aprobación",
            ancho: "lg",
            contenido: form,
            acciones: [
              { texto: "Cancelar" },
              {
                texto: "Guardar",
                clase: "btn-primario",
                icono: "check",
                onClick: async () => {
                  const d = leerCampos(form, campos);
                  leerNiveles();
                  if (!niveles.length) throw new Error("La regla necesita al menos un nivel.");
                  const correoMal = niveles.flatMap((n) => String(n.aprobadores || "").split(/[\s,;]+/).filter(Boolean)).find((c) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c));
                  if (correoMal) throw new Error(`Correo inválido: ${correoMal}`);
                  if (Number(d.montoHasta) > 0 && Number(d.montoHasta) < Number(d.montoDesde)) throw new Error("El monto hasta es menor que el monto desde.");
                  const doc = { ...d, montoDesde: Number(d.montoDesde) || 0, montoHasta: Number(d.montoHasta) || 0, niveles: niveles.map((n) => ({ nombre: n.nombre || "", aprobadores: String(n.aprobadores || "").toLowerCase(), rol: n.rol || "", cantidad: Math.max(1, Number(n.cantidad) || 1) })) };
                  await ctx.db.guardar(ruta, doc, regla && !copia ? regla.id : null);
                  toast("Regla guardada.");
                  cargar();
                },
              },
            ],
          });
        };
        zona.querySelector('[data-accion="nueva"]').addEventListener("click", () => editar());
        await cargar();
      },

      // ---------- e. Impuestos y retenciones ----------
      async retenciones() {
        const r = { ...structuredClone(RETENCIONES_DEFECTO), ...(ctx.params.retenciones || {}) };
        const valores = {
          agenteRetencion: r.agenteRetencion,
          iva_activo: r.iva?.activo, iva_porcentaje: r.iva?.porcentaje, iva_minimo: r.iva?.minimo, iva_descripcion: r.iva?.descripcion,
          renta_activo: r.renta?.activo, renta_porcentaje: r.renta?.porcentaje, renta_minimo: r.renta?.minimo, renta_descripcion: r.renta?.descripcion,
        };
        const campos = [
          { nombre: "agenteRetencion", tipo: "checkbox", textoCheck: "La empresa es agente de retención (calcula retenciones al pagar a proveedores)" },
          { tipo: "titulo", etiqueta: "Retención de IVA" },
          { nombre: "iva_activo", tipo: "checkbox", textoCheck: "Retener IVA" },
          { nombre: "iva_porcentaje", etiqueta: "Porcentaje sobre el IVA de la factura (%)", tipo: "numero", min: 0, max: 100 },
          { nombre: "iva_minimo", etiqueta: "Retener sólo desde (total de la factura, Gs.)", tipo: "dinero" },
          { nombre: "iva_descripcion", etiqueta: "Descripción", ancho: "full" },
          { tipo: "titulo", etiqueta: "Retención de renta" },
          { nombre: "renta_activo", tipo: "checkbox", textoCheck: "Retener renta" },
          { nombre: "renta_porcentaje", etiqueta: "Porcentaje sobre el monto sin IVA (%)", tipo: "numero", min: 0, max: 100 },
          { nombre: "renta_minimo", etiqueta: "Retener sólo desde (total de la factura, Gs.)", tipo: "dinero" },
          { nombre: "renta_descripcion", etiqueta: "Descripción", ancho: "full" },
        ];
        formulario(zona, {
          ayuda: "Los porcentajes y mínimos son de referencia: verificá siempre la normativa vigente de la DNIT y la resolución que te designó agente de retención. Los proveedores marcados como “exentos de retención” en su ficha nunca se retienen. La numeración de los comprobantes está en la pestaña Numeración.",
          extraArriba: `<div class="alerta alerta-aviso span-full">${icon("alert")}<span>Valores de referencia: confirmalos con tu contador antes de emitir retenciones.</span></div>`,
          campos,
          valores,
          alGuardar: (d) =>
            ctx.guardarParametros({
              retenciones: {
                agenteRetencion: d.agenteRetencion,
                iva: { activo: d.iva_activo, porcentaje: Number(d.iva_porcentaje) || 0, minimo: Number(d.iva_minimo) || 0, descripcion: d.iva_descripcion },
                renta: { activo: d.renta_activo, porcentaje: Number(d.renta_porcentaje) || 0, minimo: Number(d.renta_minimo) || 0, descripcion: d.renta_descripcion },
              },
            }),
        });
      },

      // ---------- f. Contabilización ----------
      async contabilizacion() {
        const actuales = { ...CUENTAS_DEFECTO, ...(ctx.params.cuentas || {}) };
        const plan = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
        const asentables = plan.filter((c) => c.asentable);
        const existe = (c) => asentables.some((x) => x.cuenta === c);
        const desc = (c) => asentables.find((x) => x.cuenta === c)?.descripcion || "";
        zona.innerHTML = `
          <div class="card">
            <p class="ayuda">Cuentas que usan los asientos automáticos. La ficha del producto (cuenta de compra o venta), del proveedor o cliente y de la cuenta bancaria pueden sobrescribirlas para casos puntuales.</p>
            ${!plan.length ? `<div class="alerta alerta-aviso">${icon("alert")}<span>Esta empresa no tiene plan de cuentas. Cargalo en <a href="#/cuentas">Plan de cuentas</a> para poder validar.</span></div>` : ""}
            <datalist id="dl-cuentas-cfg">${asentables.map((c) => `<option value="${esc(c.cuenta)}">${esc(c.descripcion)}</option>`).join("")}</datalist>
            <div class="tabla-scroll"><table class="tabla tabla-editable">
              <thead><tr><th>Uso</th><th>Cuenta</th><th>Descripción en el plan</th></tr></thead>
              <tbody>${Object.keys(CUENTAS_DEFECTO).map((k) => `<tr><td>${esc(ETIQUETAS_CUENTAS[k] || k)}</td><td><input list="dl-cuentas-cfg" data-cta="${k}" value="${esc(actuales[k] || "")}" style="width:160px"></td><td data-desc="${k}" class="${existe(actuales[k]) ? "" : "texto-error"}">${esc(desc(actuales[k]) || (actuales[k] ? "No existe o no es asentable" : "Sin asignar"))}</td></tr>`).join("")}</tbody>
            </table></div>
            <div class="fila-botones fin">${boton("Restablecer por defecto", { accion: "reset" })}${boton("Guardar cuentas", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div>
          </div>`;
        zona.querySelectorAll("[data-cta]").forEach((i) =>
          i.addEventListener("input", () => {
            const td = zona.querySelector(`[data-desc="${i.dataset.cta}"]`);
            const v = i.value.trim();
            td.textContent = desc(v) || (v ? "No existe o no es asentable" : "Sin asignar");
            td.className = existe(v) ? "" : "texto-error";
          })
        );
        zona.querySelector('[data-accion="reset"]').addEventListener("click", () => {
          zona.querySelectorAll("[data-cta]").forEach((i) => { i.value = CUENTAS_DEFECTO[i.dataset.cta]; i.dispatchEvent(new Event("input")); });
        });
        zona.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
          try {
            const cuentas = {};
            const faltan = [];
            zona.querySelectorAll("[data-cta]").forEach((i) => {
              const v = i.value.trim();
              cuentas[i.dataset.cta] = v;
              if (plan.length && v && !existe(v)) faltan.push(`${ETIQUETAS_CUENTAS[i.dataset.cta] || i.dataset.cta}: ${v}`);
            });
            if (faltan.length) throw new Error(`Estas cuentas no existen o no son asentables: ${faltan.join(" · ")}`);
            await ctx.guardarParametros({ cuentas });
            toast("Cuentas guardadas.");
          } catch (e) {
            toast(e, "error", 8000);
          }
        });
      },

      // ---------- g. Formatos bancarios ----------
      async bancos() {
        const ruta = ctx.rutaEmpresa("formatosBanco");
        zona.innerHTML = `
          <div class="card">
            <div class="card-cabecera"><div><h3 class="card-titulo">Formatos de archivo para pagos masivos</h3><p class="ayuda">Cada banco publica su propio diseño de archivo (columnas, anchos, separador, cabecera). Partí de un ejemplo y ajustalo exactamente a la especificación que te entregue tu banco; probá primero con un lote chico.</p></div>
              <div class="fila-botones">${boton("Nuevo formato", { icono: "plus", clase: "btn-primario", accion: "nuevo" })}</div></div>
            <div data-tabla>${cargando()}</div>
          </div>`;
        let tabla;
        const cargar = async () => {
          const lista = await ctx.db.listar(ruta, { fresco: true });
          if (tabla) return tabla.setFilas(lista);
          tabla = renderTabla(zona.querySelector("[data-tabla]"), {
            columnas: [
              { titulo: "Formato", campo: "nombre" },
              { titulo: "Banco", campo: "banco" },
              { titulo: "Tipo", campo: "tipo", formato: (v) => (v === "ancho_fijo" ? "Ancho fijo" : "Delimitado") },
              { titulo: "Columnas", valor: (f) => (f.columnas || []).length, alinear: "der" },
              { titulo: "Extensión", campo: "extension" },
            ],
            filas: lista,
            acciones: [
              { icono: "edit", titulo: "Editar", onClick: (f) => editar(f) },
              { icono: "copy", titulo: "Duplicar", onClick: (f) => { const { id, ...resto } = f; editar({ ...structuredClone(resto), nombre: `${f.nombre} (copia)` }, true); } },
              { icono: "trash", titulo: "Eliminar", peligro: true, onClick: async (f) => { if (await confirmar(`¿Eliminar el formato "${f.nombre}"?`, { peligro: true, textoOk: "Eliminar" })) { await ctx.db.eliminar(ruta, f.id, f.nombre); cargar(); } } },
            ],
            alClick: (f) => editar(f),
            vacio: "No hay formatos. Creá uno a partir de un ejemplo.",
          });
        };
        const editar = (formato = null, copia = false) => {
          const base = formato ? structuredClone(formato) : { ...structuredClone(FORMATOS_BANCO_EJEMPLO[0]), id: undefined, nombre: "", finLinea: "CRLF", nombreArchivo: "pagos_{FECHA}_{LOTE}.csv" };
          delete base.id;
          let columnas = (base.columnas || []).map((c) => ({ ...c }));
          const campos = [
            { nombre: "nombre", etiqueta: "Nombre del formato", requerido: true, placeholder: "Ej.: Continental - pago a proveedores" },
            { nombre: "banco", etiqueta: "Banco", tipo: "select", opciones: BANCOS },
            { nombre: "tipo", etiqueta: "Tipo de archivo", tipo: "select", requerido: true, opciones: [{ value: "delimitado", label: "Delimitado (CSV / TXT con separador)" }, { value: "ancho_fijo", label: "Ancho fijo (posiciones)" }] },
            { nombre: "separador", etiqueta: "Separador (\\t = tabulador)", maxlength: 2 },
            { nombre: "extension", etiqueta: "Extensión", placeholder: "csv, txt" },
            { nombre: "finLinea", etiqueta: "Fin de línea", tipo: "select", opciones: [{ value: "CRLF", label: "Windows (CRLF)" }, { value: "LF", label: "Unix (LF)" }] },
            { nombre: "nombreArchivo", etiqueta: "Nombre del archivo", ancho: "full", ayuda: "Marcas: {FECHA} {LOTE} {RUC} {CANTIDAD} {TOTAL}" },
            { nombre: "cabecera", etiqueta: "Línea de cabecera (opcional)", ancho: "full", ayuda: "Marcas: {FECHA} {CANTIDAD} {TOTAL} {TOTAL2} {RUC} {CUENTA} {LOTE}" },
            { nombre: "pie", etiqueta: "Línea de totales al final (opcional)", ancho: "full" },
            { nombre: "encabezado", tipo: "checkbox", textoCheck: "Incluir fila con títulos de columna (sólo delimitado)" },
            { nombre: "soloMismoBanco", tipo: "checkbox", textoCheck: "Sólo admite cuentas destino del mismo banco" },
          ];
          const form = el(`<form class="form-grid" novalidate>
            <div class="span-full fila-botones">${boton("Copiar desde ejemplo", { icono: "copy", accion: "ejemplo" })}<select data-ejemplo>${opciones(FORMATOS_BANCO_EJEMPLO.map((f) => ({ value: f.id, label: f.nombre })), "")}</select></div>
            ${renderCampos(campos, base)}
            <div class="form-titulo span-full">Columnas (en orden)</div>
            <div class="span-full tabla-scroll"><table class="tabla tabla-editable"><thead><tr><th>Campo</th><th>Título</th><th>Ancho</th><th>Relleno</th><th>Alinear</th><th>Valor fijo</th><th>MAYÚS.</th><th></th></tr></thead><tbody data-cols></tbody></table></div>
            <div class="span-full fila-botones">${boton("Agregar columna", { icono: "plus", accion: "col" })}</div>
            <div class="form-titulo span-full">Vista previa (2 pagos de ejemplo)</div>
            <pre class="span-full card" data-previa style="overflow:auto;max-height:220px;font-family:'JetBrains Mono',monospace;font-size:12px;white-space:pre"></pre>
          </form>`);
          conectarCampos(form);
          const tbody = form.querySelector("[data-cols]");
          const leerCols = () => {
            tbody.querySelectorAll("tr[data-i]").forEach((tr) => {
              const c = columnas[Number(tr.dataset.i)];
              tr.querySelectorAll("[data-c]").forEach((inp) => {
                const k = inp.dataset.c;
                c[k] = inp.type === "checkbox" ? inp.checked : k === "ancho" ? Number(inp.value) || 0 : inp.value;
              });
            });
          };
          const leerForm = () => {
            const d = {};
            for (const c of campos) {
              if (c.tipo === "titulo") continue;
              const i = form.querySelector(`[name="${c.nombre}"]`);
              d[c.nombre] = i.type === "checkbox" ? i.checked : i.value;
            }
            leerCols();
            return { ...d, columnas };
          };
          const previa = () => {
            try {
              const f = leerForm();
              const r = generarArchivo(f, PAGOS_EJEMPLO, { empresa: ctx.empresa, cuentaDebito: "0012345678", fechaPago: hoyISO(), lote: "LP-00001" });
              form.querySelector("[data-previa]").textContent = `${r.nombre}\n${"─".repeat(40)}\n${r.contenido.replace(/\r/g, "")}`;
            } catch (e) {
              form.querySelector("[data-previa]").textContent = `Error: ${e.message}`;
            }
          };
          const pintar = () => {
            tbody.innerHTML = columnas.map((c, i) => `<tr data-i="${i}">
              <td><select data-c="campo">${opciones(CAMPOS_ARCHIVO_BANCO, c.campo)}</select></td>
              <td><input data-c="titulo" value="${esc(c.titulo || "")}" style="width:120px"></td>
              <td><input data-c="ancho" type="number" min="0" value="${esc(c.ancho || "")}" style="width:70px"></td>
              <td><input data-c="relleno" maxlength="1" value="${esc(c.relleno ?? "")}" style="width:50px"></td>
              <td><select data-c="alinear">${opciones([{ value: "izq", label: "Izq." }, { value: "der", label: "Der." }], c.alinear || "izq")}</select></td>
              <td><input data-c="valor" value="${esc(c.valor || "")}" style="width:100px" ${c.campo === "fijo" ? "" : 'placeholder="sólo texto fijo"'}></td>
              <td><input type="checkbox" data-c="mayusculas" ${c.mayusculas === false ? "" : "checked"}></td>
              <td class="acciones"><button type="button" class="btn-icon" data-sub="${i}" title="Subir">↑</button><button type="button" class="btn-icon peligro" data-quitar="${i}" title="Quitar">${icon("x")}</button></td></tr>`).join("") || `<tr><td colspan="8" class="vacio">Sin columnas.</td></tr>`;
            previa();
          };
          tbody.addEventListener("click", (e) => {
            const b = e.target.closest("button");
            if (!b) return;
            leerCols();
            if (b.dataset.quitar !== undefined) columnas.splice(Number(b.dataset.quitar), 1);
            if (b.dataset.sub !== undefined && Number(b.dataset.sub) > 0) { const i = Number(b.dataset.sub); [columnas[i - 1], columnas[i]] = [columnas[i], columnas[i - 1]]; }
            pintar();
          });
          form.addEventListener("input", previa);
          form.addEventListener("change", previa);
          form.querySelector('[data-accion="col"]').addEventListener("click", () => { leerCols(); columnas.push({ campo: "nombre", titulo: "", ancho: 0, relleno: " ", alinear: "izq", mayusculas: true }); pintar(); });
          form.querySelector('[data-accion="ejemplo"]').addEventListener("click", () => {
            const ej = FORMATOS_BANCO_EJEMPLO.find((f) => f.id === form.querySelector("[data-ejemplo]").value);
            if (!ej) return;
            for (const k of ["tipo", "separador", "extension"]) form.querySelector(`[name="${k}"]`).value = ej[k] ?? "";
            form.querySelector('[name="encabezado"]').checked = Boolean(ej.encabezado);
            columnas = ej.columnas.map((c) => ({ ...c }));
            pintar();
          });
          form.addEventListener("submit", (e) => e.preventDefault());
          pintar();
          abrirModal({
            titulo: formato && !copia ? "Editar formato bancario" : "Nuevo formato bancario",
            ancho: "xl",
            contenido: form,
            acciones: [
              { texto: "Cancelar" },
              {
                texto: "Guardar",
                clase: "btn-primario",
                icono: "check",
                onClick: async () => {
                  const d = leerCampos(form, campos);
                  leerCols();
                  if (!columnas.length) throw new Error("Agregá al menos una columna.");
                  if (d.tipo === "ancho_fijo" && columnas.some((c) => !(Number(c.ancho) > 0))) throw new Error("En ancho fijo todas las columnas necesitan un ancho.");
                  await ctx.db.guardar(ruta, { ...d, columnas }, formato && !copia ? formato.id : null);
                  toast("Formato guardado.");
                  cargar();
                },
              },
            ],
          });
        };
        zona.querySelector('[data-accion="nuevo"]').addEventListener("click", () => editar());
        await cargar();
      },

      // ---------- h. RG 90 ----------
      async rg90() {
        const r = { ...RG90_DEFECTO, ...(ctx.params.rg90 || {}) };
        formulario(zona, {
          ayuda: "Formato del archivo de registro de comprobantes para Marangatu. Los valores por defecto siguen la especificación vigente; cambialos sólo si la DNIT modifica el formato.",
          campos: [
            { nombre: "separador", etiqueta: "Separador de columnas", requerido: true, maxlength: 2 },
            { nombre: "nombreArchivo", etiqueta: "Nombre del archivo", requerido: true, ayuda: "Marcas: {RUC} {MM} {AAAA}" },
            { nombre: "encabezado", tipo: "checkbox", textoCheck: "Incluir fila de títulos" },
            { tipo: "titulo", etiqueta: "Códigos" },
            { nombre: "codigoVenta", etiqueta: "Tipo de registro: ventas", requerido: true },
            { nombre: "codigoCompra", etiqueta: "Tipo de registro: compras", requerido: true },
            { nombre: "codigoContado", etiqueta: "Condición contado", requerido: true },
            { nombre: "codigoCredito", etiqueta: "Condición crédito", requerido: true },
          ],
          valores: r,
          alGuardar: (d) => ctx.guardarParametros({ rg90: d }),
        });
      },

      // ---------- i. Personal ----------
      async personal() {
        const r = { ...RRHH_DEFECTO, ...(ctx.params.rrhh || {}) };
        formulario(zona, {
          ayuda: "Parámetros para la liquidación de sueldos. Actualizá el salario mínimo cuando cambie el decreto y verificá los porcentajes de IPS vigentes.",
          campos: [
            { nombre: "ipsObrero", etiqueta: "Aporte obrero IPS (%)", tipo: "numero", min: 0, max: 100, requerido: true },
            { nombre: "ipsPatronal", etiqueta: "Aporte patronal IPS (%)", tipo: "numero", min: 0, max: 100, requerido: true },
            { nombre: "salarioMinimo", etiqueta: "Salario mínimo vigente (Gs.)", tipo: "dinero", requerido: true },
            { nombre: "bonificacionHijo", etiqueta: "Bonificación familiar por hijo (% del salario mínimo)", tipo: "numero", min: 0, max: 100 },
          ],
          valores: r,
          alGuardar: (d) => ctx.guardarParametros({ rrhh: { ipsObrero: Number(d.ipsObrero) || 0, ipsPatronal: Number(d.ipsPatronal) || 0, salarioMinimo: Number(d.salarioMinimo) || 0, bonificacionHijo: Number(d.bonificacionHijo) || 0 } }),
        });
      },

      // ---------- j. Impresión ----------
      async impresion() {
        const imp = { ...structuredClone(IMPRESION_DEFECTO), ...(ctx.config.impresion || {}) };
        imp.firmas = { ...IMPRESION_DEFECTO.firmas, ...(imp.firmas || {}) };
        const campos = [
          { tipo: "titulo", etiqueta: "Formato de página (global, todas las empresas)" },
          { nombre: "papel", etiqueta: "Papel", tipo: "select", opciones: ["A4", "Carta", "Oficio", "Legal"] },
          { nombre: "orientacion", etiqueta: "Orientación", tipo: "select", opciones: [{ value: "vertical", label: "Vertical" }, { value: "horizontal", label: "Horizontal" }] },
          { nombre: "margen", etiqueta: "Margen (mm)", tipo: "numero", min: 5, max: 40 },
          { nombre: "tamanoLetra", etiqueta: "Tamaño de letra (pt)", tipo: "numero", min: 7, max: 14 },
          { nombre: "colorEncabezado", etiqueta: "Color del encabezado", tipo: "color" },
          { nombre: "mostrarLogoEmpresa", tipo: "checkbox", textoCheck: "Logo de la empresa" },
          { nombre: "mostrarPie", tipo: "checkbox", textoCheck: "Pie de página" },
          { nombre: "mostrarNumeroPagina", tipo: "checkbox", textoCheck: "Número de página" },
          { nombre: "mostrarFechaImpresion", tipo: "checkbox", textoCheck: "Fecha de impresión" },
          { nombre: "mostrarUsuario", tipo: "checkbox", textoCheck: "Usuario que imprime" },
        ];
        const matriz = `
          <div class="form-titulo span-full">Firmas por tipo de documento</div>
          <div class="span-full tabla-scroll"><table class="tabla tabla-compacta matriz-permisos"><thead><tr><th>Documento</th>${FUNCIONES_RESPONSABLE.map((f) => `<th>${esc(f.label)}</th>`).join("")}</tr></thead>
          <tbody>${TIPOS_DOCUMENTO_IMPRESION.map((t) => `<tr><td>${esc(t.nombre)}</td>${FUNCIONES_RESPONSABLE.map((f) => `<td><input type="checkbox" data-firma="${t.id}|${f.value}" ${(imp.firmas[t.id] || []).includes(f.value) ? "checked" : ""}></td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
        zona.innerHTML = `<div data-form></div><div data-resp></div>`;
        formulario(zona.querySelector("[data-form]"), {
          campos,
          valores: imp,
          extraArriba: "",
          alGuardar: async (d, form) => {
            const firmas = Object.fromEntries(TIPOS_DOCUMENTO_IMPRESION.map((t) => [t.id, []]));
            form.querySelectorAll("[data-firma]:checked").forEach((i) => { const [t, f] = i.dataset.firma.split("|"); firmas[t].push(f); });
            await ctx.guardarConfigGeneral({ impresion: { ...d, margen: Number(d.margen) || 15, tamanoLetra: Number(d.tamanoLetra) || 10, firmas } });
          },
        });
        zona.querySelector("[data-form] .fila-botones").insertAdjacentHTML("beforebegin", matriz);

        const respZona = zona.querySelector("[data-resp]");
        if (!ctx.empresa) return;
        let resp = (Array.isArray(ctx.empresa.responsables) ? ctx.empresa.responsables : []).filter((r) => !r.profesionalId).map((r) => ({ ...r }));
        respZona.innerHTML = `
          <div class="card">
            <div class="card-cabecera"><div><h3 class="card-titulo">Responsables que firman · ${esc(ctx.empresa.nombre)}</h3><p class="ayuda">Aparecen como bloque de firma en los documentos según la función marcada arriba.</p></div>
              <div class="fila-botones">${boton("Agregar", { icono: "plus", accion: "agregar" })}${boton("Guardar", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div></div>
            <div class="tabla-scroll"><table class="tabla tabla-editable"><thead><tr><th>Nombre</th><th>Documento</th><th>Cargo</th><th>Función</th><th></th></tr></thead><tbody></tbody></table></div>
          </div>`;
        const tbody = respZona.querySelector("tbody");
        const leer = () => tbody.querySelectorAll("tr[data-i]").forEach((tr) => tr.querySelectorAll("[data-c]").forEach((i) => (resp[Number(tr.dataset.i)][i.dataset.c] = i.value.trim())));
        const pintar = () => {
          tbody.innerHTML = resp.map((r, i) => `<tr data-i="${i}"><td><input data-c="nombre" value="${esc(r.nombre || "")}"></td><td><input data-c="documento" value="${esc(r.documento || "")}" style="width:130px"></td><td><input data-c="cargo" value="${esc(r.cargo || "")}"></td><td><select data-c="funcion">${opciones(FUNCIONES_RESPONSABLE, r.funcion || "representante")}</select></td><td class="acciones"><button class="btn-icon peligro" data-quitar="${i}">${icon("x")}</button></td></tr>`).join("") || `<tr><td colspan="5" class="vacio">Sin responsables.</td></tr>`;
        };
        tbody.addEventListener("click", (e) => { const q = e.target.closest("[data-quitar]"); if (q) { leer(); resp.splice(Number(q.dataset.quitar), 1); pintar(); } });
        respZona.querySelector('[data-accion="agregar"]').addEventListener("click", () => { leer(); resp.push({ nombre: "", documento: "", cargo: "", funcion: "representante" }); pintar(); });
        respZona.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
          try {
            leer();
            if (resp.some((r) => !r.nombre)) throw new Error("Todos los responsables necesitan nombre.");
            await ctx.guardarEmpresa({ responsables: resp });
            toast("Responsables guardados.");
          } catch (e) {
            toast(e, "error");
          }
        });
        pintar();
      },

      // ---------- k. Apariencia ----------
      async apariencia() {
        const a = { ...APARIENCIA_DEFECTO, ...(ctx.estado.apariencia || {}) };
        zona.innerHTML = `
          <div class="card form-grid">
            <div class="campo"><label>Tema</label><select data-ap="tema">${opciones([{ value: "auto", label: "Automático (según el equipo)" }, { value: "claro", label: "Claro" }, { value: "oscuro", label: "Oscuro" }], a.tema)}</select></div>
            <div class="campo"><label>Densidad</label><select data-ap="densidad">${opciones([{ value: "normal", label: "Normal" }, { value: "compacta", label: "Compacta" }], a.densidad)}</select></div>
            <div class="campo"><label>Nombre del sistema</label><input data-ap="nombreApp" value="${esc(a.nombreApp || APP.nombre)}"></div>
            <div class="campo span-full"><label>Color de acento</label><div class="muestras">${ACENTOS.map((c) => `<button type="button" class="muestra ${c === a.acento ? "activo" : ""}" data-acento="${c}" style="background:${c}" title="${c}"></button>`).join("")}<input type="color" data-ap="acento" value="${esc(a.acento)}"></div></div>
            <p class="ayuda span-full">La apariencia se guarda en este navegador para tu usuario.</p>
          </div>`;
        zona.querySelectorAll("[data-ap]").forEach((i) => i.addEventListener("change", () => ctx.setApariencia({ [i.dataset.ap]: i.value })));
        zona.querySelectorAll("[data-acento]").forEach((b) =>
          b.addEventListener("click", () => {
            ctx.setApariencia({ acento: b.dataset.acento });
            zona.querySelectorAll("[data-acento]").forEach((x) => x.classList.toggle("activo", x === b));
            zona.querySelector('[data-ap="acento"]').value = b.dataset.acento;
          })
        );
      },

      // ---------- l. Respaldo ----------
      async respaldo() {
        const colecciones = [...new Set([...MODULOS.flatMap((m) => m.colecciones), "cuentas", "contadores"])].filter((c) => c !== "auditoria");
        zona.innerHTML = `
          <div class="grid-2">
            <div class="card">
              <h3 class="card-titulo">${icon("download")} Exportar respaldo</h3>
              <p class="ayuda">Descarga un JSON con la ficha de <strong>${esc(ctx.empresa.nombre)}</strong> y todos sus registros (${colecciones.length} colecciones, incluida la papelera). Guardalo en un lugar seguro.</p>
              <div class="fila-botones">${boton("Exportar respaldo", { icono: "download", clase: "btn-primario", accion: "exportar" })}</div>
            </div>
            <div class="card">
              <h3 class="card-titulo">${icon("upload")} Restaurar respaldo</h3>
              ${ctx.esAdmin
                ? `<p class="ayuda">Importa un respaldo JSON. Los registros con el mismo identificador se sobrescriben y conservan quién los cargó.</p>
                   <input type="file" accept=".json,application/json" data-archivo>
                   <div class="fila-botones">${boton("Restaurar", { icono: "upload", accion: "restaurar" })}</div>`
                : `<div class="alerta alerta-info">${icon("info")}<span>Sólo un administrador puede restaurar respaldos.</span></div>`}
            </div>
          </div>`;
        zona.querySelector('[data-accion="exportar"]').addEventListener("click", async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          try {
            toast("Preparando respaldo…", "info");
            const datos = {};
            for (const c of colecciones) {
              try {
                datos[c] = await ctx.db.listar(ctx.rutaEmpresa(c), { incluirEliminados: true, fresco: true });
              } catch {
                datos[c] = [];
              }
            }
            const { id, ...empresa } = ctx.empresa;
            descargarJSON(`respaldo_erp_${ctx.empresa.ruc || id}_${hoyISO()}.json`, { app: APP.nombre, version: APP.version, fecha: new Date().toISOString(), empresaId: id, empresa, colecciones: datos });
            toast("Respaldo descargado.");
          } catch (err) {
            toast(err, "error");
          } finally {
            b.disabled = false;
          }
        });
        zona.querySelector('[data-accion="restaurar"]')?.addEventListener("click", async () => {
          try {
            const archivo = zona.querySelector("[data-archivo]").files[0];
            if (!archivo) throw new Error("Elegí un archivo de respaldo.");
            const datos = JSON.parse(await leerArchivoTexto(archivo));
            if (!datos.empresa || !datos.colecciones) throw new Error("El archivo no es un respaldo del ERP.");
            const total = Object.values(datos.colecciones).reduce((s, l) => s + (l?.length || 0), 0);
            const destinoId = datos.empresaId || ctx.empresa.id;
            if (!(await confirmar(`Se restaurará "${datos.empresa.nombre}" con ${total} registros (respaldo del ${fmtFechaHora(datos.fecha)}). Los registros con el mismo identificador se sobrescriben.`, { textoOk: "Restaurar", peligro: true }))) return;
            await ctx.db.guardarLote("empresas", [{ id: destinoId, ...datos.empresa }], { conservarSellos: true });
            for (const [c, lista] of Object.entries(datos.colecciones)) if (lista?.length) await ctx.db.guardarLote(`empresas/${destinoId}/${c}`, lista, { conservarSellos: true });
            await ctx.recargarEmpresas(destinoId);
            toast(`Respaldo restaurado: ${total} registros.`);
          } catch (err) {
            toast(err, "error", 8000);
          }
        });
      },
    };

    const abrir = async (id) => {
      pestana = id;
      sessionStorage.setItem("p02:config", id);
      contenedor.querySelectorAll(".tab").forEach((t) => t.classList.toggle("activo", t.dataset.tab === id));
      const def = PESTANAS.find((p) => p.id === id);
      if (def.empresa && !ctx.empresa) {
        zona.innerHTML = estadoVacio("Seleccioná una empresa", "Esta sección se configura por empresa.", '<a class="btn btn-primario" href="#/empresas">Ir a Empresas</a>');
        return;
      }
      zona.innerHTML = cargando();
      try {
        await vistas[id]();
      } catch (e) {
        console.error(e);
        zona.innerHTML = estadoVacio("No se pudo cargar", e.message || String(e));
      }
    };
    contenedor.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => abrir(t.dataset.tab)));
    await abrir(pestana);
  },
};
