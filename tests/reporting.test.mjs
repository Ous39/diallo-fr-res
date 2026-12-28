import test from "node:test";
import assert from "node:assert/strict";
import { calendarDate, inPeriod, previousRange, cashAmount, cashDifference, orderFunnel } from "../shared/reporting.ts";
import { reportTables, settlementTables, csvTables, csvCell, htmlText } from "../server/services/report-export.ts";
import { extraFrench } from "../client/src/lib/interface-labels.ts";

test("Calendar filters use real dates and equally long inclusive comparisons", () => {
  for (const day of ["2025-02-29", "2025-04-31", "bad", "", "2026-1-3"]) assert.equal(calendarDate(day), null);
  assert.deepEqual(previousRange("2024-03-01", "2024-03-02"), { from: "2024-02-28", to: "2024-02-29" });
  assert.deepEqual(previousRange("2026-01-01", "2026-01-01"), {from: "2025-12-31", to: "2025-12-31"});
  assert.equal(previousRange("2026-01-03", "2026-01-01"), null);
  assert.ok(inPeriod("2026-01-31T23:59:59.999Z", "2026-01-01", "2026-01-31"));
  assert.ok(!inPeriod("2026-02-01", undefined, "2026-01-31"));
});

test("Cash requires an explicit valid count and variance uses minor units", () => {
  for (const amount of ["", " ", "0x20", -1, "1e5", true, null, NaN, Infinity, "0.001", "12345678901"]) assert.equal(cashAmount(amount), null);
  assert.equal(cashAmount("0"), 0);
  assert.equal(cashAmount("123.45"), 123.45);
  assert.equal(cashDifference(0.3, 0.1 + 0.2), 0);
  assert.equal(cashDifference(125, 132.5), -7.5);
});

test("Order funnel uses cumulative counts and handles empty stages", () => {
  assert.deepEqual(orderFunnel(2, 3, 1, 4), {pendingToConfirmed:80, confirmedToProcessing:62.5, processingToDelivered:80});
  assert.deepEqual(Object.values(orderFunnel(0,0,0,0)), [0,0,0]);
});

test("Nested exports retain summaries, zero amounts and products, with escaped cells", () => {
  const tables = reportTables("sales", {salesSummary:{totalRevenue:"300", totalSales:1, topProducts:[{name:'Câble "A"', quantity:0}]}}, true);
  const text = csvTables(tables, true);
  assert.match(text, /Chiffre d’affaires/);
  assert.match(text, /"300"/);
  assert.match(text, /Câble ""A""","0"/);
  assert.equal(csvCell("=1+1"), '"\'=1+1"');
  assert.equal(csvCell(-15), '"-15"');
  assert.equal(htmlText('<b>"&'), "&lt;b&gt;&quot;&amp;");
});

test("Settlement export distinguishes invoice payments from period receipts", () => {
  const summary = {sales:{total:500,collected:300,count:1,outstanding:200}, payments:{count:2,total:400},expenses:{total:110,count:2,approved:100,pending:10},netPosition:300};
  const fr = csvTables(settlementTables(summary, [], true), true);
  assert.match(fr, /Encaissements de la période","2","400.00"/);
  assert.match(fr, /Encaissements moins dépenses approuvées","","300.00"/);
  assert.match(csvTables(settlementTables(summary, [], false), false), /Receipts in period/);
});

test("Cash and report actions have readable French labels", () => {
  assert.equal(extraFrench["Expected Cash"], "Espèces attendues");
  assert.equal(extraFrench["Save Settlement"], "Enregistrer la clôture");
  assert.equal(extraFrench["Total revenue from sales"], "Chiffre d’affaires des ventes");
  assert.ok(Object.values(extraFrench).every(label => label.trim() && !label.includes("�")));
});
