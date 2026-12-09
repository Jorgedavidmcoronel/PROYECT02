// Legajo de empleados: datos para la liquidación mensual (salario, hijos, IPS) y para el pago.
import { vistaABM, insignia } from "../ui.js";
import { esc, fmtNum, fmtFecha } from "../utils.js";
import { BANCOS, TIPOS_CUENTA_BANCARIA } from "../config.js";

export default {
  async render(contenedor, ctx) {
    const centros = await ctx.db.listar(ctx.rutaEmpresa("centrosCosto")).catch(() => []);
    // vistaABM pregunta por "eliminar"; acá corresponde al permiso del módulo de personal.
    const c = Object.create(ctx);
    c.puede = (p) => ctx.puede(p === "eliminar" ? "rrhh.eliminar" : p);
    vistaABM(contenedor, c, {
      titulo: "Empleados",
      subtitulo: "Legajo del personal. Los activos entran automáticamente en la liquidación mensual de sueldos.",
      ruta: () => ctx.rutaEmpresa("empleados"),
      tituloRegistro: "empleado",
      permisoCrear: "rrhh.crear",
      permisoEditar: "rrhh.editar",
      anchoModal: "lg",
      ordenar: (a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"),
      campos: [
        { tipo: "titulo", etiqueta: "Datos personales" },
        { nombre: "nombre", etiqueta: "Nombre y apellido", requerido: true, ancho: 2 },
        { nombre: "ci", etiqueta: "Cédula de identidad", requerido: true, validar: (v) => (/^[\d.]+$/.test(v) ? "" : "Sólo números.") },
        { nombre: "ipsNumero", etiqueta: "N° de asegurado IPS" },
        { nombre: "email", etiqueta: "Correo", tipo: "email" },
        { nombre: "telefono", etiqueta: "Teléfono" },
        { tipo: "titulo", etiqueta: "Puesto y remuneración" },
        { nombre: "cargo", etiqueta: "Cargo" },
        { nombre: "departamento", etiqueta: "Departamento" },
        ...(centros.length ? [{ nombre: "centroCosto", etiqueta: "Centro de costo", tipo: "select", opciones: centros.map((x) => ({ value: x.codigo || x.id, label: x.nombre })), vacio: "—" }] : []),
        { nombre: "fechaIngreso", etiqueta: "Fecha de ingreso", tipo: "date", requerido: true },
        { nombre: "fechaEgreso", etiqueta: "Fecha de egreso", tipo: "date" },
        { nombre: "tipoSalario", etiqueta: "Tipo de salario", tipo: "select", requerido: true, opciones: [{ value: "mensual", label: "Mensual" }, { value: "jornal", label: "Jornal diario" }], defecto: "mensual" },
        { nombre: "salario", etiqueta: "Salario (mensual o jornal)", tipo: "dinero", requerido: true, validar: (v) => (Number(v) > 0 ? "" : "Debe ser mayor a cero.") },
        { nombre: "hijosMenores", etiqueta: "Hijos menores (bonificación familiar)", tipo: "numero", min: 0, paso: 1, defecto: 0 },
        { nombre: "aportaIPS", tipo: "checkbox", textoCheck: "Aporta al IPS", defecto: true },
        { tipo: "titulo", etiqueta: "Cuenta para el pago del salario" },
        { nombre: "banco", etiqueta: "Banco", tipo: "select", opciones: BANCOS, vacio: "—" },
        { nombre: "tipoCuenta", etiqueta: "Tipo de cuenta", tipo: "select", opciones: TIPOS_CUENTA_BANCARIA, vacio: "—" },
        { nombre: "cuenta", etiqueta: "N° de cuenta" },
        { nombre: "activo", tipo: "checkbox", textoCheck: "Empleado activo", defecto: true },
      ],
      normalizarAntes: (d) => ({ ...d, hijosMenores: Number(d.hijosMenores) || 0, activo: d.fechaEgreso ? false : d.activo }),
      validarDuplicado: (d, fila, filas) => (filas.some((x) => x.id !== fila?.id && String(x.ci).replace(/\D/g, "") === String(d.ci).replace(/\D/g, "")) ? "Ya existe un empleado con esa cédula." : ""),
      columnas: [
        { titulo: "Nombre", campo: "nombre", formato: (v, e) => `<strong>${esc(v)}</strong>${e?.cargo ? `<br><small class="ayuda">${esc(e.cargo)}</small>` : ""}` },
        { titulo: "C.I.", campo: "ci", clase: "mono" },
        { titulo: "Ingreso", campo: "fechaIngreso", formato: (v) => (v ? fmtFecha(v) : "") },
        { titulo: "Salario", campo: "salario", alinear: "der", formato: (v, e) => `${fmtNum(v)}${e?.tipoSalario === "jornal" ? " /día" : ""}` },
        { titulo: "Hijos", campo: "hijosMenores", alinear: "der" },
        { titulo: "IPS", campo: "aportaIPS", formato: (v) => insignia(v === false ? "No" : "Sí", v === false ? "neutro" : "info") },
        { titulo: "Estado", campo: "activo", formato: (v) => insignia(v === false ? "Inactivo" : "Activo", v === false ? "neutro" : "ok") },
      ],
    });
  },
};
