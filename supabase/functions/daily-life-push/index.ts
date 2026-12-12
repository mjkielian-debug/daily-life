import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import webpush from "npm:web-push@3.6.7";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);
const APP_ORIGIN = "https://mjkielian-debug.github.io";

const cors = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const dueTime = (value: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || "")) ? String(value) : "09:00";

function localParts(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(now);
  return Object.fromEntries(parts.filter(p => p.type !== "literal").map(p => [p.type, p.value]));
}
function equalSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function authorizedUser(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  return error ? null : data.user;
}
function dueItems(state: any,now: Date,timeZone: string,entryRows: any[]=[]){
 const p=localParts(now,timeZone),today=`${p.year}-${p.month}-${p.day}`, current=Number(p.hour)*60+Number(p.minute);
 const dateOffset=(d,n)=>{const x=new Date(d+"T12:00:00Z");x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
 const tomorrow=dateOffset(today,1), weekday=d=>new Date(d+"T12:00:00Z").getUTCDay();
 const arr=x=>Array.isArray(x)?x:[];
 const mins=x=>/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x||""))?Number(x.slice(0,2))*60+Number(x.slice(3)):null;
 const label=n=>`${String(Math.floor(n/60)).padStart(2,"0")}:${String(n%60).padStart(2,"0")}`;
 const inactive=x=>["off","cancelled","canceled","deleted","archived","skipped"].includes(String(x.status||"").toLowerCase());
 const complete=x=>x.done===true||["completed","done"].includes(String(x.status||"").toLowerCase());
 const itinerary=state?.settings?.itinerary||{}, workdays=arr(itinerary.workWeekdays);
 const rowsOn=(d,c)=>entryRows.filter(r=>r.local_date===d&&c.includes(r.category));
 const getShifts=d=>{
   const cloud=rowsOn(d,["work_shift","work_schedule_override"]).map(r=>r.payload||{});
   return cloud.length?cloud:arr(state?.workShifts).filter(s=>s.date===d);
 };
 const shiftInfo=d=>{
   const shifts=getShifts(d), preload=shifts.filter(s=>!s.job||/preload/i.test(String(s.job)));
   const active=preload.filter(s=>!inactive(s));
   const actual=active.map(s=>mins(s.start)).filter(x=>x!==null);
   const planned=active.map(s=>mins(s.scheduled)).filter(x=>x!==null);
   const start=actual.length?Math.min(...actual):planned.length?Math.min(...planned):null;
   const explicitOff=start===null&&preload.some(s=>inactive(s));
   const expected=start!==null||(!explicitOff&&workdays.includes(weekday(d)));
   const allActive=shifts.filter(s=>!inactive(s));
   const end=allActive.length&&allActive.every(s=>complete(s)&&mins(s.end??s.deliveryEnd)!==null)?Math.max(...allActive.map(s=>mins(s.end??s.deliveryEnd))):null;
   // A completed preload alone is not a verified end of a seasonal delivery day.
   const seasonal=arr(state?.employmentProfiles).some(e=>e.ssd?.offStreetSeasonStart<=d&&d<=e.ssd?.offStreetSeasonEnd);
   const finalEnd=seasonal&&!allActive.some(s=>/ssd|delivery/i.test(String(s.job||"")))?null:end;
   return {start,expected,explicitOff,end:finalEnd};
 };
 const work=shiftInfo(today),next=shiftInfo(tomorrow);
 const lead=Number(itinerary.workMorningRoutine?.leadMinutes||itinerary.morningLeadMinutes||60);
 const offWake=mins(itinerary.wakeByWeekday?.[weekday(today)])??mins(itinerary.nonWorkDayStart)??480;
 const wake=work.start!==null?Math.max(0,work.start-lead):!work.expected?offWake:null;
 const commute=Number(itinerary.workMorningRoutine?.commuteMinutes||15);
 const leave=work.start===null?null:Math.max(0,work.start-commute);
 const override=itinerary.reminderBedtimeOverride;
 const peakBed=override?.through>=today&&override?.from<=today?mins(override.time):null;
 const nextSleep=next.start===null?null:Math.max(0,1440+next.start-lead-Math.round(Number(itinerary.sleepTargetHours||8)*60));
 const preferred=mins(itinerary.preferredBedtimeStart)??1200;
 const bedtime=Math.min(peakBed!==null&&(work.expected||next.expected)?peakBed:preferred,nextSleep??1440);
 const out=[],seen=new Set();
 const add=(key,at,title,body="",late=5,early=0)=>{
   if(at===null||!Number.isFinite(at)||at<0||at>=1440||current<at-early||current>at+late||seen.has(key))return;
   seen.add(key);out.push({key,dueDate:today,title:String(title).slice(0,120),body:String(body).slice(0,220)});
 };
 const enabledHabits=arr(state?.habits).filter(h=>h.id&&h.status==="active"&&h.reminderEnabled===true&&h.reminderStartDate<=today&&today<=(h.reminderEndDate||"9999-12-31"));
 const doneHabit=ids=>arr(state?.habitLogs).some(l=>ids.includes(l.habitId)&&l.localDate===today);
 const brushIds=["starter-habit-brush-teeth","habit-brush-teeth"],waterIds=["starter-habit-drink-water","habit-drink-water"];
 const hasBrush=enabledHabits.some(h=>brushIds.includes(h.id)),hasWater=enabledHabits.some(h=>waterIds.includes(h.id));
 if(wake!==null){
   if(work.start!==null){
     const hygiene=arr(itinerary.workMorningRoutine?.steps).find(s=>s.key==="hygiene");
     const hygieneAt=Math.max(wake,work.start+Number(hygiene?.from??-55));
     if(hasBrush&&!doneHabit(brushIds))add("habit:starter-habit-brush-teeth",hygieneAt,"Morning hygiene + hair","Brush teeth, floss, mouthwash, wash face, hair and deodorant.",5,0);
     add("routine:work-prep",Math.max(wake,work.start-25),"Breakfast + pack for UPS","Eat your prepared breakfast. Bring lunch, protein shake, water, earbuds and work things.");
     add("routine:work-leave",leave,"Leave for UPS",`Recorded start: ${label(work.start)}. Leave time includes your commute buffer.`);
   }else{
     if(hasBrush&&!doneHabit(brushIds))add("habit:starter-habit-brush-teeth",wake,"Morning hygiene","Brush teeth, wash face and get ready for the day.");
   }
   if(hasWater&&!doneHabit(waterIds)&&itinerary.hydrationRoutine?.enabled!==false){
     const hydration=itinerary.hydrationRoutine||{},first=wake+Number(hydration.firstAfterWakeMinutes||225),second=wake+Number(hydration.secondAfterWakeMinutes||465);
     const final=Math.min(mins(hydration.finalBy)??1080,bedtime-45);
     add("habit:starter-habit-drink-water",first,"Water check · Bottle 1 of 3","Take a few sips or refill when it is safe to do so.");
     if(second<final-45)add("habit:habit-drink-water",second,"Water check · Bottle 2 of 3","Check your progress toward your daily water goal.");
     if(final>first+60)add("routine:water-final",final,"Water check · Daily goal","Check what you have had today; no need to force extra water.");
   }
 }
 if(work.expected&&work.start===null){
   // No guessed wake-up alarms when the new UPS schedule has not been entered.
   add("routine:unknown-work-start",Math.min(16*60,bedtime-60),"Check your next UPS start time","No confirmed start is saved for today. Add the current schedule so morning reminders can adjust.");
 }
 if(work.expected){
   if(work.end!==null){
     const home=work.end+commute;
     if(home<bedtime-10)add("routine:after-work",home,"Home from work · meal + personal care","Heat your prepared meal; shower or freshen up, and check dishes, laundry and litter if there is time.");
   }else{
     add("routine:after-work",Math.min(15*60+45,bedtime-40),"After-work check-in","If home, have your meal, freshen up and check essential chores. If working, do these after your shift.");
   }
 }
 if(itinerary.nightRoutine?.enabled!==false){
   add("routine:wind-down",Math.max(0,bedtime-30),"Wind down + evening teeth","If you are home, brush teeth, prepare clothes and lunch, set your alarm and get ready for bed.");
 }
 // Explicitly enabled independent habits and task alerts retain their chosen times.
 for(const h of enabledHabits){
   if([...brushIds,...waterIds].includes(h.id)||doneHabit([h.id]))continue;
   add(`habit:${h.id}`,mins(h.reminderTime),`Habit: ${h.name||"Practice"}`,h.minimum||h.cue||"Due today.");
 }
 for(const r of arr(state?.petCareRoutines)){
   if(r.active===false||r.notify!==true||!r.id||r.nextDate!==today)continue;
   add(`pet-care:${r.id}`,mins(r.notifyTime)??540,r.title||"Pet care reminder",r.notes||"Due today.",60);
 }
 const merge=(base,cloud)=>{
   const map=new Map();
   const key=x=>x.cloudEntryId||x.id||`${x.date}|${x.title}|${x.startTime||""}`;
   for(const x of base)map.set(key(x),x);
   for(const r of cloud){const x={...r.payload,cloudEntryId:r.id,date:r.payload?.date||r.local_date};map.set(key(x),x);}
   return [...map.values()];
 };
 const tasks=merge(arr(state?.tasks).filter(x=>x.date===today),rowsOn(today,["task","archived_task"]));
 for(const t of tasks){
   if(t.notificationsEnabled!==true||complete(t)||inactive(t))continue;
   add(`task:${t.id||t.cloudEntryId}`,mins(t.notifyTime)??540,t.title||"Task reminder",t.notes||"Due today.",30);
 }
 const events=merge(arr(state?.events).filter(x=>x.date===today),rowsOn(today,["event","school_event"]));
 const eventSeen=new Set();
 for(const e of events){
   if(inactive(e)||complete(e))continue;
   const title=String(e.title||""),type=String(e.type||"").toLowerCase(),at=mins(e.startTime),end=mins(e.endTime);
   if(!title)continue;
   const dedup=`${title.toLowerCase().trim()}|${e.startTime||""}`;
   if(eventSeen.has(dedup))continue;eventSeen.add(dedup);
   const key=`event:${e.id||e.cloudEntryId||dedup}`;
   if(type==="meal"){
     // Workday meals are handled by prep/home alerts instead of stale clock times.
     if(work.expected)continue;
     if(at!==null&&at>=offWake&&at<bedtime)add(key,at,title,"Meal reminder from your saved plan.");
     continue;
   }
   if(type==="fitness"){
     // No mandatory workout during a long workday or at the old 3 AM time.
     if(work.expected)continue;
     if(wake!==null)add(key,Math.max(wake+60,at??0),title,"Optional movement when you have energy.");
     continue;
   }
   if(at!==null){add(key,at,title,[e.location,e.child].filter(Boolean).join(" · ")||"Scheduled event.",5,10);continue;}
   if(type==="birthday")add(key,Math.min(Math.max(offWake,540),bedtime-60),title,"Birthday today.");
   if(type==="chore"&&!work.expected)add(key,Math.max(offWake+60,600),title,"Household routine for today.");
 }
 // Recurring routines are read from settings rather than the stale generated plan.
 const school=itinerary.schoolReminderCalendar;
 const isSchoolDay=school?.from<=today&&today<=school?.through&&
   !arr(school.noSchool).some(r=>r.from<=today&&today<=r.through)&&
   !events.some(e=>!inactive(e)&&/^(no school|schools? not in session|school closed)/i.test(String(e.title||"")));
 const pickup=itinerary.schoolPickupRoutine;
 if(isSchoolDay&&pickup?.enabled===true&&arr(pickup.weekdays).includes(weekday(today))){
   add("routine:school-pickup",mins(pickup.leaveHome),"School pickup · 2:52 PM",
     work.expected&&(work.end===null||work.end>=(mins(pickup.leaveHome)??880))?
       "If still working, confirm your backup has pickup covered. Otherwise leave for school.":"Leave for school at your saved pickup departure time.",5,0);
 }
 const transport=itinerary.schoolMorningTransport;
 if(isSchoolDay&&!work.expected&&transport?.enabled===true&&arr(transport.weekdays).includes(weekday(today))){
   add("routine:school-morning",Math.max(0,(mins(transport.youngerBus)??435)-60),
     "School morning · kids ready for bus","Get the kids ready for the bus and Leo's school departure.");
 }
 const dailyReset=work.expected?(work.end!==null?work.end+commute+45:null):Math.max(offWake+120,600);
 if(dailyReset!==null&&dailyReset<bedtime-30){
   add("routine:household-reset",dailyReset,"Quick household reset",
     "Check dishes, laundry and the litter boxes. Keep it short; protect your rest.");
 }
 for(const r of arr(state?.settings?.recurringTasks)){
   if(r.recurrence!=="monthly"||Number(today.slice(8,10))!==Number(r.dayOfMonth))continue;
   if(!/flea/i.test(String(r.title||"")))continue;
   const at=work.expected?Math.min(15*60+45,bedtime-40):Math.max(offWake+60,540);
   add("routine:monthly-flea-check",at,"Cats · monthly flea-treatment check","Check the last treatment and product dosing interval before applying anything.");
 }
 if(weekday(today)===0&&!work.expected){
   add("routine:sunday-litter",Math.max(offWake+60,540),"Sunday litter reset","Empty the robot and scoop the regular boxes.");
 }
 // Only explicit, still-current Day Flow tasks not already delivered as live events.
 // Avoid generated gap chores, guessed work estimates and cached personal routines.
 for(const item of arr(state?.dailyLifeNotificationSchedule)){
   if(item.date!==today||item.kind!=="task"||!String(item.id||"").startsWith("task:"))continue;
   const task=tasks.find(t=>item.id===`task:${t.id}`||item.id===`task:${t.cloudEntryId}`);
   if(!task||complete(task)||inactive(task)||task.notificationsEnabled===true||work.expected)continue;
   const at=mins(item.start);if(at!==null&&at>=offWake&&at<bedtime)add(`flow:${item.id}`,at,item.title,"Scheduled in Day Flow.");
 }
 return out;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");
    if (action === "subscribe" || action === "unsubscribe") {
      const user = await authorizedUser(req);
      if (!user) return json({ error: "Sign in to Daily Life first." }, 401);
      const endpoint = String(body?.subscription?.endpoint || body?.endpoint || "");
      if (!endpoint.startsWith("https://")) return json({ error: "Invalid push endpoint." }, 400);
      if (action === "unsubscribe") {
        const { error } = await supabase.from("daily_life_push_subscriptions")
          .delete().eq("owner_user_id", user.id).eq("endpoint", endpoint);
        if (error) throw error;
        return json({ ok: true });
      }
      const subscription = body.subscription;
      if (!subscription?.keys?.p256dh || !subscription?.keys?.auth) return json({ error: "Incomplete push subscription." }, 400);
      const { error } = await supabase.from("daily_life_push_subscriptions").upsert({
        owner_user_id: user.id, endpoint, subscription, updated_at: new Date().toISOString()
      }, { onConflict: "owner_user_id,endpoint" });
      if (error) throw error;
      return json({ ok: true });
    }

    const { data: config, error: configError } = await supabase.from("daily_life_push_config")
      .select("vapid_public_key,vapid_private_key,cron_secret").eq("id", true).maybeSingle();
    if (configError || !config) throw configError || new Error("Push configuration is missing.");
    if (!equalSecret(String(req.headers.get("x-cron-secret") || ""), String(config.cron_secret || ""))) {
      return json({ error: "Unauthorized." }, 401);
    }

    webpush.setVapidDetails(APP_ORIGIN, config.vapid_public_key, config.vapid_private_key);
    const now = new Date();
    const [{ data: snapshots, error: snapshotError }, { data: profiles, error: profileError }, { data: subscriptions, error: subsError }] = await Promise.all([
      supabase.from("app_snapshots").select("owner_user_id,state"),
      supabase.from("profiles").select("user_id,timezone"),
      supabase.from("daily_life_push_subscriptions").select("owner_user_id,endpoint,subscription")
    ]);
    if (snapshotError || profileError || subsError) throw snapshotError || profileError || subsError;
    const timezoneByUser = new Map((profiles || []).map((p: any) => [p.user_id, p.timezone || "America/Chicago"]));
    const subscriptionsByUser = new Map<string, any[]>();
    for (const sub of subscriptions || []) {
      const rows = subscriptionsByUser.get(sub.owner_user_id) || [];
      rows.push(sub); subscriptionsByUser.set(sub.owner_user_id, rows);
    }
    let delivered = 0, skipped = 0, expired = 0;
    for (const snapshot of snapshots || []) {
      const userSubs = subscriptionsByUser.get(snapshot.owner_user_id) || [];
      if (!userSubs.length) continue;
      const timeZone = String(timezoneByUser.get(snapshot.owner_user_id) || "America/Chicago");
      const local = localParts(now, timeZone);
      const localDate = `${local.year}-${local.month}-${local.day}`;
      const nextDay = new Date(localDate + "T12:00:00Z");
      nextDay.setUTCDate(nextDay.getUTCDate()+1);
      const { data: entryRows, error: entryError } = await supabase.from("life_entries")
        .select("id,category,local_date,payload").eq("owner_user_id", snapshot.owner_user_id)
        .gte("local_date", localDate).lte("local_date", nextDay.toISOString().slice(0,10))
        .in("category", ["work_shift","work_schedule_override","event","school_event","task","archived_task"]);
      if (entryError) throw entryError;
      for (const reminder of dueItems(snapshot.state, now, timeZone, entryRows || [])) {
        const { data: claimed, error: claimError } = await supabase.from("daily_life_push_dispatch_log")
          .insert({ owner_user_id: snapshot.owner_user_id, reminder_key: reminder.key, due_date: reminder.dueDate })
          .select("reminder_key").maybeSingle();
        if (claimError?.code === "23505") { skipped++; continue; }
        if (claimError) throw claimError;
        if (!claimed) { skipped++; continue; }
        let sent = false;
        for (const sub of userSubs) {
          try {
            await webpush.sendNotification(sub.subscription, JSON.stringify({
              title: reminder.title, body: reminder.body, tag: `daily-life-${reminder.key}-${reminder.dueDate}`,
              url: APP_ORIGIN + "/daily-life/"
            }), { TTL: 86400 });
            sent = true; delivered++;
          } catch (e) {
            const status = Number((e as any)?.statusCode || 0);
            if (status === 404 || status === 410) {
              await supabase.from("daily_life_push_subscriptions").delete()
                .eq("owner_user_id", snapshot.owner_user_id).eq("endpoint", sub.endpoint);
              expired++;
            } else console.error("Push delivery failed", status, String(e));
          }
        }
        if (!sent) await supabase.from("daily_life_push_dispatch_log").delete()
          .eq("owner_user_id", snapshot.owner_user_id).eq("reminder_key", reminder.key).eq("due_date", reminder.dueDate);
      }
    }
    return json({ ok: true, delivered, skipped, expired });
  } catch (error) {
    console.error("daily-life-push error", error);
    return json({ error: String((error as any)?.message || error) }, 500);
  }
});
