"""Upholstered cabin trim fitted to the donor shell, in metres: X forward, Y left, Z up.

The donor's own trim is one low-poly atlas mesh: faceted pillars, a flat door
card with printed vents and an open headliner. Everything here is lofted from
section curves instead, so edges carry real 2-12 mm radii, leather and cloth
keep one physical grain size, and creases, seams and stitches are geometry.

Sources: ref/DeLorean_black_interior.jpg, ref/Delorean_dmc-12_later_style_*.jpg,
ref/De_Lorean_DMC-12_in_Morges_2012_-_Interior_3.jpg, ref/Passenger1.JPG and
ref/studio 03-07, 09, 12. Workshop manual P:03 names the parts: upper and lower
door trim pads, door control panel bezel, front and rear headliner, rear quarter
trim panel (which carries the rear radio speaker; the doors have none).

Only the left side is described. The right side is its mirror image, apart from
the mirror switch, which the right-hand door replaces with a blanking cap.
"""
from collections import defaultdict
import numpy as np
from donor_cabin import tube, pillow
from donor_doors import skin_geometry, door_shell, plate
from donor_hinges import cylinder

# --------------------------------------------------------------------------
# Donor geometry replaced by this module (component ids and, for the welded
# component 0 of M_Interior_Max, FBX UV islands). Every comp-0 island that the
# rig puts on a door is dropped as well; see replaces().
SKIP_COMPONENTS = {
    20, 21,                          # wheel-arch humps behind the seats
    22, 23, 24, 25,                  # printed speaker patches and belt slots
    35, 36, 37, 38, 39, 40, 42, 43, 44, 45,   # boxy sun visors and their clips
    51, 78, 123, 138,                # printed vent / switch strips on the armrests
    73, 74, 75, 76, 77,              # printed seam strips, left door card
    132, 133, 134, 135, 136}         # printed seam strips, right door card
SKIP_ISLANDS = {
    931, 457,                        # A-pillar trims
    556, 693, 573, 814, 387, 926,    # headliner halves, header lips, rear lips
    1076, 1062, 1208, 1064,          # rear quarter panels and their lower lips
    574, 815, 816, 575,              # quarter / headliner corner strips
    1209, 1210, 1211, 1212, 1213, 1065, 1066, 1067, 1068, 1069,   # quarter rear returns
    1214, 1215, 1216, 1217, 1070, 1071, 1072, 1073,               # quarter shoulder patches
    384, 385, 386, 1347, 1348, 1349, 1350,                        # armrest extensions
    1986, 1987, 1990, 1958, 1959, 1962,                           # sill top strips
    1221, 1924, 1342, 2322,                                       # flat strips round the doorways
    1218, 1219, 1222, 1358, 1364, 1908, 1912,                     # front end cap of the donor's door, left on the body
    1345, 1346, 1343, 1461, 1467, 2198, 2202, *range(1542, 1586)}
FRONT_STRIPS = {1220, 1224}                                       # strip round the doorway: front run only


def replaces(component, island=None, parent='Body', v=None):
    """True when this donor surface (or its triangle v) is rebuilt here."""
    if component:
        return component in SKIP_COMPONENTS
    if island in FRONT_STRIPS and v is not None and v[:, 0].max() > .06:
        return True
    return parent.startswith('Door_') or island in SKIP_ISLANDS


# --------------------------------------------------------------------------
# Section tools

def table(x, knots):
    """Monotone cubic through the knots: no overshoot between measured points."""
    knots = np.asarray(knots, float)
    t = knots[:, 0]
    x = np.asarray(x, float)
    columns = []
    for y in knots[:, 1:].T:
        h = np.diff(t)
        d = np.diff(y)/h
        m = np.zeros(len(t))
        m[0], m[-1] = d[0], d[-1]
        for i in range(1, len(t)-1):
            if d[i-1]*d[i] > 0:
                a, b = 2*h[i]+h[i-1], h[i]+2*h[i-1]
                m[i] = (a+b)/(a/d[i-1]+b/d[i])
        i = np.clip(np.searchsorted(t, x)-1, 0, len(t)-2)
        q = np.clip((x-t[i])/h[i], 0, 1)
        columns.append((2*q**3-3*q*q+1)*y[i]+(q**3-2*q*q+q)*h[i]*m[i]
                       + (3*q*q-2*q**3)*y[i+1]+(q**3-q*q)*h[i]*m[i+1])
    return columns[0] if len(columns) == 1 else np.stack(columns, axis=-1)


def smooth(a, b, x):
    q = np.clip((np.asarray(x, float)-a)/(b-a), 0, 1)
    return q*q*(3-2*q)


def fillet(points, radii, arc=4, spans=1):
    """Polyline with circular corners and a constant sample count.

    The count depends only on arc and spans, so sections of one part can be
    joined station by station whatever their proportions.
    """
    p = np.asarray(points, float)
    n = len(p)
    radii = np.broadcast_to(radii, n-2)
    arcs = np.broadcast_to(arc, n-2)
    spans = np.broadcast_to(spans, n-1)
    corner = []
    for i in range(1, n-1):
        a, b = p[i-1]-p[i], p[i+1]-p[i]
        la, lb = np.linalg.norm(a), np.linalg.norm(b)
        a, b = a/max(la, 1e-9), b/max(lb, 1e-9)
        half = np.arccos(np.clip(a@b, -1, 1))/2
        t = min(radii[i-1]/max(np.tan(half), 1e-4), .49*la, .49*lb)
        u = np.linspace(0, 1, arcs[i-1]+1)[:, None]
        w = np.sin(half)
        den = (1-u)**2+2*u*(1-u)*w+u*u
        corner.append(((1-u)**2*(p[i]+a*t)+2*u*(1-u)*w*p[i]+u*u*(p[i]+b*t))/den)
    out = [p[:1]]
    for i in range(n-1):
        start = p[0] if i == 0 else corner[i-1][-1]
        end = p[-1] if i == n-2 else corner[i][0]
        q = np.linspace(0, 1, spans[i]+1)[1:, None]
        out.append(start+(end-start)*q)
        if i < n-2:
            out.append(corner[i][1:])
    return np.concatenate(out)


def outline(w, h, r, count=7, across=1, up=1):
    """Rounded rectangle of half size w, h with a fixed number of samples.

    across/up split the straight sides, so nested outlines join one to one and
    no facet grows too long for the vertex-AO bake. r may differ per corner:
    (+,+), (-,+), (-,-), (+,-).
    """
    points = []
    for (sx, sy), start, q in zip([(1, 1), (-1, 1), (-1, -1), (1, -1)], [0, 90, 180, 270], np.broadcast_to(r, 4)):
        a = np.deg2rad(np.linspace(start, start+90, count))
        points.append(np.column_stack([sx*(w-q)+q*np.cos(a), sy*(h-q)+q*np.sin(a)]))
    out = []
    for i, corner in enumerate(points):
        a, b, k = corner[-1], points[(i+1) % 4][0], across if i % 2 == 0 else up
        out += [corner, a+(b-a)*(np.arange(1, k)/k)[:, None]]
    return np.concatenate(out)


class Sheet:
    """Grid surface P[station, sample] with area-weighted smooth normals."""

    def __init__(self, rows, toward, closed=False, loop=False):
        self.P = np.asarray(rows, float)
        self.closed, self.loop = closed, loop      # closed section / closed path
        self.toward = np.asarray(toward, float)
        self.sign = 1
        self.sign = -1 if np.sum(self.normals()*(self.toward-self.P)) < 0 else 1

    def quads(self):
        m, n = self.P.shape[:2]
        i, j = np.meshgrid(np.arange(m if self.loop else m-1),
                           np.arange(n if self.closed else n-1), indexing='ij')
        i1, j1 = (i+1) % m, (j+1) % n
        q = np.stack([i*n+j, i1*n+j, i1*n+j1, i*n+j1], axis=-1)
        return q if self.sign > 0 else q[..., ::-1]

    def normals(self):
        p = self.P.reshape(-1, 3)
        q = self.quads().reshape(-1, 4)
        face = np.cross(p[q[:, 2]]-p[q[:, 0]], p[q[:, 3]]-p[q[:, 1]])
        n = np.zeros_like(p)
        for k in range(4):
            np.add.at(n, q[:, k], face)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        return n.reshape(self.P.shape)

    def displace(self, height):
        """Move along the normal; positive is out toward the viewer."""
        self.P = self.P+self.normals()*np.asarray(height)[..., None]
        return self

    def metric(self):
        """Arc length across the section and along the path, in metres."""
        du = np.linalg.norm(np.diff(self.P, axis=1), axis=2)
        dv = np.linalg.norm(np.diff(self.P, axis=0), axis=2)
        u = np.concatenate([np.zeros((len(self.P), 1)), np.cumsum(du, axis=1)], axis=1)
        v = np.concatenate([[0], np.cumsum(np.median(dv, axis=1))])
        return u-u[:, u.shape[1]//2][:, None], np.repeat(v[:, None], u.shape[1], axis=1)

    def soup(self, keep=None, normals=None):
        n = self.normals() if normals is None else normals
        u, v = self.metric()
        q = self.quads()
        if keep is not None:
            q = q[np.asarray(keep)[:q.shape[0], :q.shape[1]]]
        q = q.reshape(-1, 4)
        f = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
        p = self.P.reshape(-1, 3)
        solid = np.linalg.norm(np.cross(p[f[:, 1]]-p[f[:, 0]], p[f[:, 2]]-p[f[:, 0]]), axis=1) > 1e-10
        f = f[solid].ravel()
        uv = np.stack([u, v], axis=-1).reshape(-1, 2)
        return p[f], n.reshape(-1, 3)[f], uv[f]


def box_uv(v, n):
    """Metre UVs for small parts, by dominant axis."""
    axes = np.argmax(np.abs(n.reshape(-1, 3, 3).mean(axis=1)), axis=1)
    uv = np.empty((len(v), 2))
    for axis, pair in [(0, [1, 2]), (1, [0, 2]), (2, [0, 1])]:
        mask = np.repeat(axes == axis, 3)
        uv[mask] = v[mask][:, pair]
    return uv


class Trim:
    def __init__(self):
        self.parts = defaultdict(list)

    def add(self, finish, mesh, keep=None):
        if isinstance(mesh, Sheet):
            mesh = mesh.soup(keep)
        v, n = mesh[:2]
        uv = mesh[2] if len(mesh) > 2 else box_uv(v, n)
        self.parts[finish].append((v, n, uv))

    def merge(self, other):
        for finish, pieces in other.parts.items():
            self.parts[finish] += pieces
        return self

    def mirrored(self):
        out = Trim()
        for finish, pieces in self.parts.items():
            for v, n, uv in pieces:
                out.parts[finish].append(((v*[1, -1, 1]).reshape(-1, 3, 3)[:, ::-1].reshape(-1, 3),
                                          (n*[1, -1, 1]).reshape(-1, 3, 3)[:, ::-1].reshape(-1, 3),
                                          uv.reshape(-1, 3, 2)[:, ::-1].reshape(-1, 2)))
        return out

    def result(self):
        return {k: tuple(np.concatenate([p[i] for p in v]) for i in range(3)) for k, v in self.parts.items()}

    def stitches(self, path, normal, pitch=.0052, length=.0037, width=.0011, height=.0007):
        """Thread as four-triangle lozenges: real relief at a tenth of the cost of tubes."""
        path = np.asarray(path, float)
        normal = np.broadcast_to(normal, path.shape)
        along = np.linalg.norm(np.diff(path, axis=0), axis=1)
        s = np.r_[0, np.cumsum(along)]
        count = int((s[-1]-.002)//pitch)
        if count < 1:
            return
        mid = .001+pitch*(np.arange(count)+.5)
        at = lambda d, f: np.stack([np.interp(d, s, f[:, k]) for k in range(3)], axis=1)
        a, b, c, n = at(mid-length/2, path), at(mid+length/2, path), at(mid, path), at(mid, normal)
        t = b-a
        t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-12)
        n = n-t*np.sum(n*t, axis=1, keepdims=True)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        side = np.cross(t, n)
        lift = n*.0002
        a, b = a+lift, b+lift
        top, right, left = c+n*height, c+side*width/2+lift, c-side*width/2+lift
        v = np.stack([a, right, top, a, top, left, b, top, right, b, left, top], axis=1).reshape(-1, 3)
        na, nb, nr, nl = n*.6-t*.6, n*.6+t*.6, n*.35+side*.9, n*.35-side*.9
        q = np.stack([na, nr, n, na, n, nl, nb, n, nr, nb, nl, n], axis=1).reshape(-1, 3)
        q /= np.linalg.norm(q, axis=1, keepdims=True)
        self.parts['thread'].append((v, q, box_uv(v, q)))

    def bar(self, finish, a, b, up, width, height, bevel=.0004):
        """Slim blade between two hidden ends (vent slats, grille bars)."""
        a, b, up = (np.asarray(k, float) for k in [a, b, up])
        t = (b-a)/np.linalg.norm(b-a)
        up = up-t*(up@t)
        up /= np.linalg.norm(up)
        side = np.cross(t, up)
        w, h, r = width/2, height/2, bevel
        ring = [(w, h-r), (w-r, h), (r-w, h), (-w, h-r), (-w, r-h), (r-w, -h), (w-r, -h), (w, r-h)]
        ring = np.array([side*x+up*y for x, y in ring])
        # Few stations are enough: the blades are straight and mostly in shade.
        rows = np.stack([a+ring, (a+b)/2+ring, b+ring])
        sheet = Sheet(rows, a+up*10, closed=True)
        n = ring/np.maximum(np.linalg.norm(ring, axis=1, keepdims=True), 1e-12)
        if np.sum(sheet.normals()[1]*n) < 0:
            sheet.sign *= -1
        self.add(finish, sheet)


def creases(U, V, count, seed, spread=.25, length=(.05, .16), width=(.0022, .0042), depth=(.00025, .0008)):
    """Soft folds of stretched leather, running along U; heights in metres.

    Folds stay wider than the mesh spacing. Finer wrinkles belong to the
    material's normal map.
    """
    rng = np.random.default_rng(seed)
    out = np.zeros(np.broadcast_shapes(np.shape(U), np.shape(V)))
    lo, hi = np.array([U.min(), V.min()]), np.array([U.max(), V.max()])
    for _ in range(count):
        u0, v0 = lo+(hi-lo)*rng.random(2)
        l, w, d = (rng.uniform(*r) for r in [length, width, depth])
        slope, bend = rng.normal(0, spread), rng.normal(0, 1.2)
        s = (U-u0)/(l/2)
        off = V-v0-slope*(U-u0)-bend*(U-u0)**2-.0012*np.sin((U-u0)/.013+u0*90)
        fade = np.exp(-s**4)
        out += fade*d*(.45*np.exp(-((abs(off)-1.9*w)/(1.2*w))**2)-np.exp(-(off/w)**2))
    return out


def undulation(U, V, seed, height=.0006, scale=.07):
    """Slow padding unevenness, so large panels do not reflect like plate."""
    rng = np.random.default_rng(seed)
    out = 0
    for _ in range(5):
        a, f, p = rng.uniform(0, np.pi), rng.uniform(.7, 1.5)*2*np.pi/scale, rng.uniform(0, 6.28)
        out = out+np.sin((U*np.cos(a)+V*np.sin(a))*f+p)
    return out*height/5


def resample(path, step, *fields):
    """Even spacing along a polyline, for the path and any fields on it."""
    path = np.asarray(path, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    q = np.linspace(0, s[-1], max(2, int(np.ceil(s[-1]/step))+1))
    result = [np.stack([np.interp(q, s, k) for k in np.asarray(f, float).T], axis=1) for f in (path, *fields)]
    return result if fields else result[0]


def unit(v):
    v = np.asarray(v, float)
    return v/np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def ray_hits(origins, directions, tri):
    """Nearest hit distance of each ray on a small triangle set (nan if none)."""
    a, e1, e2 = tri[:, 0], tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0]
    out = np.full(len(origins), np.nan)
    for i, (o, d) in enumerate(zip(origins, np.broadcast_to(directions, np.shape(origins)))):
        h = np.cross(d, e2)
        det = np.sum(e1*h, axis=1)
        with np.errstate(divide='ignore', invalid='ignore'):
            s = o-a
            u = np.sum(s*h, axis=1)/det
            q = np.cross(s, e1)
            v = q@d/det
            t = np.sum(e2*q, axis=1)/det
        ok = (abs(det) > 1e-14) & (u >= -1e-6) & (v >= -1e-6) & (u+v <= 1+1e-6) & (t > 0)
        if ok.any():
            out[i] = t[ok].min()
    return out


def cap(ring, toward, rings=3, center=None):
    """Close a section with concentric rings, evenly sized for the AO bake."""
    ring = np.asarray(ring, float)
    c = ring.mean(0) if center is None else np.asarray(center, float)
    rows = [ring+(c-ring)*q for q in np.linspace(0, 1, rings+1)]
    return Sheet(rows, toward, closed=True)


# --------------------------------------------------------------------------
# Measured donor envelope (left side)

def sill_z(x):
    """Window sill of the door, inner edge."""
    return .7935-.0445*np.asarray(x, float)


# Armrest: top line, inner face, lowest line and where the underside starts.
# The lowest line clears the handbrake grip (z .457 at x .24, y .67-.69).
ARM_TOP = [(-.66, .541), (-.37, .545), (-.30, .547), (-.10, .550), (0, .555), (.05, .5605), (.10, .570), (.15, .585),
           (.20, .605), (.25, .630), (.30, .657), (.35, .684), (.39, .701), (.47, .708)]
ARM_FACE = [(-.66, .655), (-.30, .6545), (0, .6515), (.17, .650), (.33, .649), (.386, .641), (.47, .641)]
ARM_LOW = [(-.66, .412), (-.37, .414), (-.28, .424), (-.10, .416), (0, .414), (.10, .421), (.17, .434),
           (.24, .444), (.30, .447), (.34, .453), (.385, .478), (.42, .522), (.47, .556)]
ARM_FOOT = [(-.66, .700), (-.37, .702), (0, .720), (.25, .716), (.35, .716), (.47, .735)]
# Forward end of the armrest follows the fixed dashboard cheek, 5 mm clear.
ARM_NOSE = [(.630, -.016), (.641, -.007), (.650, 0), (.680, .0235), (.715, .049), (.742, .062), (.765, .073), (.83, .078)]
ARM_NOSE_X, ARM_TAIL_X, TAIL_RAKE = .386, -.366, .74


def arm_section(x0, nose, tail, back=.822):
    """Armrest section in 3D; nose/tail blend in the raked end planes."""
    zt, zb, yf, foot = (float(table(x0, k)) for k in [ARM_TOP, ARM_LOW, ARM_FACE, ARM_FOOT])
    h = zt-zb
    p = [(back, zt-.016), (.768, zt-.004), (.757, zt), (yf, zt+.0015), (yf-.0008, zt-.42*h),
         (yf+.012, zb+.24*h), (foot, zb), (back, zb+.004)]
    yz = fillet(p, [.004, .003, .026, .20, .035, .034], arc=[1, 1, 6, 4, 4, 4], spans=[1, 1, 4, 3, 3, 2, 3])
    y, z = yz.T
    x = x0+nose*(table(y, ARM_NOSE)+ARM_NOSE_X-x0)*(1 if nose else 0)
    x = x+tail*(.545-z)*TAIL_RAKE
    # Heights follow the true x of each point so the top line stays continuous
    # with the bezel and the upper pad where the end planes are raked.
    q = (z-zb)/h
    z = table(x, ARM_LOW)*(1-q)+table(x, ARM_TOP)*q
    return np.column_stack([x, y, z])


def arm_face_y(x, z):
    """Inner face of the armrest at a side-view position."""
    s = arm_section(x, 0, 0)
    face = s[np.argmax(s[:, 2]):]
    order = np.argsort(face[:, 2])
    return float(np.interp(z, face[order, 2], face[order, 1]))


# --------------------------------------------------------------------------
# Door

SEAMS = [.267, .080, -.106, -.300, -.489]          # stitched joins of the upper pad
BEZEL = (-.105, .338)                              # door control panel bezel
BEZEL_Y = (.690, .7515)
CUP = (.066, .222, .507, .066)                     # handle recess: x0, x1, centre z, height
DUCT = np.array([.4165, .6795, .6415])             # dashboard transfer duct it mates with
RELEASE_PIVOT = np.array([.150, .6995, .5145])
LOCK_PIVOT = np.array([.112, .7205, .5735])


def upper_pad(t):
    """Upper trim pad: waist roll, five double-stitched seams, soft creases."""
    xs = set(np.round(np.linspace(-.650, .440, 46), 4))
    for s in SEAMS:
        xs = {x for x in xs if abs(x-s) > .013} | {s+d for d in [-.0115, -.0065, -.0045, -.0018, 0, .0018, .0045, .0065, .0115]}
    xs = np.array(sorted(xs))
    low = [(-.70, .800), (-.665, .790), (-.64, .762), (-.60, .728), (-.52, .678), (-.45, .640), (-.40, .586), (-.36, .552), (-.32, .5375), (-.29, .5345)]

    def section(x, inset=0):
        sill = float(sill_z(x))
        bottom = float(table(x, low)) if x < -.29 else float(table(x, ARM_TOP))-.012
        # Slight hollow below the waist roll, filling out again to the armrest.
        belly = .0075*smooth(0, .12, sill-bottom)
        y = .7475+.016*smooth(.395, .462, x)+.004*smooth(-.60, -.67, x)
        p = [(.806, sill-.004), (.797, sill+.0010), (y-.0005+inset, sill+.0008), (y+inset, sill-.050),
             (y+belly+inset, (sill*.45+bottom*.55)), (y+belly+.002+inset, bottom+inset), (.822, bottom+.004+inset)]
        h = max(sill-bottom, .06)
        return fillet(p, [.003, min(.026, h*.35), .10, .16, min(.012, h*.2)], arc=[2, 6, 3, 3, 3],
                      spans=[1, 2, 4, 11, 11, 2])
    rows = []
    # Rolled ends reach back to the door shell, so an open door shows no gap.
    for x, inset in [(-.672, .070), (-.672, .040), (-.6715, .014), (-.669, .006), (-.664, .0018)]:
        rows.append(np.column_stack([np.full(len(section(x)), x), section(max(x, -.664), inset)]))
    for x in xs:
        s = section(x)
        rows.append(np.column_stack([np.full(len(s), x), s]))
    for x, inset in [(.450, .0018), (.456, .006), (.4595, .014), (.461, .035), (.461, .058)]:
        rows.append(np.column_stack([np.full(len(section(x)), x), section(min(x, .450), inset)]))
    rows = np.array(rows)
    # The skin leans inboard above the waist; stay behind it at both ends.
    skin = table(rows[..., 2], [(.40, .824), (.70, .826), (.76, .8255), (.78, .820), (.80, .8125), (.82, .800), (.84, .788), (.90, .75)])
    rows[..., 1] = np.minimum(rows[..., 1], skin)
    sheet = Sheet(rows, [0, 0, .75])
    X, Z = sheet.P[..., 0], sheet.P[..., 2]
    U, _ = sheet.metric()
    face = smooth(-.13, -.10, U)*(1-smooth(.150, .175, U))
    d = np.min([abs(X-s) for s in SEAMS], axis=0)
    # Pulled down at each join, slightly full between the joins.
    height = -.0024*np.exp(-(d/.0022)**2)-.0011*np.exp(-(d/.010)**2)+.0012*smooth(.004, .07, d)
    folds = creases(X, Z, 38, 7, spread=.12, length=(.06, .20), width=(.0065, .0105), depth=(.0006, .0015))
    height = height+folds*(.35+.65*smooth(.003, .012, d))+undulation(X, Z, 3, .0007, .11)
    sheet.displace(height*face)
    t.add('leather', sheet)
    N = sheet.normals()
    for s in SEAMS:
        for offset in [-.0045, .0045]:
            i = int(np.argmin(abs(X[:, 0]-(s+offset))))
            stop = np.searchsorted(-sheet.P[i, :, 2], -(sheet.P[i, :, 2].min()+.004), side='left')
            span = slice(5, max(stop, 12))
            t.stitches(sheet.P[i, span], N[i, span])


def lower_pad(t):
    """Lower trim pad: the armrest with its raked ends, duct mouth and cup."""
    x0, x1, cz, ch = CUP
    xs = [(x, 0, 1-smooth(ARM_TAIL_X, -.20, x)) for x in np.linspace(-.350, -.115, 17)]
    xs += [(BEZEL[0]+.003, 0, 0)]
    xs += [(x, 0, 0) for x in np.linspace(-.090, x0-.014, 11)]
    xs += [(x, 0, 0) for x in np.linspace(x0, x1, 9)]
    # Straight sections up to the bezel's front edge, then the rake is taken up.
    xs += [(x, 0, 0) for x in [.241, .262, .283, .304, .322, BEZEL[1]-.0035]]
    xs += [(.343, .15, 0), (.352, .35, 0), (.360, .58, 0), (.367, .80, 0), (.372, 1, 0)]
    rows = [arm_section(*k) for k in xs]
    hole_cup = [i for i, k in enumerate(xs) if x0-1e-6 <= k[0] <= x1+1e-6]
    # Slide the face samples so that one pair follows the cup's upper and lower
    # edge; neighbouring sections ease back to their even spacing.
    n = len(rows[0])
    mid = rows[hole_cup[4]]
    edge = np.array([cz-ch/2+.006, cz+ch/2-.006])
    j_low, j_top = (int(np.argmin(abs(mid[:, 2]-z)+9*(mid[:, 1] > .69))) for z in edge)
    j_low = max(j_low, j_top+2)
    for (x, *_), r in zip(xs, rows):
        w = 1-smooth(0, .05, max(x0-x, x-x1))
        face = np.flatnonzero((r[:, 1] < .672) & (np.arange(n) > np.argmax(r[:, 2])))
        if w > 0 and face[0] < j_top and face[-1] > j_low:
            z = r[face, 2]
            z = z+w*(np.interp(z, [z.min(), r[j_low, 2], r[j_top, 2], z.max()], [z.min(), *edge, z.max()])-z)
            r[face, 1], r[face, 2] = [arm_face_y(x, k) for k in z], z
    # Rounded front and rear rims, then flat ends.
    base = Sheet(rows, [0, 0, .5])
    N = base.normals()
    front = [base.P[-1]+unit([.787, -.616, 0])*s-N[-1]*i for s, i in
             [(.0040, .0008), (.0075, .0030), (.0098, .0062), (.0106, .0105)]]
    rear = [base.P[0]+unit([-.80, 0, -.60])*s-N[0]*i for s, i in
            [(.0104, .0105), (.0096, .0062), (.0073, .0030), (.0040, .0008)]]
    rows = rear+list(base.P)+front
    shift = len(rear)
    sheet = Sheet(rows, [0, 0, .5])
    U, V = sheet.metric()
    X = sheet.P[..., 0]
    body = smooth(-.352, -.32, X)*(1-smooth(.33, .36, X))
    face = smooth(.05, .10, U-U[:, :1])*(1-smooth(.02, .06, U-U[:, -1:]+.06))
    near_cup = 1-np.exp(-(np.maximum(abs(X-(x0+x1)/2)-(x1-x0)/2, 0)/.02)**2-(np.maximum(abs(sheet.P[..., 2]-cz)-ch/2, 0)/.012)**2)
    # Leather creases run across the roll, as on every worn DeLorean armrest.
    folds = creases(U, V, 20, 21, spread=.30, length=(.05, .13), width=(.010, .015), depth=(.0007, .0016))
    sheet.displace((folds+undulation(U, V, 5, .0009, .12))*body*face*near_cup)
    keep = np.ones(sheet.P.shape[:2], bool)
    # Open the cover only where the bezel's flange hides the cut edge.
    under = ((X > BEZEL[0]+.002) & (X < BEZEL[1]-.002) & (sheet.P[..., 1] > BEZEL_Y[0]) & (sheet.P[..., 1] < BEZEL_Y[1]+.001)
             & (sheet.P[..., 2] > table(X, ARM_TOP)-.02))
    cell = under[:-1, :-1] & under[1:, :-1] & under[:-1, 1:] & under[1:, 1:]
    keep[:-1, :-1] &= ~cell
    keep[hole_cup[0]+shift:hole_cup[-1]+shift, j_top:j_low] = False
    t.add('leather', sheet, keep)
    N = sheet.normals()
    # Joins of the end panels: a welt with a stitch row on the main cover.
    for i in [shift+1, len(rows)-len(front)-3]:
        t.stitches(sheet.P[i, 4:-3], N[i, 4:-3])
    # Rear end panel.
    ring = np.concatenate([sheet.P[0], np.linspace(sheet.P[0, -1], sheet.P[0, 0], 8)[1:-1]])
    t.add('leather', cap(ring, [-2, .73, .3]))
    # Front end panel around the round mouth that receives the dashboard duct.
    ring = np.concatenate([sheet.P[-1], np.linspace(sheet.P[-1, -1], sheet.P[-1, 0], 10)[1:-1]])
    out = unit([.787, -.616, 0])
    u = np.array([.616, .787, 0])
    c = DUCT-out*.0065+u*.0012
    angle = np.arctan2(ring[:, 2]-c[2], (ring-c)@u)
    hole = c+.0445*(np.cos(angle)[:, None]*u+np.sin(angle)[:, None]*np.array([0, 0, 1.]))
    rows = []
    for q in np.linspace(0, 1, 5):
        r = ring+(hole-ring)*q
        r[:, 0] = np.interp(q, [0, .25, 1], [0, 0, 1])*(hole[:, 0]-r[:, 0])+r[:, 0]
        rows.append(r)
    t.add('leather', Sheet(rows, c+out*3, closed=True))
    a = np.linspace(0, 2*np.pi, 40, endpoint=False)
    circle = np.cos(a)[:, None]*u+np.sin(a)[:, None]*np.array([0, 0, 1.])
    t.add('rubber', tube(c+out*.0005+circle*.0440, .0028, closed=True, sides=8))
    mouth = np.stack([c+out*d+circle*r for d, r in [(.001, .0425), (-.012, .0420), (-.030, .040), (-.030, .001)]])
    t.add('rubber', Sheet(mouth, c+out*3, closed=True))


def handle_cup(t):
    """Leather-lined closing handle: rolled lip, deep pocket, dark floor."""
    x0, x1, cz, ch = CUP
    cx, hw, hh = (x0+x1)/2, (x1-x0)/2+.004, ch/2+.001

    def ring(w, h, r, depth):
        x, z = (outline(w, h, r, 11, across=4)+[cx, cz]).T
        # The lip hugs the roll; the pocket behind it is flat.
        level = smooth(.012, .03, depth)
        y = np.array([arm_face_y(*k) for k in zip(x, z)])*(1-level)+arm_face_y(cx, cz)*level
        return np.column_stack([x, y+depth, z])
    rows = [ring(*k) for k in [
        (hw+.002, hh+.002, .026, .0030), (hw+.0005, hh+.0005, .0250, -.0012), (hw-.003, hh-.003, .022, -.0042),
        (hw-.0075, hh-.0075, .019, -.0050), (hw-.0115, hh-.0115, .016, -.0030), (hw-.0135, hh-.0135, .014, .0025),
        (hw-.0140, hh-.0140, .0135, .012), (hw-.0145, hh-.0145, .0130, .030), (hw-.0170, hh-.0170, .0125, .043)]]
    sheet = Sheet(rows, [cx, -1, cz], closed=True)
    U = np.linspace(0, 1, sheet.P.shape[1], endpoint=False)
    # Gathered leather where the lip turns the corners.
    gather = .00035*np.sin(U*2*np.pi*46)*np.array([0, .3, 1, 1, .6, .2, 0, 0, 0])[:, None]
    corner = np.minimum(abs(sheet.P[..., 0]-cx)/hw, 1)**8
    sheet.displace(gather*corner)
    t.add('leather', sheet)
    N = sheet.normals()
    t.stitches(np.concatenate([sheet.P[1], sheet.P[1][:1]])*.55+np.concatenate([sheet.P[2], sheet.P[2][:1]])*.45,
               np.concatenate([N[1], N[1][:1]]))
    t.add('rubber', cap(sheet.P[-1], [cx, -1, cz], rings=2))


def door_release():
    """Lever inside the cup. Built closed, relative to its hinge at the back."""
    t = Trim()
    p = RELEASE_PIVOT
    # A curved paddle: hinged at the outboard edge, curled finger edge inboard.
    s = fillet([(.0, .0035), (-.018, .0035), (-.0335, .0005), (-.0375, -.0055), (-.0345, -.0065), (-.0310, -.0030),
                (-.018, -.0005), (.0, -.0005)], [.004, .004, .0014, .0014, .004, .004], arc=[2, 3, 3, 3, 2, 2], spans=1)
    rows = []
    for x, k in [(-.0480, .55), (-.0474, .80), (-.0455, .95), (-.041, 1), (-.02, 1), (0, 1), (.02, 1), (.041, 1), (.0455, .95), (.0474, .80), (.0480, .55)]:
        c = np.array([-.018, 0])
        q = c+(s-c)*[1-(1-k)*.35, k]
        rows.append(np.column_stack([np.full(len(q), x), q]))
    sheet = Sheet(np.array(rows)+p, p+[0, 0, 1], closed=True)
    centre = sheet.P.mean(axis=(0, 1))
    if np.sum(sheet.normals()*(sheet.P-centre)) < 0:
        sheet.sign *= -1
    t.add('metal', sheet)
    for i, x in [(0, -1), (-1, 1)]:
        t.add('metal', cap(sheet.P[i], sheet.P[i].mean(0)+[x, 0, 0], rings=1))
    t.add('metal', cylinder(p+[-.054, 0, 0], p+[.054, 0, 0], .0030, 14))
    for x in [-.012, 0, .012]:
        # Finger ridges pressed into the pull edge.
        t.bar('metal', p+[x-.004, -.0300, .0042], p+[x+.004, -.0300, .0042], [0, 0, 1], .0012, .0012)
    return t


def door_lock():
    """Lock plunger standing in the bezel. Built unlocked (raised)."""
    t = Trim()
    p = LOCK_PIVOT
    r = [(.0001, .0135), (.0022, .0133), (.0036, .0124), (.0042, .0108), (.0042, .0060), (.0036, .0052), (.0036, .0040),
         (.0042, .0032), (.0042, -.0085)]
    a = np.linspace(0, 2*np.pi, 20, endpoint=False)
    rows = [np.column_stack([p[0]+q*np.cos(a), p[1]+q*np.sin(a), np.full(len(a), p[2]+h)]) for q, h in r]
    t.add('plastic', Sheet(rows, p+[0, 0, 5], closed=True))
    return t


def mirror_switch():
    """Mirror joystick in the driver's bezel, with its pivot at the foot of the stick."""
    x, yc = (.150+.196)/2, sum(BEZEL_Y)/2
    slope = np.arctan2(float(table(x+.02, ARM_TOP)-table(x-.02, ARM_TOP)), .04)
    along = np.array([np.cos(slope), 0, np.sin(slope)])
    up = np.array([-np.sin(slope), 0, np.cos(slope)])
    foot = np.array([x, yc, float(table(x, ARM_TOP))-.0052])+up*.0040+along*.006
    a = np.linspace(0, 2*np.pi, 24, endpoint=False)
    circle = np.cos(a)[:, None]*along+np.sin(a)[:, None]*np.array([0, 1., 0])
    t = Trim()
    rows = [foot+circle*r+up*h for r, h in [(.0068, .0003), (.0056, .0040), (.0062, .0066), (.0048, .0076), (.0002, .0070)]]
    t.add('plastic', Sheet(rows, foot+up*3, closed=True))
    return foot, t


def control_bezel(t, driver):
    """Door control panel bezel: demist vent, mirror switch and lock plunger."""
    x0, x1 = BEZEL
    yc, w = sum(BEZEL_Y)/2, (BEZEL_Y[1]-BEZEL_Y[0])/2+.0015
    vent, switch = (.236, .328), (.150, .196)
    xs = [x0+d for d in [0, .0012, .004, .009, .016]]+[-.07, -.045, -.02, .005, .03, .055, .078, .092]
    xs += list(np.linspace(.10, .14, 4))+[switch[0]-.001, switch[0]+.0005, .173, switch[1]-.0005, switch[1]+.001]
    xs += [.205, .220, vent[0]-.0012, vent[0]+.0004]+list(np.linspace(vent[0]+.012, vent[1]-.012, 6))
    xs += [vent[1]-.0004, vent[1]+.0012]+[x1-d for d in [.0055, .003, .0012, 0]]
    rows = []
    for x in xs:
        d = min(x-x0, x1-x)
        r = .016
        half = w-(r-np.sqrt(max(r*r-(r-min(d, r))**2, 0)))
        end = smooth(0, .0035, d)
        z = float(table(x, ARM_TOP))
        inside = d > .006
        deep = .0125 if vent[0] < x < vent[1] else .0085 if switch[0] < x < switch[1] else .0034
        deep = deep if inside else -.0030*end
        half = max(half, .010)
        rim = min(.0048, half*.4)
        s = [(half, -.0110), (half+.0004, .0028*end), (half-rim, .0036*end), (half-rim-.0012, -deep), (0, -deep-.0002),
             (-(half-rim-.0012), -deep), (-(half-rim), .0036*end), (-half-.0004, .0028*end), (-half, -.0110)]
        s = fillet(s, [.0016, .0012, .0010, .01, .0010, .0012, .0016], arc=[2, 2, 2, 1, 2, 2, 2], spans=[1, 1, 1, 2, 2, 1, 1, 1])
        rows.append(np.column_stack([np.full(len(s), x), yc+s[:, 0], z+s[:, 1]]))
    t.add('plastic', Sheet(rows, [.1, .72, 3]))
    at = lambda x, dz=0: np.array([x, yc, float(table(x, ARM_TOP))+dz])
    inner = w-.0075
    # Nine blades lean rearward to throw air at the side glass.
    for x in np.linspace(vent[0]+.006, vent[1]-.006, 9):
        c = at(x, -.0042)
        slope = float(table(x+.005, ARM_TOP)-table(x-.005, ARM_TOP))/.01
        up = unit([.62-slope*.3, 0, .78])
        t.bar('plastic', c+[0, inner, 0], c-[0, inner, 0], up, .0013, .0105)
    for y in [-.012, .012]:
        a, b = at(vent[0], -.0085), at(vent[1], -.0085)
        t.bar('plastic', a+[0, y, 0], b+[0, y, 0], [0, 0, 1], .0014, .0050)
    # Mirror joystick on the driver's door, blanking cap on the other (manual P:03).
    x = sum(switch)/2
    slope = np.arctan2(float(table(x+.02, ARM_TOP)-table(x-.02, ARM_TOP)), .04)
    along = np.array([np.cos(slope), 0, np.sin(slope)])
    up = np.array([-np.sin(slope), 0, np.cos(slope)])
    frame = np.column_stack([along, [0, 1, 0], up])
    c = at(x, -.0052)
    t.add('plastic', pillow(c, [.0435, .0450, .0080], frame, power=.22, resolution=(5, 20)))
    if driver:
        c2 = c+up*.0040+along*.006
        a = np.linspace(0, 2*np.pi, 24, endpoint=False)
        circle = np.cos(a)[:, None]*along+np.sin(a)[:, None]*np.array([0, 1., 0])
        rows = [c2+circle*r+up*h for r, h in [(.0120, 0), (.0118, .0010), (.0105, .0014), (.0100, .0002), (.0002, .0002)]]
        t.add('plastic', Sheet(rows, c2+up*3, closed=True))
        t.add('plastic', pillow(c-along*.0145+up*.0042, [.0060, .0180, .0040], frame, power=.35, resolution=(4, 16)))
        t.add('plastic', pillow(c-along*.0145+up*.0062+[0, .0045, 0], [.0046, .0060, .0030], frame, power=.35, resolution=(4, 12)))
    # Guide collar for the lock plunger.
    c = LOCK_PIVOT+[0, 0, -.0005]
    a = np.linspace(0, 2*np.pi, 20, endpoint=False)
    rows = [np.column_stack([c[0]+r*np.cos(a), c[1]+r*np.sin(a), np.full(20, c[2]+h)])
            for r, h in [(.0088, -.0050), (.0086, .0004), (.0076, .0014), (.0056, .0014), (.0049, .0006), (.0048, -.0050)]]
    t.add('plastic', Sheet(rows, c+[0, 0, 3], closed=True))


def door_foot(t):
    """Carpeted kick panel between the armrest and the door's lower return."""
    rows = []
    # Behind the raked end of the armrest it rises to back the shut gap.
    head = [(-.40, .600), (-.36, .598), (-.30, .575), (-.255, .530), (-.21, .428), (0, .426), (.17, .431), (.27, .436), (.34, .452),
            (.385, .490), (.42, .534), (.455, .575), (.50, .610)]
    foot = [(-.41, .455), (-.395, .437), (-.36, .398), (-.33, .369), (-.30, .3545), (-.27, .3525), (.445, .3525), (.47, .374), (.50, .420)]
    xs = np.linspace(-.384, .492, 28)
    for x, inset in [(-.397, .030), (-.3965, .012), (-.393, .0035)]+[(x, 0) for x in xs]+[(.500, .0035), (.5035, .012), (.504, .030)]:
        top, low = float(table(x, head)), float(table(x, foot))
        s = fillet([(.790, top), (.7835+inset, top-.010), (.7845+inset, low+inset*.5),
                    (.797+inset*.5, low-.0165+inset*.3), (.8130, low-.0265+inset*.3)],
                   [.004, .008, .012], arc=[2, 3, 2], spans=[1, 5, 1, 1])
        rows.append(np.column_stack([np.full(len(s), x), s]))
    sheet = Sheet(rows, [0, 0, .3])
    t.add('carpet', sheet)
    # Bound lower edge.
    j = int(np.argmin(abs(sheet.P[14, :, 1]-.7845)+9*(sheet.P[14, :, 2] > .358)))
    t.add('rubber', tube(sheet.P[2:-2, j]+[0, -.001, .002], .0026, sides=6))


class Frame:
    """Window opening of the door skin: path, cabin direction, opening direction."""

    def __init__(self, paint, glass):
        _, self.shell_faces, boundary, _ = skin_geometry(paint, 2)
        _, _, (outer, inner, ids) = door_shell(paint, 2)
        self.inner = inner
        adjacent = defaultdict(list)
        for a, b in boundary:
            adjacent[a].append(b)
            adjacent[b].append(a)
        rest = set(adjacent)-set(ids.tolist())
        start = min(rest)
        loop, previous = [start], -1
        while True:
            following = [k for k in adjacent[loop[-1]] if k != previous][0]
            if following == start:
                break
            previous = loop[-1]
            loop.append(following)
        self.path = outer[loop]
        self.lip = inner[loop]
        faces = glass['loops'][glass['tris']]
        self.glass = glass['v'][faces[np.isin(glass['comp'][faces[:, 0]], [6, 7, 8, 9])]]

    def dense(self, step=.022):
        """Evenly spaced closed path with smoothed frames."""
        path = np.vstack([self.path, self.path[:1]])
        lip = np.vstack([self.lip, self.lip[:1]])
        p, q = resample(path, step, lip)
        p, q = p[:-1], q[:-1]
        c = unit(q-p)
        t = np.roll(p, -1, axis=0)-np.roll(p, 1, axis=0)
        t = unit(t-c*np.sum(t*c, axis=1, keepdims=True))
        e = np.cross(c, t)
        if np.sum(e*(p.mean(0)-p)) < 0:
            e = -e
        return p, np.linalg.norm(q-p, axis=1), c, e


def window_bead(t, frame):
    """Soft black finisher that hides the steel lip all round the side glass."""
    p, depth, c, e = frame.dense()
    start = p+e*.0095+c*.040
    hit = ray_hits(start, -c, frame.glass)
    face = np.where(np.isfinite(hit), .040-np.nan_to_num(hit), 0)
    face = np.clip(face, .0005, .014)
    for _ in range(4):
        face = (np.roll(face, 1)+2*face+np.roll(face, -1))/4
    rows = []
    for i in range(len(p)):
        top = depth[i]+.0042
        s = fillet([(face[i]+.0006, .0088), (max(face[i]+.004, top*.55), .0094), (top, .0060), (top+.0005, -.012), (depth[i]-.002, -.0255)],
                   [.0022, .0045, .006], arc=[2, 3, 2], spans=[1, 1, 1, 1])
        rows.append(p[i]+c[i]*s[:, :1]+e[i]*s[:, 1:])
    t.add('rubber', Sheet(rows, [-.12, 0, .85], loop=True))


def follow_skin(rows, c, frame):
    """Shift section points along c so their height is measured from the skin."""
    rows = np.asarray(rows, float)
    tri = frame.inner[frame.shell_faces]
    flat = rows.reshape(-1, 3)
    d = np.repeat(np.asarray(c)[:, None], rows.shape[1], axis=1).reshape(-1, 3)
    plane = rows[:, 0]
    # Depth of the skin below the section's first point, which rests on it.
    depth = np.einsum('ijk,ik->ij', rows-plane[:, None], c).ravel()
    hit = ray_hits(flat+d*(.09-depth[:, None]), -d, tri)
    shift = (.09-hit).reshape(rows.shape[:2])
    for k, row in enumerate(shift):
        good = np.isfinite(row) & (abs(row) < .05)
        shift[k] = np.interp(np.arange(len(row)), np.flatnonzero(good), row[good]) if good.any() else 0
    for _ in range(3):
        shift[1:-1] = (shift[:-2]+2*shift[1:-1]+shift[2:])/4
        shift[:, 1:-1] = (shift[:, :-2]+2*shift[:, 1:-1]+shift[:, 2:])/4
    return rows+shift[..., None]*np.asarray(c)[:, None]


def post_trims(t, frame):
    """Padded covers on the door's front and rear window posts."""
    path, lip = frame.path, frame.lip
    c_all = unit(lip-path)

    def pick(test, order):
        i = np.flatnonzero(test)
        return i[np.argsort(order(path[i]))]
    # Front post: from the sill corner up along the windscreen pillar.
    i = pick((path[:, 0] > -.05) & ((path[:, 2] > .80) | (path[:, 0] > .3925)) & (path[:, 1] < .815), lambda p: p[:, 2])
    p, c = path[i], c_all[i]
    p = np.vstack([p[0]+[0, .012, -.016], p, p[-1]+[-.034, -.002, .002]])
    c = np.vstack([c[0], c, c[-1]])
    p, c = resample(p, .024, c)
    for _ in range(2):
        c[1:-1] = (c[:-2]+2*c[1:-1]+c[2:])/4
        p[1:-1] = (p[:-2]+4*p[1:-1]+p[2:])/6
    c = unit(c)
    tangent = unit(np.gradient(p, axis=0))
    e = np.cross(tangent, c)
    if e[0][0] < 0:
        e = -e
    count = len(p)
    rows = []
    s_all = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    for k in range(count):
        end = s_all[-1]-s_all[k]
        # The upper end flattens, widens to the seal and runs in under the liner.
        rise = .20+.80*smooth(.035, .125, end)
        foot = 1-smooth(.05, .13, s_all[k])
        wide = .047+.013*foot+.030*smooth(.13, .05, end)
        s = fillet([(.006, .014), (.013, .036*rise+.004), (wide-.004, max(.046*rise, .026)), (wide+.001, max(.022*rise, .021)), (wide-.006, .015)],
                   [.011, .012, .006], arc=[4, 5, 2], spans=[2, 3, 2, 1])
        rows.append(p[k]+e[k]*s[:, :1]+c[k]*s[:, 1:])
    sheet = Sheet(follow_skin(rows, c, frame), [0, 0, .85])
    U, V = sheet.metric()
    sheet.displace(undulation(U, V, 11, .0004, .09))
    t.add('leather', sheet)
    # Rear post: straight down into the waist pad instead of round the corner.
    i = pick((path[:, 0] < -.612) & (path[:, 2] > .868), lambda p: -p[:, 2])
    p, c = path[i], c_all[i]
    p = np.vstack([p[0]+[0, -.034, .026], p, [[-.6260, .7905, .8450], [-.6275, .7955, .8200], [-.6280, .7965, .7960]]])
    c = np.vstack([unit([0, -.62, -.78]), c, unit([[0, -.90, -.44], [0, -.98, -.18], [0, -1, 0]])])
    p, c = resample(p, .024, c)
    for _ in range(2):
        c[1:-1] = (c[:-2]+2*c[1:-1]+c[2:])/4
        p[1:-1] = (p[:-2]+4*p[1:-1]+p[2:])/6
    c = unit(c)
    tangent = unit(np.gradient(p, axis=0))
    e = unit(np.cross(tangent, c))
    if e[len(e)//2][0] > 0:
        e = -e
    # Keep the post's rear edge vertical in side view, parallel to the shut line.
    rows = []
    s_all = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    for k in range(len(p)):
        rise = .18+.82*smooth(.03, .115, s_all[k])
        low = smooth(.05, 0, s_all[-1]-s_all[k])
        deep = .042*rise+.010*low
        s = fillet([(.002, .012), (.009, .030*rise+.004+.010*low), (.053, max(deep, .019)), (.0565, max(.020*rise, .0165)), (.050, .015)],
                   [.011, .009, .006], arc=[4, 5, 2], spans=[1, 4, 2, 1])
        q = p[k]+c[k]*s[:, 1:]
        q[:, 0] = p[k][0]-s[:, 0]
        rows.append(q)
    sheet = Sheet(follow_skin(rows, c, frame), [-.3, 0, .95])
    U, V = sheet.metric()
    sheet.displace(undulation(U, V, 12, .0004, .09))
    t.add('leather', sheet)


def door_liner(t, frame):
    """Cloth roof pad of the door: bound edge, stitched border, soft centre."""
    faces = frame.shell_faces
    tri = frame.inner[faces]
    tri = tri[tri[:, :, 2].min(axis=1) > 1.03]
    x0, x1, y0 = -.670, -.050, .227
    r0 = .035
    window = frame.path[(frame.path[:, 2] > 1.06)]
    window = window[np.argsort(window[:, 0])]
    edge = lambda x: np.interp(x, window[:, 0], window[:, 1])-.018
    a = np.r_[0, .0015, .004, .008, .013, .020, .028, .036, .046]
    xs = np.r_[x0+a, np.linspace(x0+.070, x1-.070, 17), (x1-a)[::-1]]
    b = np.r_[0, .0015, .004, .008, .013, .020, .028, .036, .046]
    P = np.zeros((len(xs), 2*len(b)+9, 3))
    D = np.zeros(P.shape[:2])
    for i, x in enumerate(xs):
        dx = min(x-x0, x1-x)
        cut = r0-np.sqrt(max(r0*r0-(r0-min(dx, r0))**2, 0))
        lo, hi = y0+cut, edge(x)-cut*.6
        ys = np.r_[lo+b, np.linspace(lo+.046, hi-.046, 11)[1:-1], (hi-b)[::-1]]
        P[i, :, 0], P[i, :, 1] = x, ys
        D[i] = np.minimum(np.minimum(ys-lo, hi-ys), max(dx, 0))
    flat = P.reshape(-1, 3)
    flat[:, 2] = 1.0
    # The first and last stations sit just inside the shell outline.
    probe = flat.copy()
    hit = ray_hits(probe, np.array([0, 0, 1.]), tri)
    shell = hit.reshape(P.shape[:2])+1.0
    for i in range(len(xs)):
        good = np.isfinite(shell[i])
        shell[i] = np.interp(P[i, :, 1], P[i, good, 1], shell[i, good])
    for _ in range(6):
        # Average out the skin's facets; the pad bridges them.
        shell[1:-1] = (shell[:-2]+2*shell[1:-1]+shell[2:])/4
        shell[:, 1:-1] = (shell[:, :-2]+2*shell[:, 1:-1]+shell[:, 2:])/4
    r = .009
    roll = np.where(D < r, r-np.sqrt(np.maximum(r*r-(r-np.minimum(D, r))**2, 0)), 0)
    pad = .0135+.0090*smooth(.026, .070, D)-.0022*np.exp(-((D-.024)/.0035)**2)
    P[..., 2] = shell-pad+roll*1.35
    sheet = Sheet(P, [-.35, .4, 0])
    t.add('headliner', sheet)
    N = sheet.normals()
    k = 5
    m, n = P.shape[:2]
    border = np.concatenate([P[k:m-k, k], P[m-1-k, k:n-k], P[k:m-k, n-1-k][::-1], P[k, k:n-k][::-1], P[k:k+1, k]])
    bn = np.concatenate([N[k:m-k, k], N[m-1-k, k:n-k], N[k:m-k, n-1-k][::-1], N[k, k:n-k][::-1], N[k:k+1, k]])
    t.stitches(border, bn, pitch=.006, length=.0042)
    # Bound edge where the cloth meets the painted door flange.
    rim = np.concatenate([P[1:m-1, 1], P[m-2, 1:n-1], P[1:m-1, n-2][::-1], P[1, 1:n-1][::-1]])
    rim = resample(np.vstack([rim, rim[:1]]), .018)[:-1]
    t.add('rubber', tube(rim+[0, 0, .001], .0032, closed=True, sides=6))


def door_trim(paint, glass, side):
    """Everything fixed to one door, by finish."""
    t = Trim()
    frame = Frame(paint, glass)
    upper_pad(t)
    lower_pad(t)
    handle_cup(t)
    control_bezel(t, side == 'L')
    door_foot(t)
    window_bead(t, frame)
    post_trims(t, frame)
    door_liner(t, frame)
    return (t if side == 'L' else t.mirrored()).result()


def door_controls(side):
    """Moving door furniture as (node suffix, pivot, parts)."""
    sign = 1 if side == 'L' else -1
    out = []
    for name, pivot, t in [('DoorRelease', RELEASE_PIVOT, door_release()), ('DoorLock', LOCK_PIVOT, door_lock())]:
        out.append((name, pivot*[1, sign, 1], (t if sign > 0 else t.mirrored()).result()))
    if side == 'L':
        foot, t = mirror_switch()
        out.append(('MirrorSwitch', foot, t.result()))
    return out


# --------------------------------------------------------------------------
# Body

# Windscreen pillar cover by X: glass edge, inner nose, outer nose, door side.
PILLAR = {
    'edge': [(-.045, .500, 1.094), (.060, .500, 1.089), (.157, .546, 1.051), (.236, .583, 1.016), (.308, .616, .982),
             (.385, .6475, .944), (.450, .6745, .909), (.519, .702, .874), (.570, .721, .847), (.610, .7355, .826), (.663, .754, .801)],
    'nose': [(-.045, .470, 1.080), (0, .480, 1.071), (.05, .492, 1.050), (.1, .518, 1.024), (.2, .567, .973), (.3, .614, .925),
             (.4, .660, .872), (.45, .681, .844), (.5, .696, .812), (.55, .709, .780), (.6, .722, .766), (.663, .740, .764)],
    'door': [(-.045, .502, 1.074), (0, .507, 1.062), (.05, .519, 1.041), (.1, .543, 1.016), (.2, .592, .971), (.3, .640, .921),
             (.4, .690, .865), (.43, .711, .845), (.455, .742, .822), (.475, .762, .795), (.5, .765, .774), (.55, .763, .764), (.6, .756, .763), (.663, .747, .763)],
    'back': [(-.045, .508, 1.088), (0, .513, 1.080), (.05, .529, 1.068), (.1, .553, 1.048), (.2, .603, 1.005), (.3, .653, .957),
             (.4, .706, .898), (.43, .727, .875), (.455, .749, .848), (.475, .768, .822), (.5, .775, .797), (.55, .772, .785), (.6, .763, .781), (.663, .751, .778)]}


def pillar_covers(t):
    """Grained, foam-backed windscreen pillar covers, headliner to dashboard."""
    xs = np.r_[np.linspace(-.040, .42, 21), np.linspace(.435, .52, 7), np.linspace(.545, .645, 5)]
    rows = []
    for x in xs:
        a, b, c, d = (table(x, PILLAR[k]) for k in ['edge', 'nose', 'door', 'back'])
        mid = (b+c)/2-unit(np.array([.5, .8]))*.0035*(1-smooth(.44, .5, x))
        s = fillet([a, b, mid, c, d], [.020, .06, .014], arc=[6, 2, 5], spans=[4, 2, 2, 2])
        rows.append(np.column_stack([np.full(len(s), x), s]))
    sheet = Sheet(rows, [-.1, 0, .80])
    U, V = sheet.metric()
    sheet.displace(undulation(U, V, 31, .0005, .10)*smooth(0, .02, V))
    t.add('leather', sheet)


def windscreen_edge(y):
    """Top edge of the windscreen, inner face: (x, z)."""
    y = abs(np.asarray(y, float))
    return (table(y, [(0, .0833), (.163, .0807), (.336, .0718), (.423, .0656), (.501, .0597), (.56, .054)]),
            table(y, [(0, 1.1029), (.163, 1.1019), (.336, 1.0976), (.423, 1.0944), (.501, 1.0901), (.56, 1.084)]))


SPINE_HALF, HEAD_X, REAR_X, REAR_END = .2225, -.068, -.671, -.892


def headliner_z(x, y):
    """Underside of the fixed headliner: low enough to hide the door hinges."""
    x, y = np.asarray(x, float), abs(np.asarray(y, float))
    spine = 1.0735-.040*np.minimum(x, 0)-.0065*smooth(-.70, -.89, x)+.0055*(1-np.minimum(y/.2225, 1)**2)
    head = 1.0750-.0075*smooth(0, .07, x)-.0085*(y/.47)**4
    rear = 1.1005-.0300*(y/.48)**2.6
    front = smooth(-.16, -.05, x)
    back = smooth(-.60, -.72, x)
    return spine*(1-front)*(1-back)+head*front*(1-back)+np.minimum(rear, spine+.004)*back+.004*front*(1-np.minimum(y/.2, 1)**2)


def headliner_edge():
    """Plan outline of the fixed headliner along the left doorway."""
    r1, r2 = .050, .045
    edge = []
    r0, end = .030, .503
    edge += [(.046, end), (.020, end), (-.010, end)]
    for a in np.linspace(0, np.pi/2, 6):
        edge.append((HEAD_X+r0-r0*np.sin(a), end-r0+r0*np.cos(a)))
    for y in np.linspace(end-r0, SPINE_HALF+r1, 10)[1:]:
        edge.append((HEAD_X, y))
    for a in np.linspace(0, np.pi/2, 9)[1:-1]:
        edge.append((HEAD_X-r1+r1*np.cos(a), SPINE_HALF+r1-r1*np.sin(a)))
    for x in np.linspace(HEAD_X-r1, REAR_X+r2, 19):
        edge.append((x, SPINE_HALF))
    for a in np.linspace(0, np.pi/2, 8)[1:-1]:
        edge.append((REAR_X+r2-r2*np.sin(a), SPINE_HALF+r2-r2*np.cos(a)))
    for y in np.linspace(SPINE_HALF+r2, .492, 10):
        edge.append((REAR_X, y))
    return np.array(edge)


def headliner(t):
    """Front and rear headliner: header, spine between the doors, rear roof."""
    edge = headliner_edge()
    # Matching points: windscreen edge, centreline, then the rear edge.
    far = []
    n1 = 14
    for q in np.linspace(0, 1, n1):
        y = .503*(1-q)
        far.append((float(windscreen_edge(y)[0])-.0025, y))
    a0 = far[-1][0]
    n3 = 13
    for q in np.linspace(0, 1, len(edge)-n1-n3+2)[1:-1]:
        far.append((a0+(REAR_END-a0)*q, 0))
    for q in np.linspace(0, 1, n3):
        far.append((REAR_END, .492*q))
    far = np.array(far)
    tangent = unit(np.gradient(edge, axis=0))
    inward = np.column_stack([-tangent[:, 1], tangent[:, 0]])
    inward *= np.sign(np.sum(inward*(far-edge), axis=1))[:, None]
    r = .0085
    near = np.array([0, .0008, .0025, .005, .0085, .014, .024])
    P = []
    for e, f, m in zip(edge, far, inward):
        start = e+m*near[-1]
        rest = start+(f-start)*np.r_[np.linspace(0, 1, 9)[1:-1], .93, .97, .99, 1][:, None]
        xy = np.vstack([e+m*near[:, None], rest])
        z = headliner_z(xy[:, 0], xy[:, 1])
        z[:len(near)] += r-np.sqrt(np.maximum(r*r-(r-np.minimum(near, r))**2, 0))
        wx, wz = windscreen_edge(xy[:, 1])
        q = np.clip(1-(wx-xy[:, 0])/.022, 0, 1)
        z += (np.maximum(wz-.003, z)-z)*q**2.2*(xy[:, 0] > .02)
        # Pocket behind the courtesy lamp, hidden by its surround.
        z = np.where((abs(xy[:, 0]-.038) < .023) & (xy[:, 1] < .052), 1.0835, z)
        q = np.clip(1-(xy[:, 0]-REAR_END)/.014, 0, 1)
        z += .012*(1-np.sqrt(np.maximum(1-q*q, 0)))
        # Return wall and hidden gutter: an open door shows a closed edge.
        wall = [[e[0], e[1], z[0]+.0015], [e[0], e[1], z[0]+.0040]]
        back = e+m*.004
        gutter = e+m*min(.075, np.linalg.norm(f-e)*.45)
        wall = [[*gutter, max(z[len(near)], z[0]-r+.0035)+.0015], [*(e+m*.012), z[0]-r+.0065], [*back, z[0]+.0005], [*back, z[0]+.0038]]+wall[::-1]
        P.append(np.vstack([wall, np.column_stack([xy, z])]))
    sheet = Sheet(P, [-.35, .4, -2])
    lead = 6
    if np.sum(sheet.normals()[:, lead+8:, 2]) > 0:
        sheet.sign *= -1
    # Row 3-4 joins the outside wall to the inside wall over the lip.
    N = sheet.normals()
    middle = sheet.P[..., 1] < 1e-9
    N[middle, 1] = 0
    N = unit(N)
    t.add('headliner', sheet.soup(normals=N))
    k = lead+5
    path = sheet.P[:, k]
    keep = np.r_[True, np.linalg.norm(np.diff(path, axis=0), axis=1) > 1e-5]
    t.stitches(path[keep], N[:, k][keep], pitch=.006, length=.0042)
    # Bound edge where the cloth turns up behind the door seal.
    lip = sheet.P[:, lead]+[0, 0, .0005]
    t.add('rubber', tube(resample(lip, .02), .0034, sides=8))
    # The rear headliner tucks over the front one: a folded seam across the spine.
    ys = np.linspace(-SPINE_HALF+.002, SPINE_HALF-.002, 19)
    path = np.column_stack([np.full(len(ys), -.345), ys, headliner_z(np.full(len(ys), -.345), ys)-.0001])
    s = np.array([[-.009, .0012], [-.006, -.0014], [-.0005, -.0019], [.0012, .0010]])
    t.add('headliner', Sheet([q+np.column_stack([s[:, 0], np.zeros(4), s[:, 1]]) for q in path], [-.35, 0, 0]))
    t.stitches(path+[-.004, 0, -.0017], [0, 0, -1], pitch=.006, length=.0042)


def dome_lamp(t):
    """Moulded surround for the donor's roof lens."""
    centre, u = np.array([.0385, 0, 1.0735]), unit([.039, 0, -.0068])
    v = np.array([0, 1., 0])
    up = unit(np.cross(u, v))
    if up[2] < 0:
        up = -up
    rows = []
    for w, h, r, d in [(.0320, .0600, .010, .0130), (.0318, .0598, .010, .0035), (.0305, .0585, .0095, .0002), (.0285, .0565, .009, -.0014),
                       (.0225, .0508, .005, -.0016), (.0205, .0488, .004, -.0008), (.0200, .0483, .0035, .0010)]:
        ring = outline(w, h, r, 5, across=2, up=4)
        rows.append(centre+ring[:, :1]*u+ring[:, 1:]*v+up*d)
    t.add('plastic', Sheet(rows, centre+[0, 0, -3], closed=True))


VISOR_Y, VISOR_HALF = .270, (.0560, .1660)


def sun_visor():
    """Left sun visor against the header, relative to nothing: body coordinates.

    Cloth-faced board with a rolled black binding (ref later_style_sun_visor).
    The hinge rod runs along the front edge, close to the glass.
    """
    t = Trim()
    hx, hy = VISOR_HALF
    centre = np.array([-.004, VISOR_Y, 1.0590])
    u, v = unit([.112, 0, .0055]), np.array([0, 1., 0])
    up = np.cross(u, v)
    up = up if up[2] > 0 else -up

    def ring(inset):
        return outline(hx-inset, hy-inset, np.maximum(np.array([.014, .030, .030, .014])-inset, .004), across=4, up=9)
    rows = []
    # Lower face, softly crowned, then the same again on top of the board.
    for inset, h in [(.0058, -.0052), (.012, -.0062), (.022, -.0067), (.034, -.0069), (.048, -.0070)]:
        path = ring(inset)
        rows.append(centre+path[:, :1]*u+path[:, 1:]*v+up*h)
    face = Sheet(rows, centre-up*5, closed=True)
    t.add('headliner', face)
    t.add('headliner', cap(face.P[-1], centre-up*5, rings=2))
    path = ring(.0060)
    t.add('headliner', cap(centre+path[:, :1]*u+path[:, 1:]*v+up*.0055, centre+up*5, rings=2))
    path = ring(.0048)
    t.add('rubber', tube(centre+path[:, :1]*u+path[:, 1:]*v, .0068, closed=True, sides=8))
    path = ring(.0128)
    path = centre+path[:, :1]*u+path[:, 1:]*v-up*.0063
    t.stitches(np.vstack([path, path[:1]]), -up, pitch=.006, length=.0042)
    return t


VISOR_PIVOT = np.array([.047, VISOR_Y, 1.0615])


def visor_mounts(t):
    """Fixed hinge rods, brackets and inner catches of the sun visors."""
    for side in [-1, 1]:
        y = side*VISOR_Y
        a = np.array([VISOR_PIVOT[0], y-side*(VISOR_HALF[1]+.014), VISOR_PIVOT[2]+.001])
        b = np.array([VISOR_PIVOT[0], y+side*(VISOR_HALF[1]+.012), VISOR_PIVOT[2]+.001])
        for c, w in [(a, .012), (b, .015)]:
            t.add('plastic', pillow(c+[0, 0, .006], [.026, w, .020], power=.35, resolution=(6, 18)))
            t.add('metal', cylinder(c+[-.007, 0, -.0045], c+[-.007, 0, -.0025], .0028, 12))
        t.add('metal', cylinder(a, b, .0030, 12))


# Rear quarter by Z: front edge X, front return Y, nose Y, face Y at three X.
QUARTER = [
    # z      xf     ynose  y(-.70)  y(-.80)  y(-.90)
    (.540, -.362, .716, .6935, .6855, .6820),
    (.560, -.379, .7145, .6940, .6855, .6815),
    (.600, -.405, .7145, .6965, .6850, .6805),
    (.650, -.452, .7155, .7000, .6850, .6790),
    (.700, -.576, .7180, .7035, .6855, .6770),
    (.750, -.6415, .7170, .7055, .6865, .6755),
    (.800, -.672, .7115, .7060, .6860, .6735),
    (.850, -.6885, .6965, .6930, .6790, .6690),
    (.900, -.6945, .6680, .6660, .6590, .6530),
    (.950, -.6960, .6280, .6265, .6215, .6190),
    (1.000, -.6935, .5810, .5800, .5770, .5775),
    (1.035, -.6890, .5430, .5425, .5420, .5450),
    (1.060, -.6820, .5130, .5125, .5120, .5170),
    (1.080, -.6760, .4800, .4800, .4800, .4850),
    (1.092, -.6740, .4500, .4500, .4500, .4560)]
SPEAKER = np.array([-.862, 0, .752])


def quarter_panel(t):
    """Rear quarter trim: padded door-side roll sweeping into a flat panel."""
    q = np.asarray(QUARTER)
    at = lambda z: [float(table(z, np.column_stack([q[:, 0], q[:, k]]))) for k in range(1, 6)]
    zs = np.r_[np.linspace(.541, .70, 12), np.linspace(.717, 1.03, 18), 1.045, 1.058, 1.070, 1.080, 1.090]
    rows = []
    for z in zs:
        xf, yn, y1, y2, y3 = at(z)
        lean = smooth(.95, 1.07, z)
        back = -.987+.092*smooth(.845, .875, z)
        roll = .017*(1-.5*lean)
        s = [(xf+.004, yn+.052*(1-.75*lean)), (xf+.0015, yn-.001), (min(-.705, xf-.09), y1), (-.80, y2), (-.868, (y2+y3)/2*.3+y3*.7), (back, y3-.002)]
        if xf > -.60:
            s[2] = (-.70, y1)
        s = fillet(s, [roll, .10, .06, .06], arc=[7, 2, 3, 2], spans=[2, 7, 3, 2, 3])
        rows.append(np.column_stack([s, np.full(len(s), z)]))
    sheet = Sheet(rows, [-.4, 0, .8])
    X, Z = sheet.P[..., 0], sheet.P[..., 2]
    front = X-np.max(X, axis=1)[:, None]
    face = smooth(-.012, -.05, front)*smooth(-.975, -.93, X)
    folds = creases(X, Z, 20, 41, spread=.5, length=(.05, .14), width=(.012, .020), depth=(.0008, .0018))
    sheet.displace((folds+undulation(X, Z, 42, .0008, .13))*face)
    t.add('leather', sheet)
    N = sheet.normals()
    # Stitched welt along the padded roll, from the roof to the bolster.
    j = int(np.argmin(abs(front[len(zs)//2]+.045)))
    t.stitches(sheet.P[1:-4, j], N[1:-4, j])
    return sheet


def grille(t, centre, u, v, w, h, bars):
    """Rounded speaker grille with real slots over a dark cone space."""
    u, v = unit(u), unit(v)
    n = np.cross(u, v)

    def ring(iw, ih, r, d):
        p = outline(iw, ih, r, 6, across=4, up=4)
        return centre+p[:, :1]*u+p[:, 1:]*v+n*d
    W, H = w/2, h/2
    rows = [ring(W, H, .022, -.006), ring(W, H, .022, .0020), ring(W-.0008, H-.0008, .0215, .0036), ring(W-.0025, H-.0025, .020, .0045),
            ring(W-.0070, H-.0070, .0165, .0045), ring(W-.0085, H-.0085, .015, .0036), ring(W-.0090, H-.0090, .0145, -.004)]
    t.add('plastic', Sheet(rows, centre+n*5, closed=True))
    t.add('rubber', cap(ring(W-.0088, H-.0088, .0145, -.003), centre+n*5, rings=2))
    inner = H-.0090
    for y in np.linspace(-inner+.0040, inner-.0040, bars):
        over = max(abs(y)-(inner-.0145), 0)
        half = W-.0088-(.0145-np.sqrt(max(.0145**2-over**2, 0)))
        a, b = centre+v*y-u*half+n*.0014, centre+v*y+u*half+n*.0014
        t.bar('plastic', a, b, n, .0030, .0042, .0008)
    for x in [-W*.34, W*.34]:
        t.bar('plastic', centre+u*x-v*inner+n*.0002, centre+u*x+v*inner+n*.0002, n, .0030, .0030)


def armrest_bolster(t):
    """Fixed armrest extension behind the door: grained nose pad and side cover."""
    xs = [ARM_TAIL_X-.0048-d for d in [0, .012, .026, .045, .07, .10, .13, .16, .19, .22, .245, .262]]
    rows = [arm_section(x, 0, 1-smooth(ARM_TAIL_X-.03, -.55, x), back=.752) for x in xs]
    base = Sheet(rows, [-.45, 0, .5])
    N = base.normals()
    out = unit([.80, 0, .60])
    centre = base.P[0].mean(0)
    front = [base.P[0]+out*s+unit(centre-base.P[0])*i for s, i in [(.0128, .0175), (.0126, .0130), (.0114, .0082), (.0085, .0040), (.0045, .0012)]]
    rear = [base.P[-1]+np.array([-1., 0, 0])*s-N[-1]*i for s, i in [(.004, .0010), (.0075, .0035), (.0098, .0075), (.0104, .0120)]]
    # The nose sits where the armrest starts, so pull the sections back first.
    rows = [r-out*.0128 for r in front]+[r-out*.0128*(1-smooth(0, .06, i*.014)) for i, r in enumerate(base.P)]+rear
    sheet = Sheet(rows, [-.45, 0, .5])
    U, V = sheet.metric()
    folds = creases(U, V, 10, 51, spread=.35, length=(.04, .11), width=(.010, .015), depth=(.0007, .0016))
    sheet.displace((folds+undulation(U, V, 52, .0008, .10))*smooth(.02, .05, V)*smooth(.03, .06, U-U[:, :1]))
    t.add('leather', sheet)
    N = sheet.normals()
    t.stitches(sheet.P[len(front)+2, 4:-3], N[len(front)+2, 4:-3])
    for i, s in [(0, 1), (-1, -1)]:
        ring = np.concatenate([sheet.P[i], np.linspace(sheet.P[i, -1], sheet.P[i, 0], 7)[1:-1]])
        t.add('leather', cap(ring, ring.mean(0)+[s*3, 0, s*1.5]))


def sill_carpet(t):
    """Carpet over the inner sill and up the side below the bolster."""
    rows = []
    xs = np.linspace(-.635, .520, 40)
    for x in xs:
        a = smooth(-.40, -.325, x)
        s0 = [(.7430, .414), (.7415, .400), (.735, .384), (.7055, .378), (.7005, .330), (.6995, .266)]
        s1 = [(.7470, .350), (.7360, .3935), (.7300, .3955), (.7015, .3955), (.7005, .330), (.6995, .264)]
        p = np.array(s0)*(1-a)+np.array(s1)*a
        s = fillet(p, [.010, .009, .010, .05], arc=[3, 3, 4, 1], spans=[2, 1, 2, 3, 3])
        rows.append(np.column_stack([np.full(len(s), x), s]))
    sheet = Sheet(rows, [0, 0, .6])
    X, Z = sheet.P[..., 0], sheet.P[..., 2]
    sheet.displace(undulation(X, Z*3, 61, .0012, .09))
    t.add('carpet', sheet)


DMC = {  # strokes on a unit-height grid, X to the right as read from outside
    'D': [[(-.02, 1), (1.02, 1), (1.02, 0), (-.02, 0)]],
    'M': [[(0, -.0), (0, 1), (1.36, 1), (1.36, 0)], [(.68, .86), (.68, 0)]],
    'C': [[(1.04, 1), (0, 1), (0, 0), (1.04, 0)]]}


def step_plate(t):
    """Ribbed sill tread with the raised DMC letters, fitted to the jamb slope."""
    cross = unit([0, 1., -.391])
    normal = np.cross([1., 0, 0], cross)
    centre = np.array([.075, .7585, .3466])
    x0, x1, half = -.398, .398, .0310
    letters = .118                         # plain field around the wordmark
    pitch, count = .0046, 12
    ys, zs, tag = [], [], []
    ys += [-half, -half, -half+.0012, -half+.0032]
    zs += [-.007, .0012, .0026, .0026]
    tag += [0, 0, 0, 0]
    for k in range(count):
        c = (k-(count-1)/2)*pitch
        ys += [c-.0016, c-.0008, c+.0008, c+.0016]
        zs += [.0010, .0030, .0030, .0010]
        tag += [1, 1, 1, 1]
    ys += [half-.0032, half-.0012, half, half]
    zs += [.0026, .0026, .0012, -.007]
    tag += [0, 0, 0, 0]
    ys, zs, tag = map(np.array, [ys, zs, tag])
    field = np.where(abs(ys) < .0265, 0, 1)
    xs = np.r_[x0, x0+.0012, x0+.0035, np.linspace(x0+.006, -letters-.004, 7), -letters, np.linspace(-letters+.036, letters-.036, 5), letters,
               np.linspace(letters+.004, x1-.006, 7), x1-.0035, x1-.0012, x1]
    rows = []
    for x in xs:
        edge = min(x-x0, x1-x)
        h = zs.copy()
        if abs(x) <= letters+1e-9:
            h = np.where(field == 0, .0012, h)
        h = np.where(zs > 0, h*smooth(-.0002, .0040, edge)+.0002, h)
        if edge < 1e-9:
            h = np.minimum(h, -.004)
        rows.append(centre+np.column_stack([np.full(len(ys), x), np.zeros(len(ys)), np.zeros(len(ys))])+ys[:, None]*cross+h[:, None]*normal)
    t.add('plastic', Sheet(rows, centre+normal*5))
    # Letters read from outside the car: their X runs toward the tail on the left.
    height, stroke = .0290, .0082
    advance = {'D': 1.02, 'M': 1.36, 'C': 1.04}
    gap = .62
    total = sum(advance.values())+2*gap
    x = -total/2
    for letter in 'DMC':
        for path in DMC[letter]:
            p = [np.array([(x+a)*height, (b-.5)*height]) for a, b in path]
            p = fillet(p, [.0085]*(len(p)-2), arc=5, spans=2) if len(p) > 2 else np.linspace(p[0], p[1], 3)
            d = unit(np.gradient(p, axis=0))
            side = np.column_stack([-d[:, 1], d[:, 0]])
            rows = []
            pts = [(p[0], side[0], 0.)]+[(a, b, 1.) for a, b in zip(p, side)]+[(p[-1], side[-1], 0.)]
            for a, b, k in pts:
                w = stroke/2
                s = np.array([(-w, .0004), (-w+.0004, .0024*k+.0004), (-w+.0012, .0032*k+.0004), (w-.0012, .0032*k+.0004), (w-.0004, .0024*k+.0004), (w, .0004)])
                q = a+b*s[:, :1]
                rows.append(centre+np.column_stack([-q[:, 0], np.zeros(len(q)), np.zeros(len(q))])
                            - q[:, 1:]*cross+(s[:, 1:]+.0008)*normal)
            t.add('plastic', Sheet(rows, centre+normal*5))
        x += advance[letter]+gap
    for x in [x0+.012, x1-.012]:
        c = centre+np.array([x, 0, 0])+normal*.0022
        t.add('metal', cylinder(c, c+normal*.0014, .0034, 14))


def wheel_arch(t):
    """Carpeted wheel-arch hump behind each seat."""
    top = [(-1.02, .752), (-.965, .727), (-.945, .7185), (-.903, .692), (-.858, .650), (-.830, .626), (-.795, .598), (-.765, .575)]
    rows = []
    for x in np.linspace(-.985, -.770, 15):
        z = float(table(x, top))+.003
        s = fillet([(.5760, .585), (.5860, max(z-.012, .592)), (.700, z+.022)], [.034], arc=6, spans=[4, 5])
        rows.append(np.column_stack([np.full(len(s), x), s]))
    sheet = Sheet(rows, [-.7, 0, 1.0])
    sheet.displace(undulation(sheet.P[..., 0], sheet.P[..., 1], 71, .0012, .10))
    t.add('carpet', sheet)


def soft_panel(t, centre, u, v, w, h, thick, radius, edge, finish='carpet', seed=1, border=True, step=.035):
    """Removable carpeted board: rounded outline, rolled edge, bound border."""
    u, v = unit(u), unit(v)
    n = np.cross(u, v)
    W, H = w/2, h/2

    def ring(inset, d):
        p = outline(W-inset, H-inset, max(radius-inset, .002), across=max(1, int(np.ceil(w/step))), up=max(1, int(np.ceil(h/step))))
        return centre+p[:, :1]*u+p[:, 1:]*v+n*d
    steps = [(0, -.004), (0, thick-edge)]+[(edge*(1-np.cos(a)), thick-edge+edge*np.sin(a)) for a in np.deg2rad([30, 60, 90])]
    if border:
        steps += [(edge+.010, thick+.0004), (edge+.0125, thick-.0012), (edge+.015, thick+.0004)]
    steps += [(edge+.034, thick+.0010)]
    rows = [ring(*k) for k in steps]
    sheet = Sheet(rows, centre+n*5, closed=True)
    t.add(finish, sheet)
    N = sheet.normals()
    if border:
        i = len(rows)-4
        path, nn = sheet.P[i], N[i]
        t.stitches(np.vstack([path, path[:1]]), np.vstack([nn, nn[:1]]), pitch=.0080, length=.0055)
    # Interior on a plain grid, so the bake sees even triangles.
    inset = edge+.034
    a = np.linspace(-(W-inset), W-inset, max(3, int(np.ceil((w-2*inset)/step))+1))
    b = np.linspace(-(H-inset), H-inset, max(3, int(np.ceil((h-2*inset)/step))+1))
    A, B = np.meshgrid(a, b, indexing='ij')
    if radius-inset > .003:
        raise ValueError('Panel border too narrow for its corner radius')
    grid = centre+A[..., None]*u+B[..., None]*v+n*(thick+.0010)
    grid = grid+n*(undulation(A, B, seed, .0013, .16)*smooth(0, .03, np.minimum(W-inset-abs(A), H-inset-abs(B))))[..., None]
    t.add(finish, Sheet(grid, centre+n*5))
    return n


def rear_bulkhead(t):
    """Padded ledge, split trim boards, shelf and its two compartment lids."""
    # Rounded capping over the donor's window ledge; its plan follows the glass.
    ys = np.linspace(-.612, .612, 41)
    rows = []
    for y in ys:
        x = -.9835+float(table(abs(y), [(0, 0), (.17, .002), (.30, .0050), (.43, .0070), (.51, .0100), (.58, .0200), (.612, .0305)]))
        s = fillet([(x-.012, .8500), (x+.0085, .8525), (x+.0115, .8850), (x+.004, .8965), (x-.012, .8985)], [.0055, .010, .006], arc=[4, 4, 3], spans=[2, 3, 1, 2])
        rows.append(np.column_stack([s[:, 0], np.full(len(s), y), s[:, 1]]))
    t.add('leather', Sheet(rows, [0, 0, .95]))
    for side in [-1, 1]:
        y = side*.3285
        soft_panel(t, np.array([-.988, y, .7285]), [0, 1, 0], [.028, 0, 1], .645, .238, .010, .016, .006, seed=80+side)
        for yy in [y-.255, y+.255]:
            t.add('plastic', pillow(np.array([-.9753, yy, .822]), [.0070, .018, .018], power=.7, resolution=(8, 20)))
    # Shelf, rolled over the front edge down to the donor's sloping carpet.
    s = fillet([(-.992, .6040), (-.655, .6060), (-.5860, .4900)], [.026], arc=8, spans=[9, 4])
    ys = np.linspace(-.690, .690, 41)
    rows = np.array([np.column_stack([s[:, 0], np.full(len(s), y), s[:, 1]]) for y in ys])
    shelf = Sheet(rows, [-.7, 0, 3])
    shelf.displace(undulation(shelf.P[..., 0], shelf.P[..., 1], 83, .0012, .14))
    t.add('carpet', shelf)
    for side in [-1, 1]:
        c = np.array([-.8150, side*.3000, .6055])
        soft_panel(t, c, [0, 1, 0], [-1, 0, 0], .520, .226, .0085, .018, .005, seed=90+side)
        # Recessed pull and lock in the lid's front edge.
        p = c+np.array([.083, 0, .0088])
        rows = []
        for w, h, r, d in [(.0390, .0165, .012, -.002), (.0390, .0165, .012, .0014), (.0382, .0157, .0112, .0024), (.0350, .0125, .009, .0026),
                           (.0338, .0113, .008, .0016), (.0330, .0105, .0075, -.0060), (.004, .002, .0015, -.0062)]:
            rows.append(p+np.insert(outline(h, w, r, 5, up=3), 2, d, axis=1))
        t.add('plastic', Sheet(rows, p+[0, 0, 5], closed=True))
        t.bar('plastic', p+[.0045, -.030, .0004], p+[.0045, .030, .0004], [0, 0, 1], .0075, .0022, .0008)
        q = p+[0, .052, .0004]
        t.add('metal', cylinder(q-[0, 0, .002], q+[0, 0, .0020], .0078, 24))
        t.add('rubber', cylinder(q+[0, 0, .0020], q+[0, 0, .0023], .0052, 20))
        t.add('metal', cylinder(q+[0, 0, .0020], q+[0, 0, .0027], .0042, 20))
        # Lid hinges.
        for yy in [-.17, .17]:
            t.add('rubber', cylinder(c+[-.116, yy-.022, .0070], c+[-.116, yy+.022, .0070], .0040, 12))


def doorway_seal(t, paint, glass):
    """Ribbed bulb round the doorway; the closed door rests on it.

    Over the roof it stands on the headliner edge and closes the view into the
    door shell and hinges, as the big accordion seal does on the car.
    """
    lower = SEAL_LOWER+[[0, .7385, .377],
             [-.27, .7385, .377], [-.318, .746, .391], [-.350, .762, .425], [-.366, .775, .48], [-.374, .778, .54], [-.402, .780, .60],
             [-.452, .784, .648], [-.572, .796, .698], [-.645, .806, .748], [-.681, .798, .80], [-.695, .766, .85], [-.699, .731, .90],
             [-.700, .694, .95], [-.700, .652, 1.0], [-.699, .620, 1.035], [-.697, .590, 1.062], [-.690, .550, 1.086]]
    edge = headliner_edge()[3:]
    roof = np.column_stack([edge, headliner_z(edge[:, 0], edge[:, 1])])[::-1]
    # Reach up to the closed door above the headliner edge.
    liner = Trim()
    frame = Frame(paint, glass)
    door_liner(liner, frame)
    tri = np.concatenate([liner.parts['headliner'][0][0].reshape(-1, 3, 3), frame.inner[frame.shell_faces]])
    base = roof+[0, 0, .009]
    gap = ray_hits(base-[0, 0, .006], np.array([0, 0, 1.]), tri)-.006
    good = np.isfinite(gap)
    s = np.arange(len(gap))
    gap = np.clip(np.interp(s, s[good], gap[good]), .004, .06)
    for _ in range(3):
        gap[1:-1] = (gap[:-2]+2*gap[1:-1]+gap[2:])/4
    path = np.vstack([lower, base+np.column_stack([np.zeros((len(base), 2)), gap/2])])
    half = np.r_[np.full(len(lower), .0115), gap/2+.0015]
    path = np.vstack([path, path[:1]])
    half = np.r_[half, half[:1]][:, None]
    path, half = resample(path, .014, half)
    path, half = path[:-1], half[:-1, 0]
    for _ in range(9):
        path = (np.roll(path, 1, 0)+2*path+np.roll(path, -1, 0))/4
        half = (np.roll(half, 1)+2*half+np.roll(half, -1))/4
    # Every other station will do, except round the tight front corner.
    tight = (path[:, 0] > .37) & (path[:, 2] < .50)
    path, half = path[tight | (np.arange(len(path)) % 2 == 0)], half[tight | (np.arange(len(path)) % 2 == 0)]
    tangent = unit(np.roll(path, -1, 0)-np.roll(path, 1, 0))
    # "Up" of the bulb leans from vertical on the roof to outward at the sides.
    lean = smooth(1.075, .95, path[:, 2])*smooth(.36, .46, path[:, 2])
    up = np.column_stack([np.zeros(len(path)), lean, 1-lean*.9])
    up = unit(up-tangent*np.sum(up*tangent, axis=1, keepdims=True))
    side = np.cross(tangent, up)
    a = np.linspace(0, 2*np.pi, 14, endpoint=False)
    rib = 1+.07*np.cos(7*a)
    rows = path[:, None]+(np.cos(a)*rib)[None, :, None]*side[:, None]*.0078+(np.sin(a)*rib)[None, :, None]*up[:, None]*half[:, None, None]
    sheet = Sheet(rows, path.mean(0), closed=True, loop=True)
    if np.sum(sheet.normals()*(sheet.P-path[:, None])) < 0:
        sheet.sign *= -1
    t.add('rubber', sheet)


# --------------------------------------------------------------------------
# Front door jamb: fender edge and windscreen pillar to the door seal

# The donor left the front end cap of its own door standing on the body here:
# islands at skin level, 6 mm from the closed door. Studio 05, 06 and 07 show
# what belongs behind the fender instead: a recessed return with a rubber strip
# beside the steel, a flat land set well inboard with a screwed-on gusset plate
# under the pillar, and a moulded box that carries the door's striker pin.

# Rear edge of the fender by height: x of the edge, y of its folded steel return.
FENDER = [(.28, .4870, .845, .861), (.31, .4968, .8549, .8693), (.34, .5082, .8664, .8842), (.40, .5314, .8822, .8991),
          (.46, .5540, .8911, .9093), (.52, .5768, .8958, .9131), (.58, .6000, .8959, .9141), (.61, .6122, .8820, .9004),
          (.64, .6241, .8721, .8908), (.70, .6471, .8514, .8703), (.76, .6707, .8238, .8405), (.79, .6842, .8088, .8220),
          (.806, .691, .800, .813)]
# Lower lip of the windscreen side trim by X: (y, z).
PILLAR_LIP = [(.00, .5010, 1.1190), (.06, .5280, 1.0920), (.12, .5565, 1.0710), (.20, .5945, 1.0360), (.30, .6395, .9910), (.40, .6830, .9391),
              (.46, .7078, .9079), (.52, .7315, .8765), (.58, .7550, .8451), (.64, .7774, .8171), (.67, .7878, .7992), (.70, .7967, .7877)]
# Depth of the land by height, 18-24 mm behind the closed door's inner face.
LAND = [(.26, .793), (.34, .7965), (.40, .799), (.46, .8015), (.52, .803), (.58, .803), (.64, .801), (.70, .799), (.74, .796),
        (.77, .788), (.80, .774), (.83, .756), (.86, .736), (.885, .714), (.926, .678), (.962, .638), (1.015, .594), (1.058, .548), (1.10, .50)]
# Lower run of the doorway seal, clockwise from the header; the jamb seats it.
SEAL_LOWER = [[.012, .521, 1.085], [.05, .537, 1.071], [.1, .560, 1.050], [.2, .609, 1.007], [.3, .659, .959], [.4, .712, .900],
              [.43, .733, .877], [.457, .768, .848], [.478, .792, .815], [.487, .806, .770], [.490, .809, .70], [.488, .809, .60],
              [.483, .807, .50], [.475, .800, .440], [.460, .784, .405], [.436, .764, .387], [.40, .746, .379], [.30, .7385, .377]]
RECESS = (.0135, .0300)                  # depth of the return behind the edge: at the steel, at the land
BOX = (.508, .622)                       # striker box, lower and upper end
PIN_Z = .568                             # height of the door latch


def front_jamb_sheet():
    """Return, land and seal seat as one skin: sections from the edge inward.

    Stations climb the fender edge, turn the corner and follow the pillar to
    the header. Each runs from behind the visible edge (a, m) into the corner
    of the recess (q), across the land to the seal (c) and back to the cabin (r).
    """
    seal = resample(np.array(SEAL_LOWER), .004)
    a, m, q, c, r = [], [], [], [], []
    for z in [.300, .312, .34, .37, .40, .44, .48, .52, .56, .60, .64, .68, .71, .735]:
        x, y0, _ = table(z, FENDER)
        zc = z if z < .69 else .69+(z-.69)*.75
        s = seal[np.argmin(abs(seal[:, 2]-max(zc, .455))+(seal[:, 0] < .44))]
        # The foot stays behind the sill's lip, out of sight below the fender.
        a.append((x+.0035, y0+.007 if z > .305 else .8485, z))
        m.append((x+RECESS[0], y0+.002 if z > .305 else .8465, z))
        q.append((x+RECESS[1], float(table(z, LAND)), z))
        c.append((float(table(z, [(.300, .4775), (.40, .4780), (.45, .4795), (.50, .4815), (.60, .485), (.70, .4865), (.74, .4865)])),
                  float(table(z, [(.300, .795), (.40, .796), (.455, .797)])) if z < .455 else s[1]-.0095, zc))
        r.append((c[-1][0]-.001, float(table(z, [(.40, .735), (.46, .752), (.74, .757)])), zc))
    # Outer corner, tucked under the end of the windscreen trim. It opens out
    # early: the tip of the closed door stands within millimetres of the cap.
    a.append((.6775, .8240, .7630))
    m.append((.6895, .8150, .7640))
    q.append((.7000, .7750, .7640))
    c.append((.4868, .7975, .7480))
    r.append((.4858, .7580, .7480))
    a.append((.6955, .8020, .7915))
    m.append((.6970, .7900, .7900))
    q.append((.6975, .7580, .7840))
    c.append((.4865, .7965, .7600))
    r.append((.4855, .7600, .7600))
    a.append((.6850, .7710, .7965))
    m.append((.6860, .7690, .7890))
    q.append((.6890, .7530, .7830))
    c.append((.4862, .7930, .7690))
    r.append((.4852, .7600, .7690))
    corner = range(len(a)-3, len(a))
    for x, xc in [(.660, .4855), (.620, .4815), (.580, .4735), (.540, .4620), (.500, .4460), (.460, .4240), (.420, .3950), (.380, .3610),
                  (.340, .3250), (.300, .2890), (.250, .2430), (.200, .1960), (.150, .1480), (.100, .0990), (.055, .0550)]:
        y, z = table(x, PILLAR_LIP)
        s = seal[np.argmin(abs(seal[:, 0]-xc)+(seal[:, 2] < .76))]
        a.append((x, y-.020, z+.002))
        m.append((x, y-.021, z-.007))
        q.append((x, y-.022-.008*smooth(.61, .66, x), z-.017))
        low = smooth(.82, .77, s[2])
        c.append((xc, s[1]-.0088, s[2]-.002-.004*(1-low)))
        r.append((xc-.001, c[-1][1]-.008-.030*low, c[-1][2]-.004*(1-low)))
    knots = np.concatenate([np.array(k) for k in (a, m, q, c, r)], axis=1)
    # Even spacing for the AO bake, except round the outer corner.
    way = np.r_[0, np.cumsum(.5*np.linalg.norm(np.diff(knots[:, 6:9], axis=0), axis=1)
                             + .5*np.linalg.norm(np.diff(knots[:, 9:12], axis=0), axis=1))]
    at = np.linspace(0, way[-1], 52)
    fixed = way[list(corner)]
    at = np.sort(np.r_[at[np.min(abs(at[:, None]-fixed), axis=1) > .006], fixed])
    knots = table(at, np.column_stack([way, knots]))
    rows = []
    for k in knots:
        a, m, q, c, r = k.reshape(5, 3)
        span = np.linalg.norm(c-q)
        reach = min(.048, span*.5)
        d = np.linspace(.020 if span > .06 else span*.35, span-(.017 if span > .06 else span*.35), 11)
        land = q+(c-q)*(d/span)[:, None]
        near_q, near_c = 1-smooth(0, reach, d), smooth(span-min(.030, reach), span-.006, d)
        base = table(land[:, 2], LAND)
        land[:, 1] = (base*(1-near_q)+q[1]*near_q)*(1-near_c)+c[1]*near_c
        head = fillet([a, m, q, land[0]], [.005, .012], arc=[2, 5], spans=[1, 3, 1])
        tail = fillet([land[-1], c, r], .0065, arc=4, spans=[1, 3])
        rows.append(np.vstack([head, land[1:-1], tail]))
    # Ease the turns of the land between fender, corner and pillar; the return
    # keeps its measured clearances.
    rows = np.array(rows)
    ease = smooth(7, 13, np.arange(rows.shape[1]))[None, :, None]
    for _ in range(3):
        rows[1:-1] += ease*((rows[:-2]+2*rows[1:-1]+rows[2:])/4-rows[1:-1])
    return Sheet(rows, [.2, 3., .60])


class Land:
    """Depth and smooth normal on the outboard side of a sheet, by side view (x, z)."""

    def __init__(self, sheet):
        v, n, _ = sheet.soup()
        out = n.reshape(-1, 3, 3)[..., 1].mean(1) > .25
        self.tri, self.n = v.reshape(-1, 3, 3)[out], n.reshape(-1, 3, 3)[out]

    def both(self, x, z):
        p = np.column_stack([a.ravel() for a in np.broadcast_arrays(np.asarray(x, float), np.asarray(z, float))])
        a, e1, e2 = self.tri[:, 0], self.tri[:, 1]-self.tri[:, 0], self.tri[:, 2]-self.tri[:, 0]
        det = e1[:, 0]*e2[:, 2]-e1[:, 2]*e2[:, 0]
        y, n = np.empty(len(p)), np.empty((len(p), 3))
        for i, (px, pz) in enumerate(p):
            dx, dz = px-a[:, 0], pz-a[:, 2]
            u, v = (dx*e2[:, 2]-dz*e2[:, 0])/det, (e1[:, 0]*dz-e1[:, 2]*dx)/det
            # Nearest triangle in side view; the outermost one where they overlap.
            miss = np.maximum(np.maximum(-u, -v), u+v-1).clip(0)
            depth = a[:, 1]+u*e1[:, 1]+v*e2[:, 1]
            k = np.lexsort([-depth, np.round(miss, 6)])[0]
            y[i] = depth[k]
            n[i] = self.n[k, 0]*(1-u[k]-v[k])+self.n[k, 1]*u[k]+self.n[k, 2]*v[k]
        return y, unit(n)

    def __call__(self, x, z):
        return self.both(x, z)[0].reshape(np.broadcast_shapes(np.shape(x), np.shape(z)))


def turned(profile, centre, axis, sides=14):
    """Lathe part from (radius, height) pairs along an axis."""
    axis = unit(axis)
    u = unit(np.cross(axis, [0, 0, 1.] if abs(axis[2]) < .9 else [1., 0, 0]))
    v = np.cross(axis, u)
    a = np.arange(sides)*2*np.pi/sides
    ring = np.cos(a)[:, None]*u+np.sin(a)[:, None]*v
    rows = [centre+ring*r+axis*h for r, h in profile]
    sheet = Sheet(rows, centre+axis*5, closed=True)
    # A closed ring has no reliable "toward" point: compare with the radial side.
    if np.sum(sheet.normals()[1]*(ring*.3+axis)) < 0:
        sheet.sign *= -1
    return sheet


def fitted_plate(t, finish, land, corners, radii, thick, bevel=.0016, sink=.0015, rings=4):
    """Pressed plate that follows the land; outline given in side view (x, z)."""
    p = np.asarray(corners, float)
    p = np.vstack([p, p[:1]])
    # Open the loop in the middle of the first side, so every corner is rounded.
    mid = (p[0]+p[1])/2
    ring = fillet(np.vstack([mid, p[1:], mid]), radii, arc=5, spans=1)
    ring = resample(ring, .0105)[:-1]
    centre = np.array([(.578), (.742)]) if len(corners) > 6 else ring.mean(0)
    size = np.linalg.norm(ring-centre, axis=1)[:, None]
    away = (ring-centre)/size
    rows, normals = [], []
    for inset, h, scale in ([(0, -sink, 1), (0, thick-bevel, 1), (bevel*.35, thick-bevel*.3, 1), (bevel*1.3, thick, 1)]
                            + [(bevel*1.3, thick, k) for k in np.linspace(1, 0, rings+1)[1:]]):
        q = centre+(ring-away*inset-centre)*scale
        y, n = land.both(*q.T)
        rows.append(np.column_stack([q[:, 0], y+h, q[:, 1]]))
        normals.append(n)
    sheet = Sheet(rows, [centre[0], 5., centre[1]], closed=True)
    # The flat takes the land's own normals; only the pressed edge has its own.
    n = sheet.normals()
    n[3:] = np.array(normals)[3:]
    t.add(finish, sheet.soup(normals=n))


def front_jamb(t):
    """Left front jamb with its fittings; studio 05, 06 and 07."""
    sheet = front_jamb_sheet()
    t.add('jamb', sheet)
    # Its cabin side, seen past the foot of the pillar cover from the seats.
    back = (sheet.P-sheet.normals()*.003)[::3, 7::2]
    t.add('jamb', Sheet(back, [.2, -3., .60]))
    land = Land(sheet)

    def edge(z, depth=0.):
        """Point and normal on the return, measured inward from the steel's inner edge."""
        x, y0, _ = table(z, FENDER)
        a = np.array([x+RECESS[0], y0+.002])
        d = unit(np.array([x+RECESS[1], float(table(z, LAND))])-a)
        return np.array([*(a+d*(.004+depth)), z]), np.array([-abs(d[1]), -abs(d[0]), 0.])

    # Gusset plate below the pillar, cut out round the seal's channel.
    gusset = [(.607, .637), (.557, .637), (.553, .722), (.506, .766), (.502, .790), (.494, .816), (.468, .866), (.650, .7775), (.6555, .763)]
    fitted_plate(t, 'jamb', land, gusset, [.005, .022, .016, .03, .03, .008, .010, .010, .006], .0040, bevel=.0018)
    # Screws with pressed cups, at the plate's corners as in studio 07.
    screw = [(.0056, -.0004), (.0053, .0006), (.0041, .0009), (.0037, .0023), (.0022, .0031), (0, .0032)]
    points = [(.4825, .851, .0040), (.560, .8105, .0040), (.638, .7685, .0040), (.598, .6500, .0040), (.565, .6500, .0040),
              (.4985, .366, 0), (.545, .470, 0)]
    for x, z, lift in points:
        y, n = land.both(x, z)
        t.add('hardware', turned(screw, np.array([x, y[0], z])+n[0]*lift, n[0], 12))
    # Rubber body plug in the lower land.
    x, z = .5245, .436
    n = unit([0, 1., 0])
    t.add('rubber', turned([(.0128, -.0005), (.0126, .0011), (.0112, .0021), (.0092, .0020), (.0080, .0009), (.0040, .0008), (0, .0008)],
                           np.array([x, land(x, z).item(), z]), n, 20))
    # Rubber strips beside the steel edge, above and below the striker box.
    for z0, z1, w1 in [(BOX[1]+.012, .772, .011), (.334, BOX[0]-.010, .0165)]:
        w0 = .0165
        rows = []
        zs = np.linspace(z0, z1, int((z1-z0)/.013)+1)
        for i, (z, tap) in enumerate([(z0, 0.), (z0+.0008, 1.)]+[(z, 1.) for z in zs[1:-1]]+[(z1-.0008, 1.), (z1, 0.)]):
            w = np.interp(z, [z0, z1], [w0, w1])
            p, n = edge(z)
            d = unit(edge(z, .01)[0]-p)
            section = [(0, -.001), (0, .0030), (.0012, .0042), (.0036, .0042), (.0046, .0030), (w-.0046, .0030), (w-.0036, .0042), (w-.0012, .0042), (w, .0030), (w, -.001)]
            rows.append([p+d*s+n*(h*tap if h > 0 else h) for s, h in section])
        t.add('rubber', Sheet(rows, [-3., .5, .55]))
    striker_box(t, edge)
    switch_clip(t)


def striker_box(t, edge):
    """Moulded housing on the return with the pin that the door latch closes on."""
    z0, z1 = BOX
    ring = outline(1, 1, .16, count=5, across=4, up=5)
    ring = ring[:, ::-1]                       # first axis across, second along the edge
    x0, x1 = table(z0, FENDER)[0], table(z1, FENDER)[0]
    along = unit([x1-x0, 0, z1-z0])
    out = np.array([-along[2], 0, along[0]])     # rearward, square to the raked edge

    def point(a, b, depth, grow=0.):
        z = (z0+z1)/2+(z1-z0)/2*b*(1+grow*.5)
        x, y0, _ = table(z, FENDER)
        inner, outer = float(table(z, LAND))-.006, y0-.0025
        y = (inner+outer)/2+(outer-inner)/2*a*(1+grow*.5)
        return np.array([x+.0055, y, z])-out*depth
    rows = []
    # (depth behind the door gap, shrink of the outline)
    for depth, s in [(.030, 1.0), (.014, .985), (.0060, .970), (.0028, .955), (.0008, .925), (0, .88), (0, .60), (0, .30), (0, .0)]:
        rows.append([point(a*s, b*s, depth) for a, b in ring])
    t.add('jamb', Sheet(rows, [-4., .85, 2.27], closed=True))
    # Striker pin: washer, hexagon collar, neck and a rounded head.
    x = table(PIN_Z, FENDER)[0]
    c = np.array([x+.0055, .8560, PIN_Z])
    t.add('metal', turned([(.0148, -.0005), (.0148, .0014), (.0138, .0021), (.0060, .0021)], c, out, 24))
    t.add('metal', cylinder(c+out*.0015, c+out*.0082, .0098, 6))
    t.add('metal', turned([(.0060, .0080), (.0056, .0095), (.0056, .0200), (.0082, .0216), (.0086, .0236), (.0080, .0252), (.0050, .0262), (0, .0264)], c, out, 18))


def switch_clip(t):
    """Door switch across the seal, wired to a bright clip on the dashboard's end."""
    n, u = unit([-.71, .70, 0]), np.array([0, 0, 1.])
    v = np.cross(n, u)
    clip = np.array([.4668, .7470, .622])
    t.add('metal', plate(clip+n*.0006, u, v, .027, .0125, .0018, .0055))
    for z in [-.0072, .0072]:
        t.add('rubber', plate(clip+n*.0016+u*z, u, v, .0050, .0050, .0004, .0024))
    t.add('metal', tube(np.array([clip+n*.003, [.4710, .7640, .621], [.4860, .7900, .620]]), .0011, sides=5))
    t.add('rubber', plate(np.array([.4890, .8080, .620]), np.array([1., 0, 0]), u, .026, .0085, .0252, .002))


def clear_front_jamb(sources):
    """Set the panels behind the fender edge back, so the jamb can be recessed.

    The chassis wall and a wheel-housing closeout stood flush with the edge.
    Nothing but the doorway ever showed them.
    """
    for name, components in [('DELOREAN:M_Chassis_Max', [27]), ('DELOREAN:M_Opaque_PlasticSmoothBlack_Max', [155, 156, 164, 165])]:
        s = sources[name]
        v = s['v']
        x = table(v[:, 2], FENDER)[:, 0]
        wall = (np.isin(s['comp'], components) & (abs(v[:, 1]) > .77) & (abs(v[:, 1]) < .92) & (v[:, 2] > .3085) & (v[:, 2] < .80)
                & (v[:, 0] > x-.012) & (v[:, 0] < x+.040))
        # The riser between sill and fender stays: it closes the slot below the skin.
        riser = np.isin(s['comp'], components) & (abs(v[:, 1]) > .8615) & (abs(v[:, 1]) < .87) & (v[:, 2] > .2995) & (v[:, 2] < .3115)
        wall &= ~riser
        v[wall, 0] = np.maximum(v[wall, 0], x[wall]+.046)
        # The fender skin closes in toward the front; stay inside it.
        v[wall, 1] -= np.sign(v[wall, 1])*np.where(abs(v[wall, 1]) > .83, .008, 0)
    # A tongue of the fender's cap reached over the top of the doorway.
    for name in ['DELOREAN:M_CarPaint_Max', 'DELOREAN:M_Opaque_PlasticRoughBlack_Max']:
        v = sources[name]['v']
        cap = (v[:, 0] > .680) & (v[:, 0] < .7100) & (abs(v[:, 1]) > .744) & (abs(v[:, 1]) < .80) & (v[:, 2] > .769) & (v[:, 2] < .7805)
        v[cap, 0] += .014


def cut_front(part, v, n):
    """Drop the front of the generic doorway return, which front_jamb() replaces.

    The sill top and its compression bead run on, unchanged in section, under
    the jamb and the fender's lower corner.
    """
    if part == 'striker':
        keep = np.repeat(v.reshape(-1, 3, 3)[..., 0].mean(1) < 0, 3)
        return v[keep], n[keep]
    if part not in ['shell', 'seal']:
        return v, n
    out, sill = [], .400
    stations = np.array([sill, .425, .445, .465, .485, .505, .525, .545, .565] if part == 'shell' else [sill, .445, .490, .540])
    for p, q in zip(v.reshape(-1, 3, 3), n.reshape(-1, 3, 3)):
        low = p[:, 2].mean() < .60
        limit = sill if low else .075
        d = limit-p[:, 0]
        if (d < 0).all():
            continue
        poly = np.column_stack([p, q])
        if (d < 0).any():
            clipped, section = [], []
            for i in range(3):
                j = (i+1) % 3
                if d[i] >= 0:
                    clipped.append(poly[i])
                if (d[i] < 0) != (d[j] < 0):
                    clipped.append(poly[i]+(poly[j]-poly[i])*d[i]/(d[i]-d[j]))
                    section.append(clipped[-1])
            poly = np.array(clipped)
            if low and np.linalg.norm(section[0]-section[1]) > 1e-6:
                rows = np.repeat(np.array(section)[None], len(stations), 0)
                rows[..., 0], rows[..., 3] = stations[:, None], 0
                for k in range(len(stations)-1):
                    (a, b), (c, e) = rows[k], rows[k+1]
                    facing = np.dot(np.cross(b[:3]-a[:3], c[:3]-a[:3]), a[3:]+b[3:]) > 0
                    out += [np.array([a, b, c]), np.array([b, e, c])] if facing else [np.array([a, c, b]), np.array([b, c, e])]
        out += [poly[[0, k, k+1]] for k in range(1, len(poly)-1)]
    out = np.concatenate(out)
    return out[:, :3], unit(out[:, 3:])


def cabin_trim(paint, glass):
    """Everything fixed to the body, by finish."""
    left = Trim()
    pillar_covers(left)
    headliner(left)
    quarter = quarter_panel(left)
    X, Z = quarter.P[..., 0].ravel(), quarter.P[..., 2].ravel()
    near = np.argmin((X-SPEAKER[0])**2+(Z-SPEAKER[2])**2)
    c = quarter.P.reshape(-1, 3)[near]
    n = quarter.normals().reshape(-1, 3)[near]
    u = unit(np.array([1., 0, 0])-n*n[0])
    grille(left, np.array([SPEAKER[0], c[1]-.001, SPEAKER[2]]), u, np.cross(n, u), .132, .118, 13)
    armrest_bolster(left)
    sill_carpet(left)
    step_plate(left)
    wheel_arch(left)
    doorway_seal(left, paint, glass)
    front_jamb(left)
    whole = Trim().merge(left).merge(left.mirrored())
    dome_lamp(whole)
    visor_mounts(whole)
    rear_bulkhead(whole)
    return whole.result()


def sun_visors():
    """(side, hinge pivot, parts) for both visors."""
    out = []
    for side, sign in [('L', 1), ('R', -1)]:
        t = sun_visor()
        out.append((side, VISOR_PIVOT*[1, sign, 1], (t if sign > 0 else t.mirrored()).result()))
    return out


def tuck_jamb(skin, v, seal=False):
    """Pull the doorway return in behind the rebuilt trim.

    body_jamb() was sized for the donor's thin trim; its inner lip and its
    compression bead stood proud of the pillars. Only the depth along each
    return changes; outer lip, striker and flange keep their places.
    """
    outer, inner, ids = skin
    path = outer[ids]
    inward = unit(inner[ids]-path)
    out = np.asarray(v, float).copy()
    limit_front = [(.31, .150), (.38, .140), (.50, .125), (.72, .110), (.80, .072), (.90, .042), (1.05, .030), (1.10, .020), (1.16, .016)]
    limit_rear = [(.31, .150), (.50, .140), (.65, .118), (.80, .100), (.95, .080), (1.05, .055), (1.10, .040), (1.16, .025)]
    unique, inverse = np.unique(np.round(out, 6), axis=0, return_inverse=True)
    for k, p in enumerate(unique):
        # Every return point lies in the plane of one path point.
        d = p-path
        depth = np.sum(d*inward, axis=1)
        off = np.linalg.norm(d-depth[:, None]*inward, axis=1)
        i = np.argmin(off+(depth < -.001))
        limit = float(table(path[i, 2], limit_front if path[i, 0] > -.05 else limit_rear))
        if path[i, 2] < 1.105 or seal or path[i, 0] > -.05:
            unique[k] = p-inward[i]*(max(.057-limit, 0) if seal else max(depth[i]-limit, 0))
    return unique[inverse.ravel()]


def tuck_header(v, side):
    """Keep the hidden header-corner filler inside the rebuilt pillar cover."""
    v = v*[1, side, 1]
    back = table(v[:, 0], PILLAR['back'])
    v[:, 1] = np.minimum(v[:, 1], back[:, 0]+.002)
    v[:, 2] = np.maximum(v[:, 2], back[:, 1]+.001)
    return v*[1, side, 1]
