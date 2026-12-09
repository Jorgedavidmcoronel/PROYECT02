export const firebaseConfig = {
  apiKey: "AIzaSyCtABmAKTIKX8rWC_ye38zzJceRzhyoo9o",
  authDomain: "proyect02-81ad1.firebaseapp.com",
  projectId: "proyect02-81ad1",
  storageBucket: "proyect02-81ad1.firebasestorage.app",
  messagingSenderId: "198525586017",
  appId: "1:198525586017:web:d9e53baf9b33729689b820",
};

export const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.14.1";

const CLAVE_LOCAL = "p02:firebaseConfig";

export function configuracionValida(cfg) {
  return Boolean(
    cfg &&
      cfg.apiKey &&
      cfg.projectId &&
      cfg.appId &&
      !String(cfg.apiKey).startsWith("TU_") &&
      !String(cfg.appId).startsWith("TU_")
  );
}

export function obtenerConfigFirebase() {
  if (configuracionValida(firebaseConfig)) return firebaseConfig;
  try {
    const guardada = JSON.parse(localStorage.getItem(CLAVE_LOCAL) || "null");
    if (configuracionValida(guardada)) return guardada;
  } catch {
    localStorage.removeItem(CLAVE_LOCAL);
  }
  return null;
}

export function guardarConfigFirebase(texto) {
  const limpio = String(texto)
    .replace(/^[\s\S]*?firebaseConfig\s*=\s*/, "")
    .replace(/;?\s*$/, "")
    .trim();
  let cfg;
  try {
    cfg = JSON.parse(limpio);
  } catch {
    cfg = JSON.parse(limpio.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*}/g, "}"));
  }
  if (!configuracionValida(cfg)) throw new Error("La configuración no tiene apiKey, projectId y appId válidos.");
  localStorage.setItem(CLAVE_LOCAL, JSON.stringify(cfg));
  return cfg;
}

export function borrarConfigFirebase() {
  localStorage.removeItem(CLAVE_LOCAL);
}

export async function iniciarFirebase(cfg) {
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${FIREBASE_SDK}/firebase-app.js`),
    import(`${FIREBASE_SDK}/firebase-auth.js`),
    import(`${FIREBASE_SDK}/firebase-firestore.js`),
  ]);
  const app = appMod.initializeApp(cfg);
  const auth = authMod.getAuth(app);
  let firestore;
  try {
    firestore = fsMod.initializeFirestore(app, {
      localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
    });
  } catch {
    firestore = fsMod.getFirestore(app);
  }
  return { app, auth, firestore, authMod, fsMod };
}
