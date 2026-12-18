# Checks a finished demo video one frame per second: every frame that shows channel data must carry a readable
# "Sample channel data" label, and every caption pill must have text (OCR with tesseract).
# Usage: python3 check-frames.py h docs/media/tubedesk-demo.mp4   |   python3 check-frames.py v ops/launch/assets/tubedesk-demo-1080x1920.mp4
import subprocess, sys, os, json
from PIL import Image, ImageOps
mode, src = sys.argv[1], sys.argv[2]
WORK = os.environ.get('PROMO_WORK', '/tmp/tubedesk-promo')
out = f'{WORK}/persec/{mode}'; os.makedirs(out, exist_ok=True)
for f in os.listdir(out): os.remove(os.path.join(out, f))
dur = float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',src]).decode())
H = mode == 'h'
LAB = (1630,1000,1915,1078) if H else (690,1805,1078,1892)
CAP = (250,860,1670,1012) if H else (40,1440,1040,1745)
def ocr(im):
    g = ImageOps.grayscale(im)
    if sum(g.getdata())/ (g.width*g.height) < 110: g = ImageOps.invert(g)
    g = g.resize((g.width*2, g.height*2))
    g.save(f'{WORK}/persec/_o.png')
    return subprocess.run(['tesseract',f'{WORK}/persec/_o.png','-','--psm','6'],capture_output=True,text=True).stdout.strip().replace('\n',' ')
rows = []
for t in range(int(dur)+1):
    if t > dur - 0.05: break
    f = f'{out}/t{t:03d}.jpg'
    subprocess.run(['ffmpeg','-v','error','-y','-ss',str(min(t, dur-0.05)),'-i',src,'-frames:v','1','-q:v','2',f], check=True)
    im = Image.open(f).convert('RGB')
    cap = im.crop(CAP); px = list(cap.getdata())
    dark = sum(1 for r,g,b in px if r<60 and g<60 and b<80)/len(px)
    lab = im.crop(LAB); lab_txt = ocr(lab)
    cap_txt = ocr(cap) if dark > 0.12 else ''
    # whole frame dark = title or end card (no channel data)
    allpx = list(im.resize((64,36)).getdata()); card = sum(1 for r,g,b in allpx if r<60 and g<60 and b<80)/len(allpx) > 0.85
    rows.append(dict(t=t, card=card, pill=round(dark,2), cap=cap_txt, label=lab_txt))
bad = []
for r in rows:
    if not r['card'] and 'Sample channel data' not in r['label'].replace('  ',' '): bad.append((r['t'],'label',r['label']))
    if not r["card"] and r["pill"] > 0.12 and len(r['cap'].split()) < 3: bad.append((r['t'],'caption',r['cap']))
json.dump(rows, open(f'{out}/report.json','w'), indent=1)
caps = sorted(set(r['cap'] for r in rows if r['cap'] and not r['card']))
print('\n'.join(caps))
print(mode, 'frames', len(rows), 'cards', sum(r['card'] for r in rows), 'with caption pill', sum(r['pill']>0.12 for r in rows), 'problems', bad)
