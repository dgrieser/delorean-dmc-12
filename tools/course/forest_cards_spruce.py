"""Branches of Norway spruce on cards, put together from the twigs of Poly Haven's fir_tree_01 (CC0).

With `fir` instead of a size: only write the scanned tree's mesh to <work dir>/fir.npz, for forest_sprays.py,
which cuts the twigs out of it. Usage and order of the steps: forest_cards.py.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from forest_cards import *
from mathutils import Euler, Quaternion
TX=WORK+'ph/fir_tree_01/textures/fir_tree_01_'
if REST[0]=='fir':
    with bpy.data.libraries.load(WORK+'ph/fir_tree_01/fir_tree_01.blend') as (src,dst): dst.objects=['fir_tree_01_a_LOD0']
    m=dst.objects[0].data
    n=len(m.vertices); co=np.empty(n*3,np.float32); m.vertices.foreach_get('co',co)
    nl=len(m.loops); lv=np.empty(nl,np.int32); m.loops.foreach_get('vertex_index',lv)
    A=m.attributes['UVMap']; k=3 if A.data_type=='FLOAT_VECTOR' else 2; uv=np.empty(nl*k,np.float32); A.data.foreach_get('vector',uv); uv=uv.reshape(-1,k)[:,:2]
    np_=len(m.polygons); ls=np.empty(np_,np.int32); lt=np.empty(np_,np.int32); mi=np.empty(np_,np.int32)
    m.polygons.foreach_get('loop_start',ls); m.polygons.foreach_get('loop_total',lt); m.polygons.foreach_get('material_index',mi)
    np.savez(WORK+'fir.npz',co=co.reshape(-1,3),lv=lv,uv=uv.reshape(-1,2),ls=ls,lt=lt,mi=mi,mats=[x.name for x in m.materials])
    sys.exit()
PX=int(REST[0]); only=set(REST[1:])
clear(); setup()
bark=Look('bark',TX+'bark_diff_2k.png',None,TX+'bark_nor_gl_2k.png',gain=1.3); twig=Look('twig',TX+'twig_diff_2k.png',TX+'twig_alpha_2k.png',TX+'twig_nor_gl_2k.png',reach=0.16,ao=0.8)
d=np.load(WORK+'sprays.npz'); SP=[]
for i in range(7):
    lt=d[f's{i}_lt']; o=mesh(f'spray{i}',d[f's{i}_co'],np.r_[0,np.cumsum(lt)[:-1]],lt,d[f's{i}_lv'],d[f's{i}_uv'],[bark,twig],d[f's{i}_mi']); SP.append(o.data); bpy.data.objects.remove(o)
rng=np.random.default_rng(5); live=[]
def put(k,p,dirn,length,roll=0.0,wide=1.0):
    """a spray of the given length, growing from p along dirn"""
    q=Vector((1,0,0)).rotation_difference(Vector(dirn).normalized())
    # keep its flat side up
    M=q.to_matrix().to_4x4(); y=M@Vector((0,1,0)); f=Vector(dirn).normalized(); up=Vector((0,0,1)); side=up.cross(f)
    if side.length>0.05:
        side.normalize(); M=Matrix((f,side,f.cross(side))).transposed().to_4x4()
    M=Matrix.Translation(Vector(p))@M@Matrix.Rotation(roll,4,'X')@Matrix.Diagonal((length,length*wide,length*wide,1))
    o=bpy.data.objects.new('i',SP[k]); S.collection.objects.link(o); o.matrix_world=M; live.append(o)
def tube(P,R,n=6):
    P=np.asarray(P,float); co=[];uv=[];lv=[];ls=[]
    for i,(p,r) in enumerate(zip(P,R)):
        t=P[min(i+1,len(P)-1)]-P[max(i-1,0)]; t/=np.linalg.norm(t); a=np.cross(t,[0,0,1]); a=a/np.linalg.norm(a) if np.linalg.norm(a)>.1 else np.array([0,1.,0]); b=np.cross(t,a)
        for j in range(n): w=2*np.pi*j/n; co.append(p+r*(np.cos(w)*a+np.sin(w)*b))
    for i in range(len(P)-1):
        for j in range(n):
            ls.append(len(lv)); k=(j+1)%n
            for x,yy in ((i,j),(i,k),(i+1,k),(i+1,j)): lv.append(x*n+yy); uv.append((yy/n*0.3+(0.3 if yy==0 and j==n-1 else 0),x*0.09))
    o=mesh('tube',co,ls,None,lv,uv,[bark],None,True); live.append(o)
def wipe():
    for o in live: bpy.data.objects.remove(o)
    live.clear()
def frond(seed,L=3.2,dense=1.0,hang=False):
    global rng; rng=np.random.default_rng(seed)
    n=12; x=np.linspace(0,L*0.93,n); wig=0.05*np.sin(np.linspace(0,rng.uniform(3,6),n)+rng.uniform(0,6)); wig-=wig[0]
    ax=np.c_[x,wig,0.02*np.sin(x*2)] if not hang else np.c_[x,wig*0.3,wig-0.10*np.sin(x/L*np.pi)*1.4]
    tube(ax,np.linspace(0.026,0.006,n))
    at=lambda s:np.array([np.interp(s,x,ax[:,i]) for i in range(3)])
    s=0.30*L/3.2; sg=1
    while s<L*0.83:
        t=s/L; l=(0.20+0.55*np.sin(np.pi*min(1,(t*0.95+0.16)))**0.75)*(L/3.2)*rng.uniform(0.75,1.12)
        if hang:
            pit=np.radians(rng.uniform(52,98)); az=rng.uniform(-0.9,0.9); dr=(math.cos(pit)*math.cos(az)+0.12,math.cos(pit)*math.sin(az),-math.sin(pit)); put(rng.integers(7),at(s),dr,l*rng.uniform(0.8,1.5),rng.uniform(-0.8,0.8),rng.uniform(0.5,0.75))
            if rng.random()<0.3: put(rng.integers(7),at(s),(0.8,rng.uniform(-.8,.8),rng.uniform(-0.1,0.35)),l*0.42,rng.uniform(-1,1),0.8)
            s+=rng.uniform(0.09,0.17)/dense*(L/3.2)
        else:
            an=np.radians(62-30*t+rng.uniform(-9,9)); pit=np.radians(rng.uniform(4,30)); dr=(math.cos(an)*math.cos(pit),sg*math.sin(an)*math.cos(pit),-math.sin(pit)); put(rng.integers(7),at(s),dr,l,rng.uniform(-0.45,0.45),rng.uniform(0.55,0.8))
            if rng.random()<0.15: put(rng.integers(7),at(s)+[0,0,0.03],(0.9,rng.uniform(-.5,.5),0.1),l*0.5,rng.uniform(-0.4,0.4))
            sg=-sg; s+=rng.uniform(0.07,0.13)/dense*(L/3.2)
    e=at(L*0.78)
    put(rng.integers(7),e,(1,0.0,-0.05 if not hang else -0.15),L*0.20,0.0); put(rng.integers(7),at(L*0.70),(1,0.25,0),L*0.19); put(rng.integers(7),at(L*0.72),(1,-0.25,0),L*0.19)
def leader(seed,h=2.4):
    """top of a tree: whorls that rise, shorter towards the tip"""
    global rng; rng=np.random.default_rng(seed); tube([(0,0,0),(0,0,h*0.5),(0.01,0,h*0.97)],[0.03,0.018,0.005])
    z=0.05
    while z<h*0.93:
        t=z/h; l=0.50*(1-t)**0.8+0.08
        for a in np.arange(5)*2*np.pi/5+rng.uniform(0,6): 
            p=np.radians(8+38*t+rng.uniform(-8,8)); put(rng.integers(7),(0,0,z+rng.uniform(-.05,.05)),(math.cos(a)*math.cos(p),math.sin(a)*math.cos(p),math.sin(p)),l*rng.uniform(.8,1.15))
        z+=0.17+0.12*(1-t)
    put(1,(0,0,h*0.86),(0.02,0,1),h*0.14,0,0.6)
def dead(seed):
    """bare lower branch: bark, broken side twigs, a few grey needles left"""
    global rng; rng=np.random.default_rng(seed); n=12; x=np.linspace(0,2.9,n); y=0.06*np.sin(x*2.1+seed); y-=y[0]; ax=np.c_[x,y,0*x]; tube(ax,np.linspace(0.022,0.004,n))
    s=0.4; sg=1
    while s<2.8:
        p=np.array([np.interp(s,x,ax[:,i]) for i in range(3)]); l=rng.uniform(0.15,0.42); a=sg*np.radians(rng.uniform(35,70)); d=np.array([math.cos(a),math.sin(a),0]); m=p+d*l*.5+[0,rng.normal(0,.02),0]; e=p+d*l+[rng.uniform(0,.06),0,0]
        tube([p,m,e],[0.006,0.004,0.002],4)
        for q in range(rng.integers(1,4)): t=rng.uniform(.3,.98); w=p+(m-p)*2*t if t<.5 else m+(e-m)*(2*t-1); b=a+rng.choice([-1,1])*rng.uniform(.5,1); tube([w,w+np.array([math.cos(b),math.sin(b),0])*rng.uniform(.06,.16)],[0.0025,0.0012],4)
        s+=rng.uniform(0.10,0.24); sg=-sg
def clump(seed):
    """several layers of branches seen from the side: one card for a whole piece of a distant tree"""
    global rng; rng=np.random.default_rng(seed)
    for z,x0,az,sc in ((1.38,.1,.2,.60),(1.30,.5,-.7,.7),(1.05,0,-.35,.82),(.95,.3,.6,.85),(.72,0,.1,.93),(.62,.2,-.6,.95),(.42,.0,.45,.95),(.30,.4,-.2,.8)):
        c=np.array([x0,0,z]); L=2.9*sc; s=.25
        d=np.array([math.cos(az),math.sin(az),-0.12]); tube([c,c+d*L*.5+[0,0,-.03],c+d*L*.95+[0,0,.05]],[0.02,0.012,0.004])
        while s<L*.95:
            t=s/L; p=c+d*s; l=(.22+.5*math.sin(math.pi*min(1,t*.9+.15)))*rng.uniform(.7,1.15)*sc; pit=math.radians(rng.uniform(15,75)); b=az+rng.choice([-1,1])*rng.uniform(.3,1.1)
            put(rng.integers(7),p,(math.cos(b)*math.cos(pit),math.sin(b)*math.cos(pit),-math.sin(pit)),l,rng.uniform(-.6,.6)); s+=rng.uniform(.10,.17)
JOBS={
 'top0':lambda:frond(11,dense=0.62), 'top1':lambda:frond(12,dense=0.45), 'top2':lambda:frond(17,dense=0.72),
 'hang0':lambda:frond(21,hang=True,dense=0.7), 'hang1':lambda:frond(22,hang=True,dense=0.58),
 'small0':lambda:frond(31,L=1.3,dense=0.72), 'small1':lambda:frond(32,L=1.3,dense=0.55), 'lead0':lambda:leader(41), 'lead1':lambda:leader(42),'dead0':lambda:dead(51),'clump0':lambda:clump(61)}
for k,f in JOBS.items():
    if only and k not in only: continue
    f(); L=1.3 if k[:2]=='sm' else 3.2; o=WORK+'cards/'+k
    if k[:3]=='top' or k[:2]=='sm': shoot(o,[bark,twig],(1,0,0),(0,1,0),(L/2,0,0),L,L/2,round(PX*(0.5 if L<2 else 1)),SAMPLES)
    elif k[:4]=='dead': shoot(o,[bark,twig],(1,0,0),(0,1,0),(1.6,0,0),3.2,.8,PX,SAMPLES)
    elif k[:4]=='clum': shoot(o,[bark,twig],(1,0,0),(0,0,1),(1.6,0,.8),3.2,1.6,PX,SAMPLES)
    elif k[:4]=='hang': shoot(o,[bark,twig],(1,0,0),(0,0,1),(1.6,0,-0.5),3.2,1.6,PX,SAMPLES)
    else: shoot(o,[bark,twig],(1,0,0),(0,0,1),(0,0,1.2),1.2,2.4,PX//4,SAMPLES)
    wipe(); print('done',k,flush=True)
