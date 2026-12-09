const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../life-tools.js"), "utf8");

function searchFixture() {
  const results = {};
  const filter = {value:"All"};
  const opened = [];
  const context = {
    document:{querySelector:selector=>({"#lifeSearchResults":results,"#lifeSearchFilter":filter})[selector]},
    state:{
      workShifts:[
        {date:"2026-12-07",deliveryStart:"10:30",ssdMiles:24},
        {date:"2026-12-08",start:"02:00",end:"07:00",deliveryStart:"10:30",ssdMiles:42}
      ],
      paychecks:[{id:"pay-1",payDate:"2026-12-05"}],
      itineraryBlocks:[{id:"block-1",date:"2026-12-09",title:"Music practice",notes:"Bring instrument"}],
      readingLogs:[{id:"read-1",date:"2026-12-06",reader:"Sample",book:"A long story"}],
      orders:[{id:"order-1",orderDate:"2026-12-04",store:"Walmart",items:[{name:"Oat milk"}]}]
    },
    pantryItems:()=>["Brown rice"],
    pantryItemName:item=>item,
    dailyLifeSections:()=>[["◇","Meal plan","Dinners",()=>{}]],
    closeModal(){},
    esc:String
  };
  for(const name of ["openSSDRouteQuickLog","openWork","openPaycheck","openItineraryBlock","openReading","openFoodHubSection","openOrder"]){
    context[name]=(...args)=>opened.push([name,...args]);
  }
  context.window=context;
  vm.runInNewContext(script,context);
  return {filter,opened,search(query){
    context.lifeSearchUpdate(query);
    return results.innerHTML;
  },openFirst:()=>context.lifeSearchOpenResult("r0")};
}

test("Find browses saved work newest first and opens the chosen date",()=>{
  const fixture=searchFixture();
  assert.match(fixture.search(""),/Meal plan/);
  assert.doesNotMatch(fixture.search(""),/SSD route/);
  fixture.filter.value="Work";
  assert.ok(fixture.search("").indexOf("2026-12-08")<fixture.search("").indexOf("2026-12-07"));
  assert.match(fixture.search("ssd 2026-12-07"),/24 mi/);
  fixture.openFirst();
  fixture.search("Dayforce");
  fixture.openFirst();
  assert.deepEqual(fixture.opened,[["openSSDRouteQuickLog","2026-12-07"],["openPaycheck","pay-1"]]);
});

test("Find applies filters and opens the original schedule, reading and food screens",()=>{
  const fixture=searchFixture();
  fixture.filter.value="Schedule";
  assert.match(fixture.search("bring instrument"),/Music practice/);
  fixture.openFirst();
  assert.match(fixture.search("long story"),/No matches/);
  fixture.filter.value="Reading";
  fixture.search("sample long story");
  fixture.openFirst();
  fixture.filter.value="Food";
  fixture.search("brown rice");
  fixture.openFirst();
  fixture.search("oat milk 2026-12-04");
  fixture.openFirst();
  assert.deepEqual(fixture.opened,[
    ["openItineraryBlock","2026-12-09","block-1"],
    ["openReading","Sample","read-1"],
    ["openFoodHubSection","pantry"],
    ["openOrder","order-1"]
  ]);
});
