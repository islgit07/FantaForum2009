from pathlib import Path
from psd_tools import PSDImage
from PIL import Image,ImageFilter,ImageChops
import argparse,json
parser=argparse.ArgumentParser();parser.add_argument('source');args=parser.parse_args()
source=Path(args.source);psd=PSDImage.open(source)
out=Path(__file__).resolve().parents[1]/'site/assets/petri-ui';entries=[]
for group in psd:
 if not group.is_group():continue
 children=list(group);names=' '.join(child.name for child in children)
 asset='revised-place-bug' if '虫' in names else 'revised-place-weed' if '草' in names else 'revised-home' if '回家' in names else None
 if not asset:continue
 if asset!='revised-home':children[0].topil().convert('RGBA').save(out/(asset+'-cursor.webp'),lossless=True)
 bounds=(min(l.left for l in children),min(l.top for l in children),max(l.right for l in children),max(l.bottom for l in children))
 image=group.composite(viewport=bounds,force=True,layer_filter=lambda layer:True)
 label=children[-1];label_bounds=(label.left-10,label.top-10,label.right+10,label.bottom+10)
 label_image=group.composite(viewport=label_bounds,force=True,layer_filter=lambda layer:True)
 mask=Image.new('L',label_image.size);mask.paste(label.composite(force=True).getchannel('A'),(10,10));mask=mask.filter(ImageFilter.MaxFilter(13))
 label_image.putalpha(ImageChops.multiply(label_image.getchannel('A'),mask));label_image.save(out/(asset+'-label.webp'),lossless=True)
 # Use an eroded alpha mask only to measure the artwork bounds. Original pixels remain unchanged.
 measure=image.getchannel('A').point(lambda a:255 if a>=200 else 0).filter(ImageFilter.MinFilter(5));box=measure.getbbox()
 if box:
  left,top,right,bottom=box;box=(max(0,left-8),max(0,top-8),min(image.width,right+8),min(image.height,bottom+8));image=image.crop(box)
 image.save(out/(asset+'.png'));image.save(out/(asset+'.webp'),lossless=True,method=6)
 assert image.getchannel('A').getextrema()==(0,255)
 entries.append({'asset':asset,'group':group.name,'sourceBounds':list(bounds),'crop':list(box) if box else None,'size':list(image.size)})
assert len(entries)==3
(out/'revised-ui-manifest.json').write_text(json.dumps({'source':source.name,'layers':entries},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(entries,ensure_ascii=True))
