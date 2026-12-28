import { preferences } from "@/lib/preferences";
import { useEffect, useState } from "react";

let context:AudioContext | undefined;
const latest = new Map<string,number>();

function unlock(){
  try {
    context ??= new AudioContext();
    if(context.state==="suspended")void context.resume().catch(()=>undefined);
  } catch { /* Sound is optional on devices without Web Audio. */ }
}

function chime(){
  if(context?.state!=="running")return;
  const ctx=context;
  for(const [delay,hz] of [[0,740],[.115,988]]){
    const oscillator=ctx.createOscillator();
    const gain=ctx.createGain();
    const start=ctx.currentTime+delay;
    oscillator.frequency.value=hz;
    gain.gain.setValueAtTime(.0001,start);
    gain.gain.exponentialRampToValueAtTime(.075,start+.012);
    gain.gain.exponentialRampToValueAtTime(.0001,start+.27);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start+.28);
  }
}

export function useNotificationSound(userId:number|undefined,notifications?: {id:number;isReadByUser:boolean}[]){
  const key="pos-alert-sound:"+userId;
  const [enabled,setEnabled]=useState(()=>preferences.getItem(key)!=="off");
  useEffect(()=>{
    if(!enabled)return;
    window.addEventListener("pointerdown",unlock);
    window.addEventListener("keydown",unlock);
    return ()=>{
      window.removeEventListener("pointerdown",unlock);
      window.removeEventListener("keydown",unlock);
    };
  },[enabled]);
  useEffect(()=>{
    if(!userId||!notifications)return;
    const scope=key+":"+(preferences.getItem("activeShopId")||"all");
    const last=latest.get(scope);
    const newest=Math.max(last??0,...notifications.map(n=>n.id));
    latest.set(scope,newest);
    if(last!==undefined && enabled && notifications.some(n=>n.id>last&&!n.isReadByUser))chime();
  },[notifications,userId,enabled,key]);
  return {enabled,toggle(){
    preferences.setItem(key,enabled?"off":"on");
    if(!enabled){unlock();chime();}
    setEnabled(!enabled);
  }};
}
