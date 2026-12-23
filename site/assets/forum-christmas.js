'use strict';
/* Seasonal forum skin. Palette, ribbon and snowfall adapted from /xmas.html. */
(function(){
 function isChristmas(ts){const d=new Date(ts+8*3600000);return d.getUTCMonth()===11&&(d.getUTCDate()>=23&&d.getUTCDate()<=25)}
 if(typeof module!=='undefined'&&module.exports)module.exports={isChristmas};
 if(typeof document==='undefined')return;
 const preview=new URLSearchParams(location.search).get('christmas')==='preview';
 let active=false,frame=0,canvas,ctx,flakes=[],last=0;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 function resize(){if(!canvas)return;canvas.width=innerWidth;canvas.height=innerHeight;flakes=Array.from({length:innerWidth<640?28:72},()=>({x:Math.random()*innerWidth,y:Math.random()*innerHeight,r:Math.random()*2.6+1,v:Math.random()*1.1+.4,d:Math.random()*6.283,rotation:Math.random()*6.283}));}
 function draw(t=0){frame=0;if(!active||document.hidden)return;const dt=Math.min(2,(t-last)/16.67||1);last=t;ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle='rgba(255,255,255,.88)';for(const f of flakes){if(!motion.matches){f.y+=f.v*dt;f.d+=.01*dt;f.x+=(Math.sin(f.d)*1.1+Math.sin(t/5500)*.65)*dt;f.rotation+=.008*dt;if(f.y>canvas.height+4){f.y=-4;f.x=Math.random()*canvas.width}if(f.x< -4)f.x=canvas.width+4;else if(f.x>canvas.width+4)f.x=-4}ctx.save();ctx.translate(f.x,f.y);ctx.rotate(f.rotation);if(f.r>2.4){ctx.strokeStyle='rgba(255,255,255,.82)';ctx.lineWidth=.8;ctx.beginPath();for(let arm=0;arm<6;arm++){const a=arm*Math.PI/3;ctx.moveTo(0,0);ctx.lineTo(Math.cos(a)*f.r*1.5,Math.sin(a)*f.r*1.5)}ctx.stroke()}else{ctx.beginPath();ctx.arc(0,0,f.r,0,6.283);ctx.fill()}ctx.restore()}if(!motion.matches)frame=requestAnimationFrame(draw)}
 function decorate(){if(!active)return;
 const header=document.querySelector('.site-header');if(header&&!document.querySelector('.ff-christmas-banner')){const banner=document.createElement('section');banner.className='ff-christmas-banner';banner.setAttribute('aria-label','圣诞节快乐');banner.innerHTML='<div class="ff-christmas-tree" aria-hidden="true"><i></i><b>★</b><span></span></div><div><small>CHRISTMAS AT FANTA FORUM</small><strong>今夜，愿所有敲门声都带着祝福。</strong><a href="/xmas.html">圣诞快乐 · 写一张圣诞贺卡 →</a></div><div class="ff-christmas-gifts" aria-hidden="true"><i><b></b></i><i><b></b></i></div>';header.after(banner)}
 const brand=document.querySelector('.site-header .brand');if(brand&&!brand.querySelector('.ff-christmas-hat')){const hat=document.createElement('span');hat.className='ff-christmas-hat';hat.setAttribute('aria-hidden','true');brand.append(hat)}

 }
 const observer=new MutationObserver(()=>{decorate();if(document.querySelector('.ff-christmas-banner')&&document.querySelector('.ff-christmas-hat'))observer.disconnect()});
 function start(){if(active)return;active=true;document.body.classList.add('forum-christmas');
 if(!document.getElementById('forum-christmas-style')){const link=document.createElement('link');link.id='forum-christmas-style';link.rel='stylesheet';link.href='/assets/forum-christmas.css?v=1';document.head.append(link)}
 canvas=document.createElement('canvas');canvas.id='forum-christmas-snow';canvas.setAttribute('aria-hidden','true');document.body.append(canvas);ctx=canvas.getContext('2d');
 decorate();observer.observe(document.body,{childList:true,subtree:true});
 resize();draw();}
 function stop(){if(!active)return;active=false;observer.disconnect();cancelAnimationFrame(frame);document.body.classList.remove('forum-christmas');document.querySelectorAll('#forum-christmas-snow,.ff-christmas-banner,.ff-christmas-hat').forEach(e=>e.remove());canvas=null;flakes=[];}
 function update(){if(preview||isChristmas(Date.now()))start();else stop()}
 addEventListener('resize',()=>{resize();if(active&&!frame)draw()});document.addEventListener('visibilitychange',()=>{cancelAnimationFrame(frame);frame=0;last=0;update();if(active&&!document.hidden)draw()});motion.addEventListener('change',()=>{cancelAnimationFrame(frame);frame=0;if(active)draw()});
 update();setInterval(update,30000);
})();
