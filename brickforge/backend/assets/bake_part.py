"""Bakes LDraw parts into bevelled GLB files. Runs inside Blender:

    blender -b --factory-startup --python backend/assets/bake_part.py -- <ldraw folder> <out folder> <1|0> part [part ...]

1 is the light version for the live view, 0 the fine one for Cycles. Prints one JSON line per part.

One transform is baked here and nowhere else: LDraw (y down, LDU) to metres with y up, which is glTF's own frame.
"""
import json
import sys
import time
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ldraw import LOGO, MAIN, Library  # noqa: E402

LDU = 0.0004          # metres
GAP = 0.25            # LDU a brick is short of its grid on each side: 0.1 mm
BEVEL = {0: 0.42, 1: 0.36}
SEGMENTS = {0: 3, 1: 1}
SMOOTH = np.radians(38)


def shrink(points: np.ndarray) -> np.ndarray:
    """Takes the 0.1 mm off the sides that would touch a neighbour. Parts off the 20 LDU grid keep their size."""
    lo, hi = points.min(axis=0), points.max(axis=0)
    for k in (0, 2):
        size = hi[k] - lo[k]
        if size >= 19.9 and abs(size / 20 - round(size / 20)) < 0.02:
            mid = (lo[k] + hi[k]) / 2
            points[:, k] = mid + (points[:, k] - mid) * (1 - 2 * GAP / size)
    return points


def soften(obj, lod: int):
    """Rounds the marked edges. Where facets meet at a shallow angle the rounding can throw a corner far off the part, so the result is
    measured against the sharp part and done again more gently until it stays on it."""
    sharp = obj.data
    truth = BVHTree.FromPolygons([v.co for v in sharp.vertices], [p.vertices for p in sharp.polygons])
    for width, miter in ((1, "MITER_ARC" if lod == 0 else "MITER_SHARP"), (1, "MITER_SHARP"), (0.5, "MITER_SHARP"), (0.25, "MITER_SHARP")):
        obj.data = sharp.copy()
        m = obj.modifiers.new("edge", "BEVEL")
        m.width, m.segments, m.limit_method = BEVEL[lod] * width, SEGMENTS[lod], "WEIGHT"
        m.use_clamp_overlap, m.miter_outer, m.loop_slide = True, miter, False
        bpy.ops.object.modifier_apply(modifier="edge")
        if all((truth.find_nearest(v.co)[3] or 0) < 0.8 for v in obj.data.vertices):
            bpy.data.meshes.remove(sharp)
            return
    obj.data = sharp


def build(lib: Library, part: str, lod: int, out: Path) -> dict:
    groups = lib.triangles(part)
    if not any(groups.values()):
        raise ValueError("no geometry")
    codes = sorted(groups, key=lambda c: (c != MAIN, c))
    tris = np.array([t for c in codes for t in groups[c]], float)
    slot = np.repeat(np.arange(len(codes)), [len(groups[c]) for c in codes])
    header = lib.path(f"{part}.dat").read_text("utf-8", "replace").splitlines()[0].lower()
    verts = shrink(tris.reshape(-1, 3).copy())
    size = verts.max(axis=0) - verts.min(axis=0)

    # y up, still in LDU while the edges are cut: Blender's merge and bevel distances are poor at metre scale
    verts = np.column_stack([verts[:, 0], verts[:, 2], -verts[:, 1]])
    mesh = bpy.data.meshes.new(part)
    mesh.from_pydata(verts, [], np.arange(len(verts)).reshape(-1, 3))
    for c in codes:
        name = "main" if c % LOGO == MAIN else f"c{c % LOGO}"
        mesh.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
    mesh.polygons.foreach_set("material_index", slot)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=0.005)
    seen, twice = set(), []
    for f in bm.faces:                                   # studs laid on a closed surface leave the same face twice
        key = frozenset(v.index for v in f.verts)
        (twice.append(f) if key in seen else seen.add(key))
    if twice:
        bmesh.ops.delete(bm, geom=twice, context="FACES_ONLY")
    if not lib.lines(f"{part}.dat")[0]:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.dissolve_limit(bm, angle_limit=np.radians(0.6), use_dissolve_boundaries=False, verts=bm.verts, edges=bm.edges, delimit={"MATERIAL"})
    # Which edges get the moulded rounding: every real corner, but not the letters on the studs.
    weight = bm.edges.layers.float.new("bevel_weight_edge")
    letters = {k for k, c in enumerate(codes) if c >= LOGO}
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > np.radians(40) and not all(f.material_index in letters for f in e.link_faces):
            e[weight] = 1
    mark = bm.faces.layers.float.new("letter")          # lets the live view leave the letters out
    for f in bm.faces:
        f[mark] = float(codes[f.material_index] >= LOGO)
    first = {}
    slots = [first.setdefault(c % LOGO, k) for k, c in enumerate(codes)]
    for f in bm.faces:
        f.material_index = slots[f.material_index]
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(part, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    if min(size) > 1.5:
        soften(obj, lod)
    m = obj.modifiers.new("tri", "TRIANGULATE")
    m.min_vertices = 5
    bpy.ops.object.modifier_apply(modifier="tri")
    bpy.ops.object.shade_smooth_by_angle(angle=SMOOTH)
    m = obj.modifiers.new("weigh", "WEIGHTED_NORMAL")
    m.keep_sharp, m.weight = True, 100
    bpy.ops.object.modifier_apply(modifier="weigh")
    mesh = obj.data

    # Real slopes have a grained face and glossy sides. The grain is a number per corner that both renderers read.
    n = np.empty(len(mesh.polygons) * 3)
    mesh.polygons.foreach_get("normal", n)
    n = np.abs(n.reshape(-1, 3))
    area = np.empty(len(mesh.polygons))
    mesh.polygons.foreach_get("area", area)
    frosted = "slope" in header and "curved" not in header and "slope brick 31 " not in header    # small and curved slopes are glossy
    grain = (frosted & (n.max(axis=1) < 0.985) & (n[:, 2] > 0.12) & (area > 12)).astype(np.float32)
    if lod:
        letter = np.empty(len(mesh.polygons), np.float32)
        mesh.attributes["letter"].data.foreach_get("value", letter)
        grain[letter > 0.5] = 2
    mesh.attributes.remove(mesh.attributes["letter"])
    counts = np.empty(len(mesh.polygons), int)
    mesh.polygons.foreach_get("loop_total", counts)
    a = mesh.attributes.new("_GRAIN", "FLOAT", "CORNER")
    a.data.foreach_set("value", np.repeat(grain, counts))

    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    mesh.vertices.foreach_set("co", co * LDU)
    mesh.update()
    file = out / f"{part}.lod{lod}.glb"
    file.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(file), export_format="GLB", use_selection=True, export_yup=True, export_attributes=True,
                              export_texcoords=False, export_animations=False, export_materials="EXPORT", export_apply=False)
    mesh.calc_loop_triangles()
    count = len(mesh.loop_triangles)
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return {"part": part, "lod": lod, "file": file.name, "tris": count, "bytes": file.stat().st_size, "colors": sorted({c % LOGO for c in codes}), "grain": bool((grain == 1).any())}


def main():
    root, out, lod, *names = sys.argv[sys.argv.index("--") + 1:]
    lod = int(lod)
    lib = Library(Path(root), logo=5, ours=lod == 0)          # the live view puts the F on by itself
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for name in names:
        t = time.time()
        try:
            r = build(lib, name, lod, Path(out))
        except Exception as e:  # one broken file must not stop the batch; it is reported and stays unbaked
            r = {"part": name, "lod": lod, "error": f"{type(e).__name__}: {e}"}
        print("BAKED " + json.dumps({**r, "ms": round((time.time() - t) * 1000)}), flush=True)


main()
