import test from "node:test";
import assert from "node:assert/strict";
import {publicShopUrl,posterSvg,posterPage} from "../server/services/shop-poster.ts";

test("only a configured shop domain produces a printable public poster",()=>{
  for(const address of [undefined,"garbage","http://localhost:5020","https://localhost","https://127.0.0.1","https://192.168.1.3","https://user:secret@store.example","http://store.example"]){
    assert.equal(publicShopUrl(address),null);
  }
  assert.equal(publicShopUrl("https://shop.example/pos?test=1"),"https://shop.example/shop");
  const preview=posterPage(posterSvg(null),false,"A4");
  assert.match(preview,/Preview only/);
  assert.doesNotMatch(preview,/window.print|localhost/);
  const url=publicShopUrl("https://shop.example");
  const poster=posterPage(posterSvg(url),true,"A3");
  assert.match(poster,/Scannez pour commander plus vite/);
  assert.match(poster,/Scan to order faster/);
  assert.match(poster,/data:image\/png;base64,/);
  assert.match(poster,/shop.example\/shop/);
  assert.match(poster,/size:A3 portrait/);
});
