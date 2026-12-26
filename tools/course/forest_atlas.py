"""Pack the rendered cards into atlases: colour + coverage, and slope + occlusion.

usage: python3 tools/course/forest_atlas.py <work dir> <out dir> [conifer] [broad] [plants] [floor]
Order of the steps before this one: forest_cards.py. Needs cwebp.
"""
import numpy as np, sys, os, json, subprocess
from PIL import Image
import imagecodecs
from scipy import ndimage as ni
D,OUT=(a.rstrip('/')+'/' for a in sys.argv[1:3])
os.makedirs(OUT,exist_ok=True)
rd=lambda k,p: imagecodecs.png_decode(open(f'{D}cards/{k}_{p}.png','rb').read()).astype(np.float32)/65535
def card(k):
    """premultiplied: colour (linear), slope xy, occlusion, coverage"""
    c,n,a=rd(k,'colour'),rd(k,'normal'),rd(k,'ao'); return np.dstack([c[...,:3],n[...,:2],a[...,:1],c[...,3:]])
def fit(c,w,h):
    if c.shape[:2]==(h,w): return c
    im=[np.asarray(Image.fromarray(c[...,i]).resize((w,h),Image.BOX if w<c.shape[1] else Image.BICUBIC)) for i in range(c.shape[2])]; return np.dstack(im)
def over(dst,src,x,y):
    h,w=src.shape[:2]; X0,Y0=max(x,0),max(y,0); X1,Y1=min(x+w,dst.shape[1]),min(y+h,dst.shape[0])
    if X1<=X0 or Y1<=Y0: return
    s=src[Y0-y:Y1-y,X0-x:X1-x]; d=dst[Y0:Y1,X0:X1]; d[:]=s+d*(1-s[...,6:7])
def turned(c,deg,sc,dark=1.0,flip=False):
    if flip: c=c[::-1].copy(); c[...,4]=c[...,6]-c[...,4]
    h,w=c.shape[:2]; o=np.dstack([ni.rotate(ni.zoom(c[...,i],sc,order=1),deg,order=1) for i in range(7)]); o=np.clip(o,0,1); a=o[...,6:7]
    r=np.radians(deg); nx,ny=o[...,3]-a[...,0]*.5,o[...,4]-a[...,0]*.5; o[...,3]=nx*np.cos(r)-ny*np.sin(r)+a[...,0]*.5; o[...,4]=nx*np.sin(r)+ny*np.cos(r)+a[...,0]*.5
    o[...,:3]*=dark; o[...,5]*=dark; return o
def clump(rng,W=1024,H=512):
    """a piece of a distant spruce, layer upon layer"""
    c=np.zeros((H,W,7),np.float32); src=[card('hang0'),card('hang1')]; tp=card('top0')
    rows=np.linspace(-90,H*0.60,9)
    for pas,dark in ((0,.42),(1,.7),(2,1.0)):
        for i,y in enumerate(rows):
            sc=rng.uniform(.50,.66)*(0.80+0.25*i/8); s=turned(src[rng.integers(2)],rng.uniform(-13,9)-(3-3*pas),sc,dark*rng.uniform(.85,1.05))
            x=int(rng.uniform(-30,60)+(W*.97-s.shape[1])*rng.uniform(.0,1.0)*(.95 if pas else .6)); over(c,s,x,int(y+rng.uniform(-14,14)+pas*8))
    return c
def lay(c,s,x,y,dx,blur,k):
    m=np.zeros(c.shape[:2],np.float32); h,w=s.shape[:2]; X,Y=x+dx,y+dx; q=s[:max(0,c.shape[0]-Y),:max(0,c.shape[1]-X),6]; m[Y:Y+q.shape[0],X:X+q.shape[1]]=q
    m=1-k*np.clip(ni.gaussian_filter(m,blur)*1.3,0,1); c[...,:3]*=m[...,None]; c[...,5]*=m
def leafage(rng,ks,W=1024,H=512):
    """a bough of a broadleaf tree from some way off: a few limbs with twigs all round, ragged, with gaps"""
    c=np.zeros((H,W,7),np.float32); src=[card(k) for k in ks]
    limbs=[(rng.uniform(.05,.22),rng.uniform(.25,.75),rng.uniform(-.35,.35),rng.uniform(.55,.8)) for _ in range(5)]
    for pas,(n,dark) in enumerate(((8,.42),(7,.70),(6,1.0))):
        for x0,y0,sl,ln in limbs:
            for i in range(n):
                t=rng.random()**.8; x=x0+ln*t; y=y0+sl*ln*t*.8+rng.normal(0,.10)*(1-.4*t); sc=rng.uniform(.15,.25); s=turned(src[rng.integers(len(src))],np.degrees(-sl*.8)+rng.normal(0,55),sc,dark*rng.uniform(.85,1.12),rng.random()<.5)
                X,Y=int(x*W-s.shape[1]/2),int(y*H-s.shape[0]/2); X=min(max(X,2),W-s.shape[1]-2); Y=min(max(Y,2),H-s.shape[0]-2)
                # every twig leans its own way and keeps light from what lies behind it
                a=s[...,6:7]; s[...,3:5]=np.clip((s[...,3:5]-a*.5)*1.1+a*(.5+rng.normal(0,.13,2)),0,a); lay(c,s,X,Y,8,16,.72); over(c,s,X,Y)
    return c
def bark(diff,nor,gain,flat=0.0,sat=1.0,size=512,crop=1.0):
    d=np.asarray(Image.open(diff).convert('RGB'),np.float32)/255; d=np.where(d<=.04045,d/12.92,((d+.055)/1.055)**2.4); n=np.asarray(Image.open(nor).convert('RGB'),np.float32)/255
    d=fit(d,size,size); n=fit(n,size,size); m=d.mean((0,1)); d=d*(1-flat)+m*flat; l=d.mean(2,keepdims=True); d=(l+(d-l)*sat)*gain
    lum=d.mean(2); ao=np.clip(.55+.45*lum/ni.uniform_filter(lum,25,mode='wrap'),0,1)
    return np.dstack([np.clip(d,0,1),n[...,:2],ao,np.ones((size,size))]).astype(np.float32)
def mellow(c,deep,holes=0.0):
    """Thin tips catch more light than the mass of the twigs, and in the smaller mip levels only their colour is left at the
    rim: a bright outline. Keep them near the colour around them, deepen the gaps between twigs, open the darkest ones."""
    a=c[...,6]; w=a**3+1e-5; q=c[...,:6]/np.maximum(a,1e-3)[...,None]; W_=ni.gaussian_filter(w,9)
    mean=np.dstack([ni.gaussian_filter(q[...,i]*w,9)/W_ for i in (0,1,2,5)]); lum=q[...,:3].mean(2); ml=mean[...,:3].mean(2)+1e-4
    body=ni.gaussian_filter(a,9); rim=np.clip(1.25-body,0,1)                                   # 0 inside, 1 at the outline
    cap=(1.6-.80*rim)*ml; k=np.minimum(1,cap/np.maximum(lum,1e-4)); g=np.clip(q[...,5]/(mean[...,3]+1e-3),.2,1.6)**deep
    out=c.copy(); out[...,:3]*=(k*g)[...,None]; out[...,5]=np.minimum(q[...,5],mean[...,3]*1.25)*a
    if holes:
        inside=(a>.9); lo,hi=np.quantile(q[...,5][inside],[holes*.6,holes*1.4]); out*=np.clip((q[...,5]-lo)/(hi-lo+1e-5),0,1)[...,None]
    return np.clip(out,0,1)
def bush(c,rng):
    """round off a card that is filled to its edges, and take the dry beige out of its leaves"""
    h,w=c.shape[:2]; y,x=np.mgrid[0:h,0:w].astype(np.float32); x=x/w*2-1; y=1-y/h; bumps=sum(ni.gaussian_filter(rng.normal(size=(h,w)),s)*s*k for s,k in ((26,1.5),(9,.7)))
    m=np.clip((1-(np.abs(x)/.93)**2.4-(y/.92)**2.6+bumps)*7,0,1)[...,None]; c=c*m.astype(np.float32); c[...,:3]*=(.66,.90,.62); return c
def pack(name,W,H,cells,q=(84,86),deep=0.0,holes=0.0):
    A=np.zeros((H,W,7),np.float32); rects={}
    for k,(x,y,w,h,c) in cells.items():
        c=fit(c,w,h)
        if name=='broad' and not k.startswith('bark'): l=c[...,:3]@np.array([.25,.65,.1],np.float32); c[...,:3]+=(l[...,None]-c[...,:3])*.14; c[...,2]+=.02*c[...,1]
        if deep and not k.startswith('bark'): c=mellow(c,.15 if k=='clump' else deep,0 if k in ('clump','dead0') else holes)
        A[y:y+h,x:x+w]=c; rects[k]=[x/W,y/H,w/W,h/H]
    a=A[...,6]; solid=a>.02
    col=A[...,:6]/np.maximum(a,1e-3)[...,None]
    # spread colours into the gaps: blurred neighbourhood first, so that smaller mip levels keep the tree's colour
    fill=np.zeros_like(col); weight=np.zeros_like(a)
    for s in (2,5,14,40):
        w=ni.gaussian_filter(a,s); f=np.dstack([ni.gaussian_filter(A[...,i],s) for i in range(6)])/np.maximum(w,1e-6)[...,None]; t=(w>.004)&(weight==0); fill[t]=f[t]; weight[t]=1
    fill[weight==0]=A[...,:6].sum((0,1))/a.sum()
    m=(np.clip(a/.8,0,1)**2)[...,None]; out=col*m+fill*(1-m)
    c=np.clip(out[...,:3],0,1); c=np.where(c<=.0031308,c*12.92,1.055*c**(1/2.4)-.055)
    Image.fromarray((np.dstack([c,a])*255+.5).astype('uint8'),'RGBA').save(f'{D}{name}.png')
    n=np.clip(out[...,3:6],0,1); Image.fromarray((n*255+.5).astype('uint8')).save(f'{D}{name}_n.png')
    for f,(sfx,scale) in {'':('',1),'_s':('_s',.5)}.items():
        for part,qq in (('',q[0]),('_n',q[1])):
            if sfx and part: continue                                # phones do without the slopes
            src=f'{D}{name}{part}.png'; r=[] if scale==1 else ['-resize',str(W//2),str(H//2)]
            subprocess.run(['cwebp','-quiet','-m','6','-q',str(qq),'-alpha_q','90','-exact',*(['-sharp_yuv']),*r,src,'-o',f'{OUT}{name}{part}{sfx}.webp'],check=True); print(name+part+sfx,os.path.getsize(f'{OUT}{name}{part}{sfx}.webp')//1024,'KB')
    return rects
def floor(src):
    """rocks, trunk and stump: one texture of four tiles, and their few triangles"""
    z=np.load(src); n=512; A=np.zeros((1024,1024,3),np.uint8); N=np.full((1024,1024,3),128,np.uint8); at=((0,0),(1,0),(0,1),(1,1)); gain=(.80,.80,.78,.80)
    for t,(i,j) in enumerate(at):
        c=z[f'c{t}']; l=c.mean(2); cav=np.clip(.35+.65*l/(ni.uniform_filter(l,31)+1e-4),0,1); A[j*n:j*n+n,i*n:i*n+n]=np.clip(c*gain[t],0,1)*255; m=z[f'n{t}']; N[j*n:j*n+n,i*n:i*n+n]=np.clip(np.dstack([m[...,0],m[...,1],cav]),0,1)*255
    for f,a in (('floor',A),('floor_n',N)):
        Image.fromarray(a).save(f'{D}{f}.png')
        for sfx,r in (('',[]),('_s',['-resize','512','512'])): subprocess.run(['cwebp','-quiet','-m','6','-q','80',*r,f'{D}{f}.png','-o',f'{OUT}{f}{sfx}.webp'],check=True); print(f+sfx,os.path.getsize(f'{OUT}{f}{sfx}.webp')//1024,'KB')
    blob=[]; meta=[]; off=0
    for k in range(len([x for x in z.files if x[0]=='m'])):
        v=z[f'm{k}']; i,j=at[int(z[f't{k}'])]; q=v[:,9:11]; uv=np.c_[(i+np.clip(q[:,0],.004,.996))/2,(j+1-np.clip(q[:,1],.004,.996))/2]
        row=np.hstack([np.round(v[:,:3]/4*32767).astype('<i2'),np.round(uv*65535).astype('<u2').view('<i2'),np.round(np.c_[v[:,3:6],np.zeros(len(v)),v[:,6:9],np.zeros(len(v))]*127).astype('i1').view('<i2').reshape(len(v),4)])
        u,ix=np.unique(row,axis=0,return_inverse=True); b=u.astype('<i2').tobytes()+ix.ravel().astype('<u2').tobytes(); meta.append([off,len(u),len(ix)]); blob.append(b); off+=len(b)
    open(OUT+'floor.bin','wb').write(b''.join(blob)); print('floor.bin',off//1024,'KB'); return {'models':meta}
if __name__=='__main__':
    rng=np.random.default_rng(9); P=D+'ph/fir_tree_01/textures/fir_tree_01_'; B=D+'acg/Bark007/Bark007_2K-JPG_'; R={}
    want=sys.argv[3:] or ['conifer','broad','plants','floor']
    if 'conifer' in want:
        c={'top0':(0,0,1024,512),'top1':(1024,0,1024,512),'top2':(0,512,1024,512),'hang0':(1024,512,1024,512),'hang1':(0,1024,1024,512),'small0':(1024,1024,512,256),'small1':(1536,1024,512,256),'dead0':(1024,1280,1024,256),'lead0':(0,1536,256,512),'lead1':(256,1536,256,512)}
        c={k:(*v,card(k)) for k,v in c.items()}; c['bark']=(512,1536,512,512,bark(P+'bark_diff_2k.png',P+'bark_nor_gl_2k.png',1.5,0,.8)); c['clump']=(1024,1536,1024,512,clump(rng))
        R['conifer']=pack('conifer',2048,2048,c,deep=.8,holes=.08)
    if 'broad' in want:
        c={'beech0':(0,0,1024,512),'beech1':(1024,0,1024,512),'beech2':(0,512,1024,512),'maple0':(1024,512,1024,512),'maple1':(0,1024,1024,512),'hazel0':(1024,1024,1024,512)}
        c={k:(*v,card(k)) for k,v in c.items()}; c['bark']=(0,1536,512,512,bark(B+'Color.jpg',B+'NormalGL.jpg',.62,.62,.45)); c['bark2']=(512,1536,512,512,bark(B+'Color.jpg',B+'NormalGL.jpg',.45,.1,.6)); c['clump']=(1024,1536,1024,512,leafage(np.random.default_rng(9),['beech0','beech1','beech2']))
        R['broad']=pack('broad',2048,2048,c,deep=.45)
    if 'plants' in want:
        c={'tall0':(0,0,512,384),'tall1':(512,0,512,384),'umbel':(1024,0,512,384),'nettle':(1536,0,512,384),'grass0':(0,384,512,256),'grass1':(512,384,512,256),'yellow':(1024,384,512,256),'mixed':(1536,384,512,256),
           'fern':(0,640,512,256),'short':(0,896,512,128),'ferntop':(512,640,384,384),'shrub':(896,640,512,384),'herb':(1408,640,512,256)}
        c={k:(*v,card(k)) for k,v in c.items()}; c['shrub']=(*c['shrub'][:4],bush(c['shrub'][4],np.random.default_rng(4))); R['plants']=pack('plants',2048,1024,c,deep=.3)
    if 'floor' in want: R['floor']=floor(D+'floor.npz')
    f=D+'rects.json'; old=json.load(open(f)) if os.path.exists(f) else {}; old.update(R); json.dump(old,open(f,'w')); json.dump(old,open(OUT+'cards.json','w'),separators=(',',':'))
