import test from "node:test";
import assert from "node:assert/strict";
import {attachmentPayload} from "../client/src/lib/share-attachment.ts";
import {sendWhatsAppReceipt} from "../server/services/whatsapp.ts";

test("receipt sharing never drops the file when a device rejects captions",()=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const device={share:async()=>{},canShare:()=>true};
  Object.defineProperty(globalThis,"navigator",{value:device,configurable:true});
  try{
    const ticket=new File(["ticket"],"order.png",{type:"image/png"});
    assert.deepEqual(attachmentPayload(ticket,"Order","Items"),{files:[ticket],title:"Order",text:"Items"});
    device.canShare=({text,files})=>!text&&files?.length===1;
    assert.deepEqual(attachmentPayload(ticket,"Order","Items"),{files:[ticket]});
    device.canShare=()=>false;
    assert.equal(attachmentPayload(ticket,"Order","Items"),null);
    device.canShare=()=>{throw Error("Unavailable")};
    assert.equal(attachmentPayload(ticket,"Order","Items"),null);
  }finally{
    if(saved)Object.defineProperty(globalThis,"navigator",saved);
    else delete globalThis.navigator;
  }
});

test("WhatsApp media upload and sends are file-based for both formats, with no live requests",async()=>{
  const originalFetch=globalThis.fetch;
  const keys=["WHATSAPP_PHONE_NUMBER_ID","WHATSAPP_ACCESS_TOKEN"];
  const previous=keys.map(key=>process.env[key]);
  try{
    process.env.WHATSAPP_PHONE_NUMBER_ID="test";
    process.env.WHATSAPP_ACCESS_TOKEN="fake";
    for(const mediaType of ["image","pdf"]){
      const calls=[];
      const content=Buffer.from("receipt bytes");
      globalThis.fetch=async(url,init)=>{
        calls.push(String(url).split("/").pop());
        if(calls.length===1){
          const file=init.body.get("file");
          assert.equal(file.type,mediaType==="image"?"image/png":"application/pdf");
          assert.deepEqual(Buffer.from(await file.arrayBuffer()),content);
          return Response.json({id:"fixture"});
        }
        const body=JSON.parse(init.body);
        assert.equal(body.type,mediaType==="image"?"image":"document");
        assert.equal(body[body.type].id,"fixture");
        assert.equal(body[body.type].caption,"Order #7");
        assert.equal(body.to,"221775550000");
        return Response.json({messages:[{id:"msg"}]});
      };
      await sendWhatsAppReceipt({to:"+221775550000",invoiceNumber:"INV-7",mediaType,fileBuffer:content,message:"Order #7"});
      assert.deepEqual(calls,["media","messages"]);
    }
  }finally{
    globalThis.fetch=originalFetch;
    keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i]});
  }
});
