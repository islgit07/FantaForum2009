 'use strict';
module.exports=function({DB,save,route,sessionUser,httpError,sendJSON,readJSON,userGrowth=()=>null,isNoProfileUser=()=>false,enabledSeedIds=['sunflower','potato','corn','sugarcane']}){
const {randomUUID}=require('node:crypto');
const ROWS=5,COLS=3,PLOT_COUNT=ROWS*COLS;
const landCosts=[12,40,90],landNames=['草地','黄土','红土','黑土'];
const cropTypes=[
{id:'sunflower',name:'向日葵',mutationName:'眼睛向日葵',type:'花卉',art:'plants-v1',cost:8,reward:18,seconds:60,unlock:0,color:'#e8bd43',note:'成熟时可能长出一只眼睛。它似乎一直在注视你。'},
{id:'potato',name:'土豆',mutationName:'土豆人',type:'根茎',art:'plants-v1',cost:14,reward:31,seconds:90,unlock:0,color:'#cda559',note:'有些土豆成熟后，会自己从土里站起来。'},
{id:'corn',name:'玉米',mutationName:'玉米肠',type:'谷物',art:'plants-v1',cost:20,reward:44,seconds:120,unlock:0,color:'#e9c65d',note:'成熟时有概率变成玉米肠。外皮里包着什么？'},
{id:'sugarcane',name:'甘蔗',mutationName:'纸人',type:'茎秆',art:'plants-v1',cost:28,reward:62,seconds:150,unlock:0,color:'#8fbc6b',note:'成熟时可能长成一个纸人。不要回应它的招手。'},
{id:'eye',name:'窥视芽',type:'眼球植物',cost:8,reward:18,seconds:25,unlock:0,color:'#a3d86d',note:'它不是在朝向光源。它在看你。'},
{id:'paper',name:'纸人萝卜',type:'纸偶根茎',cost:14,reward:31,seconds:45,unlock:0,color:'#e7d6ad',note:'拔出来的时候，请确认影子也一起离开了土壤。'},
{id:'mouth',name:'低语蘑菇',type:'声音菌类',cost:20,reward:44,seconds:65,unlock:0,color:'#d396b1',note:'它会复述你昨天没说出口的话。'},
{id:'tv',name:'雪花果',type:'信号果实',cost:28,reward:62,seconds:90,unlock:3,color:'#8ecacb',note:'午夜过后，每一颗都在播放同一间空屋。'},
{id:'hand',name:'招手莲',type:'拟人水生物',cost:36,reward:80,seconds:120,unlock:8,color:'#bca2d6',note:'不要向它挥手。它会把那当成邀请。'},
{id:'door',name:'门后树',type:'空间木本',cost:50,reward:115,seconds:160,unlock:16,color:'#e4b277',note:'树干里只有一扇门。门后有整座森林。'}];
// Retired types remain readable only for plants already present in saved farms.
const seeds=cropTypes.filter(seed=>enabledSeedIds.includes(seed.id));
function user(req){const u=sessionUser(req);if(!u)throw httpError(401,'请先登录论坛账号，再进入你的怪谈农场。');if(u.status!=='approved'||u.banned)throw httpError(403,'账号暂时无法使用农场。');return u}
function get(u){
if(!DB.petri||typeof DB.petri!=='object')DB.petri={};
if(!Object.hasOwn(DB.petri,u.id))DB.petri[u.id]={spores:90,harvests:0,plots:Array(PLOT_COUNT).fill(null),land:Array.from({length:PLOT_COUNT},(_,i)=>i<4?1:0),collection:{},log:[{time:Date.now(),text:'领取了90枚孢子和4块已开垦的黄土，其余草地可以继续开垦。'}]};
const p=DB.petri[u.id];
// Preserve crops from the previous 35-plot layout. Overflow waits for a vacant plot.
if(p.plots.length>PLOT_COUNT)p.reservePlots=[...(p.reservePlots||[]),...p.plots.splice(PLOT_COUNT).filter(Boolean)];
while(p.plots.length<PLOT_COUNT)p.plots.push(null);
if(!Array.isArray(p.land))p.land=Array(PLOT_COUNT).fill(1);
p.land=Array.from({length:PLOT_COUNT},(_,i)=>Number.isInteger(p.land[i])?Math.max(0,Math.min(3,p.land[i])):0);
for(let i=0;i<4;i++)p.land[i]=Math.max(1,p.land[i]);
for(let i=0;i<PLOT_COUNT;i++){
 if(!p.plots[i]&&p.reservePlots?.length)p.plots[i]=p.reservePlots.shift();
 if(p.plots[i]){if(!p.plots[i].cropId)p.plots[i].cropId=randomUUID();if(p.land[i]===0)p.land[i]=1;}
}
p.inventory=Object.fromEntries(cropTypes.map(seed=>[seed.id,Math.min(999,Math.max(0,Math.floor(Number(p.inventory?.[seed.id])||0)))]).filter(([,quantity])=>quantity>0));
p.hazards=Array.from({length:PLOT_COUNT},(_,i)=>({bug:!!p.hazards?.[i]?.bug,weed:!!p.hazards?.[i]?.weed}));
nature(p);
return p;
}
function hazardCount(p){return p.hazards.reduce((n,h)=>n+Number(h.bug)+Number(h.weed),0)}
function nature(p){
 const schedule=()=>Date.now()+(10+Math.random()*8)*60000;
 if(!Number.isFinite(p.nextNatureAt)){p.nextNatureAt=schedule();return}
 if(Date.now()<p.nextNatureAt)return;
 // One attempt per 10–18 minutes; never backfill missed offline intervals.
 p.nextNatureAt=schedule();
 if(hazardCount(p)>=2||Math.random()>=.5)return;
 const free=p.land.flatMap((tier,i)=>tier>0&&!p.hazards[i].bug&&!p.hazards[i].weed?[i]:[]);
 if(!free.length)return;const at=free[Math.floor(Math.random()*free.length)],kind=Math.random()<.5?'bug':'weed';p.hazards[at][kind]=true;
 log(p,(at+1)+'号土地'+(kind==='bug'?'自然出现了一只虫子。':'自然长出了一丛杂草。'));
}
function changeHazard(p,at,action,actor){
 if(p.land[at]===0)throw httpError(403,'未开垦的草地不能放置或清理虫草。');
 const kind=action.endsWith('bug')?'bug':'weed',placing=action.startsWith('place-'),name=kind==='bug'?'虫子':'杂草';
 if(placing){if(p.hazards[at][kind])throw httpError(409,'这块土地已经有'+name+'了。');if(hazardCount(p)>=4)throw httpError(409,'这片农场的虫草已经够多了，先清理一些吧。');p.hazards[at][kind]=true}
 else{if(!p.hazards[at][kind])throw httpError(409,'这块土地没有需要清理的'+name+'。');p.hazards[at][kind]=false}
 log(p,actor+'在'+(at+1)+'号土地'+(placing?'放下了':'清理了')+name+'。');return(placing?'放下了':'清理了')+name+'。';
}
function nextExpansion(p){return p.land.findIndex(tier=>tier===0)}
function state(u,p){return{viewerId:u.id,visiting:false,user:{id:u.id,nickname:u.nickname,avatar:u.avatar||null,level:userGrowth(u)},spores:p.spores,harvests:p.harvests,plots:p.plots,inventory:p.inventory,hazards:p.hazards,land:p.land,landCosts,nextExpansion:nextExpansion(p),reserveCount:p.reservePlots?.length||0,collection:p.collection,log:p.log,seeds,cropTypes:cropTypes.filter(type=>p.plots.some(plant=>plant?.seed===type.id)),now:Date.now()}}
function log(p,text){p.log.unshift({time:Date.now(),text});p.log=p.log.slice(0,20)}
function collect(p,at){const plant=p.plots[at],seed=cropTypes.find(s=>s.id===plant.seed);const amount=seed.reward*(plant.mutation?2:1)-(plant.stolenTotal||0);p.spores+=amount;p.harvests++;const previous=p.collection[seed.id]||{normal:0,mutation:0};previous[plant.mutation?'mutation':'normal']++;p.collection[seed.id]=previous;p.plots[at]=null;log(p,'收获了'+(plant.mutation?(seed.mutationName||'异变·'+seed.name):seed.name)+'，获得'+amount+'枚孢子。')}
function plot(body){if(!Number.isInteger(body.plot)||body.plot<0||body.plot>=PLOT_COUNT)throw httpError(400,'请选择一块有效的培养土。');return body.plot}
function friend(me,id){if(id===me.id)throw httpError(400,'这是你自己的农场。');if(!(me.following||[]).includes(id))throw httpError(403,'只能访问你在论坛关注的人的农场。');const target=(DB.users||[]).find(u=>u.id===id&&u.status==='approved'&&!u.banned&&!isNoProfileUser(u));if(!target)throw httpError(404,'这个农场暂时无法访问。');if(!DB.petri?.[id])throw httpError(404,'对方还没有开通农场。');return target}
function stealStatus(plant,visitorId){if(!plant)return 'empty';if((plant.stolenBy||[]).includes(visitorId))return 'taken';const seed=cropTypes.find(s=>s.id===plant.seed),base=seed.reward*(plant.mutation?2:1);if((plant.stolenTotal||0)>=Math.floor(base*.3))return 'protected';return Date.now()<plant.readyAt?'growing':'ready'}
function visitState(me,owner,p){const mine=get(me);return{...state(owner,p),viewerId:me.id,visiting:true,inventory:mine.inventory,spores:mine.spores,harvests:mine.harvests,collection:mine.collection,log:mine.log,reserveCount:0,plots:p.plots.map(plant=>plant?{cropId:plant.cropId,seed:plant.seed,plantedAt:plant.plantedAt,readyAt:plant.readyAt,watered:plant.watered,mutation:plant.mutation,stealStatus:stealStatus(plant,me.id)}:null)}}
function takeCrop(p,me,owner,at){const plant=p.plots[at];const seed=cropTypes.find(s=>s.id===plant.seed),base=seed.reward*(plant.mutation?2:1),amount=Math.min(Math.max(1,Math.floor(base*.1)),Math.floor(base*.3)-(plant.stolenTotal||0)),mine=get(me);plant.stolenBy=[...(plant.stolenBy||[]),me.id];plant.stolenTotal=(plant.stolenTotal||0)+amount;mine.spores+=amount;log(mine,'在'+owner.nickname+'的农场偷到了'+seed.name+'，获得'+amount+'枚孢子。');log(p,me.nickname+'偷走了'+(at+1)+'号土地的'+amount+'枚孢子。');return{amount,seedName:seed.name}}
route('GET',/^\/api\/petri\/farm\/([a-zA-Z0-9_-]+)$/,async(req,res,m)=>{const me=user(req),owner=friend(me,m[1]),p=get(owner);const result=visitState(me,owner,p);await save();sendJSON(res,200,result)});
route('POST',/^\/api\/petri\/farm\/([a-zA-Z0-9_-]+)\/steal$/,async(req,res,m)=>{const me=user(req),body=await readJSON(req),owner=friend(me,m[1]),at=plot(body),p=get(owner),plant=p.plots[at];if(!plant||body.cropId!==plant.cropId)throw httpError(409,'这株作物已经变化了，请刷新农场。');const status=stealStatus(plant,me.id);if(status==='growing')throw httpError(409,'作物还没有成熟。');if(status==='taken')throw httpError(409,'这一株你已经偷过了。');if(status==='protected')throw httpError(409,'剩下的收成要留给主人。');const result=takeCrop(p,me,owner,at);await save();sendJSON(res,200,{...visitState(me,owner,p),stealResult:result})});
route('POST',/^\/api\/petri\/farm\/([a-zA-Z0-9_-]+)\/water$/,async(req,res,m)=>{const me=user(req),body=await readJSON(req),owner=friend(me,m[1]),p=get(owner),at=plot(body),plant=p.plots[at];if(!plant||body.cropId!==plant.cropId)throw httpError(409,'这株作物已经变化了，请刷新农场。');if(plant.watered)throw httpError(409,'这株作物已经浇过水。');if(Date.now()>=plant.readyAt)throw httpError(409,'作物已经成熟，无需浇水。');const seed=cropTypes.find(s=>s.id===plant.seed);plant.watered=true;plant.readyAt=Math.max(Date.now()+1000,plant.readyAt-seed.seconds*250);log(p,me.nickname+'为'+(at+1)+'号土地浇了水。');log(get(me),'为'+owner.nickname+'的'+(at+1)+'号土地浇了水。');await save();sendJSON(res,200,visitState(me,owner,p))});
route('POST',/^\/api\/petri\/farm\/([a-zA-Z0-9_-]+)\/steal-all$/,async(req,res,m)=>{const me=user(req),body=await readJSON(req),owner=friend(me,m[1]),p=get(owner);if(!Array.isArray(body.plots)||body.plots.length>PLOT_COUNT)throw httpError(400,'请刷新农场后再全收。');const targets=body.plots.map(item=>{const at=plot(item);if(typeof item.cropId!=='string')throw httpError(400,'作物信息无效。');return{at,cropId:item.cropId}}),seen=new Set();let amount=0,count=0;for(const {at,cropId} of targets){const plant=p.plots[at];if(seen.has(at)||!plant||plant.cropId!==cropId||stealStatus(plant,me.id)!=='ready')continue;seen.add(at);amount+=takeCrop(p,me,owner,at).amount;count++}if(!count)throw httpError(409,'目前没有可以偷取的成熟作物。');await save();sendJSON(res,200,{...visitState(me,owner,p),stealResult:{amount,count}})});
route('POST',/^\/api\/petri\/farm\/([a-zA-Z0-9_-]+)\/(place-bug|place-weed|clear-bug|clear-weed)$/,async(req,res,m)=>{const me=user(req),body=await readJSON(req),owner=friend(me,m[1]),p=get(owner),at=plot(body),message=changeHazard(p,at,m[2],me.nickname);log(get(me),'在'+owner.nickname+'的农场'+message);await save();sendJSON(res,200,{...visitState(me,owner,p),actionMessage:message})});
route('POST',/^\/api\/petri\/(clear-bug|clear-weed)$/,async(req,res,m)=>{const me=user(req),body=await readJSON(req),p=get(me),at=plot(body),message=changeHazard(p,at,m[1],me.nickname);await save();sendJSON(res,200,{...state(me,p),actionMessage:message})});
route('GET',/^\/api\/petri\/following$/,async(req,res)=>{const me=user(req),ids=new Set(me.following||[]);const following=(DB.users||[]).filter(u=>ids.has(u.id)&&u.id!==me.id&&u.status==='approved'&&!u.banned&&!isNoProfileUser(u)).map(u=>({id:u.id,nickname:u.nickname,avatar:u.avatar||null,level:userGrowth(u)?.lv||1,farmOpen:!!DB.petri?.[u.id]}));sendJSON(res,200,{following})});
route('GET',/^\/api\/petri\/catalog$/,async(req,res)=>sendJSON(res,200,{seeds,landCosts}));
route('GET',/^\/api\/petri$/,async(req,res)=>{const u=user(req),p=get(u);await save();sendJSON(res,200,state(u,p))});
route('POST',/^\/api\/petri\/buy$/,async(req,res)=>{const me=user(req),body=await readJSON(req),p=get(me),seed=seeds.find(s=>s.id===body.seed);if(!seed)throw httpError(400,'这种种子还没有上架。');if(!Number.isInteger(body.quantity)||body.quantity<1||body.quantity>99)throw httpError(400,'每次可购买1到99颗种子。');if(p.harvests<seed.unlock)throw httpError(403,'这种种子还没有解锁。');const quantity=body.quantity,cost=seed.cost*quantity;if((p.inventory[seed.id]||0)+quantity>999)throw httpError(400,'这种种子的背包数量最多为999颗。');if(p.spores<cost)throw httpError(400,'孢子不足，购买需要'+cost+'枚孢子。');p.spores-=cost;p.inventory[seed.id]=(p.inventory[seed.id]||0)+quantity;log(p,'购买了'+quantity+'颗'+seed.name+'种子，花费'+cost+'枚孢子。');await save();sendJSON(res,200,{...state(me,p),purchase:{name:seed.name,quantity,cost}})});
route('POST',/^\/api\/petri\/harvest-all$/,async(req,res)=>{const u=user(req),p=get(u),ready=p.plots.map((plant,i)=>plant&&Date.now()>=plant.readyAt?i:-1).filter(i=>i>=0);if(!ready.length)throw httpError(409,'还没有成熟的怪谈可以收获。');for(const at of ready)collect(p,at);get(u);await save();sendJSON(res,200,state(u,p))});
route('POST',/^\/api\/petri\/(plant|water|harvest|cultivate)$/,async(req,res,m)=>{const u=user(req),b=await readJSON(req),p=get(u),at=plot(b),action=m[1];
if(action==='cultivate'){const tier=p.land[at];if(tier===0&&at!==nextExpansion(p))throw httpError(403,'请先开垦带有扩建告示牌的土地。');if(tier>=3)throw httpError(409,'这块土地已经是最高级的黑土。');const cost=landCosts[tier];if(p.spores<cost)throw httpError(400,'孢子不足，'+(tier===0?'开垦':'升级')+'需要'+cost+'枚孢子。');p.spores-=cost;p.land[at]++;log(p,(tier===0?'开垦':'升级')+'了'+(at+1)+'号土地，获得'+landNames[p.land[at]]+'。')}
else if(p.land[at]===0){throw httpError(403,'这块草地尚未开垦，请先使用开垦工具。')}
else if(action==='plant'){const seed=seeds.find(s=>s.id===b.seed);if(!seed)throw httpError(400,'这种孢子还没有登记。');if(p.plots[at])throw httpError(409,'这块土里已经有东西了。');if(p.harvests<seed.unlock)throw httpError(403,'收容更多怪谈后才能解锁。');if(!(p.inventory[seed.id]>0))throw httpError(400,'背包里没有这种种子，请先到商店购买。');p.inventory[seed.id]--;if(!p.inventory[seed.id])delete p.inventory[seed.id];p.plots[at]={cropId:randomUUID(),seed:seed.id,plantedAt:Date.now(),readyAt:Date.now()+seed.seconds*1000,watered:false,mutation:Math.random()<.16};log(p,'在'+(at+1)+'号培养土种下了'+seed.name+'。')}
else{const plant=p.plots[at];if(!plant)throw httpError(400,'这块土暂时是空的。');const seed=cropTypes.find(s=>s.id===plant.seed);if(action==='water'){if(plant.watered)throw httpError(409,'这株怪谈已经浇灌过了。');if(Date.now()>=plant.readyAt)throw httpError(409,'它已经成熟，可以收容了。');plant.watered=true;plant.readyAt=Math.max(Date.now()+1000,plant.readyAt-seed.seconds*250);log(p,'为'+(at+1)+'号培养土浇灌了夜露。')}else{if(Date.now()<plant.readyAt)throw httpError(409,'怪谈还在生长，请稍等。');collect(p,at)}}
get(u);await save();sendJSON(res,200,state(u,p))});
};
