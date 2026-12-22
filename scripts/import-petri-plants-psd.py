from pathlib import Path
from psd_tools import PSDImage
from PIL import Image
import json
source=Path(r'E:/绘画/2026/企划/植物.psd');p=PSDImage.open(source)
out=Path('site/assets/petri-plants-v2');out.mkdir(exist_ok=True)
entries=[]
for group,plant in zip([g for g in p if g.is_group()],['wolfgrass','corn','hempgrass']):
 for layer,stage in zip(sorted(group,key=lambda l:l.left if l.width<400 else 720),['seed','sprout','growing','mature']):
  im=layer.composite(force=True)
  if layer.width>400:im=im.crop((690-layer.left,0,im.width,im.height))
  box=im.getchannel('A').getbbox();im=im.crop(box)
  im=im.resize((round(im.width*1.18),round(im.height*1.18)),Image.Resampling.LANCZOS)
  canvas=Image.new('RGBA',(220,190));canvas.alpha_composite(im,((220-im.width)//2,187-im.height))
  canvas.save(out/f'{plant}-{stage}.webp',lossless=True)
  if stage=='mature':canvas.save(out/f'{plant}-mutation.webp',lossless=True)
  entries.append({'plant':plant,'stage':stage,'layer':layer.name})
(out/'manifest.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8')
preview=Image.new('RGB',(880,570),'#bdd498')
for i,e in enumerate(entries):
 im=Image.open(out/f"{e['plant']}-{e['stage']}.webp");preview.paste(im,((i%4)*220,(i//4)*190),im)
preview.save(out/'preview.png')
print('Exported 3 plants, 4 growth stages each.')
