/* Daily Life · universal search + always-available capture */
(function(){
  "use strict";

  let lifeSearchRegistry=new Map();

  function ltText(){
    return [...arguments].filter(Boolean).map(x=>String(x)).join(" · ");
  }
  function ltIndex(includeRecords){
    const rows=[],add=(kind,id,title,detail,search,action)=>rows.push({kind,id:String(id||""),title:String(title||""),detail:String(detail||""),search:String(search||title||"").toLowerCase(),action});

    if(typeof dailyLifeSections==="function"){
      for(const [icon,title,detail,action] of dailyLifeSections()){
        rows.push({kind:"Section",title,detail,search:ltText(title,detail).toLowerCase(),action,icon});
      }
    }
    if(!includeRecords)return rows;

    for(const shift of state.workShifts||[]){
      if(!shift.date)continue;
      if([shift.start,shift.end,shift.scheduled,shift.scheduledEnd,shift.timecardVerified].some(Boolean)){
        const detail=ltText(shift.date,shift.start,shift.end);
        add("Work",shift.date,"UPS shift",detail,ltText("preload punches timecard hours",detail),()=>openWork(shift.date));
      }
      if([shift.deliveryStart,shift.deliveryEnd,shift.ssdHours,shift.ssdMiles,shift.ssdOdometerStart,shift.ssdOdometerEnd].some(Boolean)){
        const detail=ltText(shift.date,shift.deliveryStart,shift.deliveryEnd,
          shift.ssdHours!=null?shift.ssdHours+" hr":"",
          shift.ssdMiles!=null?shift.ssdMiles+" mi":"");
        add("Work",shift.date,"SSD route",detail,ltText("UPS seasonal support driver delivery hours mileage",detail),()=>openSSDRouteQuickLog(shift.date));
      }
    }
    for(const pay of state.paychecks||[]){
      if(!pay.id)continue;
      const detail=ltText(pay.payDate,pay.periodStart,pay.periodEnd);
      add("Work",pay.id,"UPS paycheck",detail,ltText("payroll paystub Dayforce earnings statement",detail),()=>openPaycheck(pay.id));
    }
    for(const block of state.itineraryBlocks||[]){
      if(!block.id||!block.date||!block.title)continue;
      const detail=ltText(block.date,block.start,block.end);
      add("Schedule",block.id,block.title,detail,ltText("day flow time block",detail,block.notes),()=>openItineraryBlock(block.date,block.id));
    }
    for(const log of state.readingLogs||[]){
      if(!log.id)continue;
      const detail=ltText(log.reader,log.date,log.pages?log.pages+" pages":"");
      add("Reading",log.id,log.book||"Reading log",detail,ltText(detail,log.notes),()=>openReading(log.reader,log.id));
    }
    for(const item of pantryItems()){
      const name=pantryItemName(item);
      if(name)add("Pantry","",name,"On hand",ltText("food on hand",item?.location),()=>openFoodHubSection("pantry"));
    }
    for(const t of state.tasks||[])add("Task",t.id,t.title,ltText(t.child,t.date,t.category,t.done?"done":"open"),ltText(t.title,t.notes,t.child,t.category,t.date),"task");
    for(const p of state.peopleProfiles||[])add("Person",p.id,p.name,ltText(p.relationship,p.birthday),ltText(p.name,p.relationship,p.birthday,p.notes,(p.interests||[]).join(" ")),"person");
    for(const x of state.inventoryItems||[])add("Inventory",x.id,x.name,ltText(x.category,x.status,typeof inventoryLocationLabel==="function"?inventoryLocationLabel(x):""),ltText(x.name,x.category,x.status,x.notes,x.inventoryOwner,x.wardrobeOwner,typeof inventoryLocationLabel==="function"?inventoryLocationLabel(x):""),"inventory");
    for(const r of state.houseRooms||[])add("Room",r.id,r.name,ltText(r.floor,r.notes),ltText(r.name,r.floor,r.notes),"room");
    for(const b of state.bills||[])add("Bill",b.id,b.name,ltText(b.due,b.status,Number.isFinite(Number(b.amount))?money(b.amount):""),ltText(b.name,b.due,b.status,b.frequency,b.paymentSetup),"bill");
    for(const p of state.projects||[])add("Project",p.id,p.title,ltText(p.status,p.due,p.nextAction),ltText(p.title,p.notes,p.nextAction,p.status),"project");
    for(const e of state.events||[])add("Event",e.id,e.title,ltText(e.date,e.startTime?fmtClock(e.startTime):"",e.child,e.location),ltText(e.title,e.child,e.location,e.notes,e.type,e.date),"event");
    for(const m of state.meals||[])add("Meal",m.id,m.dish||"Dinner",ltText(m.date,m.method,m.status),ltText(m.dish,m.method,m.notes,m.date),"meal");
    for(const p of state.pets||[])add("Pet",p.id,p.name,ltText(p.species,p.status,p.vet),ltText(p.name,p.species,p.notes,p.personality,p.favorites,p.diet),"pet");
    for(const p of state.plants||[])add("Plant",p.id,p.name,ltText(p.type,p.status,p.location),ltText(p.name,p.type,p.location,p.notes,p.source),"plant");
    for(const a of state.schoolAssignments||[])add("School",a.id,a.title,ltText(a.child,a.course,a.due,a.status),ltText(a.title,a.child,a.course,a.status,a.notes),"school");
    for(const g of state.schoolGrades||[])add("Grade",g.id,g.course||"Grade",ltText(g.child,g.grade,g.term),ltText(g.child,g.course,g.grade,g.term,g.notes),"school");
    for(const d of state.deliveries||[])add("Delivery",d.id,d.sender||d.carrier||"Delivery",ltText(d.status,d.expectedDate,d.carrier),ltText(d.sender,d.carrier,d.status,d.notes),"delivery");
    for(const o of state.orders||[])add("Order",o.id,o.store||"Grocery order",ltText(o.status,o.orderDate,o.deliveryTime),ltText(o.store,o.status,o.notes,o.orderDate,(o.items||[]).map(i=>typeof i==="string"?i:i?.item||i?.name).join(" ")),"order");
    for(const v of state.vehicles||[])add("Vehicle",v.id,[v.year,v.make,v.model].filter(Boolean).join(" ")||"Vehicle",ltText(v.mileage?Number(v.mileage).toLocaleString()+" mi":"",v.registrationDue),ltText(v.year,v.make,v.model,v.notes,v.tireTread),"vehicle");

    return rows;
  }

  function ltOpen(row){
    closeModal();
    if(!row)return;
    if(typeof row.action==="function")return row.action();
    const id=row.id;
    if(row.action==="task"&&typeof openTask==="function")return openTask("",id);
    if(row.action==="person"){setView("family");setTimeout(()=>{if(typeof openPersonProfile==="function")openPersonProfile(id)},0);return}
    if(row.action==="inventory"&&typeof openInventoryItem==="function")return openInventoryItem(id);
    if(row.action==="room"&&typeof openInventoryRoom==="function")return openInventoryRoom(id);
    if(row.action==="bill"&&typeof openBill==="function")return openBill(id);
    if(row.action==="project"&&typeof openProject==="function")return openProject(id);
    if(row.action==="event"){
      const e=(state.events||[]).find(x=>String(x.id)===String(id));return typeof openEventDetails==="function"?openEventDetails(e?.date||ymd(),id):undefined;
    }
    if(row.action==="meal"){
      const m=(state.meals||[]).find(x=>String(x.id)===String(id));return typeof openMeal==="function"?openMeal(m?.date||ymd()):undefined;
    }
    if(row.action==="pet"){setView("pets");setTimeout(()=>{if(typeof openPetProfile==="function")openPetProfile(id)},0);return}
    if(row.action==="plant"){setView("garden");setTimeout(()=>{if(typeof openPlant==="function")openPlant(id)},0);return}
    if(row.action==="school")return row.kind==="Grade"?openSchoolGrade(id):openSchoolAssignment(id);
    if(row.action==="delivery"&&typeof openDelivery==="function")return openDelivery(id);
    if(row.action==="order"&&typeof openOrder==="function")return openOrder(id);
    if(row.action==="vehicle"){setView("log");setTimeout(()=>{if(typeof openVehicle==="function")openVehicle()},0);return}
  }

  window.lifeSearchOpenResult=function(key){
    const row=lifeSearchRegistry.get(String(key||""));ltOpen(row);
  };

  function ltIcon(kind){
    return ({Task:"✓",Person:"♡",Inventory:"▦",Room:"⌂",Bill:"$",Project:"✦",Event:"◷",Meal:"◇",Pet:"♢",Plant:"⌁",School:"✎",Grade:"A",Delivery:"□",Order:"🛍",Vehicle:"◇"})[kind]||"•";
  }

  const searchFilters={
    "All":null,
    "Sections":["Section"],
    "Work":["Work"],
    "Schedule":["Event","Schedule","Task","School","Grade"],
    "Food":["Meal","Order","Pantry"],
    "Belongings":["Inventory","Room","Vehicle"],
    "Reading":["Reading"]
  };

  function browseSections(){
    const groups=new Map();
    dailyLifeSections().forEach(([,title,,,group],index)=>{
      const name=group||"Shortcuts";
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push(`<button type="button" onclick="openDailyLifeSection(${index})"><span>${esc(title)}</span><span aria-hidden="true">›</span></button>`);
    });
    return [...groups].map(([name,buttons])=>{
      const list=`<div class="dl-browse-links">${buttons.join("")}</div>`;
      return name==="Shortcuts"?`<section class="dl-browse-shortcuts"><h3>Shortcuts</h3>${list}</section>`:
        `<details class="dl-browse-group"><summary>${esc(name)}</summary>${list}</details>`;
    }).join("");
  }

  window.lifeSearchUpdate=function(value){
    const q=String(value||"").trim().toLowerCase(),box=document.querySelector("#lifeSearchResults");
    if(!box)return;
    const words=q.split(/\s+/).filter(Boolean);
    const filter=document.querySelector("#lifeSearchFilter")?.value||"All";
    const kinds=searchFilters[filter];
    if(!q&&filter==="All"){
      lifeSearchRegistry=new Map();
      box.innerHTML=browseSections();
      return;
    }
    const indexed=ltIndex(filter!=="Sections"&&(Boolean(q)||Boolean(kinds)))
      .filter(row=>!kinds||kinds.includes(row.kind));
    const matches=indexed.map(row=>{
      const title=row.title.toLowerCase();
      const search=ltText(title,row.search,row.kind).toLowerCase();
      if(!words.every(word=>search.includes(word)))return null;
      const titleScore=title===q?100:title.startsWith(q)?60:title.includes(q)?35:0;
      const wordScore=words.filter(word=>title.includes(word)).length*16;
      return {row,score:titleScore+wordScore};
    }).filter(Boolean);
    if(q||kinds&&filter!=="Sections"){
      matches.sort((a,b)=>b.score-a.score||
        (b.row.detail.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]||"").localeCompare(a.row.detail.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]||"")||
        a.row.title.localeCompare(b.row.title));
    }
    const scored=matches.slice(0,30);

    lifeSearchRegistry=new Map();
    box.innerHTML=scored.length?scored.map((x,i)=>{
      const key="r"+i;lifeSearchRegistry.set(key,x.row);
      return '<button type="button" class="life-search-result" onclick="lifeSearchOpenResult(\''+key+'\')"><span class="life-search-icon">'+(x.row.icon||ltIcon(x.row.kind))+'</span><span><b>'+esc(x.row.title)+'</b><small>'+esc(x.row.kind+(x.row.detail?" · "+x.row.detail:""))+'</small></span><span>›</span></button>';
    }).join(""):'<div class="life-search-empty"><b>No matches</b><small>Try a shorter name or a different keyword.</small></div>';
  };

  function openSearchSheet(focusSearch){
    lifeSearchRegistry=new Map();
    const options=Object.keys(searchFilters).map(name=>`<option>${name}</option>`).join("");
    modal("Browse",`<div class="stack life-search-modal dl-browse">
      <label>Find anything<input id="lifeSearchInput" type="search" autocomplete="off" placeholder="Try a name, task or date" oninput="lifeSearchUpdate(this.value)"></label>
      <details class="dl-log-details dl-browse-filter"><summary>Search filters</summary><label>Show<select id="lifeSearchFilter" onchange="lifeSearchUpdate(document.getElementById('lifeSearchInput').value)">${options}</select></label></details>
      <div id="lifeSearchResults"></div>
    </div>`,"Close",closeModal);
    lifeSearchUpdate("");
    if(focusSearch)document.getElementById("lifeSearchInput")?.focus();
  }

  window.openLifeSearch=()=>openSearchSheet(true);
  window.openLifeBrowse=()=>openSearchSheet(false);
})();
