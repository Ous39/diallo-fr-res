export const correctionHours = [1, 5, 10, 24, 168] as const;
export const correctionKeys = ["saleEdit","saleCancel","orderEdit","orderCancel"] as const;
export type CorrectionKey = typeof correctionKeys[number];
export type CorrectionPolicy = Record<CorrectionKey,number> & {disabled?: CorrectionKey[]};
export const defaultPolicy: CorrectionPolicy = {saleEdit:1,saleCancel:1,orderEdit:1,orderCancel:1};
export const policyKey = "transaction_windows";

export function parsePolicy(value: unknown):CorrectionPolicy | null {
  try {
    const obj=typeof value==="string" ? JSON.parse(value) : value;
    if(!obj || !correctionKeys.every(key=>correctionHours.includes(obj[key])))return null;
    if(obj.disabled!==undefined && (!Array.isArray(obj.disabled) ||
       !obj.disabled.every((key:CorrectionKey)=>correctionKeys.includes(key))))return null;
    const policy=Object.fromEntries(correctionKeys.map(key=>[key,obj[key]])) as CorrectionPolicy;
    if(obj.disabled?.length)policy.disabled=correctionKeys.filter(key=>obj.disabled.includes(key));
    return policy;
  } catch { return null; }
}
export function withinWindow(created: Date|string,hours:number,now=Date.now()) {
  const age=now-new Date(created).getTime();
  return age>=0 && age<hours*3600000;
}
