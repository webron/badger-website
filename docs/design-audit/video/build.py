# Assembles rec/*.webm + wav/lineNN.wav into design-audit-directions.mp4 (each line 0.15 s after its
# caption appears), then grabs one frame at the end of each line into frames/.
import json,subprocess,os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
T=json.load(open('rec/timings.json')); P=json.load(open('plan.json')); D=json.load(open('durs.json'))
os.makedirs('clips',exist_ok=True); os.makedirs('frames',exist_ok=True); lst=[]
for seg in P['segments']:
    k=seg['name']; v=T[k]; ins=['-i',f'rec/{k}.webm']; flt=[]; lab=[]
    for i,l in enumerate(v['lines']):
        ins+=['-i',f"wav/line{l['line']:02d}.wav"]; d=int((l['t']+0.15)*1000)
        flt.append(f"[{i+1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={d}|{d}[a{i}]"); lab.append(f'[a{i}]')
    flt.append(''.join(lab)+f"amix=inputs={len(lab)}:normalize=0,apad[aout]")
    flt.append("[0:v]fps=30,scale=-2:760:flags=lanczos,pad=1280:800:(ow-iw)/2:(oh-ih)/2:color=0x1C1A16,setsar=1[vout]" if v['vp']=='m' else "[0:v]fps=30,scale=1280:800,setsar=1[vout]")
    out=f'clips/{k}.mp4'
    subprocess.run(['ffmpeg','-y','-v','error',*ins,'-filter_complex',';'.join(flt),'-map','[vout]','-map','[aout]','-shortest','-c:v','libx264','-crf','20','-preset','medium','-pix_fmt','yuv420p','-r','30','-c:a','aac','-b:a','160k','-ar','48000',out],check=True)
    lst.append(f"file '{os.path.abspath(out)}'")
open('clips/list.txt','w').write('\n'.join(lst)+'\n')
subprocess.run(['ffmpeg','-y','-v','error','-f','concat','-safe','0','-i','clips/list.txt','-c:v','copy','-af','loudnorm=I=-16:TP=-1.5:LRA=11','-c:a','aac','-b:a','160k','-ar','48000','design-audit-directions.mp4'],check=True)
g=0; idx=[]
for seg in P['segments']:
    k=seg['name']; dur=float(subprocess.run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f'clips/{k}.mp4'],capture_output=True,text=True).stdout)
    for l in T[k]['lines']:
        n=l['line']; te=g+l['t']+0.15+D[str(n)]
        subprocess.run(['ffmpeg','-y','-v','error','-ss',f'{te:.2f}','-i','design-audit-directions.mp4','-frames:v','1','-vf','scale=640:-1',f'frames/l{n:02d}.jpg'],check=True)
        idx.append(dict(line=n,start=round(g+l['t'],2),end=round(te,2)))
    g+=dur
json.dump(idx,open('frames/index.json','w'),indent=1); print('total',round(g,1))
