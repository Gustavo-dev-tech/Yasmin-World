"""Servidor local do Nova Dracônia SEM cache.

Uso (na pasta do projeto):  python servidor.py   [porta, padrão 8000]
Abra http://localhost:8000/  (na primeira vez depois de atualizar o jogo: Ctrl+F5)

O `python -m http.server` não manda Cache-Control. Aí o navegador pode guardar versões
antigas de alguns módulos .js e misturar com as novas: o jogo para no boot e a tela fica preta.
Este servidor manda `Cache-Control: no-store`, então cada recarga busca os arquivos atuais.
"""
import http.server
import os
import sys


class SemCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.glb': 'model/gltf-binary',
        '.json': 'application/json',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.send_header('Expires', '0')
        super().end_headers()


def main():
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with http.server.ThreadingHTTPServer(('', porta), SemCache) as srv:
        print(f'Nova Dracônia em http://localhost:{porta}/  (sem cache · Ctrl+C para parar)')
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
