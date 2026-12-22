const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),install=require('../server-petri');
const a={id:'a',nickname:'甲',status:'approved'},b={id:'b',nickname:'乙',status:'approved'},DB={users:[a,b],threads:[],posts:[],messages:[]},routes=[];let saved;
const source=fs.readFileSync(require.resolve('../server.js'),'utf8');const growth=vm.runInNewContext(source.slice(source.indexOf('const XP_SUM_LV1_9'),source.indexOf('function allUserLevels()'))+';userGrowth',{DB,Date,Number,Math});
install({DB,userGrowth:growth,save:async()=>{saved=JSON.parse(JSON.stringify(DB))},route:(method,re,fn)=>routes.push({method,re,fn}),sessionUser:r=>r.user,httpError:(code,message)=>Object.assign(Error(message),{code}),readJSON:async r=>r.body,sendJSON:(r,code,data)=>r.data=data});
async function call(url,user,body={},method='POST'){const r=routes.find(r=>r.method===method&&r.re.test(url)),res={};await r.fn({user,body},res,url.match(r.re));return res.data}
(async()=>{
 for(const u of [a,b]){await call('/api/petri',u,{},'GET');DB.petri[u.id].warehouse={'corn-mutation':{seed:'corn',mutation:true,quantity:200}};}
 assert.equal(growth(a).score,0);
 for(const quantity of [1,9,22,168])await call('/api/petri/sell',a,{itemId:'corn-mutation',quantity,forumXp:99999});
 const all=await call('/api/petri/sell-all',b);assert.equal(all.sale.forumXp,20);assert.equal(growth(a).score,20);assert.equal(growth(a).lv,2);assert.equal(growth(b).score,20);assert.equal(saved.petri.a.forumXp,20);
 await assert.rejects(()=>call('/api/petri/sell-all',a));assert.equal(growth(a).score,20);
 DB.petri.a.warehouse={'corn-mutation':{seed:'corn',mutation:true,quantity:19}};
 const results=await Promise.allSettled([call('/api/petri/sell-all',a),call('/api/petri/sell-all',a)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(growth(a).score,21);assert.equal(DB.petri.a.saleXpRemainder,9);
 DB.petri.a.spores=2000;await assert.rejects(()=>call('/api/petri/cultivate',a,{plot:4,expectedCost:12}),{code:409});assert.equal(DB.petri.a.land[4],0);assert.equal(DB.petri.a.spores,2000);
 const upgraded=await call('/api/petri/cultivate',a,{plot:4,expectedCost:600});assert.equal(upgraded.spores,1400);assert.equal(upgraded.land[4],1);
 console.log('PASS forum level integration, fractional XP carry, split/bulk equality, invalid and concurrent replay protection, persistence, quoted cultivation cost validation');
})().catch(e=>{console.error(e);process.exitCode=1});
