// Imágenes (logos, pies de página y firmas): se convierten a PNG en el navegador y se guardan
// en la colección "imagenes" de Firestore como data URL (sin necesidad de Firebase Storage).

const LIMITE_BYTES = 700 * 1024; // un documento de Firestore admite hasta 1 MiB

function cargarImagen(archivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => resolve({ img, liberar: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo leer la imagen. Usá PNG, JPG, WEBP, GIF o SVG."));
    };
    img.src = url;
  });
}

// Vuelve transparentes los píxeles casi blancos (útil para firmas escaneadas o fotografiadas).
function quitarFondoBlanco(ctx, ancho, alto, umbral) {
  const datos = ctx.getImageData(0, 0, ancho, alto);
  const p = datos.data;
  for (let i = 0; i < p.length; i += 4) {
    const brillo = (p[i] + p[i + 1] + p[i + 2]) / 3;
    if (brillo >= umbral) p[i + 3] = 0;
    else if (brillo > umbral - 40) p[i + 3] = Math.round(p[i + 3] * ((umbral - brillo) / 40));
  }
  ctx.putImageData(datos, 0, 0);
}

// Recorta los márgenes transparentes.
function recortar(canvas) {
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  const p = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (p[(y * w + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return canvas;
  const m = 4;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d").drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/**
 * Convierte un archivo de imagen a PNG.
 * @returns {Promise<{dataUrl:string, ancho:number, alto:number, bytes:number}>}
 */
export async function convertirAPNG(archivo, { maxAncho = 800, maxAlto = 400, quitarFondo = false, umbral = 225, recortarBordes = false } = {}) {
  if (!archivo) throw new Error("Elegí una imagen.");
  if (archivo.type === "application/pdf") throw new Error("Subí la imagen (PNG o JPG), no un PDF.");
  if (archivo.size > 15 * 1024 * 1024) throw new Error("La imagen supera 15 MB.");
  const { img, liberar } = await cargarImagen(archivo);
  try {
    let escala = Math.min(1, maxAncho / (img.naturalWidth || maxAncho), maxAlto / (img.naturalHeight || maxAlto));
    for (let intento = 0; intento < 6; intento++) {
      let canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.naturalWidth || maxAncho) * escala));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || maxAlto) * escala));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      if (quitarFondo) quitarFondoBlanco(ctx, canvas.width, canvas.height, umbral);
      if (recortarBordes || quitarFondo) canvas = recortar(canvas);
      const dataUrl = canvas.toDataURL("image/png");
      const bytes = Math.round((dataUrl.length - 22) * 0.75);
      if (bytes <= LIMITE_BYTES) return { dataUrl, ancho: canvas.width, alto: canvas.height, bytes };
      escala *= 0.75;
    }
    throw new Error("La imagen es demasiado grande incluso reducida. Probá con una más simple.");
  } finally {
    liberar();
  }
}

const cacheImagenes = new Map();

export async function guardarImagen(db, { dataUrl, ancho, alto, bytes }, { tipo, nombre, idAnterior } = {}) {
  const id = await db.guardar("imagenes", { dataUrl, ancho, alto, bytes, tipo: tipo || "", nombre: nombre || "" }, idAnterior || null);
  cacheImagenes.set(id, dataUrl);
  return id;
}

export async function obtenerImagen(db, id) {
  if (!id) return "";
  if (cacheImagenes.has(id)) return cacheImagenes.get(id);
  try {
    const doc = await db.obtener("imagenes", id);
    const url = doc && !doc.eliminado ? doc.dataUrl || "" : "";
    cacheImagenes.set(id, url);
    return url;
  } catch {
    return "";
  }
}

export async function borrarImagen(db, id) {
  if (!id) return;
  cacheImagenes.delete(id);
  try {
    await db.purgar("imagenes", id, "imagen reemplazada");
  } catch {
    /* sin permiso de borrado definitivo: queda huérfana, no afecta */
  }
}

/**
 * Selector de imagen reutilizable: vista previa, subir (convierte a PNG) y quitar.
 * El valor se guarda al instante en la colección "imagenes"; alCambiar(id) recibe el nuevo id ("" si se quitó).
 */
export async function selectorImagen(contenedor, { db, id = "", tipo = "logo", titulo = "Imagen", ayuda = "", quitarFondo = false, maxAncho = 800, maxAlto = 400, alCambiar, soloLectura = false }) {
  const { icon, toast, confirmar } = await import("./ui.js");
  let actual = id;
  const pintar = async () => {
    const url = await obtenerImagen(db, actual);
    contenedor.innerHTML = `
      <div class="selector-imagen">
        <div class="selector-imagen-vista ${tipo === "firma" ? "es-firma" : ""}">${url ? `<img src="${url}" alt="${titulo}">` : `<span class="ayuda">${icon("image")} Sin imagen</span>`}</div>
        <div class="selector-imagen-acciones">
          <strong>${titulo}</strong>
          ${ayuda ? `<small class="ayuda">${ayuda}</small>` : ""}
          ${soloLectura ? "" : `
          <label class="btn btn-secundario btn-chico">${icon("upload")}<span>${url ? "Cambiar" : "Subir"}</span><input type="file" accept="image/*" hidden></label>
          ${quitarFondo ? `<label class="switch switch-chico"><input type="checkbox" data-fondo checked><span class="switch-pista"></span><span class="switch-texto">Quitar fondo blanco</span></label>` : ""}
          ${url ? `<button type="button" class="btn btn-fantasma btn-chico" data-quitar>${icon("trash")}<span>Quitar</span></button>` : ""}`}
        </div>
      </div>`;
    contenedor.querySelector("input[type=file]")?.addEventListener("change", async (e) => {
      const archivo = e.target.files[0];
      if (!archivo) return;
      try {
        const sinFondo = quitarFondo && contenedor.querySelector("[data-fondo]")?.checked;
        const png = await convertirAPNG(archivo, { maxAncho, maxAlto, quitarFondo: sinFondo, recortarBordes: tipo === "firma" });
        const anterior = actual;
        actual = await guardarImagen(db, png, { tipo, nombre: archivo.name });
        if (anterior) await borrarImagen(db, anterior);
        await alCambiar?.(actual);
        toast(`Imagen guardada como PNG (${png.ancho}×${png.alto}, ${Math.round(png.bytes / 1024)} KB).`);
        pintar();
      } catch (err) {
        toast(err, "error", 6000);
      }
    });
    contenedor.querySelector("[data-quitar]")?.addEventListener("click", async () => {
      if (!(await confirmar("¿Quitar esta imagen?"))) return;
      const anterior = actual;
      actual = "";
      await alCambiar?.("");
      await borrarImagen(db, anterior);
      pintar();
    });
  };
  await pintar();
  return { get id() { return actual; } };
}
