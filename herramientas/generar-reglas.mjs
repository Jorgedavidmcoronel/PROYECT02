// Genera firestore.rules a partir del registro de módulos (js/modulos.js), para que los permisos
// del servidor sean siempre los mismos que muestra el sistema.
//   node herramientas/generar-reglas.mjs                 → firestore.rules con el correo de ejemplo
//   node herramientas/generar-reglas.mjs tu@correo.com   → idem con tu correo como administrador fijo
//   (la versión con tu correo es la que se pega en la consola de Firebase; no la subas al repositorio)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MODULO_DE_COLECCION } from "../js/modulos.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const correo = (process.argv[2] || "TU_CORREO@gmail.com").toLowerCase();
const salida = process.argv[3] || join(raiz, "firestore.rules");

const mapa = Object.entries(MODULO_DE_COLECCION).map(([c, m]) => `'${c}': '${m}'`).join(", ");

const reglas = `rules_version = '2';

// ERP PY · reglas de seguridad (generadas por herramientas/generar-reglas.mjs, no editar a mano)
// - Cada usuario tiene una ficha en usuarios/{correo} con su rol, las empresas que ve (["*"] = todas)
//   y si está activo. Los permisos de cada rol están en config/roles (los edita un administrador en
//   Sistema → Usuarios y roles) con la forma { roles: { rol: { permisos: { "compras.crear": true } } } }.
// - Cada colección de una empresa pertenece a un módulo; para leer hace falta "<módulo>.ver" y para
//   escribir "<módulo>.crear" (alta) o crear/editar/aprobar/anular (cambios).
// - Efectos automáticos permitidos entre módulos: al confirmar o anular un documento se escriben
//   asientos automáticos y movimientos de stock; al confirmar un pago o cobro tesorería sólo cambia
//   saldo y estado de las facturas.
// - "Quién lo hizo" (createdBy, updatedBy, eliminadoPor, anuladoPor y el usuario de la auditoría) tiene
//   que ser el correo de quien escribe. Borrar físicamente sólo puede un administrador.

service cloud.firestore {
  match /databases/{database}/documents {

    // Primer administrador (entra aunque no tenga ficha). En minúsculas.
    function adminsFijos() {
      return ['${correo}'];
    }

    function moduloDe(col) {
      return {${mapa}}.get(col, '');
    }

    function acceso() {
      let autenticado = request.auth != null && request.auth.token.email != null && request.auth.token.email_verified == true;
      let correo = autenticado ? request.auth.token.email.lower() : '';
      let rutaFicha = /databases/$(database)/documents/usuarios/$(correo);
      let tieneFicha = autenticado && exists(rutaFicha);
      let ficha = tieneFicha ? get(rutaFicha).data : {};
      let activa = tieneFicha && ficha.get('activo', true) == true;
      let rol = ficha.get('rol', 'consulta');
      let admin = autenticado && (correo in adminsFijos() || (activa && rol == 'admin'));
      let rutaRoles = /databases/$(database)/documents/config/roles;
      let permisos = (activa && !admin && exists(rutaRoles)) ? get(rutaRoles).data.get('roles', {}).get(rol, {}).get('permisos', {}) : {};
      return {
        'correo': correo,
        'admin': admin,
        'ok': admin || activa,
        'empresas': admin ? ['*'] : ficha.get('empresas', ['*']),
        'permisos': permisos
      };
    }

    function permite(u, p) {
      return u.admin || (u.ok && u.permisos.get(p, false) == true);
    }

    function veEmpresa(u, empresaId) {
      return u.admin || (u.ok && u.empresas.hasAny(['*', empresaId]));
    }

    // ---- Quién lo hizo ----
    function soyYo(u, campo) {
      return request.resource.data.get(campo, '') == u.correo;
    }
    function sinCambio(campo) {
      return request.resource.data.get(campo, null) == resource.data.get(campo, null);
    }
    function vacioOYo(u, campo) {
      return request.resource.data.get(campo, '') in ['', u.correo] || sinCambio(campo);
    }
    function sellosAlta(u) {
      return u.admin || (soyYo(u, 'createdBy') && soyYo(u, 'updatedBy'));
    }
    function sellosCambio(u) {
      return u.admin || (soyYo(u, 'updatedBy') && (sinCambio('createdBy') || resource.data.get('createdBy', '') == '')
        && vacioOYo(u, 'eliminadoPor') && vacioOYo(u, 'anuladoPor') && vacioOYo(u, 'confirmadoPor'));
    }

    function cambiaSolo(campos) {
      return request.resource.data.diff(resource.data).affectedKeys().hasOnly(campos);
    }

    // ---- Permisos por colección de empresa ----
    function puedeLeer(u, col) {
      let m = moduloDe(col);
      // Configuración operativa y contadores: cualquiera con acceso a la empresa.
      return col in ['contadores', 'reglasAprobacion', 'formatosBanco']
        || (col == 'auditoria' && permite(u, 'sistema.configurar'))
        || (m != '' && m != 'sistema' && permite(u, m + '.ver'))
        // Tesorería y reportes leen facturas; las facturas leen terceros y productos.
        || (m == 'maestros' && u.ok)
        || (col in ['facturasCompra', 'facturasVenta', 'cuentasFinancieras'] && permite(u, 'tesoreria.ver'))
        || (col in ['cuentas'] && (permite(u, 'compras.ver') || permite(u, 'ventas.ver') || permite(u, 'maestros.ver')))
        || (col == 'movimientosStock' && (permite(u, 'compras.ver') || permite(u, 'ventas.ver')))
        || (col in ['pagos', 'cobros'] && (permite(u, 'compras.ver') || permite(u, 'ventas.ver') || permite(u, 'maestros.ver')));
    }

    function operativo(u) {
      return permite(u, 'compras.crear') || permite(u, 'ventas.crear') || permite(u, 'tesoreria.crear') || permite(u, 'rrhh.crear')
        || permite(u, 'compras.aprobar') || permite(u, 'ventas.aprobar') || permite(u, 'rrhh.aprobar')
        || permite(u, 'compras.anular') || permite(u, 'ventas.anular') || permite(u, 'tesoreria.anular') || permite(u, 'rrhh.anular');
    }

    function puedeAlta(u, col) {
      let m = moduloDe(col);
      return (m != '' && m != 'sistema' && permite(u, m + '.crear'))
        || (col in ['reglasAprobacion', 'formatosBanco'] && permite(u, 'sistema.configurar'))
        || (col == 'asientos' && request.resource.data.get('automatico', false) == true && operativo(u))
        || (col == 'movimientosStock' && request.resource.data.origen.tipo != 'ajuste' && operativo(u));
    }

    function puedeCambio(u, col) {
      let m = moduloDe(col);
      let enModulo = m != '' && m != 'sistema' && (permite(u, m + '.crear') || permite(u, m + '.editar') || permite(u, m + '.aprobar') || permite(u, m + '.anular'));
      let papelera = request.resource.data.get('eliminado', false) != resource.data.get('eliminado', false);
      return (
          (enModulo && (!papelera || permite(u, m + '.eliminar')))
          || (col in ['reglasAprobacion', 'formatosBanco'] && permite(u, 'sistema.configurar'))
          || (col == 'asientos' && resource.data.get('automatico', false) == true && operativo(u)
              && cambiaSolo(['estado', 'anuladoEn', 'anuladoPor', 'motivoAnulacion', 'updatedAt', 'updatedBy']))
          || (col == 'movimientosStock' && operativo(u) && cambiaSolo(['anulado', 'cantidad', 'cantidadOriginal', 'updatedAt', 'updatedBy']))
          || (col in ['facturasCompra', 'facturasVenta'] && (permite(u, 'tesoreria.crear') || permite(u, 'tesoreria.editar') || permite(u, 'tesoreria.anular'))
              && cambiaSolo(['saldo', 'estado', 'updatedAt', 'updatedBy']))
        );
    }

    // ---- Configuración global ----
    match /config/{doc} {
      allow read: if acceso().ok && (doc != 'sistema' || acceso().admin);
      // Los roles definen permisos: sólo un administrador (evita que alguien se dé más permisos).
      allow write: if (doc in ['roles', 'sistema'] && acceso().admin)
        || (!(doc in ['roles', 'sistema']) && permite(acceso(), 'sistema.configurar'));
    }

    // ---- Usuarios ----
    match /usuarios/{correo} {
      allow read: if request.auth != null && (request.auth.token.email.lower() == correo || acceso().admin);
      allow create, delete: if acceso().admin;
      // Cada uno puede actualizar sólo su nombre y su último ingreso.
      allow update: if acceso().admin
        || (request.auth != null && request.auth.token.email.lower() == correo && request.auth.token.email_verified == true
            && cambiaSolo(['nombre', 'ultimoIngreso', 'updatedAt', 'updatedBy']));
    }

    // ---- Imágenes (logos) ----
    match /imagenes/{id} {
      allow read: if acceso().ok;
      allow write: if permite(acceso(), 'sistema.configurar') || permite(acceso(), 'maestros.editar');
    }

    // ---- Empresas ----
    match /empresas/{empresaId} {
      allow read: if veEmpresa(acceso(), empresaId);
      allow create: if permite(acceso(), 'sistema.configurar') && sellosAlta(acceso());
      allow update: if veEmpresa(acceso(), empresaId) && permite(acceso(), 'sistema.configurar') && sellosCambio(acceso());
      allow delete: if acceso().admin;

      match /{coleccion}/{docId} {
        allow read: if veEmpresa(acceso(), empresaId) && puedeLeer(acceso(), coleccion);
        allow create: if veEmpresa(acceso(), empresaId) && (
          (coleccion == 'auditoria' && acceso().ok && request.resource.data.usuario == acceso().correo)
          || (coleccion == 'contadores' && acceso().ok)
          || (puedeAlta(acceso(), coleccion) && sellosAlta(acceso()))
        );
        allow update: if veEmpresa(acceso(), empresaId) && coleccion != 'auditoria' && (
          (coleccion == 'contadores' && acceso().ok && request.resource.data.proximo > resource.data.get('proximo', 0))
          || (puedeCambio(acceso(), coleccion) && sellosCambio(acceso()))
        );
        allow delete: if acceso().admin;
      }
    }
  }
}
`;

writeFileSync(salida, reglas);
console.log(`Reglas escritas en ${salida} (administrador fijo: ${correo})`);
