const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('site/assets/forum.js','utf8');let time=Date.parse('2026-12-22T16:00:00Z');
class TestDate extends Date{static now(){return time}}
const document={cookie:''},context={Date:TestDate,document,location:{hostname:'127.0.0.1',search:''},URLSearchParams};
assert.ok(!/christmas/i.test(source),'forum.js must not contain holiday skin code');
vm.createContext(context);vm.runInContext(source.slice(source.indexOf('  const EE_EVERY_MS'),source.indexOf('  function eeModal(')),context);
assert.equal(context.eeAlreadySeen(),false);context.eeMarkSeen();assert.ok(document.cookie.startsWith('ff_confirm_egg_at='+time+';'),'应记下这次出现的时间');assert.equal(context.eeAlreadySeen(),true);
time+=6*24*3600000;assert.equal(context.eeAlreadySeen(),true,'第 6 天内不再出现');
time+=24*3600000;assert.equal(context.eeAlreadySeen(),false,'满 7 天后可以再出现');context.eeMarkSeen();assert.equal(context.eeAlreadySeen(),true);
document.cookie='ff_confirm_egg_2026-12-23=1; Path=/';assert.equal(context.eeAlreadySeen(),false,'旧的按天记录不再起作用');
console.log('PASS once every 7 days, old daily records ignored, no holiday variant');
// Exercise both stages without waiting for the production idle timer.
const seen=[];
context.eeModal=html=>{const buttons={};const modal={html,remove(){},querySelector(id){return buttons[id]||(buttons[id]={})}};seen.push(modal);return modal};
context.api=()=>Promise.resolve({});context.notifyAchievement=()=>{};
vm.runInContext(source.slice(source.indexOf('  function eeFire()'),source.indexOf('  function eeReset()')),context);
time=Date.parse('2026-12-24T02:00:00Z');document.cookie='';context.eeFire();assert.match(seen[0].html,/请勿确认/);assert.doesNotMatch(seen[0].html,/圣诞/);seen[0].querySelector('#ee-confirm').onclick();assert.match(seen[1].html,/你在盯着我看吗/);assert.match(seen[1].html,/id="ee-yes">是</);context.eeFire();assert.equal(seen.length,2);
console.log('PASS easter egg stages, option labels and duplicate suppression');
