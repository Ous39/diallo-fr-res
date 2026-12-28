"""Real Chromium tests of the checkout JS/CSS with fake API callbacks, not a database test.
Requires Python Playwright, Chromium, and global or local TypeScript."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright
import os, subprocess, shutil, json
root=Path(__file__).resolve().parents[1]
os.chdir(root)
node_modules=subprocess.check_output(['npm','root','-g'],text=True).strip()
js=subprocess.check_output(['node','-e',f"const ts=require({json.dumps(str(Path(node_modules)/'typescript'))});const fs=require('fs');process.stdout.write(ts.transpileModule(fs.readFileSync('shared/guest-order.ts','utf8'),{{compilerOptions:{{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}}}).outputText)"])
class Handler(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        if self.path=='/shared/guest-order.ts':
            self.send_response(200);self.send_header('Content-Type','text/javascript');self.end_headers();self.wfile.write(js);return
        if self.path.startswith('/fixture'):
            lang='checkout-en.js' if 'en' in self.path else 'checkout.js'
            mode='true' if 'order' in self.path else 'false'
            body=f'''<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/client/public/pos/checkout.css"><div id="root"></div><script type="module">import {{mountCheckout}} from '/client/src/pos/{lang}'; window.calls=[];mountCheckout(document.querySelector('#root'),{{orderMode:{mode}, products:async()=>[{{id:1,name:'Cement',sku:'CEM',category:'cement',unit:'bag',retailPrice:'85000',wholesalePrice:'80000',currentStock:10}}],customers:async()=>[{{id:2,name:'Test customer',type:'retail',isActive:true}}],methods:async()=>[{{id:1,methodName:'bag',factor:'1',retailPrice:'85000',wholesalePrice:'80000',isDefault:true}}],createCustomer:async(name)=>({{id:3,name,type:'retail'}}),sell:async(body)=>{{window.calls.push(body);return {{id:10,orderNumber:'ORD-TEST',invoiceNumber:'INV-TEST'}}}},openOrder:(id)=>window.opened=id}});</script>'''
            self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(body.encode());return
        if self.path=='/sticky':
            body='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/client/src/pages/guest-shop.css"><style>html,body,#root{overflow-x:clip;margin:0}</style><div id="root"><div class="guest-store"><div class="gs-sticky" style="height:70px">Search navigation</div><main style="height:2000px">Catalogue</main></div></div>'
            self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(body.encode());return
        super().do_GET()
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=shutil.which('chromium') or shutil.which('chromium-browser'),args=['--no-sandbox'])
    for lang,width in [('fr',390),('en',1366)]:
        page=browser.new_page(viewport={'width':width,'height':844});page.goto(base+'/fixture-order-'+lang);page.locator('[data-product="1"]').click();assert page.locator('.df-paytabs').is_hidden();assert page.locator('#df-discount').is_hidden();assert page.locator('[data-act="submit"]').is_disabled();page.locator('#df-customer').select_option('2');page.locator('[data-act="submit"]').click();page.wait_for_function('window.opened===10');payload=page.evaluate('window.calls[0]');assert payload['status']=='pending' and 'payment' not in payload and 'discount' not in payload and payload['customerId']==2;print(f'PASS {lang} {width}px: pending order, hidden sale controls, named customer, direct order navigation');page.close()
    page=browser.new_page();page.goto(base+'/fixture-sale-fr');page.locator('[data-product="1"]').click();page.locator('#df-paid').fill('100000');assert '15' in page.locator('.df-balance').last.inner_text();page.locator('[data-act="submit"]').click();page.wait_for_function('window.calls.length===1');assert page.evaluate('window.calls[0].payment.amount')=='100000.00';print('PASS cashier cash tender displayed and submitted (mock API)');page.close()
    page=browser.new_page(viewport={'width':390,'height':844});page.goto(base+'/sticky');page.evaluate('window.scrollTo(0,600)');page.wait_for_function('window.scrollY>500');assert abs(page.locator('.gs-sticky').bounding_box()['y'])<2;print('PASS sticky header at 390px (CSS fixture)');browser.close()
server.shutdown()
