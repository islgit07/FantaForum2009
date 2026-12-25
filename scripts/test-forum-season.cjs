const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('site/assets/forum.js','utf8');let time=Date.parse('2026-12-22T16:00:00Z');
class TestDate extends Date{static now(){return time}}
const document={cookie:''},context={Date:TestDate,document,location:{hostname:'127.0.0.1',search:''},URLSearchParams};
assert.ok(!/christmas/i.test(source),'forum.js must not contain holiday skin code');
vm.createContext(context);vm.runInContext(source.slice(source.indexOf('  function eeSeenCookie()'),source.indexOf('  function eeModal(')),context);
assert.equal(context.eeAlreadySeen(),false);context.eeMarkSeen();assert.ok(document.cookie.startsWith('ff_confirm_egg_2026-12-23=1;'));assert.equal(context.eeAlreadySeen(),true);
time=Date.parse('2026-12-23T16:00:00Z');assert.equal(context.eeAlreadySeen(),false);context.eeMarkSeen();assert.equal(context.eeAlreadySeen(),true);
time=Date.parse('2026-12-25T16:00:00Z');assert.equal(context.eeAlreadySeen(),false);
console.log('PASS once per Beijing day, midnight rollover, no holiday variant');
// Exercise both stages without waiting for the production idle timer.
const seen=[];
context.eeModal=html=>{const buttons={};const modal={html,remove(){},querySelector(id){return buttons[id]||(buttons[id]={})}};seen.push(modal);return modal};
context.api=()=>Promise.resolve({});context.notifyAchievement=()=>{};
vm.runInContext('let eeDone=false;'+source.slice(source.indexOf('  function eeFire()'),source.indexOf('  function eeReset()')),context);
time=Date.parse('2026-12-24T02:00:00Z');document.cookie='';context.eeFire();assert.match(seen[0].html,/请勿确认/);assert.doesNotMatch(seen[0].html,/圣诞/);seen[0].querySelector('#ee-confirm').onclick();assert.match(seen[1].html,/你在盯着我看吗/);assert.match(seen[1].html,/id="ee-yes">是</);context.eeFire();assert.equal(seen.length,2);
console.log('PASS easter egg stages, option labels and duplicate suppression');
