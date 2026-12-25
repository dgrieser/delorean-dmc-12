"""Dashboard, steering column and hand controls, each moving part on its own pivot.

Metres, X forward / Y left / Z up, as in the other donor builders. Studio 09, 10
and 11 give the binnacle, roll, console edge and stalks; the 1982 interior photo
the handbrake; the Morges photo the dash top; the sun-visor photo the visors.
The donor's gauge plane, console fascia, deck and pedal positions stay fixed, so
the live gauges and console.js keep their mounts.

Every pivot's frame is documented in three.js axes (x, y up, z to the car's
right when unrotated), because that is what the viewer animates.
"""
from collections import defaultdict
import numpy as np
from donor_cabin import tube, seat_profile
from donor_hinges import cylinder

# ---------------------------------------------------------------- donor parts replaced here
# M_Interior components. 2-14 column, stalks and driver's lower dash; 17-18, 168
# glovebox trim; 19, 174-176 dash-top plate and speaker cards; 35-40, 42-45
# visors; 56 armrest lid (54 and 55 stay); 109-114 binnacle; 122 console;
# 124-126, 182 handbrake; 127, 137, 140-142 interior mirror.
SKIP_COMPONENTS = {2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 18, 19, 168, 174, 175, 176,
                   35, 36, 37, 38, 39, 40, 42, 43, 44, 45, 56, 109, 110, 111, 112, 113, 114, 122,
                   124, 125, 126, 182, 127, 137, 140, 141, 142}
# UV islands of the trim shell (component 0): 428 top pad with its vertical end
# walls (the roll's sweep replaces those), 554/555 passenger roll, 424/425/426/2392 driver's lower
# dash, 423/553/1621/1978 end cheeks.
SKIP_ISLANDS = {428, 554, 555, 424, 425, 426, 2392, 423, 553, 1621, 1978}
# M_GlassOpaque_Mirror component 0: the interior mirror glass.
SKIP_MIRROR = {0}


def unit(v):
    v = np.asarray(v, float)
    return v/np.linalg.norm(v)


# ---------------------------------------------------------------- surface toolkit
def soup(points, faces, uv, out, normals=None):
    """Indexed faces to triangle soup with smooth, consistently outward normals."""
    p, f = np.asarray(points, float), np.asarray(faces)
    tri = p[f]
    face_n = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
    ok = np.linalg.norm(face_n, axis=1) > 1e-13
    f, tri, face_n = f[ok], tri[ok], face_n[ok]
    if callable(out):
        reference = out(tri.mean(axis=1))
    else:
        reference = np.broadcast_to(np.asarray(out, float), face_n.shape)
    if np.sum(face_n*reference) < 0:
        f, face_n = f[:, ::-1], -face_n
    if normals is None:
        normals = np.zeros_like(p)
        for i in range(3):
            np.add.at(normals, f[:, i], face_n)
    n = normals[f]
    n = n/np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-12)
    return p[f].reshape(-1, 3), n.reshape(-1, 3), np.asarray(uv, float)[f].reshape(-1, 2)


def sheet(grid, out, wrap=False, keep=None, uv=None):
    """Smooth skin through a (rows, columns, 3) grid, with metre arc-length UVs."""
    g = np.asarray(grid, float)
    m, k = g.shape[:2]
    if uv is None:
        closed = np.concatenate([g, g[:, :1]], axis=1) if wrap else g
        du = np.linalg.norm(np.diff(closed, axis=1), axis=2).mean(axis=0)
        dv = np.linalg.norm(np.diff(g, axis=0), axis=2).mean(axis=1)
        u, v = np.r_[0, np.cumsum(du)], np.r_[0, np.cumsum(dv)]
    columns = k if wrap else k-1
    i, j = np.meshgrid(np.arange(m-1), np.arange(columns), indexing='ij')
    if keep is not None:
        i, j = i[keep], j[keep]
    i, j = i.ravel(), j.ravel()
    q = (j+1) % k
    quads = np.stack([i*k+j, i*k+q, (i+1)*k+q, (i+1)*k+j], axis=1)
    if uv is None:
        qu = np.stack([u[j], u[j+1], u[j+1], u[j]], axis=1)
        qv = np.stack([v[i], v[i], v[i+1], v[i+1]], axis=1)
        corner_uv = np.stack([qu, qv], axis=2)
    else:
        corner_uv = np.asarray(uv).reshape(-1, 2)[quads]
    p = g.reshape(-1, 3)
    faces = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    fuv = np.concatenate([corner_uv[:, [0, 1, 2]], corner_uv[:, [0, 2, 3]]])
    tri = p[faces]
    face_n = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
    reference = out(tri.mean(axis=1)) if callable(out) else np.broadcast_to(np.asarray(out, float), face_n.shape)
    if np.sum(face_n*reference) < 0:
        faces, fuv, face_n = faces[:, ::-1], fuv[:, ::-1], -face_n
    normal = np.zeros_like(p)
    for c in range(3):
        np.add.at(normal, faces[:, c], face_n)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    good = np.linalg.norm(face_n, axis=1) > 1e-13
    faces, fuv = faces[good], fuv[good]
    return p[faces].reshape(-1, 3), normal[faces].reshape(-1, 3), fuv.reshape(-1, 2)


def away(center):
    c = np.asarray(center, float)
    return lambda p: p-c


def box_uv(v, n):
    axes = np.argmax(np.abs(n.reshape(-1, 3, 3).mean(axis=1)), axis=1)
    uv = np.empty((len(v), 2))
    for axis, pair in [(0, [1, 2]), (1, [0, 2]), (2, [0, 1])]:
        mask = np.repeat(axes == axis, 3)
        uv[mask] = v[mask][:, pair]
    return uv


def merge(meshes):
    full = [(m[0], m[1], m[2] if len(m) > 2 else box_uv(m[0], m[1])) for m in meshes]
    return tuple(np.concatenate([m[i] for m in full]) for i in range(3))


def chip(center, u, v, width, height, depth, corner, bevel, steps=3, samples=4, base=True):
    """Moulded block: rounded outline, rolled front edge. `center` is the middle of
    the back face; the front face points along u x v."""
    u, v = unit(u), unit(v)
    w = np.cross(u, v)
    c = np.asarray(center, float)
    ring = []
    for sx, sy, start in [(1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)]:
        for a in np.deg2rad(np.linspace(start, start+90, samples+1)):
            ring.append((sx*(width/2-corner), sy*(height/2-corner), np.cos(a), np.sin(a)))
    ring = np.array(ring)
    k = len(ring)
    direction = ring[:, 2:3]*u+ring[:, 3:4]*v
    core = c+ring[:, :1]*u+ring[:, 1:2]*v
    rows, normals = [core+direction*corner], [direction]
    for a in np.linspace(0, np.pi/2, steps+1):
        rows.append(core+direction*(corner-bevel+bevel*np.cos(a))+w*(depth-bevel+bevel*np.sin(a)))
        normals.append(direction*np.cos(a)+w*np.sin(a))
    p, n = np.concatenate(rows), np.concatenate(normals)
    faces = []
    for i in range(len(rows)-1):
        for j in range(k):
            q = (j+1) % k
            faces += [(i*k+j, i*k+q, (i+1)*k+q), (i*k+j, (i+1)*k+q, (i+1)*k+j)]
    vv, nn = [p[np.array(faces)].reshape(-1, 3)], [n[np.array(faces)].reshape(-1, 3)]
    top = rows[-1]
    fan = np.array([(0, j, j+1) for j in range(1, k-1)])
    vv.append(top[fan].reshape(-1, 3)); nn.append(np.tile(w, (len(fan)*3, 1)))
    if base:
        vv.append(rows[0][fan[:, ::-1]].reshape(-1, 3)); nn.append(np.tile(-w, (len(fan)*3, 1)))
    vv, nn = np.concatenate(vv), np.concatenate(nn)
    area = np.linalg.norm(np.cross(vv[1::3]-vv[::3], vv[2::3]-vv[::3]), axis=1)
    good = np.repeat(area > 1e-12, 3)
    return vv[good], nn[good]


def revolve(center, axis, profile, segments=32):
    """Turned part from (radius, height) points; a repeated point keeps a sharp edge."""
    axis = unit(axis)
    a = unit(np.cross(axis, np.eye(3)[np.argmin(abs(axis))]))
    b = np.cross(axis, a)
    t = np.arange(segments)*2*np.pi/segments
    ring = np.cos(t)[:, None]*a+np.sin(t)[:, None]*b
    vv, nn = [], []
    profile = np.asarray(profile, float)
    breaks = [0]+[i+1 for i in range(len(profile)-1) if np.allclose(profile[i], profile[i+1])]+[len(profile)]
    for s, e in zip(breaks[:-1], breaks[1:]):
        part = profile[s:e]
        tangent = np.gradient(part, axis=0) if len(part) > 2 else np.repeat([part[1]-part[0]], 2, axis=0)
        normal = np.column_stack([tangent[:, 1], -tangent[:, 0]])
        normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
        p = np.asarray(center)+ring[None]*part[:, None, :1]+axis*part[:, None, 1:]
        n = ring[None]*normal[:, None, :1]+axis*normal[:, None, 1:]
        for i in range(len(part)-1):
            j = np.arange(segments); q = (j+1) % segments
            for x, y, z in [((i, j), (i, q), (i+1, q)), ((i, j), (i+1, q), (i+1, j))]:
                vv.append(np.stack([p[x], p[y], p[z]], axis=1).reshape(-1, 3))
                nn.append(np.stack([n[x], n[y], n[z]], axis=1).reshape(-1, 3))
    v, n = np.concatenate(vv), np.concatenate(nn)
    tri = v.reshape(-1, 3, 3)
    face = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
    flip = np.sum(face*n.reshape(-1, 3, 3).sum(axis=1), axis=1) < 0
    tri[flip] = tri[flip][:, ::-1]
    nt = n.reshape(-1, 3, 3); nt[flip] = nt[flip][:, ::-1]
    good = np.linalg.norm(face, axis=1) > 1e-13
    return tri[good].reshape(-1, 3), nt[good].reshape(-1, 3)


def resample(path, spacing, closed=False):
    p = np.asarray(path, float)
    if closed:
        p = np.concatenate([p, p[:1]])
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    count = max(2, int(round(d[-1]/spacing))+1)
    s = np.linspace(0, d[-1], count)
    if closed:
        s = s[:-1]
    return np.column_stack([np.interp(s, d, p[:, i]) for i in range(p.shape[1])])


def subdivide(loop, spacing):
    """Split long edges of a closed loop but keep every corner point."""
    p = np.asarray(loop, float)
    out = []
    for a, b in zip(p, np.roll(p, -1, axis=0)):
        k = max(1, int(np.ceil(np.linalg.norm(b-a)/spacing)))
        out += [a+(b-a)*i/k for i in range(k)]
    return np.array(out)


def smooth_path(points, spacing, closed=False):
    """Catmull-Rom curve through the points, evenly resampled."""
    p = np.asarray(points, float)
    q = np.concatenate([p[-1:], p, p[:2]]) if closed else np.concatenate([2*p[:1]-p[1:2], p, 2*p[-1:]-p[-2:-1]])
    out = []
    t = np.linspace(0, 1, 12, endpoint=False)[:, None]
    for i in range(1, len(q)-2):
        a, b, c, d = q[i-1], q[i], q[i+1], q[i+2]
        out.append(.5*(2*b+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t**3))
    out = np.concatenate(out+([] if closed else [q[-2:-1]]))
    return resample(out, spacing, closed)


def stitches(path, normal, pitch=.0052, length=.0036, radius=.00048, closed=False):
    """Sewing thread: a flat-bottomed grain per stitch, eight triangles each.

    Nothing dips into the leather, so the vertex AO bake does not blacken it.
    """
    p = np.asarray(path, float)
    n = np.broadcast_to(np.asarray(normal, float), p.shape)
    if closed:
        p, n = np.concatenate([p, p[:1]]), np.concatenate([n, n[:1]])
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    s = np.arange(pitch/2, d[-1]-length/2, pitch)
    at = lambda q, x: np.column_stack([np.interp(x, d, q[:, i]) for i in range(3)])
    up = at(n, s); up /= np.linalg.norm(up, axis=1, keepdims=True)
    lift = up*radius*.35
    a, b = at(p, s-length/2)+lift, at(p, s+length/2)+lift
    along = b-a; along /= np.linalg.norm(along, axis=1, keepdims=True)
    side = np.cross(along, up)
    ends = []
    for q, back in [(a, along), (b, -along)]:
        m = q+back*length*.24
        ends.append((m+side*radius, m+up*radius*1.05, m-side*radius))
    ns, nt = .85*side+.53*up, up
    tris, norms = [], []
    for q, e, out in [(a, ends[0], -along), (b, ends[1], along)]:
        tip = .6*out+.8*up
        for x, y, nx, ny in [(e[0], e[1], ns, nt), (e[1], e[2], nt, ns-1.7*side)]:
            tris.append(np.stack([q, x, y], axis=1)); norms.append(np.stack([tip, nx, ny], axis=1))
    (l0, t0, r0), (l1, t1, r1) = ends
    for x0, x1, y0, y1, nx, ny in [(l0, l1, t0, t1, ns, nt), (t0, t1, r0, r1, nt, ns-1.7*side)]:
        tris += [np.stack([x0, x1, y1], axis=1), np.stack([x0, y1, y0], axis=1)]
        norms += [np.stack([nx, nx, ny], axis=1), np.stack([nx, ny, ny], axis=1)]
    v, n = np.concatenate(tris), np.concatenate(norms)
    face = np.cross(v[:, 1]-v[:, 0], v[:, 2]-v[:, 0])
    flip = np.sum(face*n.sum(axis=1), axis=1) < 0
    v[flip] = v[flip][:, ::-1]; n[flip] = n[flip][:, ::-1]
    n = n/np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-12)
    return v.reshape(-1, 3), n.reshape(-1, 3)


def inside(points, loop):
    x, y = points[:, 0], points[:, 1]
    a, b = np.asarray(loop), np.roll(loop, -1, axis=0)
    hit = np.zeros(len(points), bool)
    for (x0, y0), (x1, y1) in zip(a, b):
        if y0 == y1:
            continue
        hit ^= ((y0 > y) != (y1 > y)) & (x < (x1-x0)*(y-y0)/(y1-y0)+x0)
    return hit


def near(points, loop, limit):
    a, b = np.asarray(loop), np.roll(loop, -1, axis=0)
    hit = np.zeros(len(points), bool)
    for p, q in zip(a, b):
        e = q-p
        t = np.clip(((points-p)@e)/max(e@e, 1e-12), 0, 1)
        hit |= np.linalg.norm(points-p-t[:, None]*e, axis=1) < limit
    return hit


def outward(loop):
    """Plan normals of a closed loop, pointing out of it whatever its direction."""
    p = np.asarray(loop, float)
    t = np.roll(p, -1, axis=0)-np.roll(p, 1, axis=0)
    n = np.column_stack([t[:, 1], -t[:, 0]])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    area = np.sum(p[:, 0]*np.roll(p[:, 1], -1)-np.roll(p[:, 0], -1)*p[:, 1])
    return n if area > 0 else -n


def inset(corners, distance):
    """Move each edge of a convex polygon inwards by its own distance."""
    c = np.asarray(corners, float)
    n = len(c)
    middle = c.mean(axis=0)
    lines = []
    for i in range(n):
        e = unit(c[(i+1) % n]-c[i]); q = np.array([-e[1], e[0]])
        q = q if q@(middle-c[i]) > 0 else -q
        lines.append((q, q@c[i]+distance[i]))
    return np.array([np.linalg.solve([lines[i-1][0], lines[i][0]], [lines[i-1][1], lines[i][1]]) for i in range(n)])


def round_poly(corners, radius, samples=6):
    c = np.asarray(corners, float)
    out = []
    for i in range(len(c)):
        p, a, b = c[i], unit(c[i-1]-c[i]), unit(c[(i+1) % len(c)]-c[i])
        r = radius[i] if np.ndim(radius) else radius
        half = np.arccos(np.clip(a@b, -1, 1))/2
        cut = r/np.tan(half)
        middle = p+unit(a+b)*r/np.sin(half)
        s, e = p+a*cut-middle, p+b*cut-middle
        for t in np.linspace(0, 1, samples):
            q = s*(1-t)+e*t
            out.append(middle+unit(q)*r)
    return np.array(out)


def height_panel(outline, holes, lift, height, spacing, up, skip=None, uv=None):
    """Constrained mesh of a plan region, raised by a smooth height function.

    lift(plan, h) gives the 3D position; normals come from the function itself,
    so sparse triangles still shade as one continuous skin.
    """
    from mathutils import Vector
    from mathutils.geometry import delaunay_2d_cdt
    loops = [np.asarray(outline)]+[np.asarray(h) for h in holes]
    lo, hi = loops[0].min(axis=0), loops[0].max(axis=0)
    xs = np.arange(lo[0], hi[0], spacing); ys = np.arange(lo[1], hi[1], spacing*.866)
    grid = np.array([(x+(j % 2)*spacing/2, y) for j, y in enumerate(ys) for x in xs])
    grid = grid[inside(grid, loops[0]) & ~near(grid, loops[0], spacing*.45)]
    for hole in loops[1:]:
        grid = grid[~inside(grid, hole) & ~near(grid, hole, spacing*.45)]
    points, edges = [], []
    for loop in loops:
        s = len(points)
        points += list(loop)
        edges += [(s+i, s+(i+1) % len(loop)) for i in range(len(loop))]
    points += list(grid)
    result = delaunay_2d_cdt([Vector(p) for p in points], edges, [], 0, 1e-7)
    p = np.array([v[:] for v in result[0]])
    f = np.array([t for t in result[2] if len(t) == 3])
    c = p[f].mean(axis=1)
    keep = inside(c, loops[0])
    for hole in loops[1:]:
        keep &= ~inside(c, hole)
    if skip is not None:
        keep &= ~np.all(skip(p)[f], axis=1)
    f = f[keep]
    e = 2e-4
    pos = lift(p, height(p))
    dx, dy = np.array([e, 0]), np.array([0, e])
    normal = np.cross(lift(p+dx, height(p+dx))-lift(p-dx, height(p-dx)),
                      lift(p+dy, height(p+dy))-lift(p-dy, height(p-dy)))
    if np.sum(normal*np.asarray(up)) < 0:
        normal = -normal
    return soup(pos, f, p if uv is None else uv(p), up, normal)


def rolled_edge(loop, height, radius, skirt, sign, lift, steps=4, closed=True):
    """Edge of a panel turned down: sign +1 rolls outwards, -1 into a hole."""
    p = np.asarray(loop, float)
    n = outward(p)*sign if closed else np.asarray(sign, float)
    rows = []
    for a in np.linspace(0, np.pi/2, steps+1):
        q = p+n*radius*np.sin(a)
        rows.append(lift(q, height(p)-radius*(1-np.cos(a))))
    rows.append(lift(p+n*radius, height(p)-radius-skirt))
    grid = np.array(rows)
    up = lift(p[:1], height(p[:1])+.01)[0]-lift(p[:1], height(p[:1]))[0]
    return sheet(grid, up, wrap=closed)


def plan_lift(p, h):
    return np.column_stack([p, h])


def creases(seed, count, u, v, amplitude=(.0004, .0011), width=(.0016, .0034), reach=(.018, .055),
            lean=.30, weight=None):
    """Tension wrinkles in stretched leather: narrow valleys with soft shoulders.

    Returns a displacement function of the metre coordinates (u along the part,
    v across it). Creases run mostly along v, wander, and fade at both ends.
    """
    rng = np.random.default_rng(seed)
    items = []
    while len(items) < count:
        cu, cv = rng.uniform(*u), rng.uniform(*v)
        if weight is not None and rng.random() > weight(cu, cv):
            continue
        items.append((cu, cv, rng.normal(0, lean), rng.uniform(*reach), rng.uniform(*width),
                      rng.uniform(*amplitude), rng.normal(0, 3.2), rng.uniform(0, 6.28)))

    def displacement(a, b):
        total = np.zeros(np.broadcast(a, b).shape)
        for cu, cv, angle, length, w, amp, bend, phase in items:
            x, y = a-cu, b-cv
            along = np.cos(angle)*y+np.sin(angle)*x
            across = np.cos(angle)*x-np.sin(angle)*y
            across = across-bend*along**2-.0012*np.sin(along*95+phase)
            fade = np.clip(1-(along/length)**2, 0, 1)**1.5
            q = across/w
            total += amp*fade*(-np.exp(-q*q)+.45*np.exp(-(q-1.9)**2)+.45*np.exp(-(q+1.9)**2))
        return total
    return displacement


def rounded_section(half, top, bottom, r_top, r_bottom, crown=0, across=22, side=5, corner=9):
    """Closed (y, z) outline with a constant sample order, so sections loft cleanly."""
    y0, y1 = -half, half
    out = []
    arc = lambda cy, cz, r, a, b: [(cy+r*np.cos(t), cz+r*np.sin(t)) for t in np.linspace(a, b, corner)]
    out += arc(y1-r_top, top-r_top, r_top, 0, np.pi/2)
    out += [(y, top) for y in np.linspace(y1-r_top, y0+r_top, across)[1:-1]]
    out += arc(y0+r_top, top-r_top, r_top, np.pi/2, np.pi)
    out += [(y0, z) for z in np.linspace(top-r_top, bottom+r_bottom, side)[1:-1]]
    out += arc(y0+r_bottom, bottom+r_bottom, r_bottom, np.pi, 1.5*np.pi)
    out += [(y, bottom) for y in np.linspace(y0+r_bottom, y1-r_bottom, across)[1:-1]]
    out += arc(y1-r_bottom, bottom+r_bottom, r_bottom, 1.5*np.pi, 2*np.pi)
    out += [(y1, z) for z in np.linspace(bottom+r_bottom, top-r_top, side)[1:-1]]
    p = np.array(out)
    if crown:
        p[:, 1] += crown*np.clip((p[:, 1]-(top+bottom)/2)/((top-bottom)/2), 0, 1)*(1-(p[:, 0]/half)**2)
    return p


# ---------------------------------------------------------------- shared shapes and frames
def table(points):
    x, y = np.asarray(points, float).T
    return lambda q: seat_profile(np.clip(q, x[0], x[-1]), points)[0]


PAD_REAR = table([(0, .4899), (.1, .4892), (.2, .4848), (.3, .4785), (.4, .4720), (.5, .4663),
                  (.6, .4599), (.65, .4566), (.70, .4538)])
PAD_FRONT = table([(0, .8129), (.1, .8117), (.2, .8098), (.3, .8054), (.4, .7967), (.5, .7821),
                   (.6, .7600), (.65, .7448), (.70, .7276), (.74, .7125)])


def pad_height(p):
    """Dash-top height. Follows the donor's section with its fold lines smoothed out."""
    x, y = p[:, 0], np.abs(p[:, 1])
    s = np.clip((x-PAD_REAR(np.minimum(y, .7)))/(PAD_FRONT(np.minimum(y, .74))-PAD_REAR(np.minimum(y, .7))), -.05, 1.05)
    base = .7335-.0015*(y/.7)**2
    return base+table([(-.05, -.0036), (0, 0), (.12, .0092), (.25, .0192), (.38, .0280), (.52, .0350),
                       (.70, .0418), (.85, .0461), (1, .0490), (1.05, .0494)])(s)


# Glovebox lid corners in plan: the lid's rear edge is the pad's own rear seam, as
# on studio 09. Order: inboard rear, inboard front, outboard front, outboard rear.
GLOVE = np.array([[PAD_REAR(.183), -.183], [.6420, -.190], [.6245, -.598], [PAD_REAR(.594), -.594]])
GLOVE_AXIS = unit([GLOVE[2, 0]-GLOVE[1, 0], GLOVE[2, 1]-GLOVE[1, 1], 0])
GLOVE_POINT = np.array([.6350, -.394, pad_height(np.array([[.6350, -.394]]))[0]-.004])

COLUMN = np.array([.192, .367, .715])
A18 = np.deg2rad(18)
SHAFT = np.array([np.cos(A18), 0, -np.sin(A18)])     # down the column, away from the driver
RISE = np.array([np.sin(A18), 0, np.cos(A18)])       # the wheel's 12 o'clock
LEFT = np.array([0, 1., 0])


def column(t, y=0, u=0):
    return COLUMN+SHAFT*t+LEFT*y+RISE*u


def frame_matrix(origin, x, y):
    """4x4 whose three.js axes are x, y and x cross y (Blender Z = three Y)."""
    x = unit(x); y = unit(np.asarray(y, float)-x*np.dot(x, y)); z = np.cross(x, y)
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, -z, y, origin
    return m


STALK = {}
for _tag, _side, _sweep in [('L', 1, .42), ('R', -1, .42)]:
    _d = unit(LEFT*_side*.905-SHAFT*_sweep+RISE*.05)
    _h = unit(RISE-_d*np.dot(RISE, _d))
    STALK[_tag] = dict(origin=column(.118, _side*.072, -.004), d=_d, h=_h,
                       face=unit(-SHAFT+_d*np.dot(SHAFT, _d)))

KEY_AXIS = unit(-LEFT*.78-SHAFT*.60+RISE*.02)        # out of the barrel, towards the driver's right hand
KEY_ORIGIN = column(.150, -.078, -.027)
KEY_UP = unit(RISE-KEY_AXIS*np.dot(RISE, KEY_AXIS))
KEY_SIDE = np.cross(KEY_UP, KEY_AXIS)
FOB_ORIGIN = KEY_ORIGIN+KEY_AXIS*.0320

BRAKE_PIVOT = np.array([-.045, .688, .362])
BRAKE_TIP = np.array([.230, .634, .424])
BRAKE_DIR = unit(BRAKE_TIP-BRAKE_PIVOT)
# The swing plane leans inboard just enough to miss the closed door's armrest and its pull strap.
BRAKE_LEAN = np.array([0, -.215, 1])
BRAKE_UP = unit(BRAKE_LEAN-BRAKE_DIR*np.dot(BRAKE_LEAN, BRAKE_DIR))
BRAKE_LENGTH = np.linalg.norm(BRAKE_TIP-BRAKE_PIVOT)

GAUGE = np.array([.35, .369, .773]); A14 = np.deg2rad(14)
GAUGE_N = np.array([-np.cos(A14), 0, np.sin(A14)]); GAUGE_UP = np.array([np.sin(A14), 0, np.cos(A14)])
TRIP = GAUGE+LEFT*.0378-GAUGE_UP*.0450

MIRROR = np.array([.1243, .0187, 1.0190])
EYE = np.array([-.27, .40, 1.005]); REAR_VIEW = np.array([-.95, 0, 1.0])
MIRROR_N = unit(unit(EYE-MIRROR)+unit(REAR_VIEW-MIRROR))   # bisects eye and rear window
MIRROR_R = unit(np.cross(-MIRROR_N, [0, 0, 1]))            # driver's right in the glass
MIRROR_UP = np.cross(MIRROR_R, -MIRROR_N)
MIRROR_BALL = MIRROR-MIRROR_N*.034+MIRROR_UP*.006


def visor_hinge(side):
    a = np.array([.0520, side*.092, 1.0718])
    b = np.array([.0470, side*.440, 1.0652])
    return a, b


HOOD_PIVOT = np.array([.532, .7435, .462])
ENGINE_PIVOT = np.array([-.6060, .585, .5385])
ENGINE_N = unit([.870, 0, .492]); ENGINE_UP = unit([-.492, 0, .870])
DOME = np.array([.0387, 0, 1.0722]); DOME_P = np.array([.9753, 0, -.221]); DOME_N = np.array([-.221, 0, -.9753])
DOME_SWITCH = DOME-DOME_P*.0335+DOME_N*.0030


def pivots():
    """(name, parent, 4x4 car-space rest matrix). Existing nodes are re-posed."""
    out = []
    for tag, s in STALK.items():
        out.append((f'Stalk_{tag}_Pivot', 'Body', frame_matrix(s['origin'], s['d'], s['h'])))
    out.append(('IgnitionKey_Pivot', 'Body', frame_matrix(KEY_ORIGIN, np.cross(KEY_AXIS, KEY_UP), KEY_UP)))
    out.append(('KeyFob_Pivot', 'IgnitionKey_Pivot', frame_matrix(FOB_ORIGIN, np.cross(KEY_AXIS, KEY_UP), KEY_UP)))
    out.append(('Handbrake_Pivot', 'Body', frame_matrix(BRAKE_PIVOT, BRAKE_DIR, BRAKE_UP)))
    out.append(('HandbrakeButton_Pivot', 'Handbrake_Pivot', frame_matrix(BRAKE_TIP, BRAKE_DIR, BRAKE_UP)))
    out.append(('GloveLid_Pivot', 'Body', frame_matrix(GLOVE_POINT, -GLOVE_AXIS, [0, 0, 1])))
    out.append(('TripReset_Pivot', 'Body', frame_matrix(TRIP, GAUGE_N, GAUGE_UP)))
    for tag, side in [('L', 1), ('R', -1)]:
        a, b = visor_hinge(side)
        out.append((f'SunVisor_{tag}_Pivot', 'Body', frame_matrix((a+b)/2, -side*unit(b-a), [0, 0, 1])))
    out.append(('DomeSwitch_Pivot', 'Body', frame_matrix(DOME_SWITCH, DOME_P, -DOME_N)))
    out.append(('RearMirror_Pivot', 'Body', frame_matrix(MIRROR_BALL, MIRROR_R, MIRROR_UP)))
    out.append(('HoodRelease_Pivot', 'Body', frame_matrix(HOOD_PIVOT, -LEFT, [0, 0, 1])))
    out.append(('EngineRelease_Pivot', 'Body', frame_matrix(ENGINE_PIVOT, LEFT, ENGINE_UP)))
    return out


# ---------------------------------------------------------------- collector
FINISHES = dict(leather='Donor_SeatLeather', pad='Donor_BootLeather', plastic='Donor_CabinPlastic',
    control='Donor_SeatControl', hardware='Donor_SeatHardware', bright='Donor_AerialSteel',
    metal='Donor_DoorLatch', thread='Donor_SeatThread', piping='Donor_SeatPiping', recess='Donor_DoorRecess',
    cloth='Donor_Headliner', rubber='Donor_Weatherstrip', grip='Donor_PedalRubber',
    print='Donor_StalkPrint', mirror='mirror')


class Kit:
    """One mesh per moving parent and finish; `exact` meshes keep their own name."""
    def __init__(self):
        self.parts = defaultdict(list)

    def add(self, label, finish, mesh, parent='Body'):
        self.parts[parent, label+'_'+finish, finish].append(mesh)

    def exact(self, name, finish, mesh, parent='Body'):
        self.parts[parent, name, finish].append(mesh)

    def result(self):
        for (parent, name, finish), meshes in self.parts.items():
            v, n, uv = merge(meshes)
            yield dict(name=name, v=v, n=n, uv=uv, parent=parent, material=FINISHES[finish])


def add_screw(kit, center, normal, radius=.0035, parent='Body', label='dash'):
    """Domed Phillips head: a turned dome with a dark cross let into it."""
    normal = unit(normal)
    kit.add(label, 'hardware', revolve(center, normal, [(radius, 0), (radius, .0006), (radius*.86, .0013),
            (radius*.55, .0018), (0, .0020)], 14), parent)
    a = unit(np.cross(normal, np.eye(3)[np.argmin(abs(normal))]))
    b = np.cross(normal, a)
    for u, v in [(a, b), (b, -a)]:
        kit.add(label, 'recess', chip(center+normal*.0008, u, v, radius*1.15, radius*.24, .0013, radius*.05, radius*.04, 1, 1, False), parent)


def split(mesh, mask):
    """Separate triangles (mask per triangle) after their normals were smoothed."""
    m = np.repeat(mask, 3)
    return tuple(a[m] for a in mesh), tuple(a[~m] for a in mesh)


def fillet(points, radii, samples=7):
    """Open plan polyline with rounded inner corners."""
    p = np.asarray(points, float)
    out = [p[0]]
    for i in range(1, len(p)-1):
        r = radii[i-1]
        a, b = unit(p[i-1]-p[i]), unit(p[i+1]-p[i])
        half = np.arccos(np.clip(a@b, -1, 1))/2
        if r <= 0 or half > np.pi/2-.01:
            out.append(p[i]); continue
        cut = min(r/np.tan(half), .48*np.linalg.norm(p[i-1]-p[i]), .48*np.linalg.norm(p[i+1]-p[i]))
        r = cut*np.tan(half)
        middle = p[i]+unit(a+b)*r/np.sin(half)
        s, e = p[i]+a*cut-middle, p[i]+b*cut-middle
        out += [middle+unit(s*(1-t)+e*t)*r for t in np.linspace(0, 1, samples)]
    return np.array(out+[p[-1]])


def blur(values, sigma):
    """Gaussian smoothing along the first axis with clamped ends (sigma in samples)."""
    k = int(np.ceil(sigma*3))
    w = np.exp(-.5*(np.arange(-k, k+1)/sigma)**2); w /= w.sum()
    v = np.asarray(values, float)
    padded = np.concatenate([np.repeat(v[:1], k, axis=0), v, np.repeat(v[-1:], k, axis=0)])
    return np.stack([np.convolve(c, w, 'valid') for c in padded.reshape(len(padded), -1).T], axis=1).reshape(v.shape)


def ease(x, a, b):
    t = np.clip((np.asarray(x, float)-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def grid_line(grid, column, rows=slice(None)):
    """A seam line on a skin and the skin's normals along it."""
    line = grid[rows, column]
    across = grid[rows, min(column+1, grid.shape[1]-1)]-grid[rows, max(column-1, 0)]
    normal = np.cross(np.gradient(line, axis=0), across)
    return line, normal/np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)


def facing(normal, direction):
    return normal*np.where(np.sum(normal*np.asarray(direction), axis=1, keepdims=True) < 0, -1, 1)


HEXAGON = np.column_stack([np.cos(np.arange(6)*np.pi/3), np.sin(np.arange(6)*np.pi/3)])


# ---------------------------------------------------------------- dashboard
ROLL_FACE = [(.5715, .0300), (.5718, .0215), (.5742, .0130), (.5785, .0075), (.5850, .0036), (.594, .0012),
             (.604, .0003), (.615, 0), (.626, .0002), (.637, .0009), (.648, .0020), (.659, .0038), (.670, .0060),
             (.680, .0084), (.689, .0109), (.697, .0136), (.7040, .0168), (.7095, .0204), (.7135, .0245)]
DUCT = np.array([.4165, .6794, .6417]); DUCT_N = unit([-.764, .6415, .0665])
# Cabin edge of the top pad beyond the straight rear seam: rounded outer corner.
PAD_CORNER = np.array([[.4536, .700], [.4556, .735], [.4590, .7635], [.4640, .7745], [.4715, .7810],
                       [.495, .7785], [.554, .768], [.648, .754], [.711, .745]])


def dash_roll(kit, side):
    """Leather roll and knee pad: one profile swept past the corner onto the end cheek."""
    face = table([(.09, .3993), (.14, .3985), (.2, .398), (.35, .3955), (.5, .3925), (.6, .3909), (.6436, .3897)])
    start = .098 if side < 0 else .116       # tucked inside the console's flanks
    ys = np.array([start, .2, .35, .5, .6])
    plan = np.array([(face(y), y) for y in ys]+[(.3897, .6436), (.4505, .7160), (.458, .738), (.470, .7505), (.487, .757), (.515, .757)])
    path = fillet(plan, [0, 0, 0, 0, .010, .014, .012, .014, .02])
    F = resample(path, .0028)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(F, axis=0), axis=1))]
    at = lambda p: s[np.argmin(np.linalg.norm(F-p, axis=1))]
    marks = [at(p) for p in plan[5:]]; marks[-1] = s[-1]
    t = np.gradient(F, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True)
    N = blur(np.column_stack([t[:, 1], -t[:, 0]]), 5)
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    seam = np.array([[.4568, .6436], [.4545, .7120], [.4585, .7620], [.4700, .7800], [.4900, .7778], [.515, .7742]])
    B = np.column_stack([np.interp(s, marks, seam[:, 0]), np.interp(s, marks, seam[:, 1])])
    straight = s < marks[0]
    B[straight] = np.column_stack([[PAD_REAR(y) for y in F[straight, 1]], F[straight, 1]])
    B = blur(B, 3)
    # Creases gather where the hide is pulled round the lower edge; long low
    # puckers between them break up the reflection, as on studio 09.
    folds = creases(43 if side < 0 else 58, 13, (.03, marks[0]-.03), (.625, .665), (.0009, .0019), (.0038, .0065), (.035, .065), .20)
    fine = creases(41 if side < 0 else 57, 44, (.02, marks[0]-.02), (.600, .690), (.0004, .0011), (.0024, .0038), (.014, .040), .30)
    wrinkle = lambda a, b: folds(a, b)+fine(a, b)
    rows = []
    for z, d in ROLL_FACE:
        w = ease(z, .582, .600)*(1-ease(z, .690, .7125))*ease(s, 0, .012)*(1-ease(s, marks[0]-.022, marks[0]-.006))
        soft = .0009*np.sin(s*71+z*38+side)+.0006*np.sin(s*127-z*63)+.0005*np.sin(s*33+z*120)
        out = w*(wrinkle(s, np.full_like(s, z))+soft)
        end = ease(s, marks[1]-.01, marks[2])
        depth = d*(1-end*.55*ease(z, .66, .7135))
        rows.append(np.column_stack([F+N*(depth-out)[:, None], np.full(len(F), z)]))
    A = rows[-1][:, :2]
    for k in [.10, .22, .38, .56, .78, 1.0]:
        z = .7135+.0147*np.sin(k*np.pi/2)**.85
        rows.append(np.column_stack([A*(1-k)+B*k, np.full(len(F), z)]))
    grid = np.array(rows)*[1, side, 1]
    c = (grid[:-1, :-1]+grid[1:, 1:])/2
    keep = None
    if side > 0:    # the binnacle covers the top of the roll in front of the driver
        keep = ~((c[:, :, 2] > .710) & (c[:, :, 1] > .150) & (c[:, :, 1] < .585))
    skin = sheet(grid, [-1, 0, .4], keep=keep)
    outer = np.abs(skin[0][:, 1]).reshape(-1, 3).min(axis=1) > .650
    cheek, roll = split(skin, outer)
    kit.exact('dash_end_cheeks', 'leather', cheek)
    kit.add('dash', 'leather', roll)
    # Welted seam where the roll's cover meets the end cheek.
    j = int(np.argmin(abs(s-marks[0]-.0085)))
    line, normal = grid_line(grid, j, slice(2, len(rows)-1))
    normal = facing(normal, [-1, 0, .2])
    kit.add('dash', 'piping', tube(line+normal*.0002, .0012, sides=6))
    for k in [-2, 2]:
        line, normal = grid_line(grid, j+k, slice(3, len(rows)-1))
        kit.add('dash', 'thread', stitches(line, facing(normal, [-1, 0, .2])))
    # Flat underside, closed forward to the bulkhead.
    pick = np.unique(np.r_[np.arange(0, len(F), 12), len(F)-1])
    a = np.column_stack([F+N*.024, np.full(len(F), .5722)])[pick]
    b = a.copy(); b[:, 0] = np.maximum(b[:, 0], .52); b[:, 1] = np.minimum(b[:, 1], .748); b[:, 2] = .5712
    d = b.copy(); d[:, 0] = .632
    kit.add('dash', 'plastic', sheet(np.array([a, b, d])*[1, side, 1], [0, 0, -1]))
    # Moulded bezel that carries the rolled lip of the door-duct opening.
    m = np.array([1, side, 1])
    kit.add('dash', 'plastic', revolve(DUCT*m, DUCT_N*m, [(.0445, -.0075), (.0445, -.0010), (.0438, .0022),
            (.0424, .0046), (.0406, .0062)], 64))


def pad_outline():
    """Silhouette of the dash-top cover, notched round the glovebox lid."""
    notch = inset(GLOVE, [-.0013, -.0013, -.0013, 0])
    rear = lambda a, b: np.array([[PAD_REAR(abs(y)), y] for y in np.arange(a, b, -.012)]+[[PAD_REAR(abs(b)), b]])
    a, b = rear(.690, notch[0, 1]+.006), rear(notch[3, 1]-.006, -.690)
    cut = fillet(np.concatenate([a[-1:], notch, b[:1]]), [.0035, .0125, .0125, .0035], 6)
    cut = np.concatenate([[p] if np.linalg.norm(q-p) < .013 else np.linspace(p, q, int(np.linalg.norm(q-p)/.012)+1, endpoint=False)
                          for p, q in zip(cut[:-1], cut[1:])]+[cut[-1:]])
    corner = smooth_path(PAD_CORNER, .010)
    fs = np.linspace(-.735, .735, 98)
    front = np.column_stack([PAD_FRONT(np.abs(fs)), fs])
    loop = np.concatenate([a[:-1], cut, b[1:], corner[1:]*[1, -1], front, corner[:0:-1]])
    return loop-outward(loop)*.003


def slot_outline(side):
    """Demister slot parallel to the windscreen base."""
    ys = np.linspace(.092, .505, 30)
    x = PAD_FRONT(ys)-.036
    ends = np.deg2rad(np.linspace(-90, 90, 7))[1:-1]
    r = .0068
    a = np.column_stack([x-r, ys]); b = np.column_stack([x+r, ys])[::-1]
    far = np.array([[x[-1]+r*np.sin(q), ys[-1]+r*np.cos(q)] for q in ends])
    near_end = np.array([[x[0]-r*np.sin(q), ys[0]-r*np.cos(q)] for q in ends])
    loop = np.concatenate([a, far, b, near_end])*[1, side]
    return loop if side > 0 else loop[::-1]


def top_pad(kit):
    loop = pad_outline()
    inner = subdivide(round_poly(inset(GLOVE, [.0038, .0038, .0038, .0030]), [.0030, .0105, .0105, .0030]), .012)
    slots = [slot_outline(1), slot_outline(-1)]
    covered = lambda p: (p[:, 0] < .592) & (p[:, 1] > .165) & (p[:, 1] < .570)
    metres = lambda p: p[:, ::-1]
    kit.add('dash', 'pad', height_panel(loop, slots, plan_lift, pad_height, .023, [0, 0, 1], covered, metres))
    kit.add('dash', 'pad', rolled_edge(loop, pad_height, .003, .010, 1, plan_lift, 3))
    for side, slot in zip([1, -1], slots):
        kit.add('dash', 'plastic', rolled_edge(slot, pad_height, .0022, .013, -1, plan_lift, 3))
        ys = np.linspace(.092, .505, 30)
        x = PAD_FRONT(ys)-.036
        z = pad_height(np.column_stack([x, ys]))-.0125
        floor = np.array([np.column_stack([x-.007, ys*side, z]), np.column_stack([x+.007, ys*side, z])])
        kit.add('dash', 'recess', sheet(floor, [0, 0, 1]))
        for y in np.linspace(.105, .495, 27):
            px = float(PAD_FRONT(y)-.036)
            pz = pad_height(np.array([[px, y]]))[0]
            kit.add('dash', 'plastic', chip([px, side*y, pz-.0125], [1, 0, 0], [0, 1, 0], .0135, .0013, .0105, .0004, .0004, 1, 1, False))
    # Sewn along the rear seam and round the glovebox opening.
    seam = inset(GLOVE, [-.0098, -.0098, -.0098, .0085])
    rear = lambda a, b: np.array([[PAD_REAR(abs(y))+.0085, y] for y in np.arange(a, b, -.012)]+[[PAD_REAR(abs(b))+.0085, b]])
    for line in [rear(.640, .605), np.concatenate([rear(.128, seam[0, 1]+.004), fillet(seam, [.014, .014]), rear(seam[3, 1]-.004, -.640)])]:
        q = resample(line, .006)
        kit.add('dash', 'thread', stitches(np.column_stack([q, pad_height(q)+.0002]), [0, 0, 1]))
    glove_lid(kit, inner)
    glove_bin(kit)
    for side in [1, -1]:
        speaker_card(kit, np.array([.599, side*.6585]))
    vin_plate(kit)


def glove_lid(kit, loop):
    parent = 'GloveLid_Pivot'
    handle = np.array([.5030, -.3896])
    along = unit([GLOVE[3, 0]-GLOVE[0, 0], GLOVE[3, 1]-GLOVE[0, 1]])     # parallel to the rear edge
    across = np.array([along[1], -along[0]])
    across = across if across[0] > 0 else -across
    corners = [handle+along*a+across*b for a, b in [(.034, -.0185), (.034, .0185), (-.034, .0185), (-.034, -.0185)]]
    dish = subdivide(round_poly(corners, .0075), .012)
    metres = lambda p: p[:, ::-1]
    kit.add('dash_glove', 'pad', height_panel(loop, [dish], plan_lift, pad_height, .021, [0, 0, 1], None, metres), parent)
    kit.add('dash_glove', 'pad', rolled_edge(loop, pad_height, .0025, .009, 1, plan_lift, 3), parent)
    ring = resample(round_poly(inset(GLOVE, [.0100, .0100, .0100, .0090]), [.004, .008, .008, .004]), .006, True)
    kit.add('dash_glove', 'thread', stitches(np.column_stack([ring, pad_height(ring)+.0002]), [0, 0, 1], closed=True), parent)
    # Dished latch: a moulded well with the pull paddle over its rear half.
    kit.add('dash_glove', 'control', rolled_edge(dish, pad_height, .0030, .0065, -1, plan_lift, 4), parent)
    up = lambda p: pad_height(np.asarray(p)[None])[0]
    slope = unit([1, 0, (up(handle+[.01, 0])-up(handle-[.01, 0]))/.02])
    w = unit(np.r_[across, 0]*1+[0, 0, slope[2]/slope[0]*across[0]]); u = unit(np.r_[along, 0])
    n = np.cross(w, u); n = n if n[2] > 0 else -n
    c = np.r_[handle, up(handle)]
    back = height_panel(resample(round_poly([handle+along*a+across*b for a, b in [(.0325, -.017), (.0325, .017), (-.0325, .017),
                                                                                  (-.0325, -.017)]], .006), .008, True),
                        [], plan_lift, lambda p: pad_height(p)-.0088, .02, [0, 0, 1])
    kit.add('dash_glove', 'control', back, parent)
    x, y = (u, w) if np.dot(np.cross(u, w), n) > 0 else (w, u)
    size = (.044, .0225) if np.allclose(x, u) else (.0225, .044)
    kit.add('dash_glove', 'control', chip(c-w*.0065-n*.0086, x, y, *size, .0082, .0035, .0016), parent)
    ridge = (.036, .0016) if np.allclose(x, u) else (.0016, .036)
    for k in range(3):
        kit.add('dash_glove', 'control', chip(c-w*(.0095-.0035*k)-n*.0008, x, y, *ridge, .0009, .0007, .0004, 1, 2, False), parent)
    # Closed underside with the metal striker that meets the bin.
    under = np.asarray(loop)
    from_below = height_panel(under, [], plan_lift, lambda p: pad_height(p)-.0112, .05, [0, 0, 1])
    v, nn, uv = from_below
    kit.add('dash_glove', 'control', (v[::-1], -nn[::-1], uv[::-1]), parent)
    kit.add('dash_glove', 'control', chip(c-w*.014-n*.011, y, x, size[1]*.5, size[0]*.5, .010, .002, .0008, 1, 2), parent)


def glove_bin(kit):
    """Lined box under the lid; its walls face inwards."""
    loop = subdivide(round_poly(inset(GLOVE, [-.0018, -.0018, -.0018, .0010]), [.004, .013, .013, .004]), .016)
    top = np.column_stack([loop, pad_height(loop)-.0052])
    centre = loop.mean(axis=0)
    low = np.column_stack([centre+(loop-centre)*[.93, .955], np.full(len(loop), .645)])
    c = np.r_[centre, .70]
    kit.add('dash', 'recess', sheet(np.array([top, (top+low)/2, low]), lambda p: c-p, wrap=True))
    kit.add('dash', 'recess', height_panel(low[:, :2], [], plan_lift, lambda p: np.full(len(p), .645), .07, [0, 0, 1]))


def speaker_card(kit, centre):
    """Pressed speaker card in the outer corner of the dash top."""
    r = .0435
    ring = lambda q, count=40: centre+r*q*np.column_stack([np.cos(np.arange(count)*2*np.pi/count), np.sin(np.arange(count)*2*np.pi/count)])
    rows = [np.column_stack([ring(q), pad_height(ring(q))+h]) for q, h in
            [(1.10, .0002), (1.085, .0018), (1.04, .0029), (.99, .0026), (.955, .0012)]]
    kit.add('dash', 'plastic', sheet(np.array(rows), [0, 0, 1], wrap=True))
    pitch, holes = .0074, []
    for i in range(-6, 7):
        for j in range(-6, 7):
            q = np.array([i*pitch+(j % 2)*pitch/2, j*pitch*.866])
            if np.linalg.norm(q) < r*.85:
                holes.append(centre+q+.0019*HEXAGON)
    dome = lambda p: pad_height(p)+.0013+.0008*(1-np.sum((p-centre)**2, axis=1)/(r*.955)**2)
    kit.add('dash', 'plastic', height_panel(ring(.957), holes, plan_lift, dome, .05, [0, 0, 1]))
    kit.add('dash', 'recess', height_panel(ring(.95, 20), [], plan_lift, lambda p: pad_height(p)+.0006, .05, [0, 0, 1]))


def vin_plate(kit):
    centre = np.array([PAD_FRONT(.572)-.030, .572])
    z = pad_height(centre[None])[0]
    tilt = unit([1, 0, .165]); y = unit([-.215, 1, 0]); x = unit(tilt-y*np.dot(tilt, y))
    n = np.cross(x, y)
    c = np.r_[centre, z+.0004]
    kit.add('dash', 'bright', chip(c, x, y, .0125, .076, .0009, .002, .0005, 1, 3, False))
    for k in [-1, 1]:
        kit.add('dash', 'bright', revolve(c+y*k*.0338+n*.0009, n, [(.0018, 0), (.0016, .0006), (.0009, .0010), (0, .0011)], 12))


def binnacle(kit):
    """Leather instrument hood: tunnel, rolled lip and outer skin in one loft."""
    yc = .3675

    def ring(x_top, x_bottom, half, top, bottom, rt, rb, crown=0):
        p = rounded_section(half, top, bottom, rt, rb, crown)
        k = (p[:, 1]-bottom)/(top-bottom)
        return np.column_stack([x_bottom+(x_top-x_bottom)*k, p[:, 0]+yc, p[:, 1]])

    half, top, bottom, rt, rb, r = .2225, .8325, .7182, .036, .020, .0105
    rows = [ring(.4166, .4166, half-.001, top-.002, bottom+.0008, rt, rb), ring(.375, .356, half-.0004, top-.0008, bottom+.0004, rt, rb),
            ring(.345, .343, half, top, bottom, rt, rb)]
    front_top, front_bottom = .3180, .3250
    for a in np.linspace(0, np.pi, 11):
        d = r*(1-np.cos(a)); x = r*(1-np.sin(a))
        rows.append(ring(front_top+x, front_bottom+x, half+d, top+d, bottom-.72*d, rt+d, rb+.72*d, .0035*(a/np.pi)))
    lip = rows[3:14]
    for x, h, z, low, q in [(.350, .2442, .8545, .7000, .058), (.375, .2448, .8545, .6945, .060), (.400, .2450, .8536, .6920, .062),
                            (.435, .2442, .8508, .690, .064), (.470, .2422, .8462, .690, .064), (.505, .2388, .8395, .690, .062),
                            (.535, .2345, .8308, .690, .058), (.560, .2292, .8202, .690, .053), (.582, .2230, .8075, .690, .047),
                            (.602, .2152, .7925, .690, .041), (.619, .2060, .7755, .690, .035), (.632, .1960, .7570, .690, .030)]:
        blend = np.clip((.40-x)/.05, 0, 1)
        rows.append(ring(x, x+.006*blend, h, z, low, q, .026, .0035))
    grid = np.array(rows)
    pad = pad_height(grid[:, :, :2].reshape(-1, 2)).reshape(grid.shape[:2])
    under = ((grid[:, :, 0] > .412) & (grid[:, :, 2] < .712)) | ((grid[:, :, 0] > .492) & (grid[:, :, 2] < pad-.002))
    under = under[:-1] & under[1:]
    hidden = under & np.roll(under, -1, axis=1)
    hidden[:3] = False
    axis = np.array([.45, yc, .770])

    def out(p):
        return p-axis
    skin = sheet(grid, out, wrap=True, keep=~hidden)
    # The sum test in sheet() orients by the outer skin, which dominates.
    x, y, z = skin[0].T
    mouth = front_bottom+(front_top-front_bottom)*(z-bottom)/(top-bottom)+r
    tunnel = ((x > mouth-.0004) & (np.abs(y-yc) < half+.0006) & (z > bottom-.0004) & (z < top+.0004)).reshape(-1, 3).all(axis=1)
    liner, cover = split(skin, tunnel)
    kit.add('dash', 'rubber', liner)       # matt black insert, so it never outshines the dials
    kit.add('dash', 'leather', cover)
    insert = ring(front_top+.0195, front_bottom+.0140, half-.0004, top-.0004, bottom+.0004, rt, rb)
    kit.add('dash', 'rubber', tube(insert, .0013, closed=True, sides=6))
    back = ring(.4168, .4168, half, top, bottom, rt, rb)
    kit.add('dash', 'recess', height_panel(back[:, 1:], [], lambda p, h: np.column_stack([np.full(len(p), .4168)-h, p]), lambda p: np.zeros(len(p)), .06, [-1, 0, 0]))
    # Welt along the foot of the hood, where its cover tucks behind the pad.
    foot = []
    for i in range(grid.shape[1]):
        line = grid[14:, i]
        h = line[:, 2]-pad_height(line[:, :2])
        k = np.where((h[:-1] > 0) & (h[1:] <= 0) & (line[:-1, 0] > .49))[0]
        if len(k):
            q = h[k[0]]/(h[k[0]]-h[k[0]+1])
            foot.append(line[k[0]]*(1-q)+line[k[0]+1]*q)
    foot = np.array(sorted(foot, key=lambda p: p[1]))
    kit.add('dash', 'piping', tube(smooth_path(foot, .008)+[0, 0, .0004], .0016, sides=6))
    return lip


def instrument_controls(kit):
    parent = 'TripReset_Pivot'
    base = TRIP
    kit.add('dash_trip', 'control', revolve(base, GAUGE_N, [(.0021, -.004), (.0021, .0125), (.0021, .0125), (.0039, .0125), (.0043, .0130),
            (.0043, .0195), (.0043, .0195), (.0040, .0202), (.0031, .0207), (0, .0208)], 20), parent)
    a = np.arange(12)*2*np.pi/12
    side = np.cross(GAUGE_N, GAUGE_UP)
    for t in a:
        d = np.cos(t)*side+np.sin(t)*GAUGE_UP
        w = np.cross(d, GAUGE_N)
        kit.add('dash_trip', 'control', chip(base+d*.0040+GAUGE_N*.0162, w, GAUGE_N, .0010, .0056, .0008, .0003, .0002, 1, 1, False), parent)


# ---------------------------------------------------------------- console
CREST = [(-.626, .5562), (-.590, .5455), (-.570, .5388), (-.553, .5330), (-.530, .5296), (-.500, .5285), (-.350, .5280),
         (-.200, .5275), (0, .5262), (.180, .5246), (.240, .5250), (.272, .5296), (.292, .5380), (.3055, .5495), (.3160, .5650),
         (.3245, .5860), (.3375, .6300), (.3510, .6757), (.3645, .7215), (.3712, .7442)]
CONSOLE_Y = .0103
RIM = [(-.0152, -.0185), (-.0147, -.0100), (-.0132, -.0044), (-.0108, -.0015), (-.0074, -.0003), (-.0042, .0003),
       (-.0016, .0000), (0, -.0011), (.0016, .0000), (.0042, .0002), (.0068, -.0009), (.0085, -.0034), (.0093, -.0078), (.0095, -.0140)]


def console(kit):
    crest = smooth_path(CREST, .003)
    q = np.r_[0, np.cumsum(np.linalg.norm(np.diff(crest, axis=0), axis=1))]
    Q = q[-1]
    P = lambda a: np.column_stack([np.interp(a, q, crest[:, 0]), np.interp(a, q, crest[:, 1])])
    tangent = blur(np.gradient(crest, axis=0), 3); tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)

    def T(a):
        t = np.column_stack([np.interp(a, q, tangent[:, i]) for i in range(2)])
        return t/np.linalg.norm(t, axis=1, keepdims=True)
    half = table([(-.626, .1588), (-.590, .1418), (-.570, .1302), (-.553, .1212), (-.535, .1172), (-.50, .1165), (.4, .1165)])
    r = .015

    def loop(step, corner):
        side = np.r_[np.arange(0, Q-r, step), Q-r]
        a = np.linspace(0, np.pi/2, corner+1)[1:-1]
        top = np.linspace(1, -1, int(2*(.1165-r)/step)+1)*(.1165-r)
        hw = half(P(side)[:, 0])
        left = np.column_stack([side, hw])
        arc = np.column_stack([Q-r+r*np.sin(a), .1165-r+r*np.cos(a)])
        cross = np.column_stack([np.full(len(top), Q), top])
        pts = np.concatenate([left, arc, cross, arc[::-1]*[1, -1], left[::-1]*[1, -1]])
        t = np.gradient(pts, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True)
        return pts, np.column_stack([-t[:, 1], t[:, 0]])

    def place(pts, out, o, h):
        base, t = P(pts[:, 0]), T(pts[:, 0])
        n = np.column_stack([-t[:, 1], t[:, 0]])            # out of the deck, towards the cabin
        xz = base+t*(out[:, :1]*o)+n*h
        return np.column_stack([xz[:, 0], CONSOLE_Y+pts[:, 1]+out[:, 1]*o, xz[:, 1]])

    pts, out = loop(.0085, 6)
    rim = np.array([place(pts, out, o, h) for o, h in RIM])
    kit.add('dash', 'leather', sheet(rim, [-.4, 0, 1]))
    fine, fout = loop(.0045, 6)
    for o in [-.0050, .0050]:
        line = place(fine, fout, o, .0003 if o < 0 else .0002)
        t = T(fine[:, 0])
        kit.add('dash', 'thread', stitches(line, np.column_stack([-t[:, 1], np.zeros(len(t)), t[:, 0]])))
    kit.add('dash', 'piping', tube(place(fine[::2], fout[::2], 0, -.0002), .0010, sides=6))

    # Side skins and the cap over the stack, drawn from the rim's outer edge.
    skin, sout = loop(.0042, 6)
    top = place(skin, sout, *RIM[-1])
    a = skin[:, 0]
    q1, q2 = np.interp(.10, crest[:, 0], q), np.interp(.3375, crest[:, 0], q)
    k = np.clip((a-q1)/(q2-q1), 0, 1); m = np.clip((a-q2)/(Q-r-q2), 0, 1)
    route = np.array([[.10, .387], [.553, .387], [.553, .55], [.4895, .66]])
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(route, axis=0), axis=1))]
    end_z = np.interp(Q-r, a[:len(a)//2], top[:len(a)//2, 2])-.0160
    tx = np.where(a < q1, top[:, 0], np.interp(k*d[-1], d, route[:, 0]))
    tz = np.where(a < q1, .387, np.interp(k*d[-1], d, route[:, 1]))
    tz = np.where(a > q2, .66+(end_z-.66)*m, tz)
    after = a > Q-r+1e-6
    tz = np.where(after, top[:, 2]-.0160, tz)
    target = np.column_stack([tx, top[:, 1], tz])
    fold = {}
    for sgn, seed in [(1, 91), (-1, 17)]:
        long = creases(seed, 12, (-.42, .28), (.430, .485), (.0010, .0021), (.0045, .0075), (.045, .090), .80)
        short = creases(seed+3, 40, (-.50, .33), (.405, .505), (.0005, .0012), (.0030, .0048), (.020, .050), .60)
        fold[sgn] = lambda a, b, long=long, short=short: long(a, b)+short(a, b)
    rows = []
    sign = np.where(skin[:, 1] > 0, 1, -1)
    flank = np.where(np.abs(sout[:, 1]) > .9, 1., 0.)
    for s in [0, .03, .08, .15, .23, .32, .41, .50, .59, .68, .77, .86, .94, 1]:
        p = top*(1-s)+target*s
        x, z = p[:, 0], p[:, 2]
        spread = np.interp(x, [-.36, .20], [.0035, .0132])*ease(.515-z, 0, .115)
        soft = .0010*np.sin(x*47+z*31)+.0007*np.sin(x*88-z*71+1.3)
        wave = np.where(sign > 0, fold[1](x, z), fold[-1](x, z))+soft
        w = ease(s, .02, .22)*(1-ease(s, .92, 1))*ease(x, -.6, -.54)*(1-ease(z, .60, .68))
        p[:, 1] += flank*sign*(spread+w*wave)
        rows.append(p)
    kit.add('dash', 'leather', sheet(np.array(rows), lambda p: np.column_stack([np.zeros(len(p)), p[:, 1]-CONSOLE_Y,
                                                                                (p[:, 2]-.70)*4*(p[:, 2] > .70)])))
    # Closed ramp behind the tray, rising to the bulkhead.
    xs = np.array([-.5512, -.5514, -.5530, -.5555, -.560, -.570, -.590, -.608, -.626])
    zs = np.interp(xs, crest[:, 0], crest[:, 1])-.0007
    zs[:4] -= [.016, .0045, .0013, .0002]
    ramp = np.array([[(x, CONSOLE_Y+e*(half(x)-.003), z) for e in np.linspace(-1, 1, 11)] for x, z in zip(xs, zs)])
    kit.add('dash', 'leather', sheet(ramp, [.3, 0, 1]))
    armrest(kit)


def armrest(kit):
    """Padded lid of the box between the seats, with a stitched border."""
    c, hx, hy = np.array([-.2410, .0113]), .1580, .0992
    outline = resample(round_poly([[c[0]-hx, c[1]-hy], [c[0]+hx, c[1]-hy], [c[0]+hx, c[1]+hy], [c[0]-hx, c[1]+hy]], .013), .009, True)
    r = .0065
    loop = outline-outward(outline)*r

    def top(p):
        x, y = np.clip(np.abs(p-c)/[hx, hy], 0, 1).T
        dip = np.exp(-(np.minimum((1-x)*hx, (1-y)*hy)-.0125)**2/.0024**2)
        return .5462+.0030*(1-x**4)*(1-y**4)-.0006*dip
    kit.add('dash', 'leather', height_panel(loop, [], plan_lift, top, .013, [0, 0, 1]))
    kit.add('dash', 'leather', rolled_edge(loop, top, r, .022, 1, plan_lift, 5))
    ring = resample(outline-outward(outline)*.0125, .006, True)
    kit.add('dash', 'thread', stitches(np.column_stack([ring, top(ring)+.0002]), [0, 0, 1], closed=True))
    # Finger tab of the lid catch, at the rear edge over the tray.
    kit.add('dash', 'control', chip([c[0]-hx-.001, c[1], .5385], [0, 0, 1], [0, 1, 0], .010, .034, .0065, .003, .0018))


# ---------------------------------------------------------------- column, stalks, ignition
def loft(centres, u, v, sections, out, cap=True):
    """Skin through (n, 2) sections placed at the centres along fixed axes."""
    grid = np.array([c+s[:, :1]*u+s[:, 1:]*v for c, s in zip(np.asarray(centres, float), sections)])
    meshes = [sheet(grid, out, wrap=True)]
    if cap:
        end = grid[-1]
        k = len(end)
        fan = np.array([(0, j, j+1) for j in range(1, k-1)])
        n = unit(np.asarray(centres[-1])-np.asarray(centres[-2]))
        meshes.append(soup(end, fan, end[:, :2], n, np.tile(n, (k, 1))))
    return merge(meshes)


def rounded(a, b, r, n=5):
    """Rounded-rectangle section with half sizes a and b."""
    r = min(r, a*.999, b*.999)
    out = []
    for sx, sy, start in [(1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)]:
        t = np.deg2rad(np.linspace(start, start+90, n))
        out += list(np.column_stack([sx*(a-r)+r*np.cos(t), sy*(b-r)+r*np.sin(t)]))
    return np.array(out)


def steering_column(kit):
    """Two moulded shroud halves, their screws, and the bellows into the dash."""
    half = table([(.080, .0770), (.095, .0800), (.115, .0818), (.15, .0828), (.215, .0820)])
    top = table([(.080, .0455), (.096, .0445), (.110, .0395), (.125, .0325), (.140, .0270), (.160, .0250), (.190, .0275), (.215, .0320)])
    low = table([(.080, -.0585), (.100, -.0620), (.13, -.0632), (.17, -.0626), (.215, -.0600)])

    def ring(t, shrink=0, body=None):
        b = t if body is None else body
        p = rounded_section(half(b)-shrink, top(b)-shrink, low(b)+shrink, max(.024-shrink, .006), max(.017-shrink, .005), .002, 12, 6, 7)
        return column(0)+SHAFT*t+LEFT*p[:, :1]+RISE*p[:, 1:]
    t0, r = .0800, .0065
    rows = [ring(t0+.0055, .034, t0), ring(t0+.0012, .022, t0), ring(t0+.0001, .010, t0)]
    rows += [ring(t0+r*(1-np.cos(a)), r*(1-np.sin(a)), t0+r) for a in np.linspace(0, np.pi/2, 6)]
    rows += [ring(t) for t in [.094, .103, .112, .121, .130, .140, .151, .163, .176, .190, .204, .214]]
    kit.add('dash', 'plastic', sheet(np.array(rows), away(column(.15)), wrap=True))
    kit.add('dash', 'plastic', cylinder(column(.066), column(.092), .0415, 40))
    # Parting line between the halves: a hairline groove around both flanks.
    for side in [1, -1]:
        ts = np.linspace(t0+r+.0005, .213, 24)
        line = np.array([column(t, side*(half(t)+.00005), -.0060) for t in ts])
        front = np.array([column(t0-.00005+.0002*k, side*y, -.0060) for k, y in enumerate([.0705, .062, .054])])
        bend = np.array([column(t0+r*(1-np.cos(a)), side*(half(t0+r)-r*(1-np.sin(a))), -.0060) for a in np.linspace(np.pi/2, 0, 6)[1:-1]])
        kit.add('dash', 'recess', tube(np.concatenate([line[::-1], bend, front]), .00055, sides=5))
        for t in [.104, .176]:
            add_screw(kit, column(t, side*.052, low(t)+.0002), -RISE, .0036)
        add_screw(kit, column(t0+.0002, side*.0585, -.036), -SHAFT, .0034)
    # Bellows: soft pleats between the rigid shroud and the leather dash face.
    pleats = []
    for i, t in enumerate(np.linspace(.2065, .2520, 15)):
        pleats.append(ring(t, .0012+.0052*(.5-.5*np.cos(i*np.pi/1.0))*(1 if i % 2 else 0), .213))
    kit.add('dash', 'rubber', sheet(np.array(pleats), away(column(.23)), wrap=True))
    # Steering shaft and its coupling under the dash.
    kit.add('dash', 'hardware', cylinder(column(.25), column(.62), .0125, 20))
    kit.add('dash', 'hardware', revolve(column(.455), SHAFT, [(.0125, 0), (.021, .003), (.023, .008), (.023, .040), (.021, .045), (.0125, .048)], 24))


def stalks(kit):
    """Flat paddles on slim arms. The driver-facing print quads stay separate."""
    layout = dict(L=dict(length=.1650, paddle=.0820, quad=(.0870, .1435)), R=dict(length=.1600, paddle=.0760, quad=(.0810, .1490)))
    for tag, s in STALK.items():
        parent = f'Stalk_{tag}_Pivot'
        o, d, h, f = s['origin'], s['d'], s['h'], s['face']
        L, start = layout[tag]['length'], layout[tag]['paddle']
        table_h = [(-.010, .0056, .0052, .004), (.030, .0054, .0048, .004), (.046, .0056, .0046, .0036), (.056, .0066, .0046, .0032),
                   (.064, .0084, .0050, .0028),
                   (start, .0098, .0054, .0025)]
        if tag == 'L':     # the horn push is the end block of the left stalk
            gap = L-.0185
            table_h += [(gap-.0012, .0101, .0056, .0024), (gap-.0002, .0097, .0052, .0022), (gap+.0001, .0089, .0044, .0018),
                        (gap+.0009, .0089, .0044, .0018),
                        (gap+.0012, .0098, .0053, .0022), (gap+.0022, .0103, .0058, .0024)]
        table_h += [(L-.0030, .0102, .0057, .0025)]
        r = .0026
        table_h += [(L-.0030+r*np.sin(a), .0102-r*(1-np.cos(a)), .0057-r*(1-np.cos(a)), .0025) for a in np.linspace(0, np.pi/2, 5)[1:]]
        centres = [o+d*q[0] for q in table_h]
        sections = [rounded(q[1], q[2], q[3], 5) for q in table_h]
        kit.add('column_stalk_'+tag, 'control', loft(centres, h, f, sections, away(o+d*.07)), parent)
        # Rubber sleeve at the shroud: fixed, because its lip hides the swing slot.
        sleeve = [(.0165, .000), (.0172, .0030), (.0158, .0052), (.0136, .0062), (.0148, .0088), (.0138, .0112), (.0112, .0120),
                  (.0124, .0144), (.0112, .0166),
                  (.0088, .0176), (.0062, .0180)]
        kit.add('dash', 'rubber', revolve(o+d*.0095, d, sleeve, 24))
        # Print: U runs left to right as the driver reads it, V=0 is the artwork's top.
        a, b = layout[tag]['quad']
        x0, x1 = (b, a) if tag == 'L' else (a, b)
        corners = [o+d*x+h*y+f*(.0055+.00022) for x, y in [(x0, .0069), (x1, .0069), (x1, -.0069), (x0, -.0069)]]
        v = np.array([corners[i] for i in [0, 2, 1, 0, 3, 2]])
        uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], float)[[0, 2, 1, 0, 3, 2]]
        n = np.cross(v[1]-v[0], v[2]-v[0])
        if n@f < 0:
            v = v.reshape(2, 3, 3)[:, ::-1].reshape(-1, 3); uv = uv.reshape(2, 3, 2)[:, ::-1].reshape(-1, 2)
        kit.exact('stalk_print_'+tag, 'print', (v, np.tile(f, (6, 1)), uv), parent)


def ignition(kit):
    o, a = KEY_ORIGIN, KEY_AXIS
    kit.add('dash', 'plastic', revolve(o, a, [(.0225, -.034), (.0225, -.0085), (.0219, -.0058), (.0200, -.0040), (.0176, -.0032), (.0160, -.0030),
                                             (.0152, -.0036), (.0149, -.0060)], 36))
    kit.add('dash', 'bright', revolve(o, a, [(.0149, -.0060), (.0147, -.0022), (.0138, -.0012), (.0122, -.0008), (.0122, -.0008),
                                             (.0113, -.0016), (.0060, -.0016), (0, -.0016)], 32))
    # Key: slotted plug turns with it, steel blade, moulded black head.
    p = 'IgnitionKey_Pivot'
    kit.add('column_key', 'bright', revolve(o, a, [(.0092, -.0017), (.0092, -.0002), (.0086, .0004), (0, .0004)], 24), p)
    blade = chip(o+KEY_SIDE*.0010+a*.0025, a, KEY_UP, .0150, .0082, .0020, .0008, .0004, 1, 2)
    kit.add('column_key', 'bright', blade, p)
    kit.add('column_key', 'control', chip(o+a*.0002, KEY_SIDE, KEY_UP, .0034, .0112, .0007, .0010, .0001, 1, 2, False), p)
    head = o+a*.0225
    kit.add('column_key', 'control', chip(head+KEY_SIDE*.0026, a, KEY_UP, .0250, .0265, .0052, .0085, .0016, 3, 6), p)
    for k in [-1, 1]:
        x = (a, KEY_UP) if np.dot(np.cross(a, KEY_UP), KEY_SIDE)*k > 0 else (KEY_UP, a)
        kit.add('column_key', 'bright', chip(head+KEY_SIDE*.0024*k-a*.0022, *x, .0105, .0105, .0005, .0050, .0002, 1, 5, False), p)
    # Split ring and leather fob hang from the head.
    p = 'KeyFob_Pivot'
    c = FOB_ORIGIN-KEY_UP*.0105
    t = np.arange(28)*2*np.pi/28
    ring = c+.0112*(np.cos(t)[:, None]*KEY_UP+np.sin(t)[:, None]*KEY_SIDE)
    kit.add('column_fob', 'bright', tube(ring, .0008, closed=True, sides=7), p)
    kit.add('column_fob', 'bright', tube(ring+a*.0013, .0008, closed=True, sides=7), p)
    strap = c-KEY_UP*(.0112+.024)
    kit.add('column_fob', 'leather', chip(strap-a*.0015, KEY_SIDE, KEY_UP, .0205, .0500, .0032, .0070, .0011, 2, 5), p)
    kit.add('column_fob', 'bright', revolve(strap+KEY_UP*.0170+a*.0015, a, [(.0042, 0), (.0040, .0010), (.0030, .0016), (0, .0018)], 18), p)


# ---------------------------------------------------------------- handbrake
def handbrake(kit):
    """Long lever under a smooth leather sleeve, ribbed grip and chrome push button."""
    p = 'Handbrake_Pivot'
    o, d, u, L = BRAKE_PIVOT, BRAKE_DIR, BRAKE_UP, BRAKE_LENGTH
    w = np.cross(u, d)
    # The lever drops a little behind the grip, as the 1982 photo shows.
    sag = lambda s: -.0075*np.sin(np.pi*np.clip(s/(L-.105), 0, 1))
    fold = creases(5, 11, (.02, .14), (0, .10), (.0004, .0009), (.0022, .0040), (.02, .04), 1.1)
    stations = np.r_[-.030, -.026, -.019, np.linspace(-.010, .172, 40)]
    radius = table([(-.030, .010), (-.026, .0195), (-.019, .0245), (-.010, .0268), (.005, .0272), (.03, .0250), (.06, .0212),
                    (.10, .0172), (.14, .0150), (.172, .0143)])
    a = np.arange(28)*2*np.pi/28
    rows = []
    for s in stations:
        k = radius(s)-fold(np.full_like(a, s), a*.022)*-1*np.interp(s, [.0, .03, .13, .165], [0, 1, 1, 0])
        rows.append(o+d*s+u*(sag(s)+k*np.cos(a)*1.06)[:, None]+w*(k*np.sin(a)*.90)[:, None])
    kit.add('handbrake', 'leather', sheet(np.array(rows), away(o+d*.07), wrap=True), p)
    kit.add('handbrake', 'rubber', revolve(o+d*.1700, d, [(.0142, -.002), (.0156, -.0005), (.0159, .0022), (.0150, .0044), (.0138, .0050)], 28), p)
    rows = []
    s0, s1 = .1735, L-.0065
    for s in np.linspace(s0, s1, 58):
        k = (s-s0)/(s1-s0)
        r = .0136+.0013*np.sin(np.pi*k)**.8
        band = np.clip(np.sin(np.pi*np.clip((k-.08)/.84, 0, 1))*8, 0, 1)
        rib = .00085*band*(.5-.5*np.cos(2*np.pi*(s-s0)/.0071))**2
        finger = .0009*band*np.cos(2*np.pi*(s-s0)/.0225)
        rows.append(o+d*s+u*((r-rib)*np.cos(a)-np.maximum(-np.cos(a), 0)*finger)[:, None]+w*((r-rib)*np.sin(a)*.93)[:, None])
    kit.add('handbrake', 'rubber', sheet(np.array(rows), away(o+d*(s0+s1)/2), wrap=True), p)
    kit.add('handbrake', 'bright', revolve(BRAKE_TIP-d*.0070, d, [(.0120, -.0045), (.0143, -.0045), (.0150, -.0036), (.0150, .0026),
                                                                  (.0143, .0042), (.0126, .0052), (.0092, .0054), (.0092, .0054), (.0088, .0030)], 32), p)
    q = 'HandbrakeButton_Pivot'
    kit.add('handbrake_button', 'bright', revolve(BRAKE_TIP, d, [(.0084, -.012), (.0084, .0058), (.0080, .0076), (.0066, .0089),
                                                                 (.0040, .0096), (0, .0098)], 28), q)
    # Fixed base between the seat and the sill; the sleeve's round heel turns in it.
    base = np.array([-.036, .6815, .270])
    kit.add('dash', 'plastic', chip(base, [1, 0, 0], [0, 1, 0], .2150, .0480, .0880, .0170, .0070, 3, 6))
    t = np.arange(40)*2*np.pi/40
    rows = []
    for k, z in [(1.0, .3578), (.985, .3612), (.93, .3640), (.86, .3646), (.80, .3630), (.76, .3580)]:
        rows.append(np.column_stack([BRAKE_PIVOT[0]+.012+(.062*k+.0002)*np.cos(t), base[1]+.0225*k*np.sin(t), np.full(40, z)]))
    kit.add('dash', 'rubber', sheet(np.array(rows), [0, 0, 1], wrap=True))
    for x in [-.088, .088]:
        add_screw(kit, base+[x*1.02, 0, .0880], [0, 0, 1], .0036)


# ---------------------------------------------------------------- roof: visors, lamp switch, mirror
def sun_visors(kit):
    for tag, side in [('L', 1), ('R', -1)]:
        parent = f'SunVisor_{tag}_Pivot'
        a, b = visor_hinge(side)
        along = unit(b-a)
        back = unit([-.105, 0, -.0105]); back = unit(back-along*np.dot(back, along))
        up = np.cross(along, back); up = up if up[2] > 0 else -up
        length = np.linalg.norm(b-a)
        depth = .1040
        corners = np.array([[.012, .0005], [length-.012, .0005], [length-.0135, depth*.90], [.0125, depth]])
        loop = resample(round_poly(corners, [.007, .007, .026, .026], 9), .008, True)
        lift = lambda p, h: a+p[:, :1]*along+p[:, 1:]*back+np.asarray(h)[:, None]*up
        rim = .0038
        inner = loop-outward(loop)*.0030
        centre = corners.mean(axis=0)

        def puff(p):
            x, y = np.clip(np.abs(p-centre)/[length/2-.012, depth/2], 0, 1).T
            return rim*.72+.0020*(1-x**6)*(1-y**4)
        kit.add('visor_'+tag, 'cloth', height_panel(inner, [], lift, puff, .024, up), parent)
        kit.add('visor_'+tag, 'cloth', height_panel(inner, [], lift, lambda p: -puff(p), .024, -up), parent)
        kit.add('visor_'+tag, 'leather', tube(lift(loop, np.zeros(len(loop))), rim, closed=True, sides=10), parent)
        # Brushed instruction plate on the face that turns to the occupant.
        plate_c = lift(np.array([[length*.5, depth*.52]]), np.array([rim*.72+.0020]))[0]
        x = unit([0, -1, 0]-up*np.dot([0, -1, 0], up)); y = np.cross(up, x)
        plate = chip(plate_c-up*.0004, x, y, .1500, .0480, .0010, .0020, .0004, 1, 3, False)
        # U left to right and V=0 at the top once the visor hangs down.
        q = plate[0]-plate_c
        kit.exact('visor_placard_'+tag, 'bright', (*plate, np.column_stack([q@x/.1500+.5, .5+q@back/.0480])), parent)
        # Fixed hinge rod and header clips. The door test looks for this mesh by name.
        rod = np.array([a+along*k for k in np.linspace(-.004, length+.004, 5)])
        kit.exact('sunvisors', 'hardware', tube(rod, .0026, sides=10))
        for end, lean in [(a-along*.003, .0190), (b+along*.003, .0110)]:
            kit.exact('sunvisors', 'hardware', chip(end-up*.0050, along, np.cross(up, along), .0100, .0130, .0100, .0030, .0014, 2, 3))
            kit.exact('sunvisors', 'hardware', chip(end+[0, 0, .0040], [1, 0, 0], [0, 1, 0], .0160, .0140, lean, .0040, .0012, 2, 3))


def dome_lamp(kit):
    lift = lambda p, h: DOME+DOME_P*p[:, :1]+np.column_stack([np.zeros(len(p)), p[:, 1], np.zeros(len(p))])+DOME_N*np.asarray(h)[:, None]
    box = lambda x0, x1, hy, r: resample(round_poly([[x0, -hy], [x1, -hy], [x1, hy], [x0, hy]], r), .005, True)
    outer, lens, slot = box(-.0460, .0268, .0585, .0095), box(-.0190, .0190, .0482, .0030), box(-.0398, -.0272, .0112, .0016)
    top = lambda p: np.full(len(p), .0042)
    kit.add('dash', 'control', height_panel(outer, [lens, slot], lift, top, .012, DOME_N))
    kit.add('dash', 'control', rolled_edge(outer, top, .0026, .0070, 1, lift, 4))
    kit.add('dash', 'control', rolled_edge(lens, top, .0010, .0034, -1, lift, 3))
    kit.add('dash', 'recess', rolled_edge(slot, top, .0006, .0060, -1, lift, 2))
    # Three-position rocker: a shallow V so either half stands proud when tipped.
    p = 'DomeSwitch_Pivot'
    c = DOME_SWITCH
    y = np.linspace(-.0098, .0098, 13)
    face = .0032+.0016*np.abs(y/.0098)**1.3
    rows = [np.array([c+DOME_P*x+LEFT*yy+DOME_N*(-.0050 if low else ff) for yy, ff in zip(y, face)]) for x, low in
            [(-.0052, True), (-.0052, False), (.0052, False), (.0052, True)]]
    kit.add('dash_dome_switch', 'control', sheet(np.array(rows[1:3]), DOME_N), p)
    kit.add('dash_dome_switch', 'control', sheet(np.array(rows[:2]), -DOME_P), p)
    kit.add('dash_dome_switch', 'control', sheet(np.array(rows[2:]), DOME_P), p)
    for k in [0, -1]:
        kit.add('dash_dome_switch', 'control', sheet(np.array([[r[k] for r in rows[:2]],
                                                               [r[k] for r in rows[:1:-1]]]), LEFT*(-1 if k == 0 else 1)), p)


def interior_mirror(kit):
    p = 'RearMirror_Pivot'
    N, R, U, c = MIRROR_N, MIRROR_R, MIRROR_UP, MIRROR
    a, b, r = .1120, .0305, .0195
    rows = [(.0002, .0052), (.0010, .0046), (.0018, .0034), (.0018, .0022), (.0010, .0009), (-.0012, 0), (-.0060, -.0004),
            (-.0120, .0004), (-.0175, .0030),
            (-.0220, .0074), (-.0252, .0128), (-.0272, .0190), (-.0282, .0250), (-.0285, .0300)]
    sections = [rounded(a-s*1.25, b-s, max(r-s, .0006), 8) for _, s in rows]
    kit.add('rear_mirror', 'control', loft([c+N*h for h, _ in rows], R, U, sections, away(c-N*.012)), p)
    edge = rounded(a-.0052*1.25, b-.0052, r-.0052, 9)
    v = np.concatenate([[[0, 0]], edge]); k = len(edge)
    faces = np.array([(0, 1+j, 1+(j+1) % k) for j in range(k)])
    half = edge.max(axis=0)
    # U left to right for the driver, V=0 at the top (one image maps onto the glass).
    uv = np.column_stack([v[:, 0]/half[0]/2+.5, .5-v[:, 1]/half[1]/2])
    kit.exact('rear_mirror_glass', 'mirror', soup(c+N*.0003+v[:, :1]*R+v[:, 1:]*U, faces, uv, N, np.tile(N, (len(v), 1))), p)
    # Day/night tab under the frame.
    kit.add('rear_mirror', 'control', chip(c-U*(b-.002)-N*.012, R, N, .0240, .0100, .0100, .0040, .0022) if np.dot(np.cross(R, N), U) < 0
            else chip(c-U*(b-.002)-N*.012, N, R, .0100, .0240, .0100, .0040, .0022), p)
    # Ball joint, arm and the pad on the windscreen stay with the body.
    ball = MIRROR_BALL
    kit.add('dash', 'hardware', revolve(ball-N*-.004, -N, [(0, -.0100), (.0060, -.0082), (.0092, -.0040), (.0100, 0), (.0092, .0042),
                                                           (.0072, .0070)], 24))
    glass_n = unit([-.383, 0, -.924])
    foot = np.array([.2035, 0, 1.0505])
    arm = smooth_path([ball-N*.004, ball-N*.016+[0, 0, .002], foot+glass_n*.016+[-.006, 0, -.001], foot+glass_n*.007], .003)
    kit.add('dash', 'hardware', tube(arm, .0056, sides=14))
    y = unit([0, 1, 0]); x = np.cross(y, glass_n)
    kit.add('dash', 'hardware', chip(foot, x, y, .0360, .0270, .0085, .0070, .0028, 3, 5))


# ---------------------------------------------------------------- release handles
def releases(kit):
    # Bonnet: a black pull on the left kick panel, below the end of the dash.
    p, o = 'HoodRelease_Pivot', HOOD_PIVOT
    X, Y, Z = np.array([-1., 0, 0]), np.array([0, 0, 1.]), -LEFT     # rear, up, into the cabin
    kit.add('dash', 'control', chip(o+LEFT*.0105, X, Y, .0480, .0620, .0070, .0070, .0022) if np.dot(np.cross(X, Y), Z) > 0
            else chip(o+LEFT*.0105, Y, X, .0620, .0480, .0070, .0070, .0022))
    for k in [-1, 1]:
        add_screw(kit, o+LEFT*.0036+Y*.0230*k+X*-.010, Z, .0034)
    kit.add('dash_hood_release', 'control', revolve(o+LEFT*.0040, Z, [(.0105, 0), (.0105, .0085), (.0095, .0105), (.0060, .0115), (0, .0117)], 24), p)
    up = unit(X*.45+Y*.90); side = np.cross(Z, up)
    blade = [(.000, .0085, .0040), (.020, .0080, .0038), (.036, .0095, .0040), (.046, .0140, .0050), (.060, .0165, .0058),
             (.074, .0165, .0058), (.082, .0150, .0050), (.0865, .0115, .0034), (.0878, .0075, .0016)]
    kit.add('dash_hood_release', 'control', loft([o+Z*(.0055+.012*np.clip(s/.05, 0, 1)**1.5)+up*s for s, _, _ in blade], side, Z, [rounded(w, t, min(w, t)*.8, 5) for _, w, t in blade],
            away(o+Z*.012+up*.045)), p)
    for s in np.linspace(.052, .076, 6):
        kit.add('dash_hood_release', 'control', chip(o+Z*(.0175+.0053)+up*s, side, up, .0240, .0018, .0012, .0008, .0005, 1, 2, False) if np.dot(np.cross(side, up), Z) > 0
                else chip(o+Z*(.0175+.0053)+up*s, up, side, .0018, .0240, .0012, .0008, .0005, 1, 2, False), p)
    # Engine cover: pull handle on the bulkhead behind the driver.
    p, o = 'EngineRelease_Pivot', ENGINE_PIVOT
    N, U = ENGINE_N, ENGINE_UP
    x, y = (LEFT, U) if np.dot(np.cross(LEFT, U), N) > 0 else (U, LEFT)
    size = lambda wide, tall: (wide, tall) if np.allclose(x, LEFT) else (tall, wide)
    kit.add('dash', 'control', chip(o+U*.024-N*.0120, x, y, *size(.0580, .0900), .0130, .0080, .0028))
    kit.add('dash', 'recess', chip(o+U*.030+N*.0009, x, y, *size(.0400, .0560), .0004, .0060, .0002, 1, 4, False))
    for k in [-1, 1]:
        add_screw(kit, o+U*(.024+.0375*k)+N*.0010, N, .0034)
        kit.add('dash', 'control', chip(o+LEFT*.0175*k+N*.0008, *((U, N) if np.dot(np.cross(U, N), LEFT) > 0 else (N, U)),
                                        *((.0120, .0140) if np.dot(np.cross(U, N), LEFT) > 0 else (.0140, .0120)), .0030, .0035, .0008, 1, 3))
    kit.add('dash_engine_release', 'control', cylinder(o-LEFT*.0165+N*.0040, o+LEFT*.0165+N*.0040, .0046, 16), p)
    grip = [(.000, .0140, .0036), (.012, .0140, .0036), (.026, .0145, .0040), (.040, .0180, .0052), (.050, .0195, .0062),
            (.058, .0185, .0058), (.0625, .0155, .0042), (.0640, .0110, .0020)]
    kit.add('dash_engine_release', 'control', loft([o+N*(.0055+.0035*np.clip(s/.05, 0, 1)**2)+U*s for s, _, _ in grip], LEFT, N, [rounded(w, t, min(w, t)*.8, 5) for _, w, t in grip],
            away(o+N*.007+U*.032)), p)


# ---------------------------------------------------------------- steering wheel
def wheel_stitching(vertices):
    """Lacing along the inside of the rim, measured from the refined donor wheel.

    The donor rim is slightly eccentric, so its inner edge is followed by angle;
    the three spokes, whose leather covers the lacing, are left out.
    """
    q = np.asarray(vertices)-COLUMN
    t, y, u = q@SHAFT, q[:, 1], q@RISE
    radius, angle = np.hypot(y, u), np.arctan2(u, y)
    steps = np.arange(0, 360, 1.5)
    outer, depth = [], []
    for s in np.deg2rad(steps):
        near_by = (np.abs(np.angle(np.exp(1j*(angle-s)))) < np.deg2rad(3.5)) & (radius > .150)
        R = radius[near_by]
        outer.append(R.max())
        rim = near_by.copy(); rim[near_by] = R > R.max()-.006
        depth.append(np.median(t[rim]))
    outer, depth = blur(np.tile(outer, 3), 4)[240:480], blur(np.tile(depth, 3), 4)[240:480]
    clear = np.ones(len(steps), bool)
    for centre, spread in [(-22, 22), (202, 22), (-90, 14)]:
        clear &= np.abs((steps-centre+180) % 360-180) > spread
    meshes = []
    runs = np.split(np.arange(len(steps)*2), np.where(np.diff(np.tile(clear, 2).astype(int)) != 0)[0]+1)
    for run in runs[1:-1]:
        if not clear[run[0] % 240] or run[0] >= 240:
            continue
        a = np.deg2rad(run*1.5)
        k = run % 240
        middle = outer[k]-.0126
        for sign in [-1, 1]:
            phi = .30*sign
            R = middle-.01262*np.cos(phi); d = depth[k]+.01262*np.sin(phi)
            p = COLUMN+SHAFT*d[:, None]+LEFT*(R*np.cos(a))[:, None]+RISE*(R*np.sin(a))[:, None]
            n = -(LEFT*np.cos(a)[:, None]+RISE*np.sin(a)[:, None])*np.cos(phi)+SHAFT*np.sin(phi)
            meshes.append(stitches(p, n, .0062, .0044, .00052))
    v, n = merge(meshes)[:2]
    return v, n


# ---------------------------------------------------------------- what the build script uses
def controls():
    """All replaced parts as dicts: name, v, n, uv (metres), parent node, material."""
    kit = Kit()
    for side in [1, -1]:
        dash_roll(kit, side)
    top_pad(kit); binnacle(kit); instrument_controls(kit); console(kit)
    steering_column(kit); stalks(kit); ignition(kit); handbrake(kit)
    sun_visors(kit); dome_lamp(kit); interior_mirror(kit); releases(kit)
    return kit.result()


def control_table():
    """Rest-pose-relative motion in each pivot's own three.js frame.

    `use` names what each stroke does in the car; extra strokes of one control
    (push/pull of the stalks, the horn push) are listed beside the main one.
    """
    X, Y, Z = [1, 0, 0], [0, 1, 0], [0, 0, 1]
    turn = lambda axis, a, b, **k: dict(axis=axis, range=[a, b], type='rotate', **k)
    slide = lambda axis, a, b, **k: dict(axis=axis, range=[a, b], type='slide', **k)
    return {
        'Stalk_L_Pivot': turn(Z, -.13, .13, use='turn signals: up right, down left',
            pushPull=dict(axis=Y, range=[-.10, .10], type='rotate', use='+ towards the driver: flash; - away: high beam latched'),
            press=dict(axis=X, range=[-.004, 0], type='slide', use='- towards the column: horn')),
        'Stalk_R_Pivot': turn(Z, -.13, .13, detents=[-.13, 0, .065, .13], use='wipers: up slow then fast, down single wipe or, held, intermittent',
            pushPull=dict(axis=Y, range=[-.10, 0], type='rotate', use='- towards the driver: washer')),
        'IgnitionKey_Pivot': turn(Z, 0, 2.18, detents=[0, .70, 1.40, 2.18], use='clockwise: lock, accessory, run, start (sprung back to run)'),
        'KeyFob_Pivot': turn(Z, -2.18, 0, use='counter-rotate by the key angle so the fob keeps hanging'),
        'Handbrake_Pivot': turn(Z, 0, .42, use='raised is on; car.js already drives it'),
        'HandbrakeButton_Pivot': slide(X, -.006, 0, use='- pressed in to release'),
        'GloveLid_Pivot': turn(X, 0, .72, use='hinged at the front, rear edge rises; the windscreen limits it'),
        'TripReset_Pivot': slide(X, -.004, 0, use='- pushed in: trip meter to zero'),
        'SunVisor_L_Pivot': turn(X, 0, 1.75, use='swings down and forward, short of the interior mirror'),
        'SunVisor_R_Pivot': turn(X, 0, 1.75, use='swings down and forward, short of the interior mirror'),
        'DomeSwitch_Pivot': turn(X, -.16, .16, detents=[-.16, 0, .16], use='rocker: on, door, off'),
        'RearMirror_Pivot': turn(Y, -.20, .20, use='aim left and right',
            tilt=dict(axis=X, range=[-.15, .15], type='rotate', use='aim up and down; -.07 is the night position')),
        'HoodRelease_Pivot': turn(X, 0, .55, use='pull back to release the bonnet'),
        'EngineRelease_Pivot': turn(X, 0, .60, use='pull out to release the engine cover'),
    }
