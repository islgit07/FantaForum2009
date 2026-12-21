from pathlib import Path
import argparse,json
from psd_tools import PSDImage
p=argparse.ArgumentParser();p.add_argument('psd');args=p.parse_args()
source=Path(args.psd);psd=PSDImage.open(source)
root=Path(__file__).resolve().parents[1];out=root/'site/assets/petri-psd';out.mkdir(exist_ok=True)
# Resolve artwork by layer name because PSD layer indices change when arranging tiles.
by_name={layer.name:layer for layer in psd if not layer.is_group()}
background=next(layer for layer in psd if layer.name=='背景' and layer.width<psd.width)
grass_group=next(layer for layer in psd if layer.is_group() and any(c.name.startswith('草') for c in layer))
grass=list(grass_group)[0]
layers={'farm-background':background,'soil-red':by_name['红土'],'soil-gold':by_name['黄土'],'soil-dark':by_name['黑土'],'soil-grass':grass,'player-board':by_name['公告栏'],'coin':by_name['coin'],'experience-bar':by_name['经验条'],'pond':by_name['图层 1']}
manifest={'source':source.name,'canvas':list(psd.size),'sceneBounds':list(background.bbox),'layers':[]}
for name,layer in layers.items():
 image=layer.composite(force=True,layer_filter=lambda item:True);image.save(out/(name+'.png'));image.save(out/(name+'.webp'),lossless=True,method=6)
 manifest['layers'].append({'asset':name,'bounds':list(layer.bbox),'width':image.width,'height':image.height})
# Keep the artist's hand-placed positions, including the small intentional offsets.
origin=min(grass_group,key=lambda l:l.top)
tiles=[]
for layer in grass_group:
 dx=layer.left-origin.left;dy=layer.top-origin.top
 col=round((dy+dx*61/110)/(75+108*61/110));row=round((108*col-dx)/110)
 tiles.append({'row':row,'col':col,'bounds':list(layer.bbox)})
assert len(tiles)==15 and len({(t['row'],t['col']) for t in tiles})==15
manifest['layout']={'rows':5,'cols':3,'tiles':sorted(tiles,key=lambda t:(t['row'],t['col'])),'scale':0.82,'offset':[17,50]}
(out/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
print('Exported',len(layers),'layers and',len(tiles),'hand-placed tiles from',source.name)
