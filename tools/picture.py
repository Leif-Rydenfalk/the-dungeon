#!/usr/bin/env python3
"""python3 tools/picture.py <page?query> <out> : opens a page of this folder in a Chrome of its own, without a window, and keeps the picture the page sends to /done"""
import http.server, subprocess, sys, threading, shutil, tempfile, os
done = threading.Event(); got = {}
class H(http.server.SimpleHTTPRequestHandler):
    def do_POST(s):
        b = s.rfile.read(int(s.headers['Content-Length'])); s.send_response(200); s.end_headers()
        if s.path == '/said': print(b.decode(), flush=True); got['lost'] = got.get('lost') or b'LOST' in b
        else: got['b'] = b; done.set()
    def log_message(s, *a): pass
v = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=v.serve_forever, daemon=True).start(); d = tempfile.mkdtemp()
c = subprocess.Popen(['google-chrome', '--headless=new', '--no-sandbox', '--user-data-dir='+d, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1500,1500', f'http://127.0.0.1:{v.server_port}/{sys.argv[1]}'], stderr=subprocess.DEVNULL)
ok = done.wait(float(os.environ.get("WAIT", 1100))); c.terminate(); c.wait(); shutil.rmtree(d, ignore_errors=True)
if not ok: sys.exit('no picture came')
if got['b'][:3] == b'ERR': sys.exit(got['b'].decode()[:3000])
open(sys.argv[2], 'wb').write(got['b'])
if got.get('lost'): sys.exit('a trip went wrong')
