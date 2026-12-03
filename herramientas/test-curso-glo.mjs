#!/usr/bin/env node
// Cifra y descifra las preguntas del Test Curso Glo.
//
// El repo es público, así que las preguntas solo se suben cifradas en
// test-curso-glo/preguntas.cifradas.json. La página las descifra en el
// navegador con la contraseña (PBKDF2-SHA256 + AES-GCM, con WebCrypto).
// Ni la contraseña ni las preguntas sin cifrar se suben nunca al repo.
//
// Uso (la contraseña va en la variable CLAVE_TEST):
//   CLAVE_TEST=… node herramientas/test-curso-glo.mjs descifrar > /tmp/preguntas.json
//   CLAVE_TEST=… node herramientas/test-curso-glo.mjs cifrar /tmp/preguntas.json
//
// Formato de las preguntas: [{ nombre, preguntas: [{ p, r: [4 respuestas], e }] }]
// La primera respuesta de "r" es la correcta; la página las baraja.
//
// Al volver a cifrar con la misma contraseña se conserva la sal, así los
// móviles que la tienen recordada siguen entrando sin pedirla. Si cambia la
// contraseña, se crea una sal nueva y todos tendrán que escribir la nueva.

import { webcrypto as crypto } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ARCHIVO = fileURLToPath(new URL("../test-curso-glo/preguntas.cifradas.json", import.meta.url));
const ITERACIONES = 600000;

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const deB64 = (texto) => new Uint8Array(Buffer.from(texto, "base64"));

async function llave(clave, sal, iteraciones) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(clave), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: sal, iterations: iteraciones, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function descifrar(paquete, clave) {
  const k = await llave(clave, deB64(paquete.sal), paquete.iter);
  const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(paquete.iv) }, k, deB64(paquete.datos));
  return new TextDecoder().decode(claro);
}

function comprobar(temas) {
  if (!Array.isArray(temas) || !temas.length) throw new Error("Tiene que ser una lista de temas.");
  temas.forEach((t, i) => {
    if (!t.nombre || !Array.isArray(t.preguntas) || !t.preguntas.length) throw new Error(`Tema ${i + 1}: falta nombre o preguntas.`);
    t.preguntas.forEach((q, j) => {
      const donde = `Tema ${i + 1}, pregunta ${j + 1}`;
      if (!q.p || !q.e) throw new Error(`${donde}: falta el enunciado (p) o la explicación (e).`);
      if (!Array.isArray(q.r) || q.r.length !== 4 || new Set(q.r).size !== 4) throw new Error(`${donde}: tiene que tener 4 respuestas distintas.`);
    });
  });
}

const [orden, entrada] = process.argv.slice(2);
const clave = process.env.CLAVE_TEST;
if (!clave) { console.error("Falta la contraseña: CLAVE_TEST=… node herramientas/test-curso-glo.mjs …"); process.exit(1); }

if (orden === "descifrar") {
  const paquete = JSON.parse(readFileSync(ARCHIVO, "utf8"));
  try {
    process.stdout.write(await descifrar(paquete, clave));
  } catch {
    console.error("Contraseña incorrecta."); process.exit(1);
  }
} else if (orden === "cifrar" && entrada) {
  const texto = readFileSync(entrada, "utf8");
  const temas = JSON.parse(texto);
  comprobar(temas);

  let sal = crypto.getRandomValues(new Uint8Array(16));
  let iter = ITERACIONES;
  if (existsSync(ARCHIVO)) {
    const anterior = JSON.parse(readFileSync(ARCHIVO, "utf8"));
    try {
      await descifrar(anterior, clave);
      sal = deB64(anterior.sal);          // misma contraseña: se conserva la sal
      iter = anterior.iter;
    } catch { console.error("La contraseña es distinta de la anterior: se usa una sal nueva."); }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await llave(clave, sal, iter);
  const cifrado = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(JSON.stringify(temas)));
  writeFileSync(ARCHIVO, JSON.stringify({ v: 1, iter, sal: b64(sal), iv: b64(iv), datos: b64(new Uint8Array(cifrado)) }) + "\n");
  const total = temas.reduce((n, t) => n + t.preguntas.length, 0);
  console.error(`Cifradas ${total} preguntas (${temas.map((t) => t.preguntas.length).join(", ")}) en test-curso-glo/preguntas.cifradas.json`);
} else {
  console.error("Uso: node herramientas/test-curso-glo.mjs descifrar | cifrar <preguntas.json>");
  process.exit(1);
}
