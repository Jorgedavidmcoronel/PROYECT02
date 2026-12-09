import { APP, PARAMETROS_DEFECTO, APARIENCIA_DEFECTO } from "./config.js";
import { RUTAS, MENU, ROLES_DEFECTO, MODULOS, MODULO_DE_COLECCION, MODULOS_DEFECTO, todosLosPermisos } from "./modulos.js";
import { obtenerConfigFirebase, guardarConfigFirebase, iniciarFirebase } from "./firebase-config.js";
import { crearAuth, traducirError } from "./auth.js";
import { db } from "./db.js";
import { icon, toast, estadoVacio, cargando, confirmar } from "./ui.js";
import { esc, periodoActual, sumarMeses } from "./utils.js";

const CLAVE_MODO = "p02:modo";
const CLAVE_EMPRESA = "p02:empresa";
const CLAVE_PERIODO = "p02:periodo";
const CLAVE_APARIENCIA = "p02:apariencia";

const estado = {
  modo: null,
  fb: null,
  auth: null,
  usuario: null,
  ficha: null,
  esAdmin: false,
  rol: "consulta",
  roles: structuredClone(ROLES_DEFECTO),
  permisos: {},
  config: {},
  empresas: [],
  empresa: null,
  periodo: localStorage.getItem(CLAVE_PERIODO) || periodoActual(),
  apariencia: { ...APARIENCIA_DEFECTO },
};

const raiz = document.getElementById("app");

export function fusionar(base, extra) {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return extra === undefined ? base : extra;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && base?.[k] && typeof base[k] === "object" && !Array.isArray(base[k]) ? fusionar(base[k], v) : v;
  }
  return out;
}

export function parametrosDe(empresa) {
  return fusionar(structuredClone(PARAMETROS_DEFECTO), empresa?.parametros || {});
}

function aplicarApariencia(a) {
  const html = document.documentElement;
  const oscuro = a.tema === "oscuro" || (a.tema === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  html.dataset.tema = oscuro ? "oscuro" : "claro";
  html.dataset.densidad = a.densidad || "normal";
  html.style.setProperty("--acento", a.acento || APARIENCIA_DEFECTO.acento);
  document.title = a.nombreApp || APP.nombre;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", oscuro ? "#0f1117" : "#f6f7fb");
}

function leerAparienciaLocal() {
  try {
    return { ...APARIENCIA_DEFECTO, ...JSON.parse(localStorage.getItem(CLAVE_APARIENCIA) || "{}") };
  } catch {
    return { ...APARIENCIA_DEFECTO };
  }
}

const ctx = {
  db,
  get estado() { return estado; },
  get empresa() { return estado.empresa; },
  get periodo() { return estado.periodo; },
  get config() { return estado.config; },
  get params() { return parametrosDe(estado.empresa); },
  get usuario() { return estado.usuario; },
  get esAdmin() { return estado.esAdmin; },
  get rol() { return estado.rol; },
  get roles() { return estado.roles; },
  // permiso: "compras.crear". Sin punto se entiende como permiso general (imprimir siempre está permitido).
  puede(permiso) {
    if (estado.esAdmin || permiso === "imprimir") return true;
    return Boolean(estado.permisos[permiso]);
  },
  moduloActivo(id) {
    const m = MODULOS.find((x) => x.id === id);
    if (!m || m.fijo) return true;
    const activos = { ...MODULOS_DEFECTO, ...(estado.empresa?.modulos || {}) };
    if (!activos[id]) return false;
    return !m.depende || m.depende.some((d) => activos[d]);
  },
  rutaEmpresa(coleccion) {
    if (!estado.empresa) throw new Error("Seleccioná una empresa.");
    return `empresas/${estado.empresa.id}/${coleccion}`;
  },
  navegar(ruta) {
    location.hash = `#/${ruta}`;
  },
  async recargarEmpresas(seleccionarId) {
    const permitidas = estado.ficha?.empresas;
    let lista;
    if (estado.esAdmin || !Array.isArray(permitidas) || !permitidas.length || permitidas.includes("*")) lista = await db.listar("empresas", { fresco: true });
    else lista = (await Promise.all(permitidas.map((id) => db.obtener("empresas", id).catch(() => null)))).filter((e) => e && !e.eliminado);
    estado.empresas = lista.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"));
    const id = seleccionarId || estado.empresa?.id || localStorage.getItem(CLAVE_EMPRESA);
    estado.empresa = estado.empresas.find((e) => e.id === id) || estado.empresas.find((e) => e.activo !== false) || estado.empresas[0] || null;
    if (estado.empresa) localStorage.setItem(CLAVE_EMPRESA, estado.empresa.id);
    pintarSelectorEmpresa();
  },
  async guardarParametros(parcial) {
    const nuevos = fusionar(estado.empresa.parametros || {}, parcial);
    // Las listas se reemplazan completas (no se fusionan por posición).
    for (const [k, v] of Object.entries(parcial)) if (Array.isArray(v)) nuevos[k] = v;
    await db.escribirDoc(`empresas/${estado.empresa.id}`, { parametros: nuevos });
    estado.empresa = { ...estado.empresa, parametros: nuevos };
    estado.empresas = estado.empresas.map((e) => (e.id === estado.empresa.id ? estado.empresa : e));
  },
  async guardarEmpresa(parcial) {
    await db.escribirDoc(`empresas/${estado.empresa.id}`, parcial);
    estado.empresa = { ...estado.empresa, ...parcial };
    estado.empresas = estado.empresas.map((e) => (e.id === estado.empresa.id ? estado.empresa : e));
  },
  async guardarConfigGeneral(parcial) {
    await db.escribirDoc("config/general", parcial);
    estado.config = fusionar(estado.config, parcial);
  },
  setApariencia(a) {
    estado.apariencia = { ...estado.apariencia, ...a };
    localStorage.setItem(CLAVE_APARIENCIA, JSON.stringify(estado.apariencia));
    aplicarApariencia(estado.apariencia);
    const marca = document.querySelector(".marca-nombre");
    if (marca) marca.textContent = estado.apariencia.nombreApp || APP.nombre;
  },
  setPeriodo(p) {
    cambiarPeriodo(p);
  },
  repintarMenu() {
    pintarMenu();
  },
  cambiarModo(modo) {
    localStorage.setItem(CLAVE_MODO, modo);
    location.reload();
  },
  async salir() {
    await estado.auth?.salir();
  },
};

function pantallaCentrada(html) {
  raiz.innerHTML = `<div class="pantalla-centro"><div class="panel-acceso">${html}</div></div>`;
}

function marcaHtml() {
  return `<div class="logo-grande">${icon("layers")}</div><h1 class="acceso-titulo">${esc(estado.apariencia.nombreApp || APP.nombre)}</h1>`;
}

function pantallaSetup(error = "") {
  pantallaCentrada(`
    ${marcaHtml()}
    <p class="acceso-texto">ERP modular para Paraguay: compras, ventas, tesorería, contabilidad y libros fiscales.</p>
    ${error ? `<div class="alerta alerta-error">${icon("alert")}<span>${esc(error)}</span></div>` : ""}
    <div class="setup-opciones">
      <div class="setup-op">
        <h3>${icon("database")} Conectar con Firebase</h3>
        <p>Pegá el objeto <code>firebaseConfig</code> de tu proyecto (Consola Firebase → Configuración del proyecto → Tus apps → Web). También podés dejarlo fijo en <code>js/firebase-config.js</code>.</p>
        <textarea id="cfg-fb" rows="8" placeholder='{ "apiKey": "...", "projectId": "...", "appId": "..." }'></textarea>
        <button class="btn btn-primario btn-bloque" id="btn-fb">${icon("check")}<span>Guardar y conectar</span></button>
      </div>
      <div class="setup-op">
        <h3>${icon("box")} Probar en modo local</h3>
        <p>Los datos quedan sólo en este navegador. Sirve para conocer el sistema antes de conectarlo a la nube.</p>
        <button class="btn btn-secundario btn-bloque" id="btn-local">${icon("eye")}<span>Usar modo local</span></button>
      </div>
    </div>`);
  raiz.querySelector("#btn-fb").addEventListener("click", () => {
    try {
      guardarConfigFirebase(raiz.querySelector("#cfg-fb").value);
      localStorage.setItem(CLAVE_MODO, "firebase");
      location.reload();
    } catch (e) {
      toast(e.message, "error", 6000);
    }
  });
  raiz.querySelector("#btn-local").addEventListener("click", () => {
    localStorage.setItem(CLAVE_MODO, "local");
    location.reload();
  });
}

function pantallaLogin() {
  const local = estado.modo === "local";
  pantallaCentrada(`
    ${marcaHtml()}
    <p class="acceso-texto">Ingresá para trabajar con tus empresas.</p>
    <button class="btn btn-google btn-bloque" id="btn-login">
      ${local ? icon("eye") : `<svg class="ico" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>`}
      <span>${local ? "Entrar en modo local" : "Ingresar con Google"}</span>
    </button>
    <p class="acceso-pie">${local ? "Modo local · los datos se guardan en este navegador" : "Acceso restringido a usuarios autorizados"}</p>
    <button class="btn btn-fantasma btn-chico" id="btn-cambiar">${icon("settings")}<span>Cambiar modo de conexión</span></button>`);
  raiz.querySelector("#btn-login").addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try {
      await estado.auth.ingresar();
    } catch (err) {
      toast(err.message || err, "error", 7000);
      e.currentTarget.disabled = false;
    }
  });
  raiz.querySelector("#btn-cambiar").addEventListener("click", () => {
    localStorage.removeItem(CLAVE_MODO);
    pantallaSetup();
  });
}

function pantallaNoAutorizado(detalle = "") {
  pantallaCentrada(`
    ${marcaHtml()}
    <div class="alerta alerta-aviso">${icon("shield")}<span>La cuenta <strong>${esc(estado.usuario?.email)}</strong> no está autorizada.</span></div>
    <p class="acceso-texto">Pedile al administrador que te agregue en Sistema → Usuarios y roles.</p>
    ${detalle ? `<p class="acceso-pie">${esc(detalle)}</p>` : ""}
    <button class="btn btn-secundario btn-bloque" id="btn-salir">${icon("logout")}<span>Usar otra cuenta</span></button>`);
  raiz.querySelector("#btn-salir").addEventListener("click", () => estado.auth.salir());
}

// Traduce una operación sobre una ruta de Firestore al permiso de módulo que exige.
function permisoParaRuta(accion, ruta) {
  if (estado.esAdmin) return true;
  if (/^(config|usuarios)(\/|$)/.test(ruta) || ruta === "empresas") return ctx.puede("sistema.configurar");
  if (/^imagenes(\/|$)/.test(ruta)) return ctx.puede("sistema.configurar") || ctx.puede("maestros.editar");
  const m = ruta.match(/^empresas\/[^/]+\/([^/]+)/);
  if (!m) return false;
  if (m[1] === "auditoria" || m[1] === "contadores") return true;
  const modulo = MODULO_DE_COLECCION[m[1]];
  if (!modulo) return false;
  const traduccion = { crear: "crear", editar: "editar", eliminar: "eliminar", restaurar: "eliminar", purgar: null };
  const a = traduccion[accion];
  if (!a) return false;
  // Quien puede aprobar o anular también modifica el registro (estado, firma de aprobación).
  if (a === "editar") return ctx.puede(`${modulo}.editar`) || ctx.puede(`${modulo}.aprobar`) || ctx.puede(`${modulo}.anular`) || ctx.puede(`${modulo}.crear`);
  return ctx.puede(`${modulo}.${a}`);
}

async function cargarSesion() {
  pantallaCentrada(`${marcaHtml()}${cargando("Preparando tu espacio de trabajo…")}`);
  db.setUsuario(estado.usuario);
  const email = String(estado.usuario.email || "").toLowerCase();
  if (estado.modo === "local") {
    estado.rol = "admin";
  } else {
    try {
      estado.ficha = await db.leerDoc(`usuarios/${email}`);
    } catch {
      estado.ficha = null;
    }
    if (estado.ficha) {
      if (estado.ficha.activo === false) return pantallaNoAutorizado("Tu acceso está desactivado.");
      estado.rol = estado.ficha.rol || "consulta";
      db.escribirDoc(`usuarios/${email}`, { ultimoIngreso: new Date().toISOString(), nombre: estado.usuario.nombre || "" }).catch(() => {});
    } else {
      // Sin ficha: sólo entra el administrador fijo de las reglas (único que puede leer config/sistema).
      try {
        await db.leerDoc("config/sistema");
        estado.rol = "admin";
      } catch (e) {
        return pantallaNoAutorizado(e?.code === "permission-denied" ? "" : traducirError(e));
      }
    }
  }
  try {
    const roles = await db.leerDoc("config/roles");
    if (roles?.roles) for (const [k, v] of Object.entries(roles.roles)) estado.roles[k] = { ...(estado.roles[k] || {}), ...v };
    // Las reglas de Firestore leen los permisos de config/roles: el administrador los deja guardados
    // la primera vez (con los roles por defecto) para que el resto de los usuarios pueda trabajar.
    else if (estado.rol === "admin" && estado.modo !== "local") {
      const { admin, ...resto } = ROLES_DEFECTO;
      await db.reemplazarDoc("config/roles", { roles: resto });
    }
  } catch {
    /* sin roles personalizados */
  }
  estado.esAdmin = estado.rol === "admin";
  estado.permisos = estado.esAdmin ? Object.fromEntries(todosLosPermisos().map((p) => [p, true])) : { ...(estado.roles[estado.rol]?.permisos || {}) };
  db.setPermisos(permisoParaRuta);
  try {
    estado.config = (await db.leerDoc("config/general")) || {};
  } catch {
    estado.config = {};
  }
  try {
    db.setAuditoria((empresaId) => parametrosDe(estado.empresas.find((e) => e.id === empresaId)).auditoria !== false);
    await ctx.recargarEmpresas();
  } catch (e) {
    if (e?.code === "permission-denied") return pantallaNoAutorizado();
    toast(e, "error", 8000);
  }
  pintarShell();
  window.onhashchange = enrutar;
  if (!location.hash || !rutaPermitida(location.hash.replace("#/", "").split("?")[0])) {
    history.replaceState(null, "", estado.empresas.length ? "#/inicio" : "#/empresas");
  }
  enrutar();
}

function rutaPermitida(nombre) {
  const r = RUTAS[nombre];
  if (!r) return false;
  if (r.modulo && r.empresa && estado.empresa && !ctx.moduloActivo(r.modulo)) return false;
  if (r.permiso) return ctx.puede(r.permiso);
  if (r.modulo) return ctx.puede(`${r.modulo}.ver`);
  return true;
}

function pintarMenu() {
  const nav = document.querySelector(".nav");
  if (!nav) return;
  const actual = location.hash.replace(/^#\//, "").split("?")[0];
  nav.innerHTML = MENU.map((g) => {
    const rutas = g.rutas.filter(rutaPermitida);
    if (!rutas.length) return "";
    return `<div class="nav-grupo"><span class="nav-titulo">${esc(g.grupo)}</span>${rutas.map((r) => `<a href="#/${r}" class="nav-item ${r === actual ? "activo" : ""}" data-ruta="${r}">${icon(RUTAS[r].icono)}<span>${esc(RUTAS[r].titulo)}</span>${r === "aprobaciones" ? '<span class="nav-contador" data-pendientes></span>' : ""}</a>`).join("")}</div>`;
  }).join("");
  const sidebar = document.getElementById("sidebar");
  nav.querySelectorAll(".nav-item").forEach((a) => a.addEventListener("click", () => {
    sidebar.classList.remove("abierto");
    document.getElementById("sidebar-fondo").classList.remove("visible");
  }));
  actualizarPendientes();
}

async function actualizarPendientes() {
  const marca = document.querySelector("[data-pendientes]");
  if (!marca || !estado.empresa) return;
  try {
    const { pendientesDeUsuario } = await import("./erp/aprobaciones.js");
    const n = (await pendientesDeUsuario(ctx_getters())).length;
    marca.textContent = n ? String(n) : "";
  } catch {
    marca.textContent = "";
  }
}

function pintarShell() {
  const u = estado.usuario;
  const iniciales = (u.nombre || u.email).split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  raiz.innerHTML = `
    <div class="app">
      <aside class="sidebar" id="sidebar">
        <div class="marca">
          <div class="marca-logo">${icon("layers")}</div>
          <div class="marca-textos"><span class="marca-nombre">${esc(estado.apariencia.nombreApp || APP.nombre)}</span><span class="marca-sub">ERP · Paraguay</span></div>
        </div>
        <nav class="nav"></nav>
        <div class="sidebar-pie">
          <span class="insignia ${estado.modo === "local" ? "insignia-aviso" : "insignia-ok"}">${estado.modo === "local" ? "Modo local" : "Firebase"}</span>
          <span class="version">v${APP.version}</span>
        </div>
      </aside>
      <div class="sidebar-fondo" id="sidebar-fondo"></div>
      <div class="principal">
        <header class="topbar">
          <button class="btn-icon solo-movil" id="btn-menu" title="Menú">${icon("menu")}</button>
          <div class="selector-empresa">
            ${icon("building")}
            <select id="sel-empresa" aria-label="Empresa activa"></select>
          </div>
          <div class="selector-periodo">
            <button class="btn-icon" id="per-ant" title="Mes anterior">‹</button>
            <input type="month" id="sel-periodo" value="${estado.periodo}" aria-label="Periodo de trabajo">
            <button class="btn-icon" id="per-sig" title="Mes siguiente">›</button>
          </div>
          <div class="topbar-espacio"></div>
          <button class="btn-icon" id="btn-imprimir" title="Imprimir esta pantalla">${icon("printer")}</button>
          <button class="btn-icon" id="btn-tema" title="Cambiar tema">${icon(document.documentElement.dataset.tema === "oscuro" ? "sun" : "moon")}</button>
          <div class="usuario" id="usuario">
            <button class="usuario-btn" id="btn-usuario">
              ${u.foto ? `<img src="${esc(u.foto)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar">${esc(iniciales)}</span>`}
              <span class="usuario-nombre">${esc(u.nombre)}</span>
            </button>
            <div class="usuario-menu" id="menu-usuario">
              <div class="usuario-datos"><strong>${esc(u.nombre)}</strong><span>${esc(u.email)}</span><span class="insignia insignia-acento">${esc(estado.roles[estado.rol]?.nombre || estado.rol)}</span></div>
              ${ctx.puede("sistema.configurar") ? `<a href="#/configuracion" class="menu-item">${icon("settings")}<span>Configuración</span></a>` : ""}
              <button class="menu-item" id="btn-salir">${icon("logout")}<span>Cerrar sesión</span></button>
            </div>
          </div>
        </header>
        <main id="vista" class="vista"></main>
      </div>
    </div>`;
  pintarSelectorEmpresa();
  pintarMenu();
  const sidebar = raiz.querySelector("#sidebar");
  const fondo = raiz.querySelector("#sidebar-fondo");
  raiz.querySelector("#btn-menu").addEventListener("click", () => { sidebar.classList.add("abierto"); fondo.classList.add("visible"); });
  fondo.addEventListener("click", () => { sidebar.classList.remove("abierto"); fondo.classList.remove("visible"); });
  raiz.querySelector("#sel-empresa").addEventListener("change", (e) => {
    if (e.target.value === "__nueva") {
      ctx.navegar("empresas");
      pintarSelectorEmpresa();
      return;
    }
    estado.empresa = estado.empresas.find((x) => x.id === e.target.value) || null;
    if (estado.empresa) localStorage.setItem(CLAVE_EMPRESA, estado.empresa.id);
    pintarMenu();
    enrutar();
  });
  raiz.querySelector("#sel-periodo").addEventListener("change", (e) => e.target.value && cambiarPeriodo(e.target.value));
  raiz.querySelector("#per-ant").addEventListener("click", () => cambiarPeriodo(sumarMeses(estado.periodo, -1)));
  raiz.querySelector("#per-sig").addEventListener("click", () => cambiarPeriodo(sumarMeses(estado.periodo, 1)));
  raiz.querySelector("#btn-imprimir").addEventListener("click", async () => {
    const nombre = location.hash.replace(/^#\//, "").split("?")[0] || "inicio";
    const vista = document.getElementById("vista");
    const { imprimirVista } = await import("./imprimir.js");
    const titulo = vista.querySelector(".vista-encabezado h1")?.textContent || RUTAS[nombre]?.titulo || "";
    const sub = vista.querySelector(".tab.activo span")?.textContent || "";
    imprimirVista(ctx_getters(), vista, { titulo: sub ? `${titulo} · ${sub}` : titulo, subtitulo: estado.empresa ? `Periodo ${estado.periodo}` : "", tipo: ["reportes", "libros", "libroIva"].includes(nombre) ? "reporte" : "listado" });
  });
  raiz.querySelector("#btn-tema").addEventListener("click", (e) => {
    const oscuro = document.documentElement.dataset.tema === "oscuro";
    ctx.setApariencia({ tema: oscuro ? "claro" : "oscuro" });
    e.currentTarget.innerHTML = icon(oscuro ? "moon" : "sun");
  });
  const menu = raiz.querySelector("#menu-usuario");
  raiz.querySelector("#btn-usuario").addEventListener("click", (e) => { e.stopPropagation(); menu.classList.toggle("visible"); });
  document.addEventListener("click", () => menu.classList.remove("visible"));
  raiz.querySelector("#btn-salir").addEventListener("click", async () => {
    if (await confirmar("¿Cerrar la sesión?", { textoOk: "Cerrar sesión" })) estado.auth.salir();
  });
}

function pintarSelectorEmpresa() {
  const sel = document.getElementById("sel-empresa");
  if (!sel) return;
  const puedeCrear = ctx.puede("sistema.configurar");
  sel.innerHTML = estado.empresas.length
    ? estado.empresas.map((e) => `<option value="${esc(e.id)}" ${e.id === estado.empresa?.id ? "selected" : ""}>${esc(e.nombre)}${e.activo === false ? " (inactiva)" : ""}</option>`).join("") + (puedeCrear ? '<option value="__nueva">＋ Nueva empresa…</option>' : "")
    : `<option value="">Sin empresas</option>${puedeCrear ? '<option value="__nueva">＋ Crear empresa…</option>' : ""}`;
}

function cambiarPeriodo(p) {
  estado.periodo = p;
  localStorage.setItem(CLAVE_PERIODO, p);
  const input = document.getElementById("sel-periodo");
  if (input) input.value = p;
  enrutar();
}

let tokenRuta = 0;
async function enrutar() {
  const nombre = location.hash.replace(/^#\//, "").split("?")[0] || "inicio";
  const ruta = rutaPermitida(nombre) ? RUTAS[nombre] : RUTAS.inicio;
  const vista = document.getElementById("vista");
  if (!vista) return;
  document.querySelectorAll(".nav-item").forEach((a) => a.classList.toggle("activo", a.dataset.ruta === nombre));
  const mi = ++tokenRuta;
  if (ruta.empresa && !estado.empresa) {
    vista.innerHTML = estadoVacio("Primero creá una empresa", "Todos los módulos trabajan sobre la empresa seleccionada arriba.", ctx.puede("sistema.configurar") ? '<a class="btn btn-primario" href="#/empresas">Ir a Empresas</a>' : "");
    return;
  }
  vista.innerHTML = cargando();
  vista.scrollTop = 0;
  try {
    const mod = (await ruta.vista()).default;
    if (mi !== tokenRuta) return;
    vista.innerHTML = "";
    vista.className = `vista vista-${nombre}`;
    await mod.render(vista, Object.assign(ctx_getters(), ruta.params || {}));
  } catch (e) {
    console.error(e);
    if (mi === tokenRuta) vista.innerHTML = estadoVacio("Ocurrió un error", traducirError(e));
  }
  actualizarPendientes();
}

function ctx_getters() {
  return {
    db,
    estado,
    get empresa() { return estado.empresa; },
    get periodo() { return estado.periodo; },
    get config() { return estado.config; },
    get params() { return parametrosDe(estado.empresa); },
    get roles() { return estado.roles; },
    usuario: estado.usuario,
    esAdmin: estado.esAdmin,
    rol: estado.rol,
    puede: ctx.puede,
    moduloActivo: ctx.moduloActivo,
    rutaEmpresa: ctx.rutaEmpresa,
    navegar: ctx.navegar,
    recargarEmpresas: ctx.recargarEmpresas,
    guardarParametros: ctx.guardarParametros,
    guardarEmpresa: ctx.guardarEmpresa,
    guardarConfigGeneral: ctx.guardarConfigGeneral,
    setApariencia: ctx.setApariencia,
    setPeriodo: ctx.setPeriodo,
    repintarMenu: ctx.repintarMenu,
    cambiarModo: ctx.cambiarModo,
    salir: ctx.salir,
    refrescar: enrutar,
  };
}

async function arrancar() {
  estado.apariencia = leerAparienciaLocal();
  aplicarApariencia(estado.apariencia);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => aplicarApariencia(estado.apariencia));
  let modo = localStorage.getItem(CLAVE_MODO);
  const cfg = obtenerConfigFirebase();
  if (!modo && cfg) modo = "firebase";
  if (!modo) return pantallaSetup();
  if (modo === "firebase" && !cfg) return pantallaSetup("Falta la configuración de Firebase.");
  estado.modo = modo;
  if (modo === "firebase") {
    try {
      estado.fb = await iniciarFirebase(cfg);
    } catch (e) {
      return pantallaSetup(`No se pudo iniciar Firebase: ${traducirError(e)}`);
    }
  }
  db.iniciar({ modo, fb: estado.fb });
  estado.auth = crearAuth(modo, estado.fb);
  estado.auth.alCambiar(async (u) => {
    estado.usuario = u;
    if (!u) return pantallaLogin();
    await cargarSesion();
  });
}

arrancar();
