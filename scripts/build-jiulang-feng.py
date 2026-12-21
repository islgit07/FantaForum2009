from pathlib import Path
from string import Template
import json,html,re
root=Path(__file__).resolve().parents[1]
template=(root/'scripts/templates/legends-weibo.html').read_text(encoding='utf-8')
nick='其疾如风';slug='qijirufeng';avatar='/assets/guidu-legends/qijirufeng-avatar.png'
entries=[('post-4','2009/11/23 10:22','情况不对，我下山后将发布求助帖。'),('post-3','2009/11/23 07:31','到达徒步路线出发点。天气真好。'),('post-2','2009/11/21','抵达闻山湖大酒店，这湖景棒极了。另外，收到驴友们的推荐了，我明天就去实地考察！'),('post-1','2009/11/21','过两天要去趟闻山，有没有推荐的徒步路线？？？')]
e=html.escape
posts=''
for id,time,body in entries:
 posts+='<article class="post" id="'+id+'" data-type="text"><img class="avatar" src="'+avatar+'" alt="其疾如风的夕阳头像"><div class="post-content"><a class="nickname" href="#profile">其疾如风</a><div class="post-meta"><a href="#'+id+'">'+time+'</a><span>来自搜索</span></div><p class="post-text">'+e(body)+'</p><div class="post-meta"><div class="actions"><button data-share="'+id+'">转发链接</button><i>|</i><button data-save="qijirufeng-'+id+'">收藏</button><i>|</i><button data-comment="comments-'+id+'">评论</button></div></div><div class="comments" id="comments-'+id+'" hidden><p>还没有评论。</p></div></div></article>'
page=Template(template).substitute(title='徒步记录',nick=nick,avatar=avatar,category='旅行与徒步',slug=slug,posts=posts,topics='<span>#闻山#</span><span>#徒步路线#</span><span>#闻山湖大酒店#</span>',related='闻山徒步',related_url='',search_url='')
page=page.replace('把听来的故事留在这里。也许还有人记得。','走走停停，记录沿途的风景。').replace('故事收集者','徒步爱好者')
page=page.replace('共 3 条','共 4 条').replace('<b>3</b>微博','<b>4</b>微博').replace('<b>1</b>图片','<b>0</b>图片').replace('<b>1</b>资料','<b>0</b>资料')
page=page.replace('<a href="#notes">查看资料 »</a>','<a href="#profile">个人主页 »</a>').replace('<a href="#notes"><b>0</b>资料</a>','<span><b>4</b>记录</span>')
page=page.replace('<a href="#timeline" data-filter="source">资料补记</a>','').replace('<button data-filter="source" role="tab" aria-selected="false">资料</button>','')
page=re.sub(r'<div class="counts">.*?</div>','<div class="counts"><a href="#timeline"><b>4</b>微博</a><a href="#timeline" data-filter="image"><b>0</b>配图</a></div>',page,flags=re.S)
page=page.replace('有些事，白天想起来只觉得荒唐。到了夜里，就不太一样。','喜欢旅行，喜欢徒步，也喜欢记录路上的见闻。')
page=re.sub(r'<div class="right-block source-note">.*?</div>','',page,flags=re.S)
page=page.replace('相关记录 · 闻山徒步','这位用户暂时没有更多微博。')
(root/'site/echoes/qijirufeng.html').write_text(page,encoding='utf-8')
p=root/'site/assets/guidu-index.json';index=[x for x in json.loads(p.read_text(encoding='utf-8')) if x['url']!='/echoes/qijirufeng.html']
index.append(dict(url='/echoes/qijirufeng.html',title='其疾如风的旧浪微博 · 闻山徒步记录',kind='网站',description='其疾如风 旧浪微博 闻山湖大酒店 闻山 徒步路线 驴友 下山 求助 '+ ' '.join(x[2] for x in entries)))
p.write_text(json.dumps(index,ensure_ascii=False),encoding='utf-8')
print('Built Qijirufeng profile with 4 supplied posts')
