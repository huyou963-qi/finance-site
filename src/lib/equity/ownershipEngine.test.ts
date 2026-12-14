import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateOwnershipMonitor, computeTradeAccountHoldings, disclosedAccount, rescaleSharesBetweenDates, resolveEconomicTransactions, securityKey, type OwnershipEngineInput } from "./ownershipEngine";
import { resolveDefaultOwnershipWindow } from "@/lib/researchMcp/equity";
import type { InsiderTransactionRow } from "./insiderTransactions";
import type { OwnershipReviewFact, ReviewPayload, TradingPlan } from "./ownershipTypes";
const owner={cik:"0002",name:"Jane Doe",isOfficer:true,isDirector:false,isTenPercentOwner:false,title:"CEO"};
const row:InsiderTransactionRow={id:"a",cik:"1",accession:"original",filerCik:"0002",filerName:"Jane Doe",isOfficer:true,isDirector:false,isTenPercentOwner:false,officerTitle:"CEO",transactionDate:"2026-08-01",filedAt:"2026-08-03",transactionCode:"S",acquiredDisposedCode:"D",shares:100,pricePerShare:10,sharesOwnedAfter:900,lineIndex:0,evidence:{version:2,security:"Common Stock",ownership:"D",nature:null,owners:[owner],footnotes:[],footnoteIds:[],documentType:"4",originalSubmissionDate:null,lineIndex:0,formPlan:false,plan:null,planAdoptionDate:null,derivative:false,underlyingShares:null,underlyingSecurity:null}};
function review(payload:ReviewPayload,key="test",availableAt="2026-08-03"):OwnershipReviewFact{return{id:key,key,revision:1,payload,sourceUrl:"https://www.sec.gov/test",quote:"Documented evidence for this test.",availableAt,createdAt:"2026-09-05T00:00:00Z"};}
const base:OwnershipEngineInput={rows:[row],reviews:[],holdings:[],plans:[],asOf:"2026-09-05",from:"2026-01-01",splits:[],coverage:{since:"2026-01-01",through:"2026-09-05",checkedAt:"2026-09-05",complete:true,discovered:1,parsed:1,failed:0},market:{adv20:1000,latest:"2026-09-04",issue:null}};
test("同一联合申报只产生一个经济交易，实际基金脚注优先于投资顾问",()=>{
 const joint={...row,evidence:{...row.evidence!,ownership:"I" as const,owners:[owner,{...owner,cik:"3"}],footnotes:["These securities are held directly by Alpha Fund, LP."]}};
 const r=resolveEconomicTransactions([joint],[],base.asOf,[]);assert.equal(r.length,1);assert.equal(r[0].account,"entity:alpha fund lp");assert.equal(r[0].status,"included");
 assert.equal(disclosedAccount("I",[owner],["Investment adviser to Alpha Fund and Beta Fund."]),null);
});
test("名称标点和明确DBA不产生平行持仓账户",()=>{
 assert.equal(disclosedAccount("I",[owner],["These securities are held directly by Alpha Fund LP."]),disclosedAccount("I",[owner],["These securities are held directly by Alpha Fund, LP DBA Alpha Onshore. They are not separate legal entities."]));
});
test("同值不能自动合并；已核实的不同直接账户独立计入",()=>{
 const other={...row,id:"b",accession:"other"};
 assert.ok(resolveEconomicTransactions([row,other],[],base.asOf,[]).every(r=>r.status==="pending"));
 const distinct={...other,evidence:{...row.evidence!,owners:[{...owner,cik:"3"}]}};
 assert.ok(resolveEconomicTransactions([row,distinct],[],base.asOf,[]).every(r=>r.status==="included"));
});
test("审核合并保留原始行，只计算一次",()=>{
 const r=resolveEconomicTransactions([row,{...row,id:"b",accession:"other"}],[review({kind:"transaction",lineIds:["a","b"],action:"merge",canonicalId:"a"})],base.asOf,[]);
 assert.deepEqual(r.map(t=>t.status),["included","duplicate"]);assert.equal(r[1].economicId,"a");
});
test("未来申报和未来裁定不进入历史窗口",()=>{
 const r=resolveEconomicTransactions([row,{...row,id:"future",filedAt:"2026-09-06"}],[review({kind:"transaction",lineIds:["a"],action:"exclude",canonicalId:null},"future","2026-09-06")],base.asOf,[]);
 assert.equal(r.length,1);assert.equal(r[0].status,"included");
});
test("只有明示整份重述的4/A才自动替换整份原件",()=>{
 const amended={...row,id:"b",accession:"amend",filedAt:"2026-08-05",shares:200,sharesOwnedAfter:800,evidence:{...row.evidence!,documentType:"4/A",originalSubmissionDate:"2026-08-03",remarks:"This Form 4/A amends and restates in its entirety the Form 4 filed on August 3, 2026."}};
 const r=resolveEconomicTransactions([row,amended],[],base.asOf,[]);assert.deepEqual(r.map(t=>t.status),["superseded","included"]);
 const unresolved={...amended,evidence:{...amended.evidence,remarks:"Correction"}};
 assert.ok(resolveEconomicTransactions([row,unresolved],[],base.asOf,[]).every(t=>t.status==="pending"));
});
test("部分更正通过审核仅替换所选行",()=>{
 const amended={...row,id:"b",accession:"amend",filedAt:"2026-08-05",shares:200,sharesOwnedAfter:800,evidence:{...row.evidence!,documentType:"4/A",originalSubmissionDate:"2026-08-03"}};
 const result=calculateOwnershipMonitor({...base,rows:[row,amended],reviews:[review({kind:"transaction",lineIds:["a","b"],action:"replace",canonicalId:"b"},"replace","2026-08-05")]});
 assert.equal(result.supply[0].sells90,200);
});
test("供给比例、ADV、累计出售和留存率有精确分母",()=>{
 const r=calculateOwnershipMonitor({...base,reviews:[review({kind:"float",security:"Common Stock",date:"2026-08-01",shares:10000})]});
 assert.equal(r.supply[0].supplyRatio90,0.01);assert.equal(r.accounts[0].cumulativeSoldRatio,0.1);assert.equal(r.accounts[0].retentionRatio,0.9);
 // Aug 1 is outside 30 days ending Sep 5.
 assert.equal(r.supply[0].sellingAdv30,0);
});
test("税款、赠予改变持仓但不算出售；买入使净供给可以为负",()=>{
 const tax={...row,transactionCode:"F"};const r=calculateOwnershipMonitor({...base,rows:[tax]});assert.equal(r.supply[0].sells90,0);assert.ok(Math.abs(r.accounts[0].netReductionRatio!-0.1)<1e-10);
 const buy=calculateOwnershipMonitor({...base,rows:[{...row,transactionCode:"P",acquiredDisposedCode:"A",sharesOwnedAfter:1100}]});assert.equal(buy.supply[0].netSells90,-100);
});
test("拆股统一股数基准，禁止把拆股识别为增减持",()=>{
 const split={exDate:"2026-08-15",ratio:2};
 const r=calculateOwnershipMonitor({...base,splits:[split],reviews:[review({kind:"float",security:"Common Stock",date:"2026-08-01",shares:10000})]});
 assert.equal(r.supply[0].sells90,200);assert.equal(r.supply[0].floatShares,20000);assert.equal(r.accounts[0].baseline,2000);assert.equal(r.accounts[0].retentionRatio,0.9);
});
test("缺失覆盖、过期float、未知数量不变成0比例",()=>{
 const r=calculateOwnershipMonitor({...base,coverage:null,reviews:[review({kind:"float",security:"Common Stock",date:"2025-01-01",shares:10000})]});
 assert.equal(r.supply[0].supplyRatio90,null);assert.equal(r.accounts[0].retentionRatio,null);assert.equal(r.supply[0].floatShares,null);
});
test("同日多档交易重复披露期末余额，按整组对账",()=>{
 const r=calculateOwnershipMonitor({...base,rows:[{...row,shares:40},{...row,id:"b",lineIndex:1,shares:60,pricePerShare:11}]});
 assert.equal(r.accounts[0].baseline,1000);assert.equal(r.accounts[0].retentionRatio,0.9);assert.deepEqual(r.accounts[0].issues,[]);
});
test("持仓断链暂停比例而不掩盖观测",()=>{
 const r=calculateOwnershipMonitor({...base,rows:[row,{...row,id:"b",accession:"b",transactionDate:"2026-08-05",sharesOwnedAfter:600}]});
 assert.equal(r.accounts[0].retentionRatio,null);assert.equal(r.accounts[0].current,600);assert.ok(r.accounts[0].issues.some(s=>s.includes("衔接")));
});
const plan:TradingPlan={id:"jane:2026-07-01",ownerName:"Jane Doe",ownerCik:"2",adopted:"2026-07-01",start:"2026-08-01",end:"2026-12-31",terminated:null,maxShares:300,security:"Common Stock",account:"direct:2",status:"adopted",rule10b51:true,conditions:"价格条件",sourceUrl:"https://www.sec.gov/test",filedAt:"2026-07-02",evidence:"SEC plan",verified:true};
test("计划尚未成交也显示上限，关联成交只扣一次",()=>{
 const transaction={...row,evidence:{...row.evidence!,plan:true,planAdoptionDate:"2026-07-01"}};
 const r=calculateOwnershipMonitor({...base,rows:[transaction],plans:[plan]});assert.equal(r.plans[0].linkedExecuted,100);assert.equal(r.plans[0].remainingUpperBound,200);
 const terminated=calculateOwnershipMonitor({...base,rows:[transaction],plans:[{...plan,status:"terminated",terminated:"2026-09-01"}]});assert.equal(terminated.plans[0].remainingUpperBound,0);
});
test("共享计划额度或未归属成交不产生假剩余量",()=>{
 assert.equal(calculateOwnershipMonitor({...base,plans:[{...plan,conditions:"与旧计划共享额度"}]}).plans[0].remainingUpperBound,null);
 const unknown={...row,evidence:{...row.evidence!,formPlan:true}};
 assert.equal(calculateOwnershipMonitor({...base,rows:[unknown],plans:[plan]}).plans[0].remainingUpperBound,null);
});
test("泛称配偶或未命名信托不能成为跨申报人的同一账户",()=>{
 assert.equal(disclosedAccount("I",[owner],["These shares are held directly by the reporting person's spouse."]),null);
 assert.equal(disclosedAccount("I",[owner],["These shares are held directly by a grantor retained annuity trust."]),null);
});
test("securityKey 合并同类普通股标点、面值与常见单字笔误，保留不同股份类别",()=>{
 assert.equal(securityKey("Class A Common"),"class a common stock");
 assert.equal(securityKey("Class A. Common Stock"),"class a common stock");
 assert.equal(securityKey("Class A Common Stock, $0.10 par value"),"class a common stock");
 assert.equal(securityKey("Class B Common Stock"),"class b common stock");
 assert.equal(securityKey("Common"),"common stock");
 assert.equal(securityKey("Common Stock"),"common stock");
 assert.equal(securityKey("$.05 Common Stock"),"common stock");
 assert.equal(securityKey("$.05 Common Stock Share Equivalents"),"common stock share equivalents");
 assert.equal(securityKey("Common Stock, par. value $.01 per share"),"common stock");
 assert.equal(securityKey("Common Stock (par value $0.01 per share)"),"common stock");
 assert.equal(securityKey("Common Stock'"),"common stock");
 assert.equal(securityKey("Comon Stock"),"common stock");
 assert.equal(securityKey("Common Stoc"),"common stock");
 assert.equal(securityKey("Clas A Common Stock"),"class a common stock");
 assert.equal(securityKey("Common Stock (ESPP)"),"common stock (espp)");
});
test("单申报人明确 natureOfOwnership 自动裁定且按申报人隔离，跨申报重复间接交易仍隔离待核实",()=>{
 const acc1=disclosedAccount("I",[owner],[],"By Miller Family Trust");
 const acc2=disclosedAccount("I",[{...owner,cik:"0003"}],[],"By Miller Family Trust");
 assert.equal(acc1,"indirect:2:miller family trust");
 assert.equal(acc2,"indirect:3:miller family trust");
 assert.notEqual(acc1,acc2);
 assert.equal(disclosedAccount("I",[owner],[],"See Footnote (1)"),null);
 const indirectSale={...row,evidence:{...row.evidence!,ownership:"I" as const,nature:"By Miller Family Trust"}};
 const single=resolveEconomicTransactions([indirectSale],[],base.asOf,[]);
 assert.equal(single[0].status,"included");
 // 两位申报人跨申报报同一笔间接信托交易（日期/股数/价格完全相同），仍必须标 pending 防重复计数
 const duplicateIndirect={...indirectSale,id:"b",accession:"other",filerCik:"0003",evidence:{...indirectSale.evidence,owners:[{...owner,cik:"0003"}]}};
 assert.ok(resolveEconomicTransactions([indirectSale,duplicateIndirect],[],base.asOf,[]).every(r=>r.status==="pending"));
});
test("pending90 与 complete90 仅受未裁定 P/S 交易影响，非 P/S 股权激励/赠与不拉低买卖覆盖状态",()=>{
 const pendingGift={...row,id:"g1",transactionCode:"G",acquiredDisposedCode:"D",evidence:{...row.evidence!,ownership:"I" as const,nature:"See Footnote (1)"}};
 const rGift=calculateOwnershipMonitor({...base,rows:[pendingGift]});
 assert.equal(rGift.supply[0].pending,0);
 assert.equal(rGift.supply[0].pendingNonPs90,1);
 assert.equal(rGift.supply[0].complete90,true);
 const pendingSale={...row,id:"s1",transactionCode:"S",acquiredDisposedCode:"D",evidence:{...row.evidence!,ownership:"I" as const,nature:"See Footnote (1)"}};
 const rSale=calculateOwnershipMonitor({...base,rows:[pendingSale]});
 assert.equal(rSale.supply[0].pending,1);
 assert.equal(rSale.supply[0].complete90,false);
});
test("resolveDefaultOwnershipWindow 未指定 asOf 且覆盖仅落后 ≤2 天时对齐至最新同步日",()=>{
 const freshCov={since:"2025-01-01",through:"2026-12-08",checkedAt:"2026-12-08T19:27:00Z",complete:true,discovered:1,parsed:1,failed:0};
 const def=resolveDefaultOwnershipWindow({},"2026-12-09",freshCov);
 assert.equal(def.asOf,"2026-12-08");
 assert.equal(def.from,"2026-09-10");
 // 显式传 asOf 不被改写
 const explicit=resolveDefaultOwnershipWindow({asOf:"2026-12-09"},"2026-12-09",freshCov);
 assert.equal(explicit.asOf,"2026-12-09");
 // 真正滞后 >2 天时不掩盖缺口
 const staleCov={...freshCov,through:"2026-12-01"};
 const stale=resolveDefaultOwnershipWindow({},"2026-12-09",staleCov);
 assert.equal(stale.asOf,"2026-12-09");
});
test("多申报人联合申报（如 Berkshire+Buffett 见脚注多子公司持仓）自动入账，跨申报同值仍隔离防双计",()=>{
 const brk={cik:"0001067983",name:"BERKSHIRE HATHAWAY INC",isOfficer:false,isDirector:false,isTenPercentOwner:true,title:null};
 const web={cik:"0000315090",name:"BUFFETT WARREN E",isOfficer:false,isDirector:false,isTenPercentOwner:true,title:null};
 const fn="23,719,109 of the total reported shares of Class A Common Stock are owned by subsidiaries of Berkshire Hathaway Inc.";
 assert.equal(disclosedAccount("I",[brk,web],[fn],"See footnote"),"joint:1067983+315090:footnote");
 assert.equal(disclosedAccount("I",[brk,web],[],"By Berkshire Subsidiaries"),"joint:1067983+315090:berkshire subsidiaries");
 const buy1:InsiderTransactionRow={
  ...row,id:"len1:0",accession:"len1",filerCik:brk.cik,filerName:brk.name,isOfficer:false,isTenPercentOwner:true,officerTitle:null,
  transactionCode:"P",acquiredDisposedCode:"A",shares:1000,pricePerShare:78.5,sharesOwnedAfter:21000,
  evidence:{...row.evidence!,security:"Class A Common Stock",ownership:"I",nature:"See footnote",owners:[brk,web],footnotes:[fn]},
 };
 const buy2:InsiderTransactionRow={
  ...buy1,id:"len1:1",lineIndex:1,shares:500,pricePerShare:79.0,sharesOwnedAfter:21500,
 };
 const mon=calculateOwnershipMonitor({...base,rows:[buy1,buy2]});
 assert.equal(mon.supply[0].pending,0);
 assert.equal(mon.supply[0].buys90,1500);
 assert.equal(mon.accounts[0].issues.length,0);
 assert.equal(mon.accounts[0].baseline,20000);
 assert.equal(mon.accounts[0].current,21500);
 // 若另一份独立申报报出完全相同交易（日期/股数/价格一致），仍必须全部隔离为 pending
 const sepDup:InsiderTransactionRow={
  ...buy1,id:"len2:0",accession:"len2",filerCik:web.cik,filerName:web.name,
  evidence:{...buy1.evidence!,owners:[web],nature:"By Berkshire Subsidiary"},
 };
 const dupRes=resolveEconomicTransactions([buy1,sepDup],[],base.asOf,[]);
 assert.ok(dupRes.every(r=>r.status==="pending"));
});
test("平行总股本分母独立于 floatShares、按近 365 天活跃类别判定并正确跨拆股刻度换算",()=>{
 // 旧历史 "FB" 类不污染近 365 天单一 "Class A Common Stock" 的 ADV 与总股本分母
 const oldFb:InsiderTransactionRow={
  ...row,id:"old:0",accession:"old",transactionDate:"2021-05-01",filedAt:"2021-05-03",
  evidence:{...row.evidence!,security:"FB"},
 };
 const recentClassA:InsiderTransactionRow={
  ...row,id:"new:0",accession:"new",transactionDate:"2026-08-25",filedAt:"2026-08-26",shares:200,sharesOwnedAfter:800,
  evidence:{...row.evidence!,security:"Clas A Common Stock"},
 };
 const mon=calculateOwnershipMonitor({
  ...base,
  rows:[oldFb,recentClassA],
  splits:[{exDate:"2026-09-01",ratio:2}],
  fundamentals:{sharesOutstanding:100000,date:"2026-06-30",reportedAt:"2026-07-30",anchorDate:"2026-07-30"},
 });
 const classA=mon.supply.find(s=>s.security==="class a common stock")!;
 const fb=mon.supply.find(s=>s.security==="fb")!;
 assert.equal(classA.floatShares,null);
 assert.equal(classA.supplyRatio90,null);
 // 100,000 在 2026-07-30 刻度，2026-09-01 拆 2:1 → asOf=2026-09-05 刻度为 200,000；200 股拆后为 400 股
 assert.equal(classA.sharesOutstanding,200000);
 assert.equal(classA.sharesOutstandingDate,"2026-06-30");
 assert.equal(classA.sharesOutstandingRatio90,400/200000);
 assert.equal(classA.sellingAdv30,400/1000);
 assert.equal(fb.sharesOutstanding,null);
 assert.equal(fb.sellingAdv30,null);
 // 历史 asOf 还原未来拆股刻度：anchor=2026-09-10 已含 9/1 的 2:1 拆股，回看 asOf=2026-08-15 应除以 2
 assert.equal(rescaleSharesBetweenDates(200000,"2026-09-10","2026-08-15",[{exDate:"2026-09-01",ratio:2}]),100000);
 // 过期（>210 天）财报总股本不透出
 const stale=calculateOwnershipMonitor({
  ...base,rows:[recentClassA],
  fundamentals:{sharesOutstanding:100000,date:"2025-12-31",reportedAt:"2026-01-30",anchorDate:"2026-01-30"},
 });
 assert.equal(stale.supply[0].sharesOutstanding,null);
 assert.equal(stale.supply[0].sharesOutstandingRatio90,null);
 // 多类股同期活跃 P/S 时不套用单一总股本分母
 const classB:InsiderTransactionRow={...recentClassA,id:"b:0",accession:"b",evidence:{...row.evidence!,security:"Class B Common Stock"}};
 const dual=calculateOwnershipMonitor({
  ...base,rows:[recentClassA,classB],
  fundamentals:{sharesOutstanding:100000,date:"2026-06-30",reportedAt:"2026-07-30",anchorDate:"2026-07-30"},
 });
 assert.ok(dual.supply.every(s=>s.sharesOutstanding===null&&s.sharesOutstandingRatio90===null));
});
test("computeTradeAccountHoldings 正确区分逐行余额、sharedFinal 同日分档及新开仓账户",()=>{
 const single=resolveEconomicTransactions([row],[],base.asOf,[]);
 const m1=computeTradeAccountHoldings(single);
 assert.deepEqual(m1.get("a"),{preTradeAccountShares:1000,tradePctOfAccountShares:0.1});
 // 同日同份申报两笔卖出共用期末余额 900（40 + 60 = 100 → 交易前 1000）
 const shared=resolveEconomicTransactions([{...row,shares:40,sharesOwnedAfter:900},{...row,id:"b",lineIndex:1,shares:60,pricePerShare:11,sharesOwnedAfter:900}],[],base.asOf,[]);
 const m2=computeTradeAccountHoldings(shared);
 assert.deepEqual(m2.get("a"),{preTradeAccountShares:1000,tradePctOfAccountShares:0.04});
 assert.deepEqual(m2.get("b"),{preTradeAccountShares:1000,tradePctOfAccountShares:0.06});
 // 两个独立信托新开仓买入（如 HD Brenneman 2005 Trusts：交易前 0、交易后 1442）
 const trust1:InsiderTransactionRow={...row,id:"t1",lineIndex:0,transactionCode:"P",acquiredDisposedCode:"A",shares:1442,sharesOwnedAfter:1442,evidence:{...row.evidence!,ownership:"I",nature:"By Bethany G. Brenneman 2005 Trust"}};
 const trust2:InsiderTransactionRow={...row,id:"t2",lineIndex:1,transactionCode:"P",acquiredDisposedCode:"A",shares:1442,sharesOwnedAfter:1442,evidence:{...row.evidence!,ownership:"I",nature:"By Aaron S. Brenneman 2005 Trust"}};
 const m3=computeTradeAccountHoldings(resolveEconomicTransactions([trust1,trust2],[],base.asOf,[]));
 assert.deepEqual(m3.get("t1"),{preTradeAccountShares:0,tradePctOfAccountShares:null});
 assert.deepEqual(m3.get("t2"),{preTradeAccountShares:0,tradePctOfAccountShares:null});
});
