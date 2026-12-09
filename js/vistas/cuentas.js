import { encabezado, boton, renderTabla, insignia, abrirFormulario, abrirModal, toast, confirmar, cargando, estadoVacio } from "../ui.js";
import { esc, compararCuentas, nivelCuenta, cuentaPadre, parseCSV, leerArchivoTexto, toCSV, descargarCSV } from "../utils.js";
import { PLAN_CUENTAS_BASE } from "../config.js";

const idDeCuenta = (codigo) => String(codigo).replace(/\./g, "_");

export default {
  async render(contenedor, ctx) {
    const ruta = ctx.rutaEmpresa("cuentas");
    const puede = (a) => ctx.puede(`contabilidad.${a}`);
    // Cuentas usadas en algún asiento (para no borrar ni volver título una cuenta con movimientos).
    const usosDe = async (codigo) => (await ctx.db.listar(ctx.rutaEmpresa("asientos"))).filter((a) => (a.lineas || []).some((l) => l.cuenta === codigo)).length;
    contenedor.innerHTML = `
      ${encabezado("Plan de cuentas", `Estructura jerárquica por niveles separados con punto (ej.: 1.1.1.01). Sólo las cuentas <strong>asentables</strong> reciben movimientos.`,
        `${puede("crear") ? boton("Importar CSV", { icono: "upload", accion: "importar" }) : ""}${boton("Exportar", { icono: "download", accion: "exportar" })}${puede("crear") ? boton("Cargar plan base", { icono: "sparkles", accion: "base-sup" }) + boton("Nueva cuenta", { icono: "plus", clase: "btn-primario", accion: "nuevo" }) : ""}`)}
      <div class="card" data-tabla>${cargando()}</div>`;
    let cuentas = [];
    let tabla;

    const cargar = async () => {
      cuentas = (await ctx.db.listar(ruta, { fresco: true })).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
      const zona = contenedor.querySelector("[data-tabla]");
      if (!cuentas.length) {
        tabla = null;
        zona.innerHTML = estadoVacio("El plan de cuentas está vacío", "Podés cargar un plan base para Paraguay y adaptarlo, o importar el tuyo desde CSV.", puede("crear") ? boton("Cargar plan base", { icono: "sparkles", clase: "btn-primario", accion: "base" }) : "");
        zona.querySelector('[data-accion="base"]')?.addEventListener("click", cargarBase);
        return;
      }
      if (!tabla) {
        tabla = renderTabla(zona, {
          columnas: [
            { titulo: "Cuenta", campo: "cuenta", formato: (v, c) => `<span class="mono cuenta-nivel" style="--nivel:${nivelCuenta(v) - 1}">${esc(v)}</span>`, valor: (c) => c.cuenta, ordenable: false },
            { titulo: "Descripción", campo: "descripcion", formato: (v, c) => (c.asentable ? esc(v) : `<strong>${esc(v)}</strong>`), ordenable: false },
            { titulo: "Nivel", valor: (c) => nivelCuenta(c.cuenta), alinear: "der", ordenable: false },
            { titulo: "Tipo", valor: (c) => (c.asentable ? "Asentable" : "Título"), formato: (v) => insignia(v, v === "Asentable" ? "ok" : "neutro"), ordenable: false },
            { titulo: "Naturaleza", valor: (c) => c.naturaleza || "Automática", ordenable: false },
          ],
          filas: cuentas,
          porPagina: 500,
          acciones: [
            ...(puede("crear") ? [{ icono: "plus", titulo: "Agregar subcuenta", visible: (c) => !c.asentable, onClick: (c) => editar(null, c) }] : []),
            ...(puede("editar") ? [{ icono: "edit", titulo: "Editar", onClick: (c) => editar(c) }] : []),
            ...(puede("eliminar") ? [{ icono: "trash", titulo: "Eliminar", peligro: true, onClick: (c) => eliminar(c) }] : []),
          ],
          alClick: (c) => (puede("editar") ? editar(c) : null),
        });
      } else tabla.setFilas(cuentas);
    };

    function sugerirHija(padre) {
      const hijas = cuentas.filter((c) => cuentaPadre(c.cuenta) === padre.cuenta);
      const ultimo = hijas.map((c) => c.cuenta.split(".").pop()).sort().pop();
      const largo = ultimo ? ultimo.length : nivelCuenta(padre.cuenta) >= 2 ? 2 : 1;
      const siguiente = String((Number(ultimo) || 0) + 1).padStart(largo, "0");
      return `${padre.cuenta}.${siguiente}`;
    }

    function editar(cuenta = null, padre = null) {
      abrirFormulario({
        titulo: cuenta ? `Editar cuenta ${cuenta.cuenta}` : "Nueva cuenta",
        campos: [
          { nombre: "cuenta", etiqueta: "Código", requerido: true, soloLectura: Boolean(cuenta), placeholder: "1.1.1.01", validar: (v) => (/^[0-9]+(\.[0-9]+)*$/.test(v) ? "" : "Sólo números separados por punto.") },
          { nombre: "descripcion", etiqueta: "Descripción", requerido: true, ancho: 2 },
          { nombre: "naturaleza", etiqueta: "Naturaleza del saldo", tipo: "select", opciones: [{ value: "deudora", label: "Deudora" }, { value: "acreedora", label: "Acreedora" }], vacio: "Automática (según grupo)" },
          { nombre: "asentable", tipo: "checkbox", textoCheck: "Cuenta asentable (recibe movimientos)", defecto: true },
        ],
        valores: cuenta || { cuenta: padre ? sugerirHija(padre) : "", asentable: true },
        alGuardar: async (d) => {
          if (!cuenta && cuentas.some((c) => c.cuenta === d.cuenta)) throw new Error("Ya existe una cuenta con ese código.");
          const padreCod = cuentaPadre(d.cuenta);
          if (padreCod && !cuentas.some((c) => c.cuenta === padreCod)) throw new Error(`Primero creá la cuenta padre ${padreCod}.`);
          if (padreCod) {
            const p = cuentas.find((c) => c.cuenta === padreCod);
            if (p?.asentable) await ctx.db.guardar(ruta, { asentable: false }, p.id);
          }
          if (cuenta && !d.asentable && cuenta.asentable) {
            if (await usosDe(cuenta.cuenta)) throw new Error("La cuenta tiene movimientos; no puede dejar de ser asentable.");
          }
          await ctx.db.guardar(ruta, { ...d, naturaleza: d.naturaleza || null }, cuenta?.id || idDeCuenta(d.cuenta));
          toast("Cuenta guardada.");
          await cargar();
        },
      });
    }

    async function eliminar(c) {
      if (cuentas.some((x) => cuentaPadre(x.cuenta) === c.cuenta)) return toast("La cuenta tiene subcuentas. Eliminá primero las subcuentas.", "aviso", 5000);
      const usos = await usosDe(c.cuenta);
      if (usos) return toast(`La cuenta tiene ${usos} asiento(s); no se puede eliminar.`, "aviso", 5000);
      if (!(await confirmar(`¿Eliminar la cuenta ${c.cuenta} · ${c.descripcion}?`, { peligro: true, textoOk: "Eliminar" }))) return;
      await ctx.db.eliminar(ruta, c.id, `${c.cuenta} ${c.descripcion}`);
      toast("Cuenta eliminada.");
      await cargar();
    }

    async function cargarBase() {
      const existentes = new Set(cuentas.map((c) => c.cuenta));
      const nuevas = PLAN_CUENTAS_BASE.filter((c) => !existentes.has(c.cuenta)).map((c) => ({ ...c, id: idDeCuenta(c.cuenta) }));
      if (!nuevas.length) return toast("El plan base ya está cargado.", "info");
      await ctx.db.guardarLote(ruta, nuevas);
      toast(`Se agregaron ${nuevas.length} cuentas.`);
      await cargar();
    }

    function importar() {
      abrirModal({
        titulo: "Importar plan de cuentas",
        contenido: `
          <p>CSV con columnas <code>Cuenta;Descripción;Asentable (S/N);Naturaleza (deudora/acreedora)</code>.</p>
          <pre class="codigo">1.1.1.01;Caja;S;deudora</pre>
          <p class="ayuda">Si no indicás "Asentable", se considera asentable toda cuenta sin subcuentas. Las cuentas existentes se actualizan.</p>
          <input type="file" accept=".csv,.txt" id="arch-cuentas">`,
        acciones: [
          { texto: "Cancelar" },
          {
            texto: "Importar",
            clase: "btn-primario",
            icono: "upload",
            onClick: async ({ cuerpo }) => {
              const archivo = cuerpo.querySelector("#arch-cuentas").files[0];
              if (!archivo) throw new Error("Elegí un archivo.");
              const filas = parseCSV(await leerArchivoTexto(archivo)).filter(([cod]) => /^[0-9]+(\.[0-9]+)*$/.test(String(cod).trim()));
              if (!filas.length) throw new Error("No se encontraron cuentas válidas.");
              const codigos = filas.map(([cod]) => cod.trim());
              const docs = filas.map(([cod, desc, asent, nat]) => {
                const cuenta = cod.trim();
                const tieneHijas = codigos.some((x) => cuentaPadre(x) === cuenta);
                const a = String(asent || "").trim().toUpperCase();
                return {
                  id: idDeCuenta(cuenta),
                  cuenta,
                  descripcion: String(desc || "").trim(),
                  asentable: a ? a === "S" || a === "SI" || a === "1" : !tieneHijas,
                  naturaleza: ["deudora", "acreedora"].includes(String(nat || "").trim().toLowerCase()) ? String(nat).trim().toLowerCase() : null,
                };
              });
              await ctx.db.guardarLote(ruta, docs);
              toast(`Se importaron ${docs.length} cuentas.`);
              await cargar();
            },
          },
        ],
      });
    }

    function exportar() {
      const csv = toCSV(cuentas, [
        { campo: "cuenta", titulo: "Cuenta" },
        { campo: "descripcion", titulo: "Descripción" },
        { campo: "asentable", titulo: "Asentable", valor: (c) => (c.asentable ? "S" : "N") },
        { campo: "naturaleza", titulo: "Naturaleza" },
      ]);
      descargarCSV(`plan_cuentas_${ctx.empresa.ruc || ctx.empresa.id}.csv`, csv);
    }

    contenedor.querySelector('[data-accion="nuevo"]')?.addEventListener("click", () => editar());
    contenedor.querySelector('[data-accion="base-sup"]')?.addEventListener("click", cargarBase);
    contenedor.querySelector('[data-accion="importar"]')?.addEventListener("click", importar);
    contenedor.querySelector('[data-accion="exportar"]').addEventListener("click", exportar);
    await cargar();
  },
};
