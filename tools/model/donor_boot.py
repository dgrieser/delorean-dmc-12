"""Four-panel leather gear gaiter, guided by studio interior photo 11.

Metres, X forward/Y left/Z up. The hem remains fixed; the viewer flexes the
upper surface with the gear lever instead of rotating the whole console flange.
"""
import numpy as np
import json
from pathlib import Path
from donor_cabin import Parts, tube

BASE_Z = .509
TOP_Z = .6124
NECK = np.array([.1354, .0187, TOP_Z])


def gear_boot(rows=129, segments=96, raw=False):
    t = np.linspace(0, 1, rows)[:, None]
    angle = np.arange(segments)[None, :] * 2*np.pi/segments

    # Meridional cloth path runs down beneath each lip before rising again.
    # Unlike a height field this can form a true overlapping fold with an underside.
    # Extra length belongs to the broad skirt; the inner return stays low so
    # relaxation gathers the side panels without raising a cuff around the lever.
    profile = np.array([
        [1.00, .00], [.96, .08], [.80, .20], [.65, .19],
        [.58, .10], [.69, .04], [.75, .025], [.67, -.025],
        [.52, -.07], [.40, .01], [.40, .13], [.34, .17],
        [.30, .08], [.34, .01], [.25, -.035], [.15, .035],
        [.12, .20], [.10, .37], [.065, .63], [0, 1.00]])

    def surface(t, angle):
        u = np.clip(t, 0, 1)*(len(profile)-1)
        i = np.minimum(u.astype(int),len(profile)-2)
        f = u-i
        p0=profile[np.maximum(i-1,0)];p1=profile[i]
        p2=profile[i+1];p3=profile[np.minimum(i+2,len(profile)-1)]
        f=f[...,None]
        path=.5*((2*p1)+(-p0+p2)*f+(2*p0-5*p1+4*p2-p3)*f*f
                 +(-p0+3*p1-3*p2+p3)*f*f*f)
        r, height=path[...,0],path[...,1]
        blend=t*t*(3-2*t)
        envelope=np.sin(np.pi*t)**1.3
        # Four sewn panels buckle at different heights. Narrow crease pockets
        # interrupt the long folds without inflating the neck or outer envelope.
        warp=.007*envelope*np.sin(2*angle+.7)+.004*envelope*np.sin(3*angle-5*t)
        gather=1 + .10*envelope*np.sin(5*angle+4*t)
        hx=.009+.077*r*gather
        hy=.009+.045*r*gather
        power=.45+.55*blend
        c,s=np.cos(angle),np.sin(angle)
        x=.138+(NECK[0]-.138)*blend+.003*envelope+(hx)*np.sign(c)*abs(c)**power
        y=.008+(NECK[1]-.008)*blend-.002*envelope+(hy)*np.sign(s)*abs(s)**power
        z=BASE_Z+(TOP_Z-BASE_Z)*height+warp
        return np.stack(np.broadcast_arrays(x,y,z),axis=-1)

    baked = Path(__file__).with_name('gear_boot_cloth.json')
    if not raw and not baked.exists():
        raise FileNotFoundError('Run Blender with tools/model/bake_gear_boot.py first')
    if not raw:
        data=json.loads(baked.read_text())
        nr,nc=data['rows'],data['cols']
        cloth=np.asarray(data['vertices']).reshape(nr,nc,3)
        def cubic(a,b,c,d,u):
            u=u[...,None]
            return .5*(2*b+(-a+c)*u+(2*a-5*b+4*c-d)*u*u+(-a+3*b-3*c+d)*u*u*u)
        def surface(t,angle):
            row,col=np.broadcast_arrays(np.clip(t,0,1)*(nr-1),np.mod(angle,2*np.pi)/(2*np.pi)*nc)
            i,j=np.floor(row).astype(int),np.floor(col).astype(int)
            rr,cc=row-i,col-j
            strips=[]
            for offset in [-1,0,1,2]:
                r=np.clip(i+offset,0,nr-1)
                strips.append(cubic(*(cloth[r,(j+k)%nc] for k in [-1,0,1,2]),cc))
            return cubic(*strips,rr)

    grid = surface(t, angle)
    if raw:
        return grid
    da = np.roll(grid,-1,axis=1)-np.roll(grid,1,axis=1)
    dt = np.gradient(grid,axis=0)
    normals = np.cross(da,dt)
    normals /= np.linalg.norm(normals,axis=-1,keepdims=True)
    v = grid.reshape(-1,3); n = normals.reshape(-1,3); count = len(v)
    f=[]
    for i in range(rows-1):
        for j in range(segments):
            a=i*segments+j; b=i*segments+(j+1)%segments
            c=b+segments; d=a+segments
            f.extend([(a,b,c),(a,c,d)])
    f=np.asarray(f)
    shell=np.concatenate([v,v-n*.0008]);sn=np.concatenate([n,-n])
    faces=np.concatenate([f,f[:,::-1]+count])
    parts=Parts()
    parts.add('leather',(shell[faces].reshape(-1,3),sn[faces].reshape(-1,3)))
    # Close the thin leather's hem and collar, preserving the neck aperture.
    walls=[]
    for row, reverse in [(0,False),(rows-1,True)]:
        for j in range(segments):
            a=row*segments+j;b=row*segments+(j+1)%segments
            pair=[(a,b+count,b),(a,a+count,b+count)]
            walls.extend([tri[::-1] for tri in pair] if reverse else pair)
    tri=shell[np.asarray(walls)];wn=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0])
    wn/=np.maximum(np.linalg.norm(wn,axis=1,keepdims=True),1e-12)
    parts.add('leather',(tri.reshape(-1,3),np.repeat(wn,3,axis=0)))
    # Four panel seams meet below the knob. A rolled hem hides the retaining ring.
    for theta in np.pi/4+np.arange(4)*np.pi/2:
        path=surface(t,theta).reshape(-1,3)
        angular=surface(t,theta+.001).reshape(-1,3)-surface(t,theta-.001).reshape(-1,3)
        along=np.gradient(path,axis=0)
        normal=np.cross(angular,along)
        normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-9)
        path+=normal*.00035
        thread=surface(t,theta+.027).reshape(-1,3)+normal*.00055
        parts.seam(path,thread_path=thread,radius=.00045)
    parts.add('piping',tube(grid[0],.0014,closed=True,sides=10))
    parts.add('piping',tube(grid[-1],.0008,closed=True,sides=10))
    return parts.result()


def cut_boot_opening(vertices, normals, uv):
    """Subtract the rounded boot aperture from the console deck's triangle soup."""
    a=np.arange(32)*2*np.pi/32
    rim=np.column_stack([.138+.083*np.sign(np.cos(a))*abs(np.cos(a))**.44,
                         .008+.051*np.sign(np.sin(a))*abs(np.sin(a))**.44])
    planes=[]
    for p,q in zip(rim,np.roll(rim,-1,axis=0)):
        e=q-p;n=np.array([-e[1],e[0],0]);n/=np.linalg.norm(n)
        planes.append((n,-np.dot(n[:2],p)))
    planes.extend([(np.array([0,0,1]),-.474),(np.array([0,0,-1]),.513)])
    result=[]
    for tri in np.column_stack([vertices,normals,uv]).reshape(-1,3,8):
        pending=tri
        for normal,offset in planes:
            if len(pending)<3:break
            distances=pending[:,:3]@normal+offset
            inside=[];outside=[]
            for i,current in enumerate(pending):
                previous=pending[i-1];d0=distances[i-1];d1=distances[i]
                if (d0>=0)!=(d1>=0):
                    crossing=previous+(current-previous)*(d0/(d0-d1))
                    inside.append(crossing);outside.append(crossing)
                (inside if d1>=0 else outside).append(current)
            if len(outside)>=3:
                result.extend([outside[0],outside[k],outside[k+1]] for k in range(1,len(outside)-1))
            pending=np.asarray(inside)
    faces=np.asarray(result)
    # The new folds cast local contact shadows onto this otherwise sparse deck.
    # Keep interpolated UVs/normals, but give that area enough vertices for AO.
    pending=faces
    refined=[]
    while len(pending):
        p=pending[:,:,:3]
        near=(p[:,:,0].max(1)>.01)&(p[:,:,0].min(1)<.27)&(p[:,:,1].max(1)>-.10)&(p[:,:,1].min(1)<.11)&(p[:,:,2].max(1)>.49)&(p[:,:,2].min(1)<.53)
        lengths=np.linalg.norm(p-np.roll(p,-1,axis=1),axis=2)
        split=near&(lengths.max(1)>.012)
        refined.append(pending[~split])
        if not split.any():break
        tri=pending[split];edge=lengths[split].argmax(1);idx=np.arange(len(tri))
        a=tri[idx,edge];b=tri[idx,(edge+1)%3];c=tri[idx,(edge+2)%3];mid=(a+b)*.5
        pending=np.concatenate([np.stack([a,mid,c],axis=1),np.stack([mid,b,c],axis=1)])
    faces=np.concatenate(refined)
    area=np.linalg.norm(np.cross(faces[:,1,:3]-faces[:,0,:3],faces[:,2,:3]-faces[:,0,:3]),axis=1)
    out=faces[area>1e-12].reshape(-1,8)
    normal=out[:,3:6];normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-12)
    return out[:,:3],normal,out[:,6:]
