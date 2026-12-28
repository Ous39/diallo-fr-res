// Date-only business periods use inclusive calendar days, without browser timezone shifts.
export function calendarDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function previousRange(from: string, to: string) {
  const first = calendarDate(from), last = calendarDate(to);
  if (!first || !last || first > last) return null;
  const end = first.getTime() - 86_400_000;
  return {
    from: new Date(end - (last.getTime() - first.getTime())).toISOString().slice(0, 10),
    to: new Date(end).toISOString().slice(0, 10),
  };
}

export function inPeriod(value: string | Date, from?: string, to?: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return false;
  const day = date.toISOString().slice(0, 10);
  return (!from || day >= from) && (!to || day <= to);
}

export function cashAmount(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(text) ? Number(text) : null;
}

export function cashDifference(actual: number, expected: number) {
  return (Math.round(actual * 100) - Math.round(expected * 100)) / 100;
}

// Current statuses give a cumulative funnel, not a history of status changes.
export function orderFunnel(pending: number, confirmed: number, processing: number, completed: number) {
  const accepted = confirmed + processing + completed;
  const started = processing + completed;
  const rate = (n: number, d: number) => d ? n * 100 / d : 0;
  return {
    pendingToConfirmed: rate(accepted, pending + accepted),
    confirmedToProcessing: rate(started, accepted),
    processingToDelivered: rate(completed, started),
  };
}

type SettlementCash = {
  cashPaymentsReceived:number; cashExpenses:number; supplierCashPayments:number;
  expectedCash:number; totalNonCashCollections:number;
};
type Submission = Partial<Record<keyof SettlementCash, string|number>> & {paymentBreakdownJson?:string|null};

// Recheck components too. A cash sale and an offsetting expense can leave
// expected cash unchanged even though the submitted statement is now stale.
export function settlementMatches(record:Submission, current:{cashAccountability:SettlementCash;paymentBreakdown:Record<string,number>}) {
  const equal=(a:unknown,b:number)=> (typeof a==="number"||typeof a==="string") &&
    /^-?\d+(?:\.\d{1,2})?$/.test(String(a)) && Number(a)===b;
  const fields=(["cashPaymentsReceived","cashExpenses","supplierCashPayments","expectedCash","totalNonCashCollections"] as const);
  if(!fields.every(key=>equal(record[key],current.cashAccountability[key])))return false;
  if(record.paymentBreakdownJson!=null){
    try{
      const breakdown=JSON.parse(record.paymentBreakdownJson);
      if (!breakdown || typeof breakdown!=="object" || Array.isArray(breakdown))return false;
      const methods=new Set([...Object.keys(breakdown),...Object.keys(current.paymentBreakdown)]);
      for(const method of methods){
        if(!equal(breakdown[method]??0,current.paymentBreakdown[method]??0))return false;
      }
    }catch{return false;}
  }
  return true;
}
