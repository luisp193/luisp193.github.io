#!/usr/bin/env node
// Cifra y descifra las preguntas y las diapositivas del Test Curso Glo.
//
// El repo es público, así que las preguntas solo se suben cifradas en
// test-curso-glo/preguntas.cifradas.json y las diapositivas en
// test-curso-glo/img/<nombre>.bin. La página las descifra en el navegador con
// la contraseña (PBKDF2-SHA256 + AES-GCM, con WebCrypto). Ni la contraseña ni
// las preguntas o imágenes sin cifrar se suben nunca al repo.
//
// Uso (la contraseña va en la variable CLAVE_TEST):
//   CLAVE_TEST=… node herramientas/test-curso-glo.mjs descifrar > /tmp/preguntas.json
//   CLAVE_TEST=… node herramientas/test-curso-glo.mjs cifrar /tmp/preguntas.json
//   CLAVE_TEST=… node herramientas/test-curso-glo.mjs imagenes /tmp/diapos        (cifra todos los .webp)
//   CLAVE_TEST=… node herramientas/test-curso-glo.mjs descifrar-imagenes /tmp/diapos
//
// Formato de las preguntas: [{ nombre, preguntas: [{ p, r: [4 respuestas], e, i: ["t2-08", …] }] }]
// La primera respuesta de "r" es la correcta; la página las baraja. "i" son las
// diapositivas que salen en la corrección (nombre del archivo sin extensión).
// Las preguntas se identifican por su posición en el tema: las nuevas se
// añaden al final para no descolocar lo que cada móvil tiene guardado.
//
// Al volver a cifrar con la misma contraseña se conserva la sal, así los
// móviles que la tienen recordada siguen entrando sin pedirla. Si cambia la
// contraseña, se crea una sal nueva: hay que volver a cifrar las imágenes
// (descifrarlas antes con la contraseña vieja) y todos tendrán que escribirla.

import { webcrypto as crypto } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ARCHIVO = fileURLToPath(new URL("../test-curso-glo/preguntas.cifradas.json", import.meta.url));
const IMAGENES = fileURLToPath(new URL("../test-curso-glo/img/", import.meta.url));
const ITERACIONES = 600000;

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const deB64 = (texto) => new Uint8Array(Buffer.from(texto, "base64"));

async function llave(clave, sal, iteraciones) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(clave), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: sal, iterations: iteraciones, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function descifrar(paquete, k) {
  const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(paquete.iv) }, k, deB64(paquete.datos));
  return new TextDecoder().decode(claro);
}

// Llave del archivo de preguntas actual, comprobando que la contraseña es la buena
async function llaveActual(clave) {
  if (!existsSync(ARCHIVO)) throw new Error("Todavía no hay preguntas cifradas.");
  const paquete = JSON.parse(readFileSync(ARCHIVO, "utf8"));
  const k = await llave(clave, deB64(paquete.sal), paquete.iter);
  try { await descifrar(paquete, k); } catch { throw new Error("Contraseña incorrecta."); }
  return k;
}

function comprobar(temas) {
  if (!Array.isArray(temas) || !temas.length) throw new Error("Tiene que ser una lista de temas.");
  const hay = existsSync(IMAGENES) ? new Set(readdirSync(IMAGENES).filter((f) => f.endsWith(".bin")).map((f) => f.slice(0, -4))) : new Set();
  temas.forEach((t, i) => {
    if (!t.nombre || !Array.isArray(t.preguntas) || !t.preguntas.length) throw new Error(`Tema ${i + 1}: falta nombre o preguntas.`);
    t.preguntas.forEach((q, j) => {
      const donde = `Tema ${i + 1}, pregunta ${j + 1}`;
      if (!q.p || !q.e) throw new Error(`${donde}: falta el enunciado (p) o la explicación (e).`);
      if (!Array.isArray(q.r) || q.r.length !== 4 || new Set(q.r).size !== 4) throw new Error(`${donde}: tiene que tener 4 respuestas distintas.`);
      (q.i || []).forEach((img) => { if (!hay.has(img)) console.error(`Aviso: ${donde} usa la diapositiva «${img}», que no está en test-curso-glo/img/.`); });
    });
  });
}

const [orden, carpeta] = process.argv.slice(2);
const clave = process.env.CLAVE_TEST;
if (!clave) { console.error("Falta la contraseña: CLAVE_TEST=… node herramientas/test-curso-glo.mjs …"); process.exit(1); }

try {
  if (orden === "descifrar") {
    const paquete = JSON.parse(readFileSync(ARCHIVO, "utf8"));
    const k = await llaveActual(clave);
    process.stdout.write(await descifrar(paquete, k));

  } else if (orden === "cifrar" && carpeta) {
    const temas = JSON.parse(readFileSync(carpeta, "utf8"));
    comprobar(temas);
    let sal = crypto.getRandomValues(new Uint8Array(16));
    let iter = ITERACIONES;
    if (existsSync(ARCHIVO)) {
      const anterior = JSON.parse(readFileSync(ARCHIVO, "utf8"));
      try {
        await descifrar(anterior, await llave(clave, deB64(anterior.sal), anterior.iter));
        sal = deB64(anterior.sal);          // misma contraseña: se conserva la sal
        iter = anterior.iter;
      } catch {
        console.error("La contraseña es distinta de la anterior: se usa una sal nueva. Vuelve a cifrar las imágenes con «imagenes».");
      }
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const k = await llave(clave, sal, iter);
    const cifrado = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(JSON.stringify(temas)));
    writeFileSync(ARCHIVO, JSON.stringify({ v: 1, iter, sal: b64(sal), iv: b64(iv), datos: b64(new Uint8Array(cifrado)) }) + "\n");
    const total = temas.reduce((n, t) => n + t.preguntas.length, 0);
    console.error(`Cifradas ${total} preguntas (${temas.map((t) => t.preguntas.length).join(", ")}) en test-curso-glo/preguntas.cifradas.json`);

  } else if (orden === "imagenes" && carpeta) {
    // Cada .webp de la carpeta pasa a img/<nombre>.bin: 12 bytes de iv y luego los datos cifrados
    const k = await llaveActual(clave);
    mkdirSync(IMAGENES, { recursive: true });
    const lista = readdirSync(carpeta).filter((f) => f.endsWith(".webp"));
    for (const f of lista) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, readFileSync(join(carpeta, f))));
      writeFileSync(join(IMAGENES, f.slice(0, -5) + ".bin"), Buffer.concat([iv, cifrado]));
    }
    console.error(`Cifradas ${lista.length} imágenes en test-curso-glo/img/`);

  } else if (orden === "descifrar-imagenes" && carpeta) {
    const k = await llaveActual(clave);
    mkdirSync(carpeta, { recursive: true });
    const lista = readdirSync(IMAGENES).filter((f) => f.endsWith(".bin"));
    for (const f of lista) {
      const datos = readFileSync(join(IMAGENES, f));
      const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: datos.subarray(0, 12) }, k, datos.subarray(12));
      writeFileSync(join(carpeta, f.slice(0, -4) + ".webp"), Buffer.from(claro));
    }
    console.error(`Descifradas ${lista.length} imágenes en ${carpeta}`);

  } else {
    console.error("Uso: node herramientas/test-curso-glo.mjs descifrar | cifrar <preguntas.json> | imagenes <carpeta> | descifrar-imagenes <carpeta>");
    process.exit(1);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
