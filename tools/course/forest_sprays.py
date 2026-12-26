"""Cut the twigs out of Poly Haven's scanned fir (CC0): the building blocks of the spruce branches.

usage: python3 tools/course/forest_sprays.py <work dir>
Reads <work dir>/fir.npz, writes <work dir>/sprays.npz: seven sprays, one unit long, growing along +x.
"""
import sys
import numpy as np, scipy.sparse as sp
from scipy.sparse.csgraph import connected_components as cc
from scipy.spatial import cKDTree
WORK = sys.argv[1].rstrip('/') + '/'

# which vertices belong together
d=np.load(WORK+'fir.npz'); co,lv,uv,ls,lt,mi=[d[k] for k in ('co','lv','uv','ls','lt','mi')]; print(d['mats'],np.bincount(mi),np.unique(lt,return_counts=True))
n=len(co); pid=np.repeat(np.arange(len(ls)),lt); first=lv[ls][pid]
g=sp.coo_matrix((np.ones(len(lv),np.int8),(first,lv)),shape=(n,n)); k,lab=cc(g,directed=False); print('parts',k)
mat=np.zeros(k,int); mat[lab[lv[ls]]]=mi
lo=np.full((k,3),1e9); hi=-lo
for i in range(3): np.minimum.at(lo[:,i],lab,co[:,i]); np.maximum.at(hi[:,i],lab,co[:,i])

# split the tree into its first-order branches, each with everything that grows on it
trunk=mat==1; axis=co[trunk[lab]]
# trunk axis: centre per 0.5 m of height
zs=np.arange(0,18.5,0.5); cen=np.array([axis[(axis[:,2]>=z)&(axis[:,2]<z+0.5)].mean(0)[:2] if ((axis[:,2]>=z)&(axis[:,2]<z+0.5)).any() else [0,0] for z in zs])
cx=np.interp(co[:,2],zs+.25,cen[:,0]); cy=np.interp(co[:,2],zs+.25,cen[:,1]); rad=np.hypot(co[:,0]-cx,co[:,1]-cy)
bark=np.nonzero(mat==0)[0]; vb=np.nonzero(mat[lab]==0)[0]
rmin=np.full(k,1e9); np.minimum.at(rmin,lab,rad); rmax=np.zeros(k); np.maximum.at(rmax,lab,rad)
first=[b for b in bark if rmin[b]<0.12 and rmax[b]>0.5]; print('first order',len(first),'of',len(bark))
root=np.full(k,-1); root[first]=first
# grow: a side branch belongs to the owner of the bark its nearest vertex touches
order=[b for b in bark if root[b]<0]
idx={b:np.nonzero(lab==b)[0] for b in bark}
for it in range(6):
    own=np.concatenate([idx[b] for b in bark if root[b]>=0]); t=cKDTree(co[own]); left=[]
    # points along branches are sparse: add midpoints
    for b in order:
        dd,ii=t.query(co[idx[b]]); m=dd.argmin()
        if dd[m]<(0.10+0.06*it): root[b]=root[lab[own[ii[m]]]]
        else: left.append(b)
    order=left
    if not left: break
print('unassigned side branches',len(order))
tw=np.nonzero(mat==2)[0]; cent=np.zeros((k,3)); c=np.bincount(lab,minlength=k)
for i in range(3): cent[:,i]=np.bincount(lab,co[:,i],minlength=k)/c
own=np.concatenate([idx[b] for b in bark if root[b]>=0])
# densify the bark points by midpoints to neighbours in the same part
P=[];O=[]
for b in bark:
    if root[b]<0: continue
    v=co[idx[b]]; o=np.argsort(np.linalg.norm(v-v[rad[idx[b]].argmin()],axis=1)); v=v[o]
    for a in np.linspace(0,1,8,endpoint=False): w=v[:-3]*(1-a)+v[3:]*a; P.append(w); O.append(np.full(len(w),root[b]))
P=np.concatenate(P);O=np.concatenate(O); dd,ii=cKDTree(P).query(cent[tw]); root[tw]=np.where(dd<0.35,O[ii],-1)
print('twig dist',np.percentile(dd,[50,90,99]))
for b in first:
    s=root==b; vi=s[lab]; L=rmax[b]; z=co[idx[b]][:,2]
    if (s&(mat==2)).sum()>5000: print(b,'len',round(L,2),'twigs',(s&(mat==2)).sum(),'z',z.min().round(1),z.max().round(1))

# the best tips of the densest branches
cent=(lo+hi)/2; out={}
for n,(b,cut) in enumerate([(13,1.55),(19,1.25),(27,1.2),(29,0.95),(28,1.6),(26,1.1),(2,1.3)]):
    w=co[lab==b]; r=np.hypot(w[:,0],w[:,1]); a=w[r.argmin()]; e=w[r.argmax()]; az=np.arctan2(e[1]-a[1],e[0]-a[0]); c,s=np.cos(-az),np.sin(-az); R=np.array([[c,s,0],[-s,c,0],[0,0,1]])
    ax=(w-a)@R; P0=ax[np.abs(ax[:,0]-cut)<0.18].mean(0) if (np.abs(ax[:,0]-cut)<0.18).any() else ax[np.abs(ax[:,0]-cut).argmin()]
    loc=(cent-a)@R; keep=(root==b)&(loc[:,0]>cut)&(np.linalg.norm(loc-P0,axis=1)<2.1)
    # drop needles far from the main cloud
    t=keep&(mat==2); m=np.median(loc[t],0); far=np.linalg.norm((loc-m)*[0.7,1,1.3],axis=1)>1.05; keep&=~(far&(mat==2))
    keep[b]=True
    f=np.nonzero(keep[lab[lv[ls]]])[0]; nn=lt[f]; li=np.concatenate([np.arange(x,x+y) for x,y in zip(ls[f],nn)]); vv,inv=np.unique(lv[li],return_inverse=True)
    P=(co[vv]-a)@R-P0
    # main stem before the cut goes away: squash it into the cut plane
    P[:,0]=np.maximum(P[:,0],0)
    tw=P[P[:,0]>0.05]; D=np.median(tw,0); D/=np.linalg.norm(D)
    # turn the spray's own direction onto +x
    y=np.cross([0,0,1],D); y/=np.linalg.norm(y); z=np.cross(D,y); P=P@np.array([D,y,z]).T
    L=np.percentile(P[:,0],99.5); P/=L                                              # unit length
    for k,v in dict(co=P.astype(np.float32),lv=inv.astype(np.int32),uv=uv[li],lt=nn,mi=(mi[f]==2).astype(np.int32)).items(): out[f's{n}_{k}']=v
    print(n,b,'len',L.round(2),'verts',len(P),'width',np.percentile(P[:,1],[1,99]).round(2),'thick',np.percentile(P[:,2],[1,99]).round(2))
np.savez(WORK+'sprays.npz',**out)
