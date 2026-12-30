"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const src=fs.readFileSync(path.join(__dirname,"..","cloud.js"),"utf8");
const html=fs.readFileSync(path.join(__dirname,"..","index.html"),"utf8");
const ui=fs.readFileSync(path.join(__dirname,"..","visual-hubs.js"),"utf8");
function section(source,start,end){
 const first=source.indexOf(start),last=source.indexOf(end,first);
 assert.ok(first>=0&&last>first,"Missing "+start);
 return source.slice(first,last);
}
const importCode=[
 section(src,"function cloudEntryAlreadyApplied(","async function cloudResizePantryPhoto("),
 section(src,"async function cloudPullLifeEntries(","\ndocument.addEventListener(\"visibilitychange\""),
 section(html,"const CONFIRMED_WORK_OFF_DATES=","function mealForDate("),
 section(ui,"function scheduleClock(","function openScheduleOverviewItem(")
].join("\n");
const sampleDate="2026-10-19";

function harness({failFetch=false,failSave=false,existing=false,rows,workShifts=[],appliedIds=[]}={}){
 const original={
  settings:{appliedCloudEntryIds:existing?["item-1"]:[...appliedIds]},
  waterLogs:existing?[{id:"log-old",cloudEntryId:"item-1",oz:26,date:"2026-11-15"}]:[],
  tasks:[],pets:[],workShifts,deliveries:[]
 };
 const locals=new Map(),incoming=rows||[{id:"item-1",category:"water",source:"chatgpt",local_date:"2026-11-15",payload:{oz:26}}];
 let persisted=null,pushCalls=0,renders=0,saveCalls=0,sequence=0;
 const ctx={
  state:original,cloudEntryPullBusy:false,cloudError:"",cloudClient:{
   from:()=>({
     select(){return this},eq(){return this},order(){return this},
     async range(){if(failFetch)throw new Error("Temporary network error");return {data:incoming,error:null}}
   })
  },
  cloudUser:()=>({id:"test-owner"}),
  uid:()=>String(++sequence),
  ymd:()=> "2026-10-20",
  workWeekdays:()=>[2,3,4,5,6],
  workEndConfirmed:shift=>!!shift.end,
  dedupeEventList:events=>events,
  itineraryCustomBlocks:()=>[],
  hmMinutes:time=>time?Number(time.slice(0,2))*60+Number(time.slice(3)):null,
  dbSet:async(_key,value)=>{saveCalls++;if(failSave)throw new Error("Device storage full");persisted=value},
  cloudSchedulePush:()=>{pushCalls++},
  render:()=>{renders++},structuredClone,
  cloudMetaKey:key=>"test:"+key,
  localStorage:{setItem:(key,value)=>locals.set(key,value),getItem:key=>locals.get(key)},
  alert:()=>{},console,Date
 };
 vm.runInNewContext(importCode,ctx,{filename:"cloud-life-import"});
 return {ctx,original,locals,read:()=>ctx.cloudPullLifeEntries(),persisted:()=>persisted,saveCalls:()=>saveCalls,pushCalls:()=>pushCalls,renders:()=>renders};
}
test("a successful chat import persists an entire batch and a real imported count",async()=>{
 const h=harness();
 assert.equal(await h.read(),1);
 assert.notEqual(h.ctx.state,h.original);
 assert.equal(h.persisted(),h.ctx.state);
 assert.equal(h.ctx.state.waterLogs[0].oz,26);
 assert.equal(h.ctx.state.settings.appliedCloudEntryIds[0],"item-1");
 assert.equal(h.locals.get("test:lastLifePullCount"),"1");
 assert.equal(h.pushCalls(),1);
});
test("a failed device save reverts imported changes and does not fake sync",async()=>{
 const h=harness({failSave:true});
 assert.equal(await h.read(),0);
 assert.equal(h.ctx.state,h.original);
 assert.equal(h.original.waterLogs.length,0);
 assert.equal(h.original.settings.appliedCloudEntryIds.length,0);
 assert.equal(h.locals.has("test:lastLifePull"),false);
 assert.equal(h.pushCalls(),0);
 assert.match(h.ctx.cloudError,/Device storage full/);
});
test("a failed remote read doesn't write a partially imported batch",async()=>{
 const h=harness({failFetch:true});
 assert.equal(await h.read(),0);
 assert.equal(h.ctx.state,h.original);
 assert.equal(h.saveCalls(),0);
});
test("already imported entries are not duplicated",async()=>{
 const h=harness({existing:true});
 assert.equal(await h.read(),0);
 assert.equal(h.ctx.state,h.original);
 assert.equal(h.ctx.state.waterLogs.length,1);
 assert.equal(h.saveCalls(),0);
 assert.equal(h.locals.get("test:lastLifePullCount"),"0");
});

test("package imports use the carrier's estimate and leave unknown arrivals blank",async()=>{
 const carrierNotice={id:"carrier",external_id:"parcel-1",category:"delivery_update",local_date:sampleDate,
  payload:{sender:"Carrier",status:"in_transit",estimatedDeliveryDate:"2026-10-22"}};
 const shippingNotice={id:"ship-email",category:"delivery_update",local_date:sampleDate,
  payload:{sender:"Store",status:"shipped",shipDate:sampleDate}};
 const statusUpdate={id:"update",external_id:"parcel-1",category:"delivery_update",local_date:"2026-10-20",
  payload:{status:"out_for_delivery"}};
 const h=harness({rows:[carrierNotice,shippingNotice,statusUpdate]});
 assert.equal(await h.read(),3);
 assert.equal(h.ctx.state.deliveries.length,2);
 const [tracked,unknown]=h.ctx.state.deliveries;
 assert.equal(tracked.expectedDate,"2026-10-22");
 assert.equal(tracked.status,"out_for_delivery");
 assert.equal(unknown.expectedDate,"");
});

test("notices without a package ID do not overwrite earlier parcels",async()=>{
 const category="delivery_update";
 const h=harness({rows:[
  {id:"first",category,local_date:sampleDate,payload:{sender:"Store A",expectedDate:"2026-10-22"}},
  {id:"second",category,local_date:sampleDate,payload:{sender:"Store B",date:"2026-10-23"}}
 ]});
 assert.equal(await h.read(),2);
 assert.deepEqual(Array.from(h.ctx.state.deliveries,p=>[p.sender,p.expectedDate]),[
  ["Store A","2026-10-22"],["Store B","2026-10-23"]
 ]);
});

function shiftEntry(id,payload){
 return {id,category:"work_shift",local_date:sampleDate,source:"chatgpt",payload};
}
const preload=shiftEntry("preload",{
 job:"Preload",scheduled:"04:15",start:"04:12",end:"",status:"completed-needs-end",source:"Shift report",notes:"Clock-out unknown"
});
const route=shiftEntry("route",{
 job:"SSD delivery",start:"09:15",end:"13:15",deliveryHours:4,odometerStart:42000,odometerEnd:42035,
 source:"Supervisor text",notes:"Delivery route",rate:23,status:"completed"
});
function legacyShift(overrides={}){
 return {
  id:"legacy",date:sampleDate,cloudEntryId:route.id,scheduled:preload.payload.scheduled,start:route.payload.start,end:route.payload.end,
  rate:route.payload.rate,source:route.payload.source,notes:route.payload.notes,status:"completed",...overrides
 };
}

test("preload punches and SSD reports stay separate in either arrival order",async()=>{
 for(const rows of [[preload,route],[route,preload]]){
  const h=harness({rows});
  assert.equal(await h.read(),2);
  assert.equal(h.ctx.state.workShifts.length,1);
  const shift=h.ctx.state.workShifts[0];
  assert.equal(shift.start,"04:12");
  assert.equal(shift.end,"");
  assert.equal(shift.deliveryStart,"09:15");
  assert.equal(shift.deliveryEnd,"13:15");
  assert.equal(shift.ssdMiles,35);
  assert.equal(shift.ssdHours,undefined);
  assert.equal(shift.cloudEntryId,preload.id);
  assert.equal(shift.ssdRouteCloudEntryId,route.id);
  assert.equal(await h.read(),0);
 }
});

test("an SSD-only day survives schedule cleanup and shows a route without a preload shift",async()=>{
 const h=harness({rows:[route]});
 assert.equal(await h.read(),1);
 assert.equal(h.ctx.state.workShifts.length,1);
 assert.equal(h.ctx.state.workShifts[0].start,undefined);
 const entries=h.ctx.scheduleOverviewItems(sampleDate);
 assert.deepEqual(Array.from(entries,row=>row.type),["route"]);
 assert.equal(entries[0].start,"09:15");
});

test("a posted schedule cannot replace a reported punch or create one",async()=>{
 const planned=shiftEntry("planned",{job:"Preload",scheduled:"04:25",start:"04:25",status:"scheduled",source:"Posted schedule"});
 const h=harness({rows:[preload,planned]});
 assert.equal(await h.read(),2);
 const shift=h.ctx.state.workShifts[0];
 assert.equal(shift.scheduled,"04:25");
 assert.equal(shift.start,"04:12");
 assert.equal(shift.source,"Shift report");
 const scheduleOnly=harness({rows:[planned,route]});
 assert.equal(await scheduleOnly.read(),2);
 assert.equal(scheduleOnly.ctx.state.workShifts[0].start,undefined);
 assert.equal(scheduleOnly.ctx.state.workShifts[0].scheduled,"04:25");
});

test("an already imported SSD shift can be repaired from its exact original records",async()=>{
 const h=harness({rows:[preload,route],workShifts:[legacyShift()],appliedIds:[preload.id,route.id]});
 assert.equal(await h.read(),0);
 assert.equal(h.saveCalls(),1);
 const [shift]=h.persisted().workShifts;
 assert.equal(shift.start,"04:12");
 assert.equal(shift.end,"");
 assert.equal(shift.notes,preload.payload.notes);
 assert.equal(shift.deliveryStart,"09:15");
 assert.equal(shift.deliveryEnd,"13:15");
 assert.equal(shift.rate,undefined);
 assert.equal(await h.read(),0);
 assert.equal(h.saveCalls(),1);
});

test("legacy repair skips edited or timecard-verified shifts and rolls back on a failed save",async()=>{
 for(const workShift of [legacyShift({start:"04:01"}),legacyShift({timecardVerified:true})]){
  const h=harness({rows:[preload,route],workShifts:[workShift],appliedIds:[preload.id,route.id]});
  assert.equal(await h.read(),0);
  assert.equal(h.saveCalls(),0);
  assert.equal(h.ctx.state.workShifts[0],workShift);
 }
 const h=harness({rows:[preload,route],workShifts:[legacyShift()],appliedIds:[preload.id,route.id],failSave:true});
 assert.equal(await h.read(),0);
 assert.equal(h.saveCalls(),1);
 assert.equal(h.ctx.state,h.original);
 assert.equal(h.original.workShifts[0].start,"09:15");
 assert.equal(h.pushCalls(),0);
});
