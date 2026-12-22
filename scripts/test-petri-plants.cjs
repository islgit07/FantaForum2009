const assert=require('node:assert/strict'),install=require('../server-petri'),fs=require('fs'),path=require('path');
const user={id:'gardener',nickname:'园丁',status:'approved'},DB={users:[user]},routes=[];let time=1000000;const oldNow=Date.now,oldRandom=Math.random;Date.now=()=>time;Math.random=()=>.8;
install({DB,save:async()=>{},route:(method,re,fn)=>routes.push({method,re,fn}),sessionUser:req=>req.user,httpError:(code,message)=>Object.assign(Error(message),{code}),sendJSON:(res,code,data)=>res.data=data,readJSON:async req=>req.body});
async function call(method,url,body){const r=routes.find(r=>r.method===method&&r.re.test(url)),res={};await r.fn({user,body},res,url.match(r.re));return res.data}
(async()=>{
 const catalog=await call('GET','/api/petri/catalog');assert.deepEqual(catalog.seeds.map(s=>s.id),['corn','wolfgrass','hempgrass']);
 for(const seed of catalog.seeds)for(const stage of ['seed','sprout','growing','mature','mutation'])assert.ok(fs.statSync(path.join(__dirname,'../site/assets/petri-plants-v2',seed.id+'-'+stage+'.webp')).size>100);
 let state=await call('GET','/api/petri');assert.deepEqual(state.inventory,{});
 for(const seed of ['wolfgrass','hempgrass'])await assert.rejects(()=>call('POST','/api/petri/buy',{seed,quantity:1}),{code:403});
 await assert.rejects(()=>call('POST','/api/petri/cultivate',{plot:4}),{code:400});
 await call('POST','/api/petri/buy',{seed:'corn',quantity:4});
 for(let plot=0;plot<4;plot++)await call('POST','/api/petri/plant',{plot,seed:'corn'});
 time+=300001;state=await call('POST','/api/petri/harvest-all',{});assert.equal(state.harvests,4);assert.equal(state.warehouse[0].quantity,128);
 state=await call('POST','/api/petri/sell-all',{});assert.equal(state.spores,138);
 const farm=DB.petri.gardener;farm.spores=30000;farm.harvests=24;
 await call('POST','/api/petri/buy',{seed:'wolfgrass',quantity:1});await assert.rejects(()=>call('POST','/api/petri/buy',{seed:'hempgrass',quantity:1}),{code:403});
 state=await call('POST','/api/petri/cultivate',{plot:4});assert.equal(state.landCosts[0],1000);
 await assert.rejects(()=>call('POST','/api/petri/cultivate',{plot:6}),{code:403});
 await call('POST','/api/petri/cultivate',{plot:0});state=await call('POST','/api/petri/plant',{plot:0,seed:'wolfgrass'});assert.equal(state.plots[0].harvestAmount,132);
 await call('POST','/api/petri/cultivate',{plot:0});assert.equal(farm.plots[0].harvestAmount,132); // upgrading cannot change a planted crop's yield
 farm.harvests=80;await call('POST','/api/petri/buy',{seed:'hempgrass',quantity:1});state=await call('POST','/api/petri/plant',{plot:1,seed:'hempgrass'});assert.equal(state.plots[1].harvestAmount,300);
 time+=3600001;state=await call('POST','/api/petri/harvest-all',{});assert.equal(state.warehouse.reduce((n,x)=>n+x.quantity,0),432);
 console.log('PASS three PSD plants, all growth assets, progressive unlock enforcement, crop lifecycle, escalating expansion, expensive upgrades and snapshotted soil yield bonuses');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Date.now=oldNow;Math.random=oldRandom});
