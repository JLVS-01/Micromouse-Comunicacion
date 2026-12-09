// =========================================================
// FLOODFILL — Lógica de laberinto para el Micromouse real
// Portada de FloodFill/Floodfill.js (simulación) sin la parte de
// lectura de píxeles: aquí el mapa se construye con la telemetría
// de los ToF que envía el robot.
// =========================================================

// --- Dimensiones y misión (edita aquí para otro laberinto) ---
const CONFIG = {
  filas: 3,
  columnas: 3,
  origen: { fila: 0, col: 2 },
  meta: { fila: 2, col: 0 },
  rumboInicial: "N", // N, E, S, O
};

// --- Direcciones ---
const ORDEN_RUMBOS = ["N", "E", "S", "O"];

const DELTAS = {
  N: { dr: -1, dc: 0 },
  E: { dr: 0, dc: 1 },
  S: { dr: 1, dc: 0 },
  O: { dr: 0, dc: -1 },
};

const OPUESTA = { N: "S", S: "N", E: "O", O: "E" };
const PARED = { N: "norte", E: "este", S: "sur", O: "oeste" };

// Rumbo en grados (convención de la simulación: E=0, N=90, O=180, S=270)
const ANGULO_RUMBO = { E: 0, N: 90, O: 180, S: 270 };

function rotarIzquierda(rumbo) {
  const i = ORDEN_RUMBOS.indexOf(rumbo);
  return ORDEN_RUMBOS[(i + 3) % 4];
}

function rotarDerecha(rumbo) {
  const i = ORDEN_RUMBOS.indexOf(rumbo);
  return ORDEN_RUMBOS[(i + 1) % 4];
}

// Giro con signo necesario para pasar de un rumbo a otro.
// Positivo = izquierda (como girarIzquierda()), negativo = derecha.
function giroHacia(rumboActual, rumboObjetivo) {
  let diff = ANGULO_RUMBO[rumboObjetivo] - ANGULO_RUMBO[rumboActual];
  while (diff > 180) diff -= 360;
  while (diff <= -180) diff += 360;
  return diff;
}

function dentro(fila, col) {
  return fila >= 0 && fila < estado.filas && col >= 0 && col < estado.cols;
}

// =========================================================
// ESTADO
// =========================================================
const estado = {
  filas: CONFIG.filas,
  cols: CONFIG.columnas,
  origen: { ...CONFIG.origen },
  meta: { ...CONFIG.meta },
  mapeo: [],
  floodfill: [],
  fase: "IDA", // IDA -> VUELTA -> CAMINO_MAS_CORTO -> FIN
  pos: { fila: CONFIG.origen.fila, col: CONFIG.origen.col },
  rumbo: CONFIG.rumboInicial,
  ultimaPosicion: { fila: -1, col: -1 },
  objetivoActivo: { ...CONFIG.meta },
};

function crearMapeo() {
  const m = [];
  for (let f = 0; f < estado.filas; f++) {
    const fila = [];
    for (let c = 0; c < estado.cols; c++) {
      fila.push({ norte: false, sur: false, este: false, oeste: false });
    }
    m.push(fila);
  }

  // Límites exteriores: siempre pared.
  for (let f = 0; f < estado.filas; f++) {
    for (let c = 0; c < estado.cols; c++) {
      if (f === 0) m[f][c].norte = true;
      if (f === estado.filas - 1) m[f][c].sur = true;
      if (c === 0) m[f][c].oeste = true;
      if (c === estado.cols - 1) m[f][c].este = true;
    }
  }
  return m;
}

function reiniciar() {
  estado.filas = CONFIG.filas;
  estado.cols = CONFIG.columnas;
  estado.origen = { ...CONFIG.origen };
  estado.meta = { ...CONFIG.meta };
  estado.mapeo = crearMapeo();
  estado.floodfill = Array.from({ length: estado.filas }, () =>
    new Array(estado.cols).fill(-1)
  );
  estado.fase = "IDA";
  estado.pos = { fila: estado.origen.fila, col: estado.origen.col };
  estado.rumbo = CONFIG.rumboInicial;
  estado.ultimaPosicion = { fila: -1, col: -1 };
  estado.objetivoActivo = { ...estado.meta };
  calcularFloodfill(estado.objetivoActivo.fila, estado.objetivoActivo.col);
}

// Permite cambiar origen/meta desde la interfaz.
function configurar(filas, columnas, origen, meta, rumboInicial) {
  CONFIG.filas = filas;
  CONFIG.columnas = columnas;
  CONFIG.origen = { ...origen };
  CONFIG.meta = { ...meta };
  if (rumboInicial) CONFIG.rumboInicial = rumboInicial;
  reiniciar();
}

// =========================================================
// PAREDES
// =========================================================
function hayPared(fila, col, dir) {
  if (!dentro(fila, col)) return true;
  return estado.mapeo[fila][col][PARED[dir]] === true;
}

// Marca (o desmarca) una pared y su simétrica en la casilla vecina.
function fijarPared(fila, col, dir, valor) {
  if (!dentro(fila, col)) return;
  estado.mapeo[fila][col][PARED[dir]] = valor;

  const d = DELTAS[dir];
  const nf = fila + d.dr;
  const nc = col + d.dc;
  if (dentro(nf, nc)) {
    estado.mapeo[nf][nc][PARED[OPUESTA[dir]]] = valor;
  }
}

function marcarPared(fila, col, dir) {
  fijarPared(fila, col, dir, true);
}

// Al avanzar de una casilla a otra el paso queda demostrado abierto.
function abrirPaso(fila, col, dir) {
  fijarPared(fila, col, dir, false);
}

// =========================================================
// FLOODFILL (BFS desde el objetivo)
// =========================================================
function calcularFloodfill(metaFila, metaCol) {
  const filas = estado.filas;
  const cols = estado.cols;

  for (let f = 0; f < filas; f++) {
    for (let c = 0; c < cols; c++) {
      estado.floodfill[f][c] = -1;
    }
  }

  if (!dentro(metaFila, metaCol)) return;

  estado.floodfill[metaFila][metaCol] = 0;
  const cola = [{ fila: metaFila, col: metaCol }];
  let cabeza = 0;

  while (cabeza < cola.length) {
    const actual = cola[cabeza++];

    for (const dir of ORDEN_RUMBOS) {
      if (hayPared(actual.fila, actual.col, dir)) continue;

      const d = DELTAS[dir];
      const nf = actual.fila + d.dr;
      const nc = actual.col + d.dc;
      if (!dentro(nf, nc)) continue;

      if (estado.floodfill[nf][nc] === -1) {
        estado.floodfill[nf][nc] = estado.floodfill[actual.fila][actual.col] + 1;
        cola.push({ fila: nf, col: nc });
      }
    }
  }
}

// =========================================================
// MISIÓN Y SELECCIÓN DE MOVIMIENTO
// =========================================================
function objetivoDeFase() {
  if (estado.fase === "VUELTA") return { ...estado.origen };
  return { ...estado.meta };
}

function enObjetivo() {
  const o = objetivoDeFase();
  return estado.pos.fila === o.fila && estado.pos.col === o.col;
}

// Cambia de fase si ya se alcanzó el objetivo.
// Devuelve true si la misión terminó.
function actualizarFase() {
  if (!enObjetivo()) return false;

  if (estado.fase === "IDA") {
    estado.fase = "VUELTA";
    estado.ultimaPosicion = { fila: -1, col: -1 };
  } else if (estado.fase === "VUELTA") {
    estado.fase = "CAMINO_MAS_CORTO";
    estado.ultimaPosicion = { fila: -1, col: -1 };
  } else if (estado.fase === "CAMINO_MAS_CORTO") {
    estado.fase = "FIN";
    return true;
  }

  estado.objetivoActivo = objetivoDeFase();
  calcularFloodfill(estado.objetivoActivo.fila, estado.objetivoActivo.col);
  return false;
}

// Port de la jerarquía de la simulación: menor floodfill, evitar
// retroceder salvo en callejones, y preferir seguir recto.
function elegirMovimiento() {
  const { fila, col } = estado.pos;
  const filas = estado.filas;
  const cols = estado.cols;

  let candidatos = [];
  let candidatoAnterior = null;
  let menorValor = Infinity;

  for (const dir of ORDEN_RUMBOS) {
    if (hayPared(fila, col, dir)) continue;

    const d = DELTAS[dir];
    const nf = fila + d.dr;
    const nc = col + d.dc;
    if (!dentro(nf, nc)) continue;

    const valorVecino = estado.floodfill[nf][nc];
    if (valorVecino === -1) continue;

    const esAnterior =
      nf === estado.ultimaPosicion.fila && nc === estado.ultimaPosicion.col;

    const candidato = { fila: nf, col: nc, dir, valor: valorVecino };

    if (valorVecino < menorValor) {
      menorValor = valorVecino;
      if (esAnterior) {
        candidatoAnterior = candidato;
        candidatos = [];
      } else {
        candidatos = [candidato];
        candidatoAnterior = null;
      }
    } else if (valorVecino === menorValor) {
      if (esAnterior) candidatoAnterior = candidato;
      else candidatos.push(candidato);
    }
  }

  if (candidatos.length > 0) {
    const recto = candidatos.find((c) => c.dir === estado.rumbo);
    return recto || candidatos[0];
  }
  if (candidatoAnterior) return candidatoAnterior;

  return null; // atrapado sin salida
}

// Aplica el resultado de un avance ya ejecutado por el robot.
function confirmarAvance(dir) {
  const d = DELTAS[dir];
  abrirPaso(estado.pos.fila, estado.pos.col, dir);
  estado.ultimaPosicion = { ...estado.pos };
  estado.pos = { fila: estado.pos.fila + d.dr, col: estado.pos.col + d.dc };
  estado.rumbo = dir;
}

function confirmarGiro(rumboObjetivo) {
  estado.rumbo = rumboObjetivo;
}

// Direcciones físicas de los tres ToF según el rumbo actual.
function direccionFrente() {
  return estado.rumbo;
}
function direccionIzquierda() {
  return rotarIzquierda(estado.rumbo);
}
function direccionDerecha() {
  return rotarDerecha(estado.rumbo);
}

reiniciar();

// Espacio de nombres para la app de conexión.
const Floodfill = {
  CONFIG,
  estado,
  reiniciar,
  configurar,
  calcularFloodfill,
  hayPared,
  marcarPared,
  abrirPaso,
  direccionFrente,
  direccionIzquierda,
  direccionDerecha,
  giroHacia,
  rotarIzquierda,
  rotarDerecha,
  actualizarFase,
  elegirMovimiento,
  confirmarAvance,
  confirmarGiro,
  objetivoDeFase,
  enObjetivo,
  ORDEN_RUMBOS,
  PARED,
};
