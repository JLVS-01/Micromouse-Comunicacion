// =========================================================
// Conexión ESP32 · Mapeo + Floodfill en la PC
// El robot solo ejecuta primitivas; toda la decisión está aquí.
// =========================================================

const IP_ROBOT = "192.168.4.1";
const TIMEOUT_ACK_MS = 15000; // margen amplio: una casilla puede tardar
const UMBRAL_ABIERTO_EXTRA = 40;
const VELOCIDAD_CARRERA = 70; // velocidad base del camino más corto

// --- Estado de la conexión y la misión ---
let ws = null;
let conectado = false;
let ultimaTelemetria = null;
let ultimaTelemetriaMs = 0;
let ultimoJson = null;
let esperandoAck = null;
let siguienteId = 1;
let misionActiva = false;
let pausado = false;
let sinFrescuraDesde = 0;

// --- Elementos del DOM ---
const dom = {
  estadoConexion: document.getElementById("estadoConexion"),
  btnConectar: document.getElementById("btnConectar"),

  estadoFase: document.getElementById("estadoFase"),
  estadoCelda: document.getElementById("estadoCelda"),
  estadoRumbo: document.getElementById("estadoRumbo"),
  estadoUltimoId: document.getElementById("estadoUltimoId"),
  estadoUltimaAccion: document.getElementById("estadoUltimaAccion"),

  sensorIzq: document.getElementById("sensorIzq"),
  sensorFrente: document.getElementById("sensorFrente"),
  sensorDer: document.getElementById("sensorDer"),
  paredIzq: document.getElementById("paredIzq"),
  paredFrente: document.getElementById("paredFrente"),
  paredDer: document.getElementById("paredDer"),
  umbralPared: document.getElementById("umbralPared"),

  origenFila: document.getElementById("origenFila"),
  origenCol: document.getElementById("origenCol"),
  metaFila: document.getElementById("metaFila"),
  metaCol: document.getElementById("metaCol"),
  btnEstablecer: document.getElementById("btnEstablecer"),

  btnIniciar: document.getElementById("btnIniciar"),
  btnPausar: document.getElementById("btnPausar"),
  btnDetener: document.getElementById("btnDetener"),
  btnCarrera: document.getElementById("btnCarrera"),
  btnReiniciarMapa: document.getElementById("btnReiniciarMapa"),

  btnAvanzar: document.getElementById("btnAvanzar"),
  btnRetroceder: document.getElementById("btnRetroceder"),
  btnGirarIzq: document.getElementById("btnGirarIzq"),
  btnGirarDer: document.getElementById("btnGirarDer"),
  btnMostrarJson: document.getElementById("btnMostrarJson"),

  canvasMapeo: document.getElementById("canvasMapeo"),
  canvasFloodfill: document.getElementById("canvasFloodfill"),
  log: document.getElementById("log"),
};

// =========================================================
// UTILIDADES
// =========================================================
function dormir(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function log(mensaje, clase = "") {
  const linea = document.createElement("p");
  linea.className = "linea " + clase;
  const hora = new Date().toLocaleTimeString();
  linea.textContent = `[${hora}] ${mensaje}`;
  dom.log.appendChild(linea);
  dom.log.scrollTop = dom.log.scrollHeight;
}

function leerUmbral() {
  const valor = Number(dom.umbralPared.value);
  if (!Number.isFinite(valor)) return 80;
  return Math.min(400, Math.max(20, valor));
}

function nombreFase(fase) {
  switch (fase) {
    case "IDA": return "Ida";
    case "VUELTA": return "Vuelta";
    case "CAMINO_MAS_CORTO": return "Camino más corto";
    case "FIN": return "Fin";
    default: return fase;
  }
}

// =========================================================
// CONEXIÓN WEBSOCKET
// =========================================================
function conectar() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  log(`Conectando a ws://${IP_ROBOT}/ws ...`);
  ws = new WebSocket(`ws://${IP_ROBOT}/ws`);

  ws.onopen = () => {
    conectado = true;
    dom.estadoConexion.textContent = "Conectado";
    dom.estadoConexion.className = "badge ok";
    dom.btnConectar.textContent = "Desconectar";
    log("WebSocket conectado.", "ok");
  };

  ws.onclose = () => {
    conectado = false;
    dom.estadoConexion.textContent = "Desconectado";
    dom.estadoConexion.className = "badge apagado";
    dom.btnConectar.textContent = "Conectar";
    log("WebSocket desconectado.", "error");

    if (misionActiva) {
      misionActiva = false;
      pausado = false;
      log("Misión detenida por pérdida de conexión.", "error");
    }
    cancelarAckPendiente();
  };

  ws.onerror = () => {
    log("Error de WebSocket.", "error");
  };

  ws.onmessage = (evento) => {
    let datos;
    try {
      datos = JSON.parse(evento.data);
    } catch (error) {
      log("JSON inválido del robot.", "error");
      return;
    }
    alRecibirTelemetria(datos);
  };
}

function desconectar() {
  if (ws) ws.close();
}

function alRecibirTelemetria(datos) {
  ultimoJson = datos;
  ultimaTelemetria = datos;
  ultimaTelemetriaMs = Date.now();

  actualizarPanelSensores(datos);
  dom.estadoUltimoId.textContent = datos.ultimoId ?? "—";
  dom.estadoUltimaAccion.textContent = datos.ultimaAccion || "—";

  if (esperandoAck && Number(datos.ultimoId) === esperandoAck.id) {
    const pendiente = esperandoAck;
    esperandoAck = null;
    clearTimeout(pendiente.temporizador);
    pendiente.resolver(datos);
  }
}

function cancelarAckPendiente() {
  if (!esperandoAck) return;
  const pendiente = esperandoAck;
  esperandoAck = null;
  clearTimeout(pendiente.temporizador);
  pendiente.resolver(null);
}

// Envía una secuencia y espera la telemetría con el id de ack.
function enviarSecuencia(acciones) {
  return new Promise((resolver) => {
    if (!conectado || !ws || ws.readyState !== WebSocket.OPEN) {
      log("No hay conexión para enviar la secuencia.", "error");
      resolver(null);
      return;
    }

    const id = siguienteId++;
    const paquete = { accion: "secuencia", id, acciones };

    esperandoAck = {
      id,
      resolver,
      temporizador: setTimeout(() => {
        if (esperandoAck && esperandoAck.id === id) {
          esperandoAck = null;
          log(`Timeout esperando ack del id ${id}.`, "error");
          resolver(null);
        }
      }, TIMEOUT_ACK_MS),
    };

    ws.send(JSON.stringify(paquete));
    const detalle = acciones
      .map((a) => (a.accion === "girar_grados" ? `girar ${a.grados}°` : a.accion))
      .join(" + ");
    log(`→ [#${id}] ${detalle}`);
  });
}

function enviarAccionManual(accion) {
  if (!conectado || !ws || ws.readyState !== WebSocket.OPEN) {
    log("No hay conexión con el robot.", "error");
    return;
  }
  if (misionActiva) {
    log("Detén o pausa el recorrido antes de usar el modo manual.", "error");
    return;
  }
  ws.send(JSON.stringify({ accion }));
  log(`→ manual: ${accion}`);
}

// =========================================================
// MAPEO DESDE TELEMETRÍA
// =========================================================
function clasificarLectura(mm, reciente, umbral) {
  if (!reciente) return null;
  if (!Number.isFinite(mm) || mm <= 0 || mm >= 2000) return null;
  if (mm <= umbral) return "pared";
  if (mm >= umbral + UMBRAL_ABIERTO_EXTRA) return "libre";
  return null; // zona intermedia: histéresis
}

function aplicarSensor(fila, col, dir, mm, reciente, umbral) {
  const clase = clasificarLectura(mm, reciente, umbral);
  if (clase === "pared") Floodfill.marcarPared(fila, col, dir);
  else if (clase === "libre") Floodfill.abrirPaso(fila, col, dir);
}

function mapearConTelemetria(t) {
  const umbral = leerUmbral();
  const { fila, col } = Floodfill.estado.pos;

  aplicarSensor(fila, col, Floodfill.direccionIzquierda(), t.izqMm, t.izqReciente, umbral);
  aplicarSensor(fila, col, Floodfill.direccionFrente(), t.frenteMm, t.frenteValida, umbral);
  aplicarSensor(fila, col, Floodfill.direccionDerecha(), t.derMm, t.derReciente, umbral);
}

function recalcularFloodfill() {
  const objetivo = Floodfill.objetivoDeFase();
  Floodfill.calcularFloodfill(objetivo.fila, objetivo.col);
}

// =========================================================
// BUCLE DE AUTONOMÍA (un paso por decisión)
// =========================================================
async function iniciarRecorrido() {
  if (!conectado) {
    log("Conecta con el robot antes de iniciar el recorrido.", "error");
    return;
  }
  if (misionActiva) {
    log("El recorrido ya está en marcha.", "error");
    return;
  }

  Floodfill.reiniciar();
  recalcularFloodfill();
  ultimaTelemetria = null;
  ultimaTelemetriaMs = Date.now();
  sinFrescuraDesde = 0;
  misionActiva = true;
  pausado = false;
  dom.btnPausar.textContent = "Pausar";

  log(`Recorrido iniciado. Origen (${Floodfill.estado.origen.fila},${Floodfill.estado.origen.col}) · Meta (${Floodfill.estado.meta.fila},${Floodfill.estado.meta.col}).`, "ok");
  actualizarPanelMision();
  dibujar();

  await bucleMision();
}

// El camino más corto no arranca solo: se lanza desde el botón una vez
// completada la vuelta.
async function iniciarCarrera() {
  if (!conectado) {
    log("Conecta con el robot antes de iniciar la carrera.", "error");
    return;
  }
  if (misionActiva) {
    log("Ya hay un recorrido en marcha.", "error");
    return;
  }
  if (Floodfill.estado.fase !== "CAMINO_MAS_CORTO") {
    log("La carrera solo está disponible al completar la vuelta.", "error");
    return;
  }

  ultimaTelemetriaMs = Date.now();
  sinFrescuraDesde = 0;
  misionActiva = true;
  pausado = false;
  dom.btnPausar.textContent = "Pausar";

  log(`Carrera del camino más corto iniciada a velocidad ${VELOCIDAD_CARRERA}.`, "ok");
  actualizarPanelMision();
  dibujar();

  await bucleMision(true);
}

async function bucleMision(enCarrera = false) {
  while (misionActiva) {
    if (!conectado) {
      detenerMision("Sin conexión con el robot.", true);
      return;
    }

    if (pausado) {
      await dormir(150);
      continue;
    }

    const t = ultimaTelemetria;
    if (!t) {
      if (Date.now() - ultimaTelemetriaMs > 3000) {
        detenerMision("No llega telemetría del robot.", true);
        return;
      }
      await dormir(100);
      continue;
    }

    if (Date.now() - ultimaTelemetriaMs > 3000) {
      detenerMision("La telemetría del robot está desactualizada.", true);
      return;
    }

    if (t.falloTraccion || t.bloqueado) {
      detenerMision("El robot reportó fallo de tracción o bloqueo.", true);
      return;
    }

    // Mapear exige las tres lecturas frescas; en la carrera no se mapea,
    // así que no hace falta esperar a los laterales.
    const explorando = !enCarrera && Floodfill.estado.fase !== "CAMINO_MAS_CORTO";
    const fresca = t.izqReciente && t.derReciente && t.frenteValida;
    if (explorando && !fresca) {
      if (sinFrescuraDesde === 0) {
        sinFrescuraDesde = Date.now();
      } else if (Date.now() - sinFrescuraDesde > 3000) {
        detenerMision("Los sensores no entregan lecturas frescas.", true);
        return;
      }
      await dormir(100);
      continue;
    }
    sinFrescuraDesde = 0;

    // Durante el camino más corto no se vuelve a mapear (como la simulación).
    if (explorando) {
      mapearConTelemetria(t);
    }

    recalcularFloodfill();
    dibujar();

    if (Floodfill.actualizarFase()) {
      detenerMision("Misión cumplida: camino más corto completado.", false);
      return;
    }

    // Al completar la vuelta no se lanza el camino más corto solo:
    // se detiene la misión y se habilita el botón "Iniciar carrera".
    if (!enCarrera && Floodfill.estado.fase === "CAMINO_MAS_CORTO") {
      detenerMision("Vuelta completada. Pulsa «Iniciar carrera» para el camino más corto.", false);
      return;
    }

    actualizarPanelMision();
    dibujar();

    const movimiento = Floodfill.elegirMovimiento();
    if (!movimiento) {
      detenerMision("Atrapado sin salida: no hay ruta hacia el objetivo.", true);
      return;
    }

    const giro = Floodfill.giroHacia(Floodfill.estado.rumbo, movimiento.dir);

    // 1) Si el rumbo no coincide, primero solo gira y vuelve a decidir.
    if (giro !== 0) {
      const accionGiro = { accion: "girar_grados", grados: giro };
      if (enCarrera) accionGiro.velocidad = VELOCIDAD_CARRERA;
      const ack = await enviarSecuencia([accionGiro]);
      if (!misionActiva) return;
      if (!ack) {
        detenerMision("El robot no respondió al giro.", true);
        return;
      }
      if (ack.falloTraccion) {
        detenerMision("Fallo de tracción al girar.", true);
        return;
      }
      Floodfill.confirmarGiro(movimiento.dir);
      ultimaTelemetria = ack;
      actualizarPanelMision();
      dibujar();
      continue;
    }

    // 2) Rumbo correcto: avance seguro de una casilla y ack.
    const accionAvance = { accion: "avanzar_seguro" };
    if (enCarrera) accionAvance.velocidad = VELOCIDAD_CARRERA;
    const ack = await enviarSecuencia([accionAvance]);
    if (!misionActiva) return;
    if (!ack) {
      detenerMision("El robot no respondió al avance.", true);
      return;
    }
    if (ack.bloqueado) {
      detenerMision("Pared al frente: avance abortado.", true);
      return;
    }
    if (ack.falloTraccion) {
      detenerMision("Fallo de tracción al avanzar.", true);
      return;
    }

    Floodfill.confirmarAvance(movimiento.dir);
    ultimaTelemetria = ack;
    actualizarPanelMision();
    dibujar();
  }
}

function detenerMision(mensaje, esError) {
  misionActiva = false;
  pausado = false;
  sinFrescuraDesde = 0;
  dom.btnPausar.textContent = "Pausar";
  cancelarAckPendiente();

  if (conectado && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ accion: "detener" }));
  }

  log(mensaje, esError ? "error" : "ok");
  actualizarPanelMision();
}

// =========================================================
// PANEL
// =========================================================
function actualizarPanelMision() {
  dom.estadoFase.textContent = nombreFase(Floodfill.estado.fase);
  dom.estadoCelda.textContent = `(${Floodfill.estado.pos.fila}, ${Floodfill.estado.pos.col})`;
  dom.estadoRumbo.textContent = Floodfill.estado.rumbo;

  // El botón de carrera solo se habilita tras completar la VUELTA y
  // fuera de una misión en curso.
  dom.btnCarrera.disabled = !(
    Floodfill.estado.fase === "CAMINO_MAS_CORTO" && !misionActiva
  );
}

function pintarIndicador(elemento, mm, reciente, umbral) {
  const clase = clasificarLectura(mm, reciente, umbral);
  elemento.className = "indicador";

  if (clase === "pared") {
    elemento.textContent = "PARED";
    elemento.classList.add("pared");
  } else if (clase === "libre") {
    elemento.textContent = "LIBRE";
    elemento.classList.add("libre");
  } else if (reciente) {
    elemento.textContent = "DUDA";
    elemento.classList.add("dudoso");
  } else {
    elemento.textContent = "sin lectura";
  }
}

function actualizarPanelSensores(t) {
  const umbral = leerUmbral();

  dom.sensorIzq.textContent = t.izqReciente ? t.izqMm : "—";
  dom.sensorFrente.textContent = t.frenteValida ? t.frenteMm : "—";
  dom.sensorDer.textContent = t.derReciente ? t.derMm : "—";

  pintarIndicador(dom.paredIzq, t.izqMm, t.izqReciente, umbral);
  pintarIndicador(dom.paredFrente, t.frenteMm, t.frenteValida, umbral);
  pintarIndicador(dom.paredDer, t.derMm, t.derReciente, umbral);
}

// =========================================================
// DIBUJO
// =========================================================
function prepararCanvas(canvas) {
  const ctx = canvas.getContext("2d");
  const ancho = canvas.width;
  const alto = canvas.height;
  const margen = 22;

  const anchoCasilla = (ancho - margen * 2) / Floodfill.estado.cols;
  const altoCasilla = (alto - margen * 2) / Floodfill.estado.filas;

  ctx.clearRect(0, 0, ancho, alto);
  ctx.fillStyle = "#0b1222";
  ctx.fillRect(0, 0, ancho, alto);

  return { ctx, margen, anchoCasilla, altoCasilla };
}

function coordenadaCasilla(c, f, margen, anchoCasilla, altoCasilla) {
  return {
    x: margen + c * anchoCasilla,
    y: margen + f * altoCasilla,
  };
}

function dibujarParedes(ctx, margen, anchoCasilla, altoCasilla, color, grosor) {
  const { mapeo, filas, cols } = Floodfill.estado;
  ctx.strokeStyle = color;
  ctx.lineWidth = grosor;
  ctx.lineCap = "round";

  for (let f = 0; f < filas; f++) {
    for (let c = 0; c < cols; c++) {
      const { x, y } = coordenadaCasilla(c, f, margen, anchoCasilla, altoCasilla);
      const pared = mapeo[f][c];

      ctx.beginPath();
      if (pared.norte) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + anchoCasilla, y);
      }
      if (pared.sur) {
        ctx.moveTo(x, y + altoCasilla);
        ctx.lineTo(x + anchoCasilla, y + altoCasilla);
      }
      if (pared.oeste) {
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + altoCasilla);
      }
      if (pared.este) {
        ctx.moveTo(x + anchoCasilla, y);
        ctx.lineTo(x + anchoCasilla, y + altoCasilla);
      }
      ctx.stroke();
    }
  }
}

function dibujarEtiquetas(ctx, margen, anchoCasilla, altoCasilla) {
  const { origen, meta } = Floodfill.estado;

  const dibujarLetra = (pos, texto, color) => {
    const { x, y } = coordenadaCasilla(pos.col, pos.fila, margen, anchoCasilla, altoCasilla);
    ctx.fillStyle = color;
    ctx.font = "bold 11px Segoe UI";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(texto, x + 5, y + 5);
  };

  dibujarLetra(origen, "O", "#f59e0b");
  dibujarLetra(meta, "M", "#22c55e");
}

function dibujarFlechaRumbo(ctx, margen, anchoCasilla, altoCasilla) {
  const { pos, rumbo } = Floodfill.estado;
  const { x, y } = coordenadaCasilla(pos.col, pos.fila, margen, anchoCasilla, altoCasilla);
  const cx = x + anchoCasilla / 2;
  const cy = y + altoCasilla / 2;
  const largo = Math.min(anchoCasilla, altoCasilla) * 0.26;

  const vectores = { N: [0, -1], S: [0, 1], E: [1, 0], O: [-1, 0] };
  const [vx, vy] = vectores[rumbo] || [0, 0];

  ctx.strokeStyle = "#38bdf8";
  ctx.fillStyle = "#38bdf8";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - vx * largo, cy - vy * largo);
  ctx.lineTo(cx + vx * largo, cy + vy * largo);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx + vx * largo, cy + vy * largo, 4, 0, Math.PI * 2);
  ctx.fill();
}

function dibujarMapeo() {
  const { ctx, margen, anchoCasilla, altoCasilla } = prepararCanvas(dom.canvasMapeo);
  const { filas, cols, pos } = Floodfill.estado;

  // Cuadrícula tenue
  ctx.strokeStyle = "#1c2a45";
  ctx.lineWidth = 1;
  for (let f = 0; f <= filas; f++) {
    const y = margen + f * altoCasilla;
    ctx.beginPath();
    ctx.moveTo(margen, y);
    ctx.lineTo(margen + cols * anchoCasilla, y);
    ctx.stroke();
  }
  for (let c = 0; c <= cols; c++) {
    const x = margen + c * anchoCasilla;
    ctx.beginPath();
    ctx.moveTo(x, margen);
    ctx.lineTo(x, margen + filas * altoCasilla);
    ctx.stroke();
  }

  // Celda actual
  const celda = coordenadaCasilla(pos.col, pos.fila, margen, anchoCasilla, altoCasilla);
  ctx.fillStyle = "rgba(56, 189, 248, 0.18)";
  ctx.fillRect(celda.x, celda.y, anchoCasilla, altoCasilla);

  dibujarParedes(ctx, margen, anchoCasilla, altoCasilla, "#e2e8f0", 3);
  dibujarEtiquetas(ctx, margen, anchoCasilla, altoCasilla);
  dibujarFlechaRumbo(ctx, margen, anchoCasilla, altoCasilla);
}

function colorFloodfill(valor, maximo) {
  if (valor < 0) return "#0b1222";
  const t = maximo > 0 ? Math.min(1, valor / maximo) : 0;
  const r = Math.round(34 + 200 * t);
  const g = Math.round(197 - 140 * t);
  const b = Math.round(94 + 20 * t);
  return `rgb(${r}, ${g}, ${b})`;
}

function dibujarFloodfill() {
  const { ctx, margen, anchoCasilla, altoCasilla } = prepararCanvas(dom.canvasFloodfill);
  const { filas, cols, floodfill } = Floodfill.estado;

  let maximo = 0;
  for (let f = 0; f < filas; f++) {
    for (let c = 0; c < cols; c++) {
      if (floodfill[f][c] > maximo) maximo = floodfill[f][c];
    }
  }

  for (let f = 0; f < filas; f++) {
    for (let c = 0; c < cols; c++) {
      const { x, y } = coordenadaCasilla(c, f, margen, anchoCasilla, altoCasilla);
      const valor = floodfill[f][c];

      ctx.fillStyle = colorFloodfill(valor, maximo);
      ctx.fillRect(x + 2, y + 2, anchoCasilla - 4, altoCasilla - 4);

      ctx.fillStyle = valor < 0 ? "#475569" : "#0b1222";
      ctx.font = `bold ${Math.max(12, Math.min(22, anchoCasilla * 0.32))}px Segoe UI`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(valor < 0 ? "?" : String(valor), x + anchoCasilla / 2, y + altoCasilla / 2);
    }
  }

  dibujarParedes(ctx, margen, anchoCasilla, altoCasilla, "#0f172a", 2);
  dibujarEtiquetas(ctx, margen, anchoCasilla, altoCasilla);
}

function dibujar() {
  dibujarMapeo();
  dibujarFloodfill();
}

// =========================================================
// CONTROLES
// =========================================================
function establecerOrigenMeta() {
  const filas = Floodfill.estado.filas;
  const cols = Floodfill.estado.cols;

  const origen = {
    fila: Number(dom.origenFila.value),
    col: Number(dom.origenCol.value),
  };
  const meta = {
    fila: Number(dom.metaFila.value),
    col: Number(dom.metaCol.value),
  };

  const valido = (p) =>
    Number.isInteger(p.fila) && Number.isInteger(p.col) &&
    p.fila >= 0 && p.fila < filas && p.col >= 0 && p.col < cols;

  if (!valido(origen) || !valido(meta)) {
    log(`Origen y meta deben estar dentro de 0..${filas - 1} filas y 0..${cols - 1} columnas.`, "error");
    return;
  }

  if (misionActiva) {
    detenerMision("Recorrido detenido al cambiar origen/meta.", true);
  }

  Floodfill.configurar(filas, cols, origen, meta);
  recalcularFloodfill();
  actualizarPanelMision();
  dibujar();
  log(`Origen (${origen.fila},${origen.col}) · Meta (${meta.fila},${meta.col}) establecidos.`, "ok");
}

function reiniciarMapa() {
  if (misionActiva) {
    detenerMision("Recorrido detenido al reiniciar el mapa.", true);
  }
  Floodfill.reiniciar();
  recalcularFloodfill();
  actualizarPanelMision();
  dibujar();
  log("Mapa y floodfill reiniciados.", "ok");
}

function alternarPausa() {
  if (!misionActiva) {
    log("No hay un recorrido activo.", "error");
    return;
  }
  pausado = !pausado;
  dom.btnPausar.textContent = pausado ? "Reanudar" : "Pausar";
  log(pausado ? "Recorrido pausado." : "Recorrido reanudado.");
}

function detenerDesdeBoton() {
  detenerMision("Parada solicitada por el usuario.", false);
}

function mostrarJSON() {
  if (!ultimoJson) {
    log("Todavía no se ha recibido telemetría.");
    return;
  }
  log("Último JSON:\n" + JSON.stringify(ultimoJson, null, 2));
}

// =========================================================
// INICIALIZACIÓN
// =========================================================
function inicializarInterfaz() {
  dom.umbralPared.value = "80";
  dom.origenFila.value = String(Floodfill.CONFIG.origen.fila);
  dom.origenCol.value = String(Floodfill.CONFIG.origen.col);
  dom.metaFila.value = String(Floodfill.CONFIG.meta.fila);
  dom.metaCol.value = String(Floodfill.CONFIG.meta.col);

  dom.btnConectar.addEventListener("click", () => {
    if (conectado) desconectar();
    else conectar();
  });

  dom.btnIniciar.addEventListener("click", () => {
    iniciarRecorrido();
  });
  dom.btnPausar.addEventListener("click", alternarPausa);
  dom.btnDetener.addEventListener("click", detenerDesdeBoton);
  dom.btnCarrera.addEventListener("click", iniciarCarrera);
  dom.btnReiniciarMapa.addEventListener("click", reiniciarMapa);
  dom.btnEstablecer.addEventListener("click", establecerOrigenMeta);

  dom.btnAvanzar.addEventListener("click", () => enviarAccionManual("avanzar"));
  dom.btnRetroceder.addEventListener("click", () => enviarAccionManual("retroceder"));
  dom.btnGirarIzq.addEventListener("click", () => enviarAccionManual("girar_izq"));
  dom.btnGirarDer.addEventListener("click", () => enviarAccionManual("girar_der"));
  dom.btnMostrarJson.addEventListener("click", mostrarJSON);

  recalcularFloodfill();
  actualizarPanelMision();
  dibujar();
  log("Interfaz lista. Pulsa Conectar para enlazar con el robot.");
}

inicializarInterfaz();
