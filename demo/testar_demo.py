"""Abre a demonstração publicada num navegador de verdade e confere que ela funciona.

Uso: python testar_demo.py PASTA_DO_SITE
Roda no CI antes de publicar, para uma demonstração quebrada nunca ir ao ar.
"""
import functools
import os
import http.server
import sys
import threading

from playwright.sync_api import sync_playwright, expect


def servir(pasta):
    class Silencioso(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Silencioso, directory=pasta)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_address[1]}/"


def rodar(verificar):
    url = servir(sys.argv[1])
    erros = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None)
        pg = b.new_page(viewport={"width": 1280, "height": 860})
        pg.on("pageerror", lambda e: erros.append(str(e)))
        pg.goto(url)
        verificar(pg, expect)
        b.close()
    esperados = [e for e in erros if not getattr(verificar, "erros_esperados", None) or not any(x in e for x in verificar.erros_esperados)]
    if esperados:
        sys.exit("Erros de JavaScript na página:\n" + "\n".join(esperados))
    print("demonstração ok")


def verificar(pg, expect):
    # O painel abre com os erros de exemplo, agrupados.
    expect(pg.locator("#list")).to_contain_text("TypeError", timeout=30000)
    # A loja de teste manda um erro de verdade, com e-mail e CPF, que chega limpo ao painel.
    pg.click("#dLoja")
    pg.frame_locator("#loja iframe").locator("#b4").click()
    expect(pg.locator("#list")).to_contain_text("[e-mail]", timeout=15000)
    expect(pg.locator("#list")).not_to_contain_text("ana@exemplo.com")


verificar.erros_esperados = ["Cadastro inválido"]

if __name__ == "__main__":
    rodar(verificar)
