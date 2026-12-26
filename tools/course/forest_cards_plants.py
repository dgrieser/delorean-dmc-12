"""Grass, meadow flowers, ferns, nettles and shrubs on cards, planted together from models by Poly Haven and
photographs by ambientCG (both CC0); small flowers are modelled here. Usage: forest_cards.py.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from forest_cards import *
K=float(REST[0]); only=set(REST[1:])
clear(); setup(); LOOK=[]; PART={}
def bring(m,names,**kw):
    p=f'{WORK}ph/{m}/{m}.blend'; t=f'{WORK}ph/{m}/textures/{m}_'
    kw={'reach':0.05,'ao':0.75,**kw}; l=Look(m,t+'diff_2k.jpg',t+'alpha_2k.png',t+'nor_gl_2k.exr',**kw); LOOK.append(l)
    with bpy.data.libraries.load(p) as (src,dst): dst.objects=[n for n in src.objects if n in names]
    for o in dst.objects: o.data.materials.clear(); o.data.materials.append(l.m); PART[o.name]=o.data
g1=[f'grass_medium_01_geonodes_{a}_LOD0' for a in ('large_a','large_b','large_c','mid_a','mid_b','mid_c','small_a')]; bring('grass_medium_01',g1,gain=0.95)
g2=[f'grass_medium_02_{a}' for a in 'abcde']; bring('grass_medium_02',g2)
dn=[f'dandelion_01_{a}_LOD1' for a in 'abcde']; bring('dandelion_01',dn); ce=[f'celandine_01_{a}_LOD0' for a in 'abcde']; bring('celandine_01',ce)
fe=[f'fern_02_{a}' for a in 'abcd']; bring('fern_02',fe,reach=0.12); ne=['nettle_plant_tall_a_LOD1','nettle_plant_tall_b_LOD1','nettle_plant_medium_a_LOD1','nettle_plant_medium_b_LOD1']; bring('nettle_plant',ne)
s4=[f'shrub_04_{a}_LOD0' for a in 'abcd']; bring('shrub_04',s4)
def acg(n,**kw): p=f'{WORK}acg/{n}/{n}_2K-JPG_'; l=Look(n,p+'Color.jpg',p+'Opacity.jpg',None,reach=0.03,ao=0.5,**kw); LOOK.append(l); return l
SEED=acg('Foliage002',gain=0.8); SEED2=acg('Foliage003',gain=0.6)
def flat(n,c): l=Look(n,flat=c,reach=0.03,ao=0.6); LOOK.append(l); return l
STEM=flat('stem',(0.10,0.17,0.035)); WHITE=flat('white',(0.62,0.64,0.55)); PINK=flat('pink',(0.42,0.10,0.24)); YEL=flat('yel',(0.62,0.42,0.012)); BLUE=flat('blue',(0.12,0.10,0.42))
def quads(name,look,cells):
    out=[]
    for i,(x0,x1,y0,y1) in enumerate(cells):
        h=1.0; w=(x1-x0)/(y1-y0); co=[];uv=[]
        for j in range(7):
            v=j/6; b=0.22*v*v
            for s in (-0.5,0.5): co.append((s*w,b,v*(1-0.06*v))); uv.append(((x0+(s+.5)*(x1-x0))/500,1-(y1+(y0-y1)*v)/500))
        lv=[];ls=[];U=[]
        for j in range(6):
            ls.append(len(lv)); 
            for a in (2*j,2*j+1,2*j+3,2*j+2): lv.append(a);U.append(uv[a])
        o=mesh(f'{name}{i}',co,ls,None,lv,U,[look],None,True); PART[f'{name}{i}']=o.data; bpy.data.objects.remove(o)
quads('seed',SEED,[(46,104,30,482),(190,232,14,480),(296,362,22,472),(420,452,8,474)]); quads('oat',SEED2,[(10,92,20,330),(100,262,40,402),(256,376,30,350),(366,484,30,408)])
rng=np.random.default_rng(3); live=[]
def put(n,x,y,s,z=0.0,sz=None,lean=0.12):
    o=bpy.data.objects.new('p',PART[n]); S.collection.objects.link(o); live.append(o)
    o.matrix_world=Matrix.Translation((x,y,z))@Matrix.Rotation(rng.uniform(0,6.283),4,'Z')@Matrix.Rotation(rng.normal(0,lean),4,'X')@Matrix.Diagonal((s,s,sz or s,1))
def blob(look,p,r,n=6,flatz=0.5):
    co=[];lv=[];ls=[]
    for j in range(4):
        a=math.pi*j/3
        for i in range(n): w=2*math.pi*i/n; co.append((p[0]+r*math.sin(a)*math.cos(w),p[1]+r*math.sin(a)*math.sin(w),p[2]+r*flatz*math.cos(a)))
    for j in range(3):
        for i in range(n): k=(i+1)%n; ls.append(len(lv)); lv+= [j*n+i,j*n+k,(j+1)*n+k,(j+1)*n+i]
    return co,lv,ls,look
def many(blobs,look):
    co=[];lv=[];ls=[]
    for c,l,s,_ in blobs: b=len(co); q=len(lv); co+=c; lv+=[a+b for a in l]; ls+=[a+q for a in s]
    live.append(mesh('b',co,ls,None,lv,[(0,0)]*len(lv),[look],None,True))
def stalk(P,r):
    co=[];lv=[];ls=[]; n=4
    for i,p in enumerate(P):
        for j in range(n): w=2*math.pi*j/n; co.append((p[0]+r*math.cos(w),p[1]+r*math.sin(w),p[2]))
    for i in range(len(P)-1):
        for j in range(n): k=(j+1)%n; ls.append(len(lv)); lv+=[i*n+j,i*n+k,(i+1)*n+k,(i+1)*n+j]
    live.append(mesh('s',co,ls,None,lv,[(0,0)]*len(lv),[STEM],None,True))
def sward(W,n,hmin,hmax,names=None,dep=0.10,inset=0.12):
    """a strip of grass: denser in the middle, so that neighbouring cards overlap without a visible edge"""
    for i in range(n):
        x=np.clip(rng.normal(0,0.30),-0.5+inset,0.5-inset)*W; nm=(names or g1+g2[:3])[rng.integers(len(names or g1+g2[:3]))]; d=PART[nm]; h=max(v.co.z for v in d.vertices)
        s=rng.uniform(hmin,hmax)*(1-0.55*(abs(x)/W*2)**2)/h; put(nm,x,rng.uniform(-dep,dep),min(s,2.6),0,s)
def bent(x,y,h,r):
    """a stalk that leans and nods; returns where it ends"""
    dx,dy=rng.normal(0,.16)*h,rng.normal(0,.06)*h; P=[(x+dx*t*t,y+dy*t*t,h*(t-0.06*t*t)) for t in (0,.25,.5,.75,1)]; stalk(P,r); return P[-1]
def umbel(x,y,h):
    top=bent(x,y,h,0.0019); B=[]; G=[]
    for q in range(rng.integers(2,4)):
        c=top
        if q:
            m=(x+(top[0]-x)*.36,y,h*.58); c=(m[0]+rng.uniform(-.09,.09),y+rng.uniform(-.04,.04),h*rng.uniform(0.76,0.95)); stalk([m,((m[0]+c[0])/2+(c[0]-m[0])*.2,c[1],(m[2]+c[2])/2),c],0.0012)
        R=rng.uniform(0.026,0.045)
        for k in range(rng.integers(9,13)):
            a=rng.uniform(0,6.28); r=R*math.sqrt(rng.random()); e=(c[0]+r*math.cos(a),c[1]+r*math.sin(a),c[2]+0.024-r*0.3); stalk([c,e],0.0005)
            for w in range(7): B.append(blob(WHITE,(e[0]+rng.normal(0,.0036),e[1]+rng.normal(0,.0036),e[2]+rng.normal(0,.0012)),rng.uniform(0.0012,0.0024),5,0.7))
    many(B,WHITE)
def daisy(x,y,h,look=WHITE,r=0.011,eye=True):
    e=bent(x,y,h,0.0009); B=[]; n=11 if eye else 5; t=rng.normal(0,.5)
    for i in range(n):
        a=2*math.pi*i/n; B.append(blob(look,(e[0]+r*.62*math.cos(a),e[1]+r*.62*math.sin(a),e[2]+(r*.5*math.sin(a)*t)+(0 if eye else r*.25)),r*(.2 if eye else .5),5,0.5))
        if eye: B.append(blob(look,(e[0]+r*.9*math.cos(a),e[1]+r*.9*math.sin(a),e[2]+(r*.75*math.sin(a)*t)),r*.2,5,0.5))
    many(B,look)
    if eye: many([blob(YEL,(e[0],e[1],e[2]+0.001),r*0.4,6,0.6)],YEL)
def head(x,y,h,look,r):
    e=bent(x,y,h,0.0011); many([blob(look,(e[0]+rng.normal(0,r*.45),e[1]+rng.normal(0,r*.45),e[2]+rng.normal(0,r*.45)),r*rng.uniform(.22,.4),5,1.2) for i in range(26)],look)
def cell(k,W,H,px,f,top=False):
    if only and k not in only: return
    f(); 
    if top: shoot(WORK+'cards/'+k,LOOK,(1,0,0),(0,1,0),(0,0,0),W,H,round(px*K),SAMPLES)
    else: shoot(WORK+'cards/'+k,LOOK,(1,0,0),(0,0,1),(0,0,H/2),W,H,round(px*K),SAMPLES)
    for o in live: bpy.data.objects.remove(o)
    live.clear(); print('done',k,flush=True)
R=lambda a,b:rng.uniform(a,b); X=lambda W:np.clip(rng.normal(0,.26),-.42,.42)*W
def tall(seeds):
    sward(0.8,70,0.22,0.42)
    for i in range(seeds): put(f"seed{rng.integers(4)}" if rng.random()<.6 else f"oat{rng.integers(4)}",X(.8),R(-.06,.06),R(0.38,0.56),0,None,0.10)
cell('tall0',.8,.6,512,lambda:tall(7)); cell('tall1',.8,.6,512,lambda:tall(2))
def cow():
    sward(0.8,55,0.18,0.34)
    for i in range(8): umbel(X(.8),R(-.05,.05),R(0.34,0.56))
cell('umbel',.8,.6,512,cow)
def nettles():
    for i in range(22): put(ne[rng.integers(4)],X(.8),R(-.1,.1),R(1.9,2.7))
    sward(0.8,14,0.15,0.25)
cell('nettle',.8,.6,512,nettles)
cell('grass0',.8,.4,512,lambda:sward(.8,80,.13,.30)); cell('grass1',.8,.4,512,lambda:sward(.8,60,.10,.24,g1))
def yellow():
    sward(.8,55,.10,.22)
    for i in range(6): put(dn[rng.integers(2)],X(.8),R(-.08,.02),R(1.3,1.9))
    for i in range(16): daisy(X(.8),R(-.1,.0),R(.13,.30),YEL,0.0095,False)
cell('yellow',.8,.4,512,yellow)
def mixed():
    sward(.8,60,.09,.21)
    for i in range(11): daisy(X(.8),R(-.1,.03),R(.10,.24))
    for i in range(8): head(X(.8),R(-.1,.02),R(.10,.24),PINK,0.0085)
    for i in range(3):
        x=X(.8); h=R(.18,.28); y=R(-.1,.02)
        for q in range(5): head(x,y,h-.011*q,BLUE,0.0045) if q==0 else many([blob(BLUE,(x+rng.normal(0,.004),y,(h-.011*q)*.95),0.004,5,1.0)],BLUE)
cell('mixed',.8,.4,512,mixed)
cell('fern',1.1,.55,512,lambda:(put('fern_02_b',0,0,1.05,0,None,0.0),put('fern_02_a',.1,-.1,1.0,0,None,0.0))); cell('ferntop',1.0,1.0,384,lambda:put('fern_02_b',0,0,1.0,0,None,0.0),True)
def shrub():
    for i in range(26): put(s4[rng.integers(4)],X(.7),R(-.1,.1),R(1.4,2.3))
cell('shrub',.8,.6,512,shrub)
cell('short',.8,.2,512,lambda:sward(.8,95,.05,.12,g1))
def herb():
    for i in range(34): put(ce[rng.integers(5)],X(.8),R(-.12,.12),R(.8,1.25))
cell('herb',.8,.4,512,herb)
