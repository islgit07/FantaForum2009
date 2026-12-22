const assert=require('node:assert/strict');
const install=require('../server-petri');
const owner={id:'owner',nickname:'田地主人',status:'approved'};
const visitors=Array.from({length:6},(_,i)=>({id:'visitor'+i,nickname:'访客'+i,status:'approved',following:['owner']}));
const DB={users:[owner,...visitors]},routes=[];let time=1000000,saved;
const beforeNow=Date.now,beforeRandom=Math.random;Date.now=()=>time;Math.random=()=>.8;
install({enabledSeedIds:['eye','paper','mouth','tv','hand','door'],DB,save:async()=>{saved=JSON.parse(JSON.stringify(DB))},route:(method,re,fn)=>routes.push({method,re,fn}),sessionUser:req=>req.user,httpError:(code,message)=>Object.assign(Error(message),{code}),sendJSON:(res,code,data)=>res.data=data,readJSON:async req=>req.body,userGrowth:()=>({lv:2,score:30})});
async function call(method,path,user,body){const route=routes.find(r=>r.method===method&&r.re.test(path));assert.ok(route,path);const res={};await route.fn({user,body},res,path.match(route.re));return res.data}
(async()=>{
 await assert.rejects(()=>call('GET','/api/petri/farm/owner',visitors[0]),{code:404});assert.equal(DB.petri,undefined);
 await call('GET','/api/petri',owner);
 await assert.rejects(()=>call('GET','/api/petri/farm/owner'),{code:401});
 await assert.rejects(()=>call('GET','/api/petri/farm/owner',{...visitors[0],following:[]}),{code:403});
 await assert.rejects(()=>call('GET','/api/petri/farm/owner',owner),{code:400});
 await call('POST','/api/petri/buy',owner,{seed:'eye',quantity:1});let farm=await call('POST','/api/petri/plant',owner,{plot:0,seed:'eye'});const cropId=farm.plots[0].cropId;assert.ok(cropId);
 const v=visitors[0];let view=await call('GET','/api/petri/farm/owner',v);assert.equal(view.visiting,true);assert.equal(view.viewerId,v.id);assert.equal(view.user.id,owner.id);assert.equal(view.spores,90);assert.equal(view.plots[0].stealStatus,'growing');assert.ok(!('stolenBy' in view.plots[0]));assert.ok(!view.log.some(e=>e.text.includes('种下')));
 await assert.rejects(()=>call('POST','/api/petri/farm/owner/steal',v,{plot:0,cropId}),{code:409});time+=26000;
 const results=await Promise.allSettled([call('POST','/api/petri/farm/owner/steal',v,{plot:0,cropId}),call('POST','/api/petri/farm/owner/steal',v,{plot:0,cropId})]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(DB.petri[v.id].spores,90);assert.equal(DB.petri[v.id].harvests,0);assert.deepEqual(DB.petri[v.id].collection,{});
 for(const visitor of visitors.slice(1,5))await call('POST','/api/petri/farm/owner/steal',visitor,{plot:0,cropId});
 await assert.rejects(()=>call('POST','/api/petri/farm/owner/steal',visitors[5],{plot:0,cropId}),{code:409});assert.equal(DB.petri.owner.plots[0].stolenTotal,5);assert.equal(saved.petri.owner.plots[0].stolenBy.length,5);
 view=await call('GET','/api/petri/farm/owner',v);assert.equal(view.plots[0].stealStatus,'taken');
 farm=await call('POST','/api/petri/harvest',owner,{plot:0});assert.equal(farm.spores,82);assert.equal(farm.warehouse[0].quantity,13);assert.equal(farm.harvests,1);assert.equal(farm.collection.eye.mutation,1);farm=await call('POST','/api/petri/sell-all',owner,{});assert.equal(farm.spores,95);
 await call('POST','/api/petri/buy',owner,{seed:'eye',quantity:1});farm=await call('POST','/api/petri/plant',owner,{plot:0,seed:'eye'});const nextCropId=farm.plots[0].cropId;assert.notEqual(nextCropId,cropId);
 await assert.rejects(()=>call('POST','/api/petri/farm/owner/steal',v,{plot:0,cropId}),{code:409});
 time+=26000;view=await call('POST','/api/petri/farm/owner/steal',v,{plot:0,cropId:nextCropId});assert.equal(view.stealResult.amount,1);assert.equal(view.plots[0].stealStatus,'taken');

 await call('POST','/api/petri/buy',owner,{seed:'paper',quantity:1});await call('POST','/api/petri/buy',owner,{seed:'eye',quantity:1});await call('POST','/api/petri/plant',owner,{plot:1,seed:'paper'});await call('POST','/api/petri/plant',owner,{plot:2,seed:'eye'});let plant1=DB.petri.owner.plots[1],plant2=DB.petri.owner.plots[2],beforeWater=plant1.readyAt;
 await assert.rejects(()=>call('POST','/api/petri/farm/owner/water',v,{plot:1,cropId:'stale'}),{code:409});
 view=await call('POST','/api/petri/farm/owner/water',v,{plot:1,cropId:plant1.cropId});assert.equal(view.plots[1].watered,true);assert.equal(plant1.readyAt,beforeWater-11250);
 await assert.rejects(()=>call('POST','/api/petri/farm/owner/water',v,{plot:1,cropId:plant1.cropId}),{code:409});
 time+=46000;await assert.rejects(()=>call('POST','/api/petri/farm/owner/water',v,{plot:2,cropId:plant2.cropId}),{code:409});
 const targets=[{plot:0,cropId:nextCropId},{plot:1,cropId:plant1.cropId},{plot:2,cropId:plant2.cropId},{plot:2,cropId:plant2.cropId}];const beforeBulk=DB.petri[v.id].spores;
 view=await call('POST','/api/petri/farm/owner/steal-all',v,{plots:targets});assert.equal(view.stealResult.count,2);assert.equal(view.stealResult.amount,4);assert.equal(DB.petri[v.id].spores,beforeBulk);assert.equal(view.warehouse.reduce((n,x)=>n+x.quantity,0),6);assert.equal(plant1.stolenTotal,3);assert.equal(plant2.stolenTotal,1);
 await assert.rejects(()=>call('POST','/api/petri/farm/owner/steal-all',v,{plots:targets}),{code:409});await assert.rejects(()=>call('POST','/api/petri/farm/owner/steal-all',v,{plots:[{plot:1,cropId:plant1.cropId},{plot:100,cropId:'bad'}]}),{code:400});
 owner.banned=true;await assert.rejects(()=>call('GET','/api/petri/farm/owner',v),{code:404});owner.banned=false;v.following=[];await assert.rejects(()=>call('POST','/api/petri/farm/owner/steal',v,{plot:0,cropId:nextCropId}),{code:403});
 console.log('PASS friend watering, duplicate watering rejection, bulk steal deduplication and replay protection, friend-only visits, no auto-created friend farms, private state filtering, maturity, replay and concurrent duplicate rejection, owner 70% protection, owner harvest accounting, new-crop IDs, unfollow/banned access, persistence');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Date.now=beforeNow;Math.random=beforeRandom});
