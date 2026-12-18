(() => {
  'use strict';
  const desk = matchMedia('(min-width:960px) and (hover:hover) and (pointer:fine)');
  const mobile = matchMedia('(max-width:959px), (hover:none)');
  const game = document.querySelector('main.wrap');
  if (!game || document.getElementById('yubai')) return;
  const host = document.createElement('aside');
  host.id = 'yubai';
  host.setAttribute('aria-label','店长的小分身');
  host.hidden = true;
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `<style>
    :host {position:fixed;bottom:9vh;z-index:35;pointer-events:none;text-align:center;color:#513847;font:15px/1.6 CandyFont,'Microsoft YaHei',sans-serif;}
    :host([hidden]),[hidden]{display:none!important}
    button {position:relative;display:block;margin:auto;width:min(78%,142px);aspect-ratio:150/217;cursor:pointer;pointer-events:auto;background:none;padding:0;border:none;outline-offset:6px;border-radius:20%;user-select:none;transform-origin:50% 100%;-webkit-tap-highlight-color:transparent}
    button:before{content:'';position:absolute;bottom:-2%;left:10%;width:80%;height:9%;border-radius:50%;background:#74534625;filter:blur(2px)}
    img{position:absolute;bottom:0;left:0;display:block;width:100%;height:100%;object-fit:contain;object-position:center bottom;transform-origin:50% 100%;pointer-events:none;-webkit-user-drag:none}
    .nap img{animation:breathe 3s ease-in-out infinite}
    .nap:after{content:'Z  z  z';position:absolute;right:-5%;top:-6%;color:#526781;font:bold italic 15px Georgia;text-shadow:0 1px white;animation:float 3s ease-in-out infinite}
    button.jelly{animation:squish 500ms cubic-bezier(.22,.8,.32,1) both}
    .nap button.jelly:after{display:none}
    p{position:absolute;bottom:calc(100% + 15px);left:0;right:0;margin:0;padding:10px 12px;border:2px solid white;border-radius:18px;background:#fff9ed;box-shadow:0 3px #efc795,0 8px 18px #80452618;overflow-wrap:anywhere;text-align:left;}
    p:after{content:'';position:absolute;bottom:-8px;left:47%;width:14px;height:14px;background:#fff9ed;transform:rotate(45deg);border-right:2px solid white;border-bottom:2px solid white}
    b{display:block;color:#b83866;font-size:13px}
    @keyframes breathe{50%{transform:scale(1.015,.973)}}@keyframes float{50%{transform:translateY(-5px)}}
    @keyframes squish{0%{transform:scale(1)} 35%{transform:scale(1.05,.95)} 70%{transform:scale(.985,1.02) translateY(-3px)} 100%{transform:scale(1)}}
    @media(prefers-reduced-motion:reduce){.nap img,.nap:after{animation:none}}
    :host(.mobile){bottom:14px!important;right:10px;left:auto!important;}
    :host(.mobile) button{width:92%;}
    :host(.mobile) p{bottom:calc(100% + 10px);left:auto;right:0;min-width:158px;max-width:min(62vw,240px);font-size:12px;padding:8px 10px;}
    :host(.mobile) p:after{left:auto;right:14%;}
  </style><p hidden role="status" aria-live="polite"><b>羽白</b><span></span></p><button class="nap" type="button" title="叫醒羽白"><img draggable="false" alt="睡着的羽白"></button>`;
  document.body.append(host);
  const btn=root.querySelector('button'), img=root.querySelector('img'), bubble=root.querySelector('p'), text=root.querySelector('span');
  const sleepPic='/assets/candy/yubai1.png', awakePic='/assets/candy/yubai2.png';
  let awake=null, hiddenNaps=0;
  const wake=['嗯……刚刚不小心睡过去了。','唔……营业时间到了吗？','啊！欢迎光临！……我刚刚没有睡觉哦。','再睡五分钟……啊，是客人呀。','早上好……现在是早上吗？','……嗯？你什么时候来的？','差一点就梦到今天的营业额了……'];
  const hello='新客人呀~欢迎欢迎~想尝尝什么糖？';
  const chat=[hello,'今天的糖果也很新鲜哦~','喜欢甜的还是酸的？','随便看看吧，不买也没关系的~','要不要试试我们家的招牌猫薄荷糖？','这颗送你啦……啊，怎么拿不出去。','想吃什么就告诉我吧，虽然我可能够不到。','要打包吗？我很擅长系蝴蝶结哦。','请不要把糖纸也一起吃掉哦。'];
  const mini=['我是羽白哦，小一点的那个。','店长？我就是呀……的一部分。','工资？分身也有工资的吗？','不要告诉本体我刚刚睡着了。','退货的话请找大一点的我。','本体吃饱了，为什么我还会饿呢……','我和本体谁比较可爱？……不许犹豫。','如果我再分出一个分身，是不是就可以去睡觉了？','我这么小，管理这么大一家店，很辛苦的。'];
  const touch=['轻一点嘛。','头发要乱掉了。','那根是呆毛，不是开关。','不许拔！','……还挺舒服的。','你手上没有沾糖吧？','摸一下收费一颗糖。','……你已经欠我好多颗了。','请不要试图把店长加入消除列表。'];
  const sweets=['彩虹糖很贵的，你怎么一下子就吃掉了……','为什么糖果会爆炸？这个问题问得很好。','糖果少了一颗？……不是我吃的。','木箱里面装的是什么？我忘记了。','糖果的保质期是永远。至少本体是这么说的。'];
  const tips=['试试把四颗糖连在一起？','有时候，先消下面的糖会发生很有趣的事情哦。','那两颗特殊糖果放在一起会怎么样呢？','别看我呀，看糖果！','你负责消除，我负责吃。'];
  const odd=['刚刚站在你后面的客人呢？','糖果上面长眼睛不是很正常的事情吗？','如果有另一个我让你跟他走，不要答应。','今天的糖果里没有客人，请放心。','……刚刚那句话不是我说的。','奇怪，我明明还在睡觉呀。'];
  const stories=[['其实我有一个问题想问你。','如果本体睡着了……','我还算是在上班吗？','……','算了，我也睡吧。'],['嘘，过来一点。','我刚刚偷偷吃了一颗糖。','本体应该不会发现吧？','……','他问我为什么嘴里是草莓味的。'],['请不要一直戳我。','我好歹也是一家店的店长。','要有一点威严才行。','……','你怎么不戳了？'],['本体说我是从他身上分出来的。','所以我也是羽白。','可是……','如果他哪天把我收回去了……','他会记得你来找我玩过吗？'],['我给你留了一颗糖。','藏在一个谁都找不到的地方。','……','等一下。','我也找不到了。'],['你有没有发现一件事？','不管你怎么走，我都只能待在这里。','不过也没关系。','你偶尔会来看我的，对吧？'],['你想见本体吗？','他其实一直都在这里哦。','……','你把这个页面关掉的时候。','他就会出来了。']];
  const rapid=['嗯？','怎么啦？','有什么想要的吗？','……你是在戳我吗？','我不是按钮哦。','糖果在那边啦……','不要一直戳我的脑袋！','会变笨的……','已经变笨了……','……','我要告诉本体了。','真的要告诉本体了哦。','……本体没回我。','算了，你戳吧。','反正我也没有什么事做。'];
  const milestones={20:'你是不是有点喜欢我？',30:'原来你是来找我玩的呀。',50:'客人，你真的很闲呢。',99:'再戳一下就一百次了哦。',100:'恭喜你！获得了我的一百次原谅！',101:'……怎么还在戳！'};
  let sleeping=true,first=true,greet=false,last=0,streak=0,story=[],timer,idle,nap,result='',previous='',audio,lastChirp=0,squishTimer;
  const reduced = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
  // 独立的声音输出，保留正在播放的店铺音乐；WebAudio 不可用时退回到短音频，仍然有啵啵声。
  function boing(){
    const now=performance.now();
    // 点击是明确的主动交互：Q弹音效始终播放，不受"减少动态效果"限制。
    if(now-lastChirp<80)return;
    lastChirp=now;
    const notes=now-last<350?[1046.5,1568]:[1046.5,1318.5];
    let ctx=null;
    try{
      const Ctx=window.AudioContext||window.webkitAudioContext;
      if(Ctx){if(!audio||audio.state==='closed')audio=new Ctx();ctx=audio;if(ctx.state==='suspended')ctx.resume().catch(()=>{});}
    }catch(e){ctx=null}
    if(ctx){
      try{
        const t=ctx.currentTime+.012;
        notes.forEach((pitch,i)=>{
          const osc=ctx.createOscillator(),v=ctx.createGain(),start=t+i*70,amp=i?.13:.18;
          osc.type='sine';osc.frequency.setValueAtTime(pitch,start);osc.frequency.exponentialRampToValueAtTime(pitch*(i?1.12:1.18),start+.11);
          v.gain.setValueAtTime(.0001,start);v.gain.exponentialRampToValueAtTime(amp,start+.014);v.gain.exponentialRampToValueAtTime(.0001,start+.18);
          osc.connect(v);v.connect(ctx.destination);osc.start(start);osc.stop(start+.2);
          osc.onended=()=>{try{osc.disconnect();v.disconnect()}catch(e){}};
        });
        return;
      }catch(e){/* 回退到短音频 */}
    }
    try{ // 在尚未解锁的音频设备上，短音效可作为提醒，不抢占/停掉已有播放器。
      if(typeof window.Audio!=='function')return;
      let uri='';const rate=16000;
      notes.forEach((pitch,i)=>{
        const len=Math.floor(rate*.13);let phase=0;
        for(let j=0;j<len;j++){
          const t=j/rate,env=(1-Math.exp(-t*400))*Math.exp(-t*22)*(i?.48:.7);const f=pitch*(1+t*1.1);
          phase+=2*Math.PI*f/rate;uri+=String.fromCharCode(128+Math.round(Math.sin(phase)*env*112));
        }
      });
      const bytes=new Uint8Array(44+uri.length),view=new DataView(bytes.buffer);
      [[0,'RIFF',1],[4,bytes.length-8,4],[8,'WAVE',1],[12,'fmt ',4],[16,16,4],[20,1,2],[22,1,2],[24,rate,4],[28,rate*2,4],[32,2,2],[34,16,2],[36,'data',1],[40,uri.length,4]].forEach(([offset,v,width=1])=>{if(typeof v==='string')for(let k=0;k<width;k++)bytes[offset+k]=v.charCodeAt(k);else if(width===4)view.setUint32(offset,v,true);else view.setUint16(offset,v,true)});
      for(let j=0;j<uri.length;j++)bytes[44+j]=uri.charCodeAt(j);
      const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'})),snd=new Audio(url);snd.volume=1;
      const done=()=>{URL.revokeObjectURL(url)};
      snd.addEventListener?.('ended',done,{once:true});snd.addEventListener?.('error',done,{once:true});
      const start=snd.play?.();start?.then?.(done,done);setTimeout(done,800);
    }catch(e){/* 设备禁止声音时仍保留点击 Q 弹 */}
  }
  function wobble(){
    // 点击是明确的主动交互：Q弹形变始终播放，不受"减少动态效果"限制。
    clearTimeout(squishTimer);btn.classList.remove('jelly');img.classList.remove('jelly');void img.offsetWidth;img.classList.add('jelly');
    btn.classList.add('jelly');squishTimer=setTimeout(()=>{btn.classList.remove('jelly');img.classList.remove('jelly')},300);
    // 轻轻一抖即可：小幅压缩回弹，避免大幅果冻式形变。用 Web Animations 直接驱动以绕过 reduce 限制。
    const frames=[{transform:'scale(1,1)'},{transform:'scale(1.05,.95)'},{transform:'scale(.985,1.02) translateY(-3px)'},{transform:'scale(1)'}];
    const opt={duration:280,easing:'cubic-bezier(.22,.8,.32,1)'};
    try{
      if(btn.animate)btn.animate(frames,{...opt,composite:'add'});
      if(img.animate)img.animate(frames,{...opt,composite:'add'});
    }catch(e){/* 老浏览器仍享有 CSS .jelly squish */}
  }
  function pick(lines){const pool=lines.filter(x=>x!==previous);return pool[Math.floor(Math.random()*pool.length)]||lines[0]}
  function say(line){previous=line;text.textContent=line;bubble.hidden=false;clearTimeout(timer);timer=setTimeout(()=>bubble.hidden=true,Math.max(4200,line.length*230))}
  function pose(asleep){
    sleeping=asleep;btn.classList.toggle('nap',asleep);btn.title=asleep?'叫醒羽白':'和羽白聊天';img.alt=asleep?'睡着的羽白':'醒着的羽白';
    // 两个造型始终按固定画布预载，切换时不再等图片解码才获得可点击高度。
    const want=asleep?sleepPic:awakePic;
    if(!awake&&!sleeping){const load=new Image();load.src=want;awake=load}
    if(!sleeping&&img.getAttribute('src')!==want){img.src=want;img.decode?.().catch(()=>{})}
    else if(sleeping&&!img.getAttribute('src'))img.src=want;
    if(reduced() || !asleep){btn.getAnimations?.().forEach(x=>x.cancel());img.getAnimations?.().forEach(x=>x.cancel())}
  }
  function rest(){
    if(audio){try{const old=audio;audio=null;old.close().catch?.(()=>{})}catch(e){}}
    clearTimeout(timer);clearTimeout(idle);clearTimeout(nap);clearTimeout(squishTimer);btn.classList.remove('jelly');img.classList.remove('jelly');bubble.hidden=true;story=[];streak=0;last=0;pose(true);
    btn.getAnimations?.().forEach(x=>x.cancel()); img.getAnimations?.().forEach(x=>x.cancel());
  }
  function line(){
    if(story.length)return story.shift();
    if(streak>1)return milestones[streak]||rapid[streak-1]||pick(touch);
    if(greet){greet=false;return hello}
    if(result){const a=result;result='';return a}
    const r=Math.random()*100;
    if(r>=99){story=pick(stories).slice();return story.shift()}
    if(r<8){const h=new Date().getHours();return h<6?'嘘……本体已经睡着了。':h<11?'早上好~今天也要元气满满地吃糖哦。':h<14?'吃过午饭了吗？糖果不能当正餐哦。':h<18?'下午茶时间到啦~':h<22?'晚上好呀，今天过得怎么样？':'还不睡吗？……我也没资格说你就是了。'}
    return pick(r<35?chat:r<55?mini:r<75?touch:r<87?sweets:r<95?tips:odd);
  }
  btn.onclick=()=>{
    clearTimeout(idle);clearTimeout(nap);
    const now=performance.now();
    const wasAsleep=sleeping;
    if(wasAsleep){pose(false);say(first?wake[0]:pick(wake));greet=first;first=false;streak=0}
    else{streak=now-last<1250?streak+1:1;say(line())}
    if(wasAsleep)btn.getAnimations?.().forEach(anim=>{if(anim.effect?.getTiming){const o=anim.effect.getTiming();o.fill='forwards';anim.effect.updateTiming(o)}});
    last=now;
    wobble();boing();
    idle=setTimeout(()=>say('我就闭一下眼睛……有事记得叫我哦。'),45000);
    nap=setTimeout(rest,52000);
  };
  const res=document.getElementById('res-modal');
  if(res)new MutationObserver(()=>{if(res.classList.contains('show'))result=pick(document.getElementById('res-title').textContent.includes('过关')?['刚刚那一下好漂亮！','等一下，我得去补货了……','你比本体还会玩呢。']:['刚刚那局是糖果不听话。','没关系，再来一次吧~','不要皱眉啦，吃颗糖？'])}).observe(res,{attributes:true,attributeFilter:['class']});
  function fit(){
    if(mobile.matches){
      // 手机：缩成右下角小挂件，避开棋盘（棋盘几乎占满屏宽）与左下角音像店球
      host.classList.add('mobile');
      host.hidden=innerHeight<360||innerWidth<320;
      const short=innerHeight<720, mw=short?60:78;
      host.style.width=mw+'px';host.style.left='auto';host.style.right=(short?6:10)+'px';host.style.bottom=(short?8:14)+'px';host.style.fontSize=(short?11:12)+'px';
    }else{
      host.classList.remove('mobile');
      const right=game.getBoundingClientRect().right,space=innerWidth-right;
      host.hidden=!desk.matches||space<108||innerHeight<390;
      if(!host.hidden){const width=Math.min(space-16,206);host.style.width=width+'px';host.style.left=(right+Math.min(50,(space-width)/2))+'px';host.style.right='auto';host.style.fontSize=width<140?'13px':'15px';}
    }
    if(host.hidden){if(!sleeping)rest();return}
    if(!img.hasAttribute('src'))pose(true);
  }
  fit();window.addEventListener('resize',fit);desk.addEventListener('change',fit);try{mobile.addEventListener('change',fit)}catch(e){};new ResizeObserver(fit).observe(game);
})();
