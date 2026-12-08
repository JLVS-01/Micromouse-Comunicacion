let ultimoJson = null;
let ws = null;
const IP = "192.168.4.1";

function conectar() {
  ws = new WebSocket(`ws://${IP}/ws`);

  ws.onopen = () => {
    console.log("WebSocket conectado");
  };

  ws.onmessage = (evento) => {
    try {
      ultimoJson = JSON.parse(evento.data);
    } catch (error) {
      console.error("JSON inválido:", error);
    }
  };
}

function enviarAccion(accion) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.warn("WebSocket no está conectado");
    return;
  }

  ws.send(JSON.stringify({ accion }));
}

function manjarEventos() {
  const btn_jsn = document.getElementById("btn_jsn");
  const btn_avanzar = document.getElementById("btn_avanzar");
  const btn_retroceder = document.getElementById("btn_retroceder");
  const btn_girar_izq = document.getElementById("btn_girar_izq");
  const btn_girar_der = document.getElementById("btn_girar_der");
  const btn_detener = document.getElementById("btn_detener");

  if (btn_jsn) {
    btn_jsn.addEventListener("click", () => {
      imprimirJSON();
    });
  }

  if (btn_avanzar) {
    btn_avanzar.addEventListener("click", () => enviarAccion("avanzar"));
  }

  if (btn_retroceder) {
    btn_retroceder.addEventListener("click", () => enviarAccion("retroceder"));
  }

  if (btn_girar_izq) {
    btn_girar_izq.addEventListener("click", () => enviarAccion("girar_izq"));
  }

  if (btn_girar_der) {
    btn_girar_der.addEventListener("click", () => enviarAccion("girar_der"));
  }

  if (btn_detener) {
    btn_detener.addEventListener("click", () => enviarAccion("detener"));
  }
}

function imprimirJSON() {
  console.log(ultimoJson);
}

document.addEventListener("DOMContentLoaded", () => {
  conectar();
  manjarEventos();
});