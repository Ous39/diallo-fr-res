// Private browsing and embedded previews can deny access to localStorage itself.
// Keep preferences for the current tab if persistence isn't available.
const memory=new Map<string,string>();
const blocked=new Set<string>();
export const preferences={
  getItem(key:string){
    if(!blocked.has(key)){
      try{return window.localStorage.getItem(key);}catch{blocked.add(key);}
    }
    return memory.get(key)??null;
  },
  setItem(key:string,value:string){
    memory.set(key,value);
    try{window.localStorage.setItem(key,value);blocked.delete(key);return true;}
    catch{blocked.add(key);return false;}
  },
  removeItem(key:string){
    memory.delete(key);
    try{window.localStorage.removeItem(key);blocked.delete(key);}
    catch{blocked.add(key);}
  }
};
