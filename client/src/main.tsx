import {createRoot} from "react-dom/client";
import {useEffect} from "react";
import "./index.css";

function Ready(){
  useEffect(()=>{window.dispatchEvent(new Event("pos-ready"));},[]);
  return null;
}
async function start(){
  const root=createRoot(document.getElementById("root")!);
  if (["/", "/shop", "/shop/"].includes(location.pathname)) {
    const {default:GuestShop}=await import("./pages/guest-shop");
    root.render(<><Ready/><GuestShop/></>);
  }else{
    await import("./lib/branch-fetch");
    const {default:App}=await import("./App");
    root.render(<><Ready/><App/></>);
  }
}
start().catch(error=>{
  console.error("Application startup failed",error);
  window.dispatchEvent(new Event("pos-start-failed"));
});
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => undefined); });
}
