from pathlib import Path
import json,html
root=Path(__file__).resolve().parents[1];out=root/'site/echoes';out.mkdir(exist_ok=True)
# Summaries are rewritten. Atmospheric fragments are original, distinct from the folklore record.
items=[
('last-platform','如月车站','交通异闻','station','如月车站 きさらぎ駅 莲实 末班车 无人站台 隧道', 'https://en.wikipedia.org/wiki/Kisaragi_Station','Kisaragi Station',
'一趟熟悉的列车迟迟不停。乘客发现窗外不再是城市，终于出现的站名却无法在时刻表里查到。下车后，求助变成了一串越来越难以理解的网络留言。',
'故事以乘车者在论坛实时求助的形式展开，列车、陌生站台与逐渐失效的通信共同构成恐惧。它流传于网络，不能把故事中的站点直接当成现实中的失踪现场。',
'广播报完了本站的名字，车厢里却没有一个人起身。你低头看票，目的地一栏被雨水洇成一块灰色。站台上的钟没有秒针。手机收到一条迟到的留言：你刚才不是已经上车了吗？','消失的搭车客'),
('masked-question','裂口女','街头传闻','mirror','裂口女 口裂女 口罩 我漂亮吗 剪刀', 'https://en.wikipedia.org/wiki/Kuchisake-onna','Kuchisake-onna',
'路边一名戴着口罩的女人拦住行人，询问自己是否漂亮。无论回答什么，这次普通的搭话都会逐渐变成无法脱身的追问。',
'裂口女是日本现代都市传说中的形象，口罩、受损的嘴与两难问答是常见要素。不同地区对于衣着、追逐与脱身方式的叙述并不一致。所谓固定答案属于故事变体。',
'她没有挡住路，只是站在灯光照不到的地方。你走过以后，那句问题又从身后传来。这一次，声音的位置比刚才更近。整条路上的行人都戴着口罩。','黑眼小孩'),
('third-stall','花子与第三间隔间','校园怪谈','mirror','花子 厕所花子 第三间 校园厕所 敲门', 'https://en.wikipedia.org/wiki/Hanako-san','Hanako-san',
'学校里总有一间不愿被人使用的厕所。关于花子的讲述，把一个普通隔间变成了孩子之间反复验证胆量的地方。',
'花子是与日本学校厕所相关的幽灵传说。常见变体将特定隔间、呼唤与回应串在一起，而人物来历和结局各不相同。这里记录故事结构，不把某所学校认定为事件发生地。',
'毕业前整理教室，班长让你把最后一把钥匙送回三楼。厕所门上没有编号，只有最里面那间还留着一张新的值日表。表上写着全班姓名，最后一行却是你的笔迹：明天轮到花子。','红斗篷'),
('two-colours','红斗篷的颜色选择','校园怪谈','mirror','红斗篷 红纸蓝纸 赤マント Aka Manto 厕所', 'https://en.wikipedia.org/wiki/Aka_Manto','Aka Manto',
'一个人在厕所里听见声音，要求他在两种颜色之间选择。选项看起来简单，讲故事的人却总会在这里压低声音。',
'红斗篷传说常围绕红色与蓝色的选择展开，纸张或披风的形式随版本变化。每种选择都可能导向可怕结局，这种没有好答案的结构是故事的核心。',
'洗手台的水还在流。你看见门缝下面慢慢伸进两张纸，它们都没有字。头顶的灯一闪，两张纸忽然变成了同一种颜色。那个声音停顿了一会儿，问你为什么还不选。','裂口女'),
('mirror-room','血腥玛丽与镜中人','镜像传说','mirror','血腥玛丽 Bloody Mary 镜子 镜中人 浴室', 'https://en.wikipedia.org/wiki/Bloody_Mary_(folklore)','Bloody Mary (folklore)',
'人们聚在昏暗房间里注视镜子，等待一个不属于任何在场者的面孔出现。恐怖来自熟悉的倒影可能突然失去对应的人。',
'血腥玛丽属于镜面显灵传说，不同版本对人物身份、出现条件和后果描述不同。相关内容是民俗与集体讲述中的故事，不能据此确认镜中存在某个实体。',
'浴室灯坏了，你用走廊的光洗脸。抬起头时，镜中的人还保持着低头的动作。你不敢动，因为如果你转身，也许就再也无法确定谁先离开了镜子。','花子'),
('doorbell','黑眼小孩的来访','门外来客','telephone','黑眼小孩 黑眼儿童 Black eyed children 敲门 借电话', 'https://en.wikipedia.org/wiki/Black-eyed_children','Black-eyed children',
'夜晚，陌生孩子请求借电话或进入屋内。他们的措辞十分客气，讲述者却感到强烈的不安，直到注意到那双异常的眼睛。',
'黑眼小孩属于现代网络民俗。流行叙述常以寻求许可进入私人空间为情节，不同目击故事之间缺少能够相互核验的证据。这里收录的是传说母题。',
'猫眼里站着两个孩子，校服很整洁。他们说只需要进来等一会儿。你问他们在等谁，门外安静了几秒。然后，一个声音贴着门缝说：等你把门打开。','屋内来电'),
('empty-backseat','消失的搭车客','交通异闻','station','消失的搭车客 幽灵乘客 搭车人 空后座 Vanishing hitchhiker', 'https://en.wikipedia.org/wiki/Vanishing_hitchhiker','Vanishing hitchhiker',
'司机让陌生人上车。抵达目的地时，后座已经空了；后来得知的信息，却让那段平常的路程变得无法解释。',
'消失的搭车客是一种广泛流传的都市传说母题。版本中可能出现地址、遗落衣物或事后拜访，让司机相信乘客早已死亡。具体地点和人物会随传播改变。',
'计价器停在一个很小的数目。后座安全带仍然扣着，你甚至还能在后视镜里看到玻璃上的呼吸痕迹。导航说目的地就在前方，可你记得那条路去年就已经封了。','如月车站'),
('radio-warning','车门上的铁钩','公路传说','telephone','铁钩人 The Hook 车门 铁钩 广播 公路', 'https://en.wikipedia.org/wiki/The_Hook','The Hook',
'收音机传来危险人物出没的警告。车内的人匆匆离开，直到安全停车后才发现，车门外留着一件不该出现的东西。',
'铁钩故事在美国都市传说中流传甚广。广播、偏僻停车处与最后出现的铁钩构成常见叙事。它借助结尾的物证制造惊吓，不应将传播中的地名自动对应到真实案件。',
'电台主持人已经说了三遍同一句话。你关掉收音机，仍然能听见那段警告。雨刷划过玻璃时，车窗外的金属声也跟着响了一下。到家以后，你发现副驾驶门始终没有锁上。','消失的搭车客'),
('upstairs-extension','电话从屋内打来','通信怪谈','telephone','屋内来电 保姆 楼上 电话 分机 The babysitter', 'https://en.wikipedia.org/wiki/The_Babysitter_and_the_Man_Upstairs','The babysitter and the man upstairs',
'独自看家的照料者不断接到陌生电话，以为来电者在远处。最后的消息把危险的位置从门外移到了屋内。',
'这则英语都市传说以保姆、反复来电与楼上空间为常见要素。不同讲述可能采用不同结局，核心反转都是安全的室内与危险的外部之间的边界突然崩塌。',
'你把电话线从墙上拔下来，铃声终于停了。楼上的房间却传来拨号声。一下一下，正好是你刚才拨过的号码。楼梯灯亮起的时候，你才想起这间屋子没有第二部电话。','黑眼小孩'),
('cabinet-zero','Polybius：不存在的街机','电子怪谈','arcade','Polybius 神秘街机 黑色机台 游戏厅 记忆', 'https://en.wikipedia.org/wiki/Polybius_(urban_legend)','Polybius (urban legend)',
'一台神秘街机短暂出现在游戏厅。玩家的回忆互相矛盾，之后机台被搬走，只留下关于秘密测试的猜测。',
'Polybius 是有关神秘街机的都市传说。游戏画面、玩家反应和来访者的细节随叙述改变，并没有足够材料证明传说中的原始机台确实存在。后来制作的同名作品不能作为原传说的证据。',
'游戏厅停电了，最角落的屏幕却还亮着。排行榜第一名是你的名字，分数后面写着明天的日期。老板说那台机器不收硬币，只记录离开的人。你回头时，出口上方也有一块同样的屏幕。','屋内来电'),
('white-field','田野里的扭动白影','网络怪谈','station','扭来扭去 Kunekune くねくね 田野 白影', 'https://www.nippon.com/cn/japan-topics/g00789/','Nippon.com · 都市传说与网络怪谈',
'一片熟悉的田野里，远处出现难以辨认的白色形体。越想看清它，日常风景就越显得陌生。',
'日本网络怪谈中出现过名为 Kunekune 的白色怪物。它常与田野、远望和无法理解的形态联系起来。本文只保留这一母题，下面的片段为站内原创。',
'风把稻穗吹向同一个方向，白影却在向相反方向晃动。你以为是晒在田边的衣服，拿起相机才发现它正朝镜头转过来。照片上只有整齐的田埂，取景器里却越来越白。','八尺大人'),
('too-tall','八尺大人与院墙之外','网络怪谈','station','八尺大人 八尺様 高个女人 白衣 院墙', 'https://www.nippon.com/cn/japan-topics/g00789/','Nippon.com · 都市传说与网络怪谈',
'熟悉的院墙外站着一个过分高大的人影。恐怖并不来自她的动作，而来自她的身高让所有遮挡都失去了意义。',
'八尺大人是日本网络怪谈中传播的高大女性形象。不同转述对声音、衣着与遭遇经过有所变化。本文的院墙片段为原创延伸，不对应真实村庄或个人。',
'院门已经插好了闩。窗帘拉上的时候，你仍能看见墙外有顶白帽子缓缓移动。家里人让你不要回应呼唤。可那声音很快换成了你的声音，开始在屋外一遍遍叫自己的名字。','扭来扭去'),
]
images_path=root/'site/assets/guidu-legends/images.json';images={x['id']:x for x in json.loads(images_path.read_text(encoding='utf-8'))} if images_path.exists() else {}
from string import Template
from urllib.parse import quote
templates=root/'scripts/templates'
(out/'archive.css').write_text((templates/'legends-weibo.css').read_text(encoding='utf-8'),encoding='utf-8')
(out/'weibo.js').write_text((templates/'legends-weibo.js').read_text(encoding='utf-8'),encoding='utf-8')
page=Template((templates/'legends-weibo.html').read_text(encoding='utf-8'))
idxpath=root/'site/assets/guidu-index.json';index=[x for x in json.loads(idxpath.read_text(encoding='utf-8')) if not x['url'].startswith('/echoes/') and x['url']!='/guard.html']
names=['末班乘客','夜路记录员','三楼值日生','旧楼的风','镜面来信','门后有人','空座位','失眠电台','楼上的分机','投币以后','田埂尽头','院墙之外']
for n,(slug,title,category,photo,keywords,source,source_title,intro,note,fragment,related) in enumerate(items,1):
 e=html.escape;im=images.get(photo);nick=names[n-1];avatar=im['src'] if im else ''
 image=''
 if im:image='<figure><a href="'+e(im['src'])+'" target="_blank" rel="noopener"><img class="post-image" src="'+e(im['src'])+'" alt="'+e(title)+'的环境参考图片" loading="lazy"></a><figcaption>环境参考原图 · '+e(im['credit'])+' · <a href="'+e(im['source'])+'" target="_blank" rel="noopener noreferrer">图片来源</a> · <a href="'+e(im['license'])+'" target="_blank" rel="noopener noreferrer">图片授权</a></figcaption></figure>'
 def query(k):return '/guidu.html?q='+quote(k)
 def post(id,tag,body,extra,kind):
  return '<article class="post" id="'+id+'" data-type="'+kind+'"><img class="avatar" src="'+e(avatar)+'" alt="'+e(nick)+'的头像"><div class="post-content"><a class="nickname" href="#profile">'+e(nick)+'</a><p class="post-text"><a href="'+query(title)+'">#'+e(tag)+'#</a> '+e(body)+'</p>'+extra+'<div class="post-meta"><a href="#'+id+'">'+{'entry':'这一条记录','fragment':'继续记录','notes':'资料补记'}[id]+'</a><span>来自 网页版</span><div class="actions"><button data-share="'+id+'">转发链接</button><i>|</i><button data-save="'+slug+'-'+id+'">收藏</button><i>|</i><button data-comment="comments-'+id+'">评论</button></div></div><div class="comments" id="comments-'+id+'" hidden><p>还没有评论。</p><a href="/wenda.html">去123问答聊聊这个话题 →</a></div></div></article>'
 posts=post('entry',title,intro,image,'image')+post('fragment','夜间随记',fragment,'<span class="original-label">站内原创阅读片段</span>','text')+post('notes','资料补记',note,'<p class="source-line"><a href="'+e(source)+'" target="_blank" rel="noopener noreferrer">资料来源 · '+e(source_title)+' ↗</a></p>','source')
 topics=''.join('<a href="'+query(k)+'">#'+e(k)+'#</a>' for k in [title.split('：')[0],related,category,'都市传说'])
 htmlpage=page.substitute(title=e(title),nick=e(nick),avatar=e(avatar),category=e(category),posts=posts,topics=topics,related=e(related),related_url=query(related),search_url=query(title),slug=e(slug))
 # Cross-site search links are retained in the search index, not in the microblog UI.
 import re
 htmlpage=re.sub(r'<a\b([^>]*?)href="/(?:guidu|home|wenda)\.html[^"]*"([^>]*)>(.*?)</a>',r'<span\1\2>\3</span>',htmlpage,flags=re.S)
 htmlpage=htmlpage.replace('去123问答聊聊这个话题 →','这条记录暂未开放评论。')
 (out/(slug+'.html')).write_text(htmlpage,encoding='utf-8')
 index.append(dict(url='/echoes/'+slug+'.html',title=title+' · '+nick+'的旧浪微博',kind='网站',description=keywords+' 都市传说 怪谈 隐藏档案 旧浪微博 '+category+' '+intro+' '+note+' '+fragment))
idxpath.write_text(json.dumps(index,ensure_ascii=False),encoding='utf-8')
print('Built',len(items),'old-style microblog pages')

import runpy
runpy.run_path(str(root/"scripts/build-jiulang-feng.py"),run_name="__main__")
