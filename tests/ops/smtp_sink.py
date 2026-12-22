"""Buzón SMTP mínimo para las pruebas de ops (stdlib, sin TLS ni auth).
Uso: python3 smtp_sink.py <puerto> <carpeta>  — cada correo, un archivo."""
import socketserver
import sys
import time
from pathlib import Path

CARPETA = Path(sys.argv[2])
CARPETA.mkdir(parents=True, exist_ok=True)


class Manejador(socketserver.StreamRequestHandler):
    def responder(self, linea: str) -> None:
        self.wfile.write((linea + "\r\n").encode())

    def handle(self) -> None:
        self.responder("220 sink listo")
        while True:
            linea = self.rfile.readline()
            if not linea:
                return
            cmd = linea.decode(errors="replace").strip().upper()
            if cmd.startswith(("EHLO", "HELO")):
                self.responder("250 sink")
            elif cmd.startswith(("MAIL", "RCPT", "RSET", "NOOP")):
                self.responder("250 ok")
            elif cmd == "DATA":
                self.responder("354 adelante")
                partes = []
                while True:
                    l = self.rfile.readline()
                    if l in (b".\r\n", b".\n", b""):
                        break
                    partes.append(l)
                (CARPETA / f"{time.time_ns()}.eml").write_bytes(b"".join(partes))
                self.responder("250 recibido")
            elif cmd == "QUIT":
                self.responder("221 chao")
                return
            else:
                self.responder("250 ok")


class Servidor(socketserver.ThreadingTCPServer):
    allow_reuse_address = True


Servidor(("127.0.0.1", int(sys.argv[1])), Manejador).serve_forever()
