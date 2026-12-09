const CLAVE_USUARIO_LOCAL = "p02:usuarioLocal";

function mapearUsuario(u) {
  if (!u) return null;
  return {
    uid: u.uid,
    email: String(u.email || "").toLowerCase(),
    nombre: u.displayName || u.email || "Usuario",
    foto: u.photoURL || "",
    verificado: Boolean(u.emailVerified),
  };
}

function crearAuthFirebase(fb) {
  const { auth, authMod: a } = fb;
  return {
    tipo: "firebase",
    alCambiar(cb) {
      return a.onAuthStateChanged(auth, (u) => cb(mapearUsuario(u)));
    },
    async ingresar() {
      const proveedor = new a.GoogleAuthProvider();
      proveedor.setCustomParameters({ prompt: "select_account" });
      try {
        await a.signInWithPopup(auth, proveedor);
      } catch (e) {
        if (e?.code === "auth/popup-blocked" || e?.code === "auth/operation-not-supported-in-this-environment") {
          await a.signInWithRedirect(auth, proveedor);
          return;
        }
        throw new Error(traducirError(e));
      }
    },
    async salir() {
      await a.signOut(auth);
    },
  };
}

function crearAuthLocal() {
  let oyente = null;
  const leer = () => {
    try {
      return JSON.parse(localStorage.getItem(CLAVE_USUARIO_LOCAL) || "null");
    } catch {
      return null;
    }
  };
  return {
    tipo: "local",
    alCambiar(cb) {
      oyente = cb;
      setTimeout(() => cb(leer()), 0);
      return () => (oyente = null);
    },
    async ingresar() {
      const u = { uid: "local", email: "usuario@modo-local", nombre: "Usuario local", foto: "", verificado: true };
      localStorage.setItem(CLAVE_USUARIO_LOCAL, JSON.stringify(u));
      oyente?.(u);
    },
    async salir() {
      localStorage.removeItem(CLAVE_USUARIO_LOCAL);
      oyente?.(null);
    },
  };
}

export function traducirError(e) {
  const codigo = e?.code || "";
  const mensajes = {
    "auth/popup-closed-by-user": "Cerraste la ventana de Google antes de terminar.",
    "auth/cancelled-popup-request": "Se canceló el inicio de sesión.",
    "auth/unauthorized-domain": "Este dominio no está autorizado en Firebase → Authentication → Settings → Authorized domains.",
    "auth/operation-not-allowed": "El proveedor Google no está habilitado en Firebase → Authentication → Sign-in method.",
    "auth/network-request-failed": "Sin conexión a internet.",
    "auth/invalid-api-key": "La apiKey de firebase-config.js no es válida.",
    "permission-denied": "Tu usuario no tiene permiso para esta operación.",
    unavailable: "Firestore no está disponible. Revisá tu conexión.",
  };
  return mensajes[codigo] || e?.message || "Error desconocido";
}

export function crearAuth(modo, fb) {
  return modo === "firebase" ? crearAuthFirebase(fb) : crearAuthLocal();
}
