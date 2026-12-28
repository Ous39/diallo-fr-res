import {useLayoutEffect, useRef} from "react";

// Preserve search focus when a filter resets the page. On manual pagination
// bring the first result above the fold without moving the sticky toolbar.
export function useResultsStart(page:number, size:number, filterKey=""){
  const container=useRef<HTMLDivElement>(null);
  const previous=useRef({page,size});
  useLayoutEffect(()=>{
    const last=previous.current;
    previous.current={page,size};
    const node=container.current;
    if(!node)return;
    if(node.classList.contains("module-records")){
      node.scrollTop=0;
      node.scrollLeft=0;
      return;
    }
    if(last.page===page && last.size===size)return;
    node.querySelectorAll<HTMLElement>(".record-table").forEach(table=>{table.scrollTop=0;});
    if(document.activeElement?.matches("input,textarea,[contenteditable=true]"))return;
    const bar=document.querySelector(".workspace-bar");
    const offset=Math.max(0,bar?.getBoundingClientRect().bottom??0);
    const top=node.getBoundingClientRect().top;
    if(top<offset||top>=window.innerHeight){
      node.scrollIntoView({block:"start",behavior:"instant"});
      node.querySelector<HTMLElement>(".tx-body,article button:not(:disabled)")?.focus({preventScroll:true});
    }
  },[page,size,filterKey]);
  return container;
}
