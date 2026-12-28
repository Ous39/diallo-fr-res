// Read-only smoke test. Does not authenticate, modify records, or touch production.
const base = new URL(process.argv[2] || 'http://127.0.0.1:5020');
if (!['127.0.0.1','localhost','[::1]'].includes(base.hostname)) throw Error('Use a local test installation only');
let failures = 0;
async function verify(path, check) {
  try {
    const r = await fetch(new URL(path,base), {redirect:'manual',signal:AbortSignal.timeout(10000)});
    const body = await r.text();
    if (!check(r,body)) throw Error(`Unexpected HTTP ${r.status} / response`);
    console.log('PASS',path);
  } catch (e) { failures++; console.error('FAIL',path,e.message); }
}
await verify('/healthz',(r,b)=>r.ok&&JSON.parse(b).release==='1.0.0-rc.15');
await verify('/readyz',(r,b)=>r.ok&&JSON.parse(b).status==='ready'&&r.headers.get('cache-control')==='no-store');
await verify('/',(r,b)=>r.ok&&b.includes('<html')&&r.headers.get('permissions-policy')?.includes('camera=(self)'));
for(const path of ['/api/products','/api/orders','/api/sales','/api/payments','/api/transaction-windows','/api/settlements/advanced']) await verify(path,r=>r.status===401||r.status===403);
await verify('/api/guest/config',(r,b)=>r.ok&&typeof JSON.parse(b).ordersEnabled==='boolean');
await verify('/api/guest/catalog',(r,b)=>r.ok&&Array.isArray(JSON.parse(b))&&JSON.parse(b).every(p=>!['costPrice','wholesalePrice','stock','supplierId'].some(k=>k in p)));
if(failures)process.exitCode=1;
