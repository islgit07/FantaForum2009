const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('site/assets/forum.js','utf8');let time=Date.parse('2026-12-22T16:00:00Z');
class TestDate extends Date{static now(){return time}}
const document={cookie:''},context={Date:TestDate,document,location:{hostname:'127.0.0.1',search:''},URLSearchParams};
vm.createContext(context);vm.runInContext(source.slice(source.indexOf('  function eeIsChristmas()'),source.indexOf('  function eeModal(')),context);
assert.equal(context.eeAlreadySeen(),false);assert.equal(context.eeIsChristmas(),true);context.eeMarkSeen();assert.ok(document.cookie.startsWith('ff_confirm_egg_2026-12-23=1;'));assert.equal(context.eeAlreadySeen(),true);
time=Date.parse('2026-12-23T16:00:00Z');assert.equal(context.eeAlreadySeen(),false);context.eeMarkSeen();assert.equal(context.eeAlreadySeen(),true);
time=Date.parse('2026-12-25T16:00:00Z');assert.equal(context.eeIsChristmas(),false);assert.equal(context.eeAlreadySeen(),false);
console.log('PASS once per Beijing day, midnight rollover, December 23–25 holiday greeting and normal-day restoration');
// Exercise both stages without waiting for the production idle timer.
const seen=[];
context.eeModal=html=>{const buttons={};const modal={html,remove(){},querySelector(id){return buttons[id]||(buttons[id]={})}};seen.push(modal);return modal};
context.api=()=>Promise.resolve({});context.notifyAchievement=()=>{};
vm.runInContext('let eeDone=false;'+source.slice(source.indexOf('  function eeFire()'),source.indexOf('  function eeReset()')),context);
time=Date.parse('2026-12-24T02:00:00Z');document.cookie='';context.eeFire();assert.match(seen[0].html,/圣诞快乐/);seen[0].querySelector('#ee-confirm').onclick();assert.match(seen[1].html,/也祝你圣诞快乐/);assert.match(seen[1].html,/id="ee-yes">圣诞快乐/);context.eeFire();assert.equal(seen.length,2);
console.log('PASS holiday greeting stages, festive option labels and duplicate suppression');
