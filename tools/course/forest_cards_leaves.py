"""Leafy boughs of beech, maple and hazel on cards. The leaves are photographs by ambientCG (CC0), folded at the
rib and set along generated twigs. Usage: forest_cards.py.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from forest_cards import *
PX=int(REST[0]); only=set(REST[1:])
clear(); setup()
def leafset(n,gain,ao=0.7): p=f'{WORK}acg/{n}/{n}_2K-JPG_'; return Look(n,p+'Color.jpg',p+'Opacity.jpg',p+'NormalGL.jpg',gain=gain,reach=0.14,ao=ao,bump=0.8)
wood=Look('wood',flat=(0.075,0.055,0.04),reach=0.05,ao=0.5)
BEECH=leafset('LeafSet024',0.62); MAPLE=leafset('LeafSet010',0.52); HAZEL=leafset('LeafSet014',0.42)
# leaves in the photos: x0 x1 y0 y1 of the box, x of the stalk's foot, in 500ths, y down
CELLS={'beech':(BEECH,[(cx-68,cx+68,r,r+163,cx) for cx in (92,254,418) for r in (4,170,336)],0.085),
 'maple':(MAPLE,[(33,238,18,236,107),(283,456,18,232,373),(36,226,246,492,142),(298,456,246,490,356)],0.145),
 'hazel':(HAZEL,[(28,132,24,250,85),(194,312,12,234,243),(362,474,22,230,414),(30,152,272,482,95),(200,318,262,484,262),(358,470,266,486,421)],0.095)}
LEAF={}
def leaves(kind):
    if kind in LEAF: return LEAF[kind]
    look,cells,size=CELLS[kind]; out=[]
    for i,(x0,x1,y0,y1,f) in enumerate(cells):
        h=(y1-y0); nx,ny=5,6; co=[];uv=[]
        for j in range(ny):
            for k in range(nx):
                u,v=x0+(x1-x0)*k/(nx-1), y1-h*j/(ny-1); X=(y1-v)/h; Y=(u-f)/h
                co.append((X,-Y,0.35*abs(Y)-0.42*X*X*0.5+0.03*math.sin(9*X+i)))              # folded at the rib, tip hanging
                uv.append((u/500,1-v/500))
        lv=[];ls=[];U=[]
        for j in range(ny-1):
            for k in range(nx-1):
                ls.append(len(lv)); 
                for a in (j*nx+k+1,j*nx+k,(j+1)*nx+k,(j+1)*nx+k+1): lv.append(a); U.append(uv[a])
        o=mesh(f'{kind}{i}',co,ls,None,lv,U,[look],None,True); out.append(o.data); bpy.data.objects.remove(o)
    LEAF[kind]=(out,size); return LEAF[kind]
live=[]; rng=np.random.default_rng(1)
def leaf(kind,p,dirn,up,s):
    L,size=leaves(kind); f=Vector(dirn).normalized(); u=Vector(up); y=u.cross(f)
    if y.length<1e-3: y=Vector((0,1,0)).cross(f)
    y.normalize(); M=Matrix((f,y,f.cross(y))).transposed().to_4x4(); w=size*s*rng.uniform(0.72,1.15)
    o=bpy.data.objects.new('l',L[rng.integers(len(L))]); S.collection.objects.link(o); o.matrix_world=Matrix.Translation(Vector(p))@M@Matrix.Rotation(rng.normal(0,0.35),4,'X')@Matrix.Scale(w,4); live.append(o)
def tube(P,R,n=5):
    P=np.asarray(P,float); co=[];lv=[];ls=[]
    for i,(p,r) in enumerate(zip(P,R)):
        t=P[min(i+1,len(P)-1)]-P[max(i-1,0)]; t/=np.linalg.norm(t)+1e-9; a=np.cross(t,[0,0,1]); a=a/np.linalg.norm(a) if np.linalg.norm(a)>.1 else np.array([0,1.,0]); b=np.cross(t,a)
        for j in range(n): w=2*np.pi*j/n; co.append(p+r*(np.cos(w)*a+np.sin(w)*b))
    for i in range(len(P)-1):
        for j in range(n):
            ls.append(len(lv)); k=(j+1)%n; lv+= [i*n+j,i*n+k,(i+1)*n+k,(i+1)*n+j]
    live.append(mesh('t',co,ls,None,lv,[(0,0)]*len(lv),[wood],None,True))
def rot(d,a):
    c,s=math.cos(a),math.sin(a); return np.array([d[0]*c-d[1]*s,d[0]*s+d[1]*c,d[2]])
def twig(kind,p,d,l,r,z=0.0):
    """a leafy shoot in the plane of the branch"""
    gap={'beech':0.034,'maple':0.062,'hazel':0.042}[kind]; n=max(3,int(l/gap)); P=[np.array(p,float)]; d=np.array(d,float); d/=np.linalg.norm(d); sg=1
    for i in range(n):
        d=rot(d,sg*0.12+rng.normal(0,0.05)); d[2]+=rng.normal(-0.01,0.03); d/=np.linalg.norm(d); P.append(P[-1]+d*l/n); sg=-sg
        up=(rng.normal(0,.28),rng.normal(0,.28),1)
        if kind=='maple':
            if i<1: continue
            for q in (-1,1):
                a=rot(d,q*rng.uniform(0.6,1.25)); a[2]+=rng.uniform(-0.45,0.25); leaf(kind,P[-1],a,up,rng.uniform(0.6,1.1))
        else:
            a=rot(d,-sg*rng.uniform(0.6,1.05)); a[2]+=rng.uniform(-0.3,0.15); leaf(kind,P[-1],a,up,rng.uniform(0.75,1.1))
    leaf(kind,P[-1],d,(0,0,1),1.0); tube(P,np.linspace(r,0.0012,len(P)))
def frond(kind,seed,L=1.6,H=0.8,dense=1.0,layers=2):
    global rng; rng=np.random.default_rng(seed)
    for lay in range(layers):
        z=-0.10*lay; n=14; x=np.linspace(0,L*0.86,n); y=0.05*np.sin(x*rng.uniform(2,5)+rng.uniform(0,6)); y-=y[0]; y+=lay*rng.uniform(-0.12,0.12)*x
        P=np.c_[x,y,z*np.minimum(1,x*3)+0.02*np.sin(x*3)]; tube(P,np.linspace(0.011 if lay==0 else 0.007,0.002,n)); at=lambda s:np.array([np.interp(s,x,P[:,i]) for i in range(3)])
        s=0.10; sg=1 if lay==0 else -1
        while s<L*0.80:
            t=s/L; l=(0.12+0.27*math.sin(math.pi*min(1,t*0.92+0.10)))*rng.choice([.55,.8,1.0,1.18])*rng.uniform(0.85,1.12)*(H/0.8)*(0.86 if kind=='maple' else 1); an=sg*math.radians(58-26*t+rng.uniform(-10,10))
            twig(kind,at(s),(math.cos(an),math.sin(an),rng.uniform(-0.25,0.12)),l,0.004); sg=-sg; s+=rng.uniform(0.055,0.095)/dense*(1.5 if kind=='maple' else 1)
        twig(kind,at(L*0.82),(1,0,-0.05),L*0.09,0.003)
JOBS={'beech0':lambda:frond('beech',3,dense=.80,layers=2),'beech1':lambda:frond('beech',4,dense=.62,layers=2),'beech2':lambda:frond('beech',8,dense=.72,layers=3),
 'maple0':lambda:frond('maple',5,dense=.95,layers=2),'maple1':lambda:frond('maple',6,dense=.80,layers=2),'hazel0':lambda:frond('hazel',7,dense=.9,layers=2)}
for k,f in JOBS.items():
    if only and k not in only: continue
    f(); shoot(WORK+'cards/'+k,[wood,BEECH,MAPLE,HAZEL],(1,0,0),(0,1,0),(0.93,0.05,0),1.9,0.95,PX,SAMPLES)
    for o in live: bpy.data.objects.remove(o)
    live.clear(); print('done',k,flush=True)
