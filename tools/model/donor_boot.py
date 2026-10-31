"""Four-panel leather gear gaiter, guided by studio interior photo 11.

Metres, X forward/Y left/Z up. The hem remains fixed; the viewer flexes the
upper surface with the gear lever instead of rotating the whole console flange.
"""
import numpy as np
from donor_cabin import Parts, tube

BASE_Z = .509
TOP_Z = .6124
NECK = np.array([.1354, .0187, TOP_Z])


def gear_boot():
    rows, segments = 41, 96
    t = np.linspace(0, 1, rows)[:, None]
    angle = np.arange(segments)[None, :] * 2*np.pi/segments

    def surface(t, angle):
        blend = t*t*(3-2*t)
        power = .47 + .53*blend
        hx = .009 + .077*(1-t)**1.75
        hy = .009 + .045*(1-t)**1.55
        # Broad gathered folds fade into the clamped hem and narrow neck.
        # Keep wrinkles in geometry; the leather scan supplies only fine grain.
        envelope = np.sin(np.pi*t)**1.5 * np.exp(-1.6*t)
        folds = envelope*(.010*np.cos(4*angle+.55*np.sin(3*np.pi*t))
                 + .004*np.sin(7*np.pi*t+1.2*np.cos(2*angle)))
        c, s = np.cos(angle), np.sin(angle)
        x = .138 + (NECK[0]-.138)*blend + (hx+folds)*np.sign(c)*abs(c)**power
        y = .008 + (NECK[1]-.008)*blend + (hy+folds)*np.sign(s)*abs(s)**power
        z = BASE_Z+(TOP_Z-BASE_Z)*t + .002*envelope*np.sin(4*angle+.4)
        return np.stack(np.broadcast_arrays(x,y,z), axis=-1)

    grid = surface(t, angle)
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
    shell=np.concatenate([v,v-n*.0012]);sn=np.concatenate([n,-n])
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
        outward=path[:,:2]-np.column_stack([np.full(rows,NECK[0]),np.full(rows,NECK[1])])
        outward/=np.maximum(np.linalg.norm(outward,axis=1,keepdims=True),1e-9)
        path[:,:2]+=outward*.0005
        thread=surface(t,theta+.027).reshape(-1,3);thread[:,:2]+=outward*.0008
        parts.seam(path,thread_path=thread,radius=.00065)
    parts.add('piping',tube(grid[0],.0016,closed=True,sides=10))
    parts.add('piping',tube(grid[-1],.0008,closed=True,sides=10))
    return parts.result()
