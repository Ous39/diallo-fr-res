// Read-only integrity review. Aggregate counts by default. Optional invoice references never include customer data.
import 'dotenv/config';
import pg from 'pg';
if(process.env.ALLOW_READONLY_FINANCIAL_AUDIT!=='true')throw Error('Set ALLOW_READONLY_FINANCIAL_AUDIT=true after selecting the database to inspect.');
if(!process.env.DATABASE_URL||new URL(process.env.DATABASE_URL).pathname!=='/diallo_freres_db')throw Error('Select the Diallo & Frères database explicitly.');
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
const allocations = `
  select x.sold, m.moved from (
    select s.invoice_number, i.product_id, sum(i.quantity) sold from sales s
    join sale_items i on i.sale_id=s.id where s.cancelled_at is null group by s.invoice_number,i.product_id
  ) x full join (
    select reference_number, product_id, sum(quantity) moved from stock_movements
    where reference_type='sale' and movement_type='out' group by reference_number,product_id
  ) m on m.reference_number=x.invoice_number and m.product_id=x.product_id`;
const checks={
 'Invoice arithmetic mismatch':`select count(*)::int as discrepancies from sales where subtotal-coalesce(discount,0)<>total or amount_paid+balance<>total or least(subtotal,total,amount_paid,balance,coalesce(discount,0))<0`,
 'Invoice line subtotal mismatch':`select count(*)::int as discrepancies from sales s left join (select sale_id,sum(total_price) as subtotal from sale_items group by sale_id) i on i.sale_id=s.id where coalesce(i.subtotal,0)<>s.subtotal`,
 'Invoice line extension mismatch':`select count(*)::int as discrepancies from sale_items where sale_quantity<=0 or quantity<=0 or unit_price<0 or round(sale_quantity*unit_price,2)<>total_price`,
 'Invoice payment ledger mismatch':`select count(*)::int as discrepancies from sales s left join (select sale_id,sum(amount) as paid from payments group by sale_id) p on p.sale_id=s.id where coalesce(p.paid,0)<>s.amount_paid`,
 'Payment attribution mismatch':`select count(*)::int as discrepancies from payments p join sales s on s.id=p.sale_id where p.customer_id<>s.customer_id or p.shop_id is distinct from s.shop_id or p.amount<=0`,
 'Invoice payment status mismatch':`select count(*)::int as discrepancies from sales where (balance=0 and payment_status::text<>'paid') or (balance>0 and payment_status::text='paid')`,
 'Multiple orders linked to one sale':`select count(*)::int as discrepancies from (select sale_id from orders where sale_id is not null group by sale_id having count(*)>1) d`,
 'Order subtotal or missing lines':`select count(*)::int as discrepancies from orders o left join (select order_id,sum(total_price) subtotal from order_items group by order_id) i on i.order_id=o.id where o.status<>'cancelled' and i.subtotal is distinct from o.total_amount`,
 'Order line extension mismatch':`select count(*)::int as discrepancies from order_items where quantity<=0 or sale_quantity<=0 or unit_price<0 or round(sale_quantity*unit_price,2)<>total_price`,
 'Converted order customer mismatch':`select count(*)::int as discrepancies from orders o join sales s on s.id=o.sale_id where o.customer_id<>s.customer_id`,
 'Converted order missing invoice, branch or amount mismatch':`select count(*)::int as discrepancies from orders o left join sales s on s.id=o.sale_id where o.sale_id is not null and (s.id is null or o.total_amount<>s.total or o.shop_id is distinct from s.shop_id)`,
 'Inventory batch negative or excessive quantity':`select count(*)::int as discrepancies from inventory_batches where remaining_quantity<0 or quantity<0 or remaining_quantity>quantity`,
 'Inventory purchase balance mismatch':`select count(*)::int as discrepancies from inventory_batches where total_cost<>amount_paid+remaining_balance or least(total_cost,amount_paid,remaining_balance)<0`,
 'Supplier batch balance mismatch (legacy credits may explain)':`select count(*)::int as discrepancies from suppliers s left join (select supplier_id,sum(remaining_balance) as balance from inventory_batches group by supplier_id) b on b.supplier_id=s.id where s.current_balance<>coalesce(b.balance,0)`,
 'Invoices missing at least one product allocation':`select count(distinct s.id)::int as discrepancies from sales s join sale_items i on i.sale_id=s.id where s.cancelled_at is null and not exists (select 1 from stock_movements m where m.reference_type='sale' and m.movement_type='out' and m.reference_number=s.invoice_number and m.product_id=i.product_id)`,
 'Products missing a sale allocation (invoice/product pairs)':`select count(*)::int as discrepancies from (${allocations}) f where moved is null`,
 'Recorded sale allocations with wrong quantity or no matching item':`select count(*)::int as discrepancies from (${allocations}) f where moved is not null and moved is distinct from sold`,
 'Customer balances vs invoices and active debts (check opening credits)':`select count(*)::int as discrepancies from customers c left join (select customer_id,sum(balance) due from (select customer_id,balance from sales where cancelled_at is null union all select customer_id,balance from manual_debts where is_active) d group by customer_id) b on b.customer_id=c.id where coalesce(c.current_balance,0)<>coalesce(b.due,0)`,
 'Manual debt payment attribution mismatch':`select count(*)::int as discrepancies from manual_debt_payments p join manual_debts d on p.manual_debt_id=d.id where p.customer_id is distinct from d.customer_id or p.shop_id is distinct from d.shop_id or p.amount<=0`,
 'Manual debt amount or payment mismatch':`select count(*)::int as discrepancies from manual_debts d left join (select manual_debt_id,sum(amount) as paid from manual_debt_payments group by manual_debt_id) p on p.manual_debt_id=d.id where d.amount_paid+d.balance<>d.amount or coalesce(p.paid,0)<>d.amount_paid or least(d.amount,d.balance,d.amount_paid)<0`,
 'Settlement expected cash mismatch':`select count(*)::int as discrepancies from cash_settlements where expected_cash<>opening_float+cash_payments_received-cash_expenses-supplier_cash_payments`,
 'Settlement approval lock mismatch':`select count(*)::int as discrepancies from cash_settlements where status='approved' and not locked_period`,
 'Duplicate active settlements':`select count(*)::int as discrepancies from (select shop_id,user_id,period_from,period_to from cash_settlements where status in ('submitted','approved') group by shop_id,user_id,period_from,period_to having count(*)>1) d`,
 'Settlement date or handover mismatch':`select count(*)::int as discrepancies from cash_settlements where period_from>period_to or least(opening_float,actual_cash_counted,cash_handed_over)<0 or cash_handed_over>actual_cash_counted`,
 'Settlement variance mismatch':`select count(*)::int as discrepancies from cash_settlements where actual_cash_counted-expected_cash<>variance`,
};
const references = `
  select s.invoice_number,
    exists(select 1 from orders o where o.sale_id=s.id and
      (o.customer_id<>s.customer_id or o.shop_id is distinct from s.shop_id or o.total_amount<>s.total)) as conflicting_order,
    (select count(distinct i.product_id)::int from sale_items i where i.sale_id=s.id and not exists (
      select 1 from stock_movements m where m.reference_type='sale' and m.movement_type='out'
        and m.reference_number=s.invoice_number and m.product_id=i.product_id
    )) missing_product_allocations
  from sales s where s.cancelled_at is null order by s.invoice_number`;
let failed=false;
try{await client.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout = '20s'");for(const [name,query] of Object.entries(checks)){await client.query('SAVEPOINT audit_check');try{const result=await client.query(query);const count=result.rows[0].discrepancies;console.log(JSON.stringify({check:name,discrepancies:count}));if(count)failed=true;await client.query('RELEASE SAVEPOINT audit_check');}catch(e){failed=true;await client.query('ROLLBACK TO SAVEPOINT audit_check');await client.query('RELEASE SAVEPOINT audit_check');console.log(JSON.stringify({check:name,status:'not verified',code:e.code||'error'}));}}
if(process.argv.includes('--references')){
  const result=await client.query(references);
  for(const row of result.rows)if(row.conflicting_order||row.missing_product_allocations)console.log(JSON.stringify(row));
}
await client.query('ROLLBACK');console.log('Review discrepancies with the owner/accountant; no records were modified. Zero discrepancies are not a full financial audit.');}catch(e){failed=true;console.error('Audit could not run:',e.code||e.name);try{await client.query('ROLLBACK');}catch{}}finally{await client.end().catch(()=>{});}if(failed)process.exitCode=1;
