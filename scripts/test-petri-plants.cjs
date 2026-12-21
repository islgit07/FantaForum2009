const assert=require('node:assert/strict'),install=require('../server-petri'),fs=require('fs'),path=require('path');
const user={id:'gardener',nickname:'园丁',status:'approved'},DB={users:[user]},routes=[];let time=1000000;const oldNow=Date.now,oldRandom=Math.random;Date.now=()=>time;Math.random=()=>.8;
install({DB,save:async()=>{},route:(method,re,fn)=>routes.push({method,re,fn}),sessionUser:req=>req.user,httpError:(code,message)=>Object.assign(Error(message),{code}),sendJSON:(res,code,data)=>res.data=data,readJSON:async req=>req.body});
async function call(method,url,body){const r=routes.find(r=>r.method===method&&r.re.test(url)),res={};await r.fn({user,body},res,url.match(r.re));return res.data}
(async()=>{
 const catalog=await call('GET','/api/petri/catalog'),ids=['sunflower','potato','corn','sugarcane'];assert.deepEqual(catalog.seeds.map(s=>s.id),ids);assert.deepEqual(catalog.seeds.map(s=>s.mutationName),['眼睛向日葵','土豆人','玉米肠','纸人']);assert.ok(catalog.seeds.every(s=>s.art==='plants-v1'&&s.unlock===0));
 for(const id of ids)for(const stage of ['seed','sprout','growing','mature','mutation'])assert.ok(fs.statSync(path.join(__dirname,'../site/assets/petri-plants',id+'-'+stage+'.webp')).size>100);
 await call('GET','/api/petri');await assert.rejects(()=>call('POST','/api/petri/plant',{plot:0,seed:'eye'}),{code:400});assert.equal(DB.petri.gardener.spores,90);
 for(let i=0;i<4;i++){await call('POST','/api/petri/buy',{seed:ids[i],quantity:1});const s=await call('POST','/api/petri/plant',{plot:i,seed:ids[i]});assert.equal(s.plots[i].mutation,false);assert.ok(s.cropTypes.some(t=>t.id===ids[i]));}
 time+=151000;let result=await call('POST','/api/petri/harvest-all',{});assert.equal(result.spores,175);assert.equal(result.harvests,4);assert.ok(ids.every(id=>result.collection[id].normal===1&&result.collection[id].mutation===0));
 Math.random=()=>.01;for(let i=0;i<4;i++){await call('POST','/api/petri/buy',{seed:ids[i],quantity:1});result=await call('POST','/api/petri/plant',{plot:i,seed:ids[i]});assert.equal(result.plots[i].mutation,true)}
 time+=151000;result=await call('POST','/api/petri/harvest-all',{});assert.equal(result.spores,415);assert.equal(result.harvests,8);assert.ok(ids.every(id=>result.collection[id].normal===1&&result.collection[id].mutation===1));for(const name of ['眼睛向日葵','土豆人','玉米肠','纸人'])assert.ok(result.log.some(row=>row.text.includes(name)));
 console.log('PASS four active plants, 20 stage assets, retired seeds remain disabled, pricing, maturity, normal/mutation harvest rewards, mutation names and collection records');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Date.now=oldNow;Math.random=oldRandom});
