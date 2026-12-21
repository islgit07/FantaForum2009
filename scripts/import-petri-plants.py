from pathlib import Path
from PIL import Image
import argparse,json,shutil
import numpy as np
parser=argparse.ArgumentParser();parser.add_argument('source');args=parser.parse_args()
source=Path(args.source);image=Image.open(source).convert('RGBA')
out=Path(__file__).resolve().parents[1]/'site/assets/petri-plants';out.mkdir(exist_ok=True)
shutil.copyfile(source,out/'source.png')
columns=[(155,340),(345,565),(580,800),(815,1035),(1055,1275)]
rows=[(65,236),(244,397),(398,574),(575,749)]
plants=['sunflower','potato','corn','sugarcane'];stages=['seed','sprout','growing','mature','mutation'];entries=[]
for plant,(top,bottom) in zip(plants,rows):
 for stage,(left,right) in zip(stages,columns):
  tile=image.crop((left,top,right,bottom));canvas=Image.new('RGBA',(220,190));canvas.alpha_composite(tile,((220-tile.width)//2,190-tile.height))
  rows_with_art=np.flatnonzero((np.array(canvas.getchannel('A'))>100).sum(axis=1)>=6)
  if len(rows_with_art):
   aligned=Image.new('RGBA',canvas.size);aligned.alpha_composite(canvas,(0,187-int(rows_with_art[-1])));canvas=aligned
  assert canvas.getchannel('A').getextrema()[1]>0
  canvas.save(out/(plant+'-'+stage+'.webp'),lossless=True,method=6)
  entries.append({'plant':plant,'stage':stage,'sourceBounds':[left,top,right,bottom]})
(out/'manifest.json').write_text(json.dumps({'source':source.name,'size':image.size,'cellSize':[220,190],'sprites':entries},ensure_ascii=False,indent=2),encoding='utf-8')
preview=Image.new('RGB',(1100,760),'#c0d6a0')
for index,entry in enumerate(entries):
 tile=Image.open(out/(entry['plant']+'-'+entry['stage']+'.webp'));preview.paste(tile,((index%5)*220,(index//5)*190),tile)
preview.save(out/'preview.jpg',quality=92)
print('Imported 4 plants and 20 stage sprites; original source preserved.')
