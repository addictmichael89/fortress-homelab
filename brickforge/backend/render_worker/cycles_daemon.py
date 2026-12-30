"""The photoreal renderer: a Blender that stays open with every part, texture and light already loaded.

    blender -b --factory-startup --python cycles_daemon.py -- --data <folder> [--bind tcp://0.0.0.0:5577]
    blender -b --factory-startup --python cycles_daemon.py -- --data <folder> --once request.json out.webp

<folder> holds glb/, textures/ and hdri/. A DEALER sends one JSON request and gets several messages back, each a JSON head and
an image: a quick look first, then the finished frame. Parts the worker lacks are named in a "need" answer; the caller sends them.

Request: instances [{id, part, color:[r,g,b] linear, finish, alpha, m:[x y z + 3x3, LDraw frame, LDU], seed, extra:{code:[r,g,b,finish,alpha]}}],
camera {eye, at, fov} in metres with y up, stage, wear 0..1, samples, width, height, focus (metres, optional), fstop, turn (degrees of light).
"""
import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

LDU = 0.0004
B = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))          # LDraw axes to Blender's


def gl(p):
    """A point with y up, as the browser has it, in Blender's frame."""
    return Vector((p[0], -p[2], p[1]))


HOT, COOL = 84, 78          # degrees: a film stops for breath above the first until the card is down to the second


def breathe(longest=20):
    """The laptop's card runs into its limit after a few seconds of work without a pause, and the whole machine once went down during a film."""
    until = time.time() + longest
    goal = HOT
    while time.time() < until:
        try:
            now = float(subprocess.run(["nvidia-smi", "--query-gpu=temperature.gpu", "--format=csv,noheader"], capture_output=True, text=True, timeout=5).stdout.split()[0])
        except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
            return
        if now < goal:
            return
        goal = COOL
        time.sleep(1)


class Studio:
    def __init__(self, data: Path):
        self.data = data
        self.meshes: dict[str, bpy.types.Mesh] = {}
        self.materials: dict[tuple, bpy.types.Material] = {}
        self.stage_name = None
        self.objects = []
        for o in list(bpy.data.objects):
            bpy.data.objects.remove(o)
        self.scene = bpy.context.scene
        self.device = self._engine()
        self.camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
        self.camera.data.clip_start, self.camera.data.clip_end = 0.001, 50
        self.scene.collection.objects.link(self.camera)
        self.scene.camera = self.camera
        self.set_group = bpy.data.collections.new("stage")
        self.scene.collection.children.link(self.set_group)
        self.bricks = bpy.data.collections.new("bricks")
        self.scene.collection.children.link(self.bricks)

    def _engine(self) -> str:
        s = self.scene
        s.render.engine = "CYCLES"
        c = s.cycles
        prefs = bpy.context.preferences.addons["cycles"].preferences
        found = "CPU"
        for kind in ("OPTIX", "CUDA", "HIP"):
            try:
                prefs.compute_device_type = kind
            except TypeError:
                continue
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == kind
                found = kind
                break
        c.device = "CPU" if found == "CPU" else "GPU"
        c.use_adaptive_sampling, c.adaptive_threshold = True, 0.015
        c.use_denoising, c.denoiser, c.denoising_input_passes = True, "OPENIMAGEDENOISE", "RGB_ALBEDO_NORMAL"
        if hasattr(c, "denoising_use_gpu"):
            c.denoising_use_gpu = False                 # the graphics card is shared with the voice; the denoiser stays off it
        c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces, c.transparent_max_bounces = 10, 4, 4, 10, 8
        c.caustics_reflective = c.caustics_refractive = False
        c.sample_clamp_indirect = 6
        s.render.use_persistent_data = True
        s.render.image_settings.file_format, s.render.image_settings.quality = "WEBP", 94
        s.view_settings.view_transform = "AgX"
        s.view_settings.look = "AgX - Medium High Contrast"
        return found

    def where(self, small: bool):
        """The card, or the processor when others have filled the card. Small pictures leave the card alone sooner."""
        if self.device == "CPU":
            return
        try:
            left = int(subprocess.run(["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5).stdout.split()[0])
        except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
            left = 10_000
        self.scene.cycles.device = "CPU" if left < (500 if small else 250) and not self.warm else "GPU"
        self.warm = self.warm or self.scene.cycles.device == "GPU"

    warm = False                                        # the card already holds this studio's own things

    # ------------------------------------------------------------ plastic
    def image(self, name, data=True):
        img = bpy.data.images.get(name) or bpy.data.images.load(str(self.data / "textures" / name), check_existing=True)
        img.name = name
        if data:
            img.colorspace_settings.name = "Non-Color"
        return img

    def plastic(self, finish: str, fixed=None) -> bpy.types.Material:
        """One material per finish. The colour comes from the brick, or is fixed for a printed surface."""
        key = (finish, fixed)
        if key in self.materials:
            return self.materials[key]
        mat = bpy.data.materials.new(f"{finish}{fixed or ''}")
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        new, link = nt.nodes.new, nt.links.new

        def math_(op, a, b=None, name=None, clamp=False):
            n = new("ShaderNodeMath")
            n.operation, n.use_clamp = op, clamp
            for sock, v in zip(n.inputs, (a, b)):
                if v is None:
                    continue
                if isinstance(v, (int, float)):
                    sock.default_value = v
                else:
                    link(v, sock)
            if name:
                n.name = name
            return n.outputs[0]

        out, bsdf = new("ShaderNodeOutputMaterial"), new("ShaderNodeBsdfPrincipled")
        link(bsdf.outputs[0], out.inputs["Surface"])
        info, coord, geo = new("ShaderNodeObjectInfo"), new("ShaderNodeTexCoord"), new("ShaderNodeAttribute")
        geo.attribute_name = "_GRAIN"
        wear = new("ShaderNodeValue")
        wear.name = "wear"
        wear = wear.outputs[0]

        # every brick looks at its own patch of the wear sheet, 50 mm to a tile
        shift = new("ShaderNodeVectorMath")
        shift.operation = "SCALE"
        spread = new("ShaderNodeCombineXYZ")
        for k, f in enumerate((13.7, 7.3, 29.1)):
            link(math_("MULTIPLY", info.outputs["Random"], f), spread.inputs[k])
        place = new("ShaderNodeVectorMath")
        place.operation = "MULTIPLY_ADD"
        link(coord.outputs["Object"], place.inputs[0])
        place.inputs[1].default_value = (20, 20, 20)
        link(spread.outputs[0], place.inputs[2])

        def sheet(name, scale=1.0):
            n = new("ShaderNodeTexImage")
            n.image, n.projection, n.projection_blend = self.image(name), "BOX", 0.15
            if scale == 1.0:
                link(place.outputs[0], n.inputs[0])
            else:
                m = new("ShaderNodeVectorMath")
                m.operation = "SCALE"
                m.inputs["Scale"].default_value = scale
                link(place.outputs[0], m.inputs[0])
                link(m.outputs[0], n.inputs[0])
            return n

        marks = new("ShaderNodeSeparateColor")
        link(sheet("wear.webp").outputs[0], marks.inputs[0])
        grease, hair = marks.outputs[0], marks.outputs[1]
        grain_h = new("ShaderNodeSeparateColor")
        link(sheet("wear.webp", 2.4).outputs[0], grain_h.inputs[0])

        # colour: a hair lighter or darker per brick, whites and greys warm a little with age
        if fixed is None:
            col = new("ShaderNodeAttribute")
            col.attribute_type, col.attribute_name = "OBJECT", "brick_color"
            base = col.outputs["Color"]
        else:
            rgb = new("ShaderNodeRGB")
            rgb.outputs[0].default_value = (*fixed, 1)
            base = rgb.outputs[0]
        hsv = new("ShaderNodeHueSaturation")
        link(base, hsv.inputs["Color"])
        link(math_("ADD", math_("MULTIPLY", info.outputs["Random"], 0.05), 0.975), hsv.inputs["Value"])
        base = hsv.outputs[0]

        rough = {"abs": 0.085, "trans": 0.02, "chrome": 0.045, "pearl": 0.27, "metal": 0.22, "rubber": 0.62, "glitter": 0.05, "speckle": 0.12, "fabric": 0.9}.get(finish, 0.085)
        r = math_("ADD", math_("MULTIPLY", math_("MULTIPLY", grease, math_("ADD", wear, 0.12)), 0.1 if finish == "trans" else 0.26), rough)
        r = math_("ADD", r, math_("MULTIPLY", math_("MULTIPLY", hair, wear), 0.35))
        r = math_("ADD", r, math_("MULTIPLY", geo.outputs["Fac"], 0.3), clamp=True)
        link(r, bsdf.inputs["Roughness"])

        bump = new("ShaderNodeBump")
        height = math_("SUBTRACT", math_("MULTIPLY", math_("MULTIPLY", grain_h.outputs[2], geo.outputs["Fac"]), 1.0), math_("MULTIPLY", math_("MULTIPLY", hair, wear), 0.35))
        if finish == "rubber":
            height = math_("ADD", height, math_("MULTIPLY", grain_h.outputs[2], 0.5))
        link(height, bump.inputs["Height"])
        bump.inputs["Strength"].default_value = 0.55
        bump.inputs["Distance"].default_value = 0.00012
        wave = new("ShaderNodeTexNoise")                 # moulded faces are never quite flat: reflections swim a little
        link(coord.outputs["Object"], wave.inputs["Vector"])
        wave.inputs["Scale"].default_value, wave.inputs["Detail"].default_value = 90, 1
        sag = new("ShaderNodeBump")
        sag.inputs["Strength"].default_value, sag.inputs["Distance"].default_value = 0.16, 0.00025
        link(wave.outputs[0], sag.inputs["Height"])
        link(sag.outputs[0], bump.inputs["Normal"])
        link(bump.outputs[0], bsdf.inputs["Normal"])

        link(base, bsdf.inputs["Base Color"])
        put = lambda name, v: setattr(bsdf.inputs[name], "default_value", v)  # noqa: E731
        put("IOR", 1.54)
        if finish == "trans" or finish == "glitter":
            put("Transmission Weight", 1.0)
            put("IOR", 1.58)
        elif finish == "chrome":
            put("Metallic", 1.0)
        elif finish in ("pearl", "metal"):
            put("Metallic", 0.55 if finish == "pearl" else 0.85)
            put("Coat Weight", 0.35)
            put("Coat Roughness", 0.08)
        elif finish not in ("rubber", "fabric"):
            put("Subsurface Weight", 0.12)               # light creeps about a millimetre into ABS, reds furthest
            put("Subsurface Radius", (1.0, 0.55, 0.4))
            put("Subsurface Scale", 0.0011)
        self.materials[key] = mat
        return mat

    # ------------------------------------------------------------ parts
    def missing(self, parts) -> list[str]:
        return sorted(p for p in set(parts) if p not in self.meshes and not (self.data / "glb" / f"{p}.lod0.glb").exists())

    def mesh(self, part: str) -> bpy.types.Mesh:
        if part not in self.meshes:
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=str(self.data / "glb" / f"{part}.lod0.glb"), merge_vertices=False)
            new = [o for o in bpy.data.objects if o not in before]
            obj = next(o for o in new if o.type == "MESH")
            mesh = obj.data
            mesh.name = part
            mesh["slots"] = [m.name.split(".")[0] if m else "main" for m in mesh.materials]
            mesh.use_fake_user = True
            for o in new:
                bpy.data.objects.remove(o)
            self.meshes[part] = mesh
        return self.meshes[part]

    def place(self, instances, wear):
        for o in self.objects:
            bpy.data.objects.remove(o)
        self.objects = []
        lo, hi = np.full(3, 1e9), np.full(3, -1e9)
        for n in instances:
            mesh = self.mesh(n["part"])
            o = bpy.data.objects.new(n["id"], mesh)
            x, y, z, *r = n["m"]
            turn = B @ Matrix((r[0:3], r[3:6], r[6:9])) @ B.transposed()
            seed = (n.get("seed", 0) % 100000) / 100000
            wob = [(math.sin(seed * 12.9898 * 97 + k * 78.233) * 43758.5453) % 1 * 2 - 1 for k in (1, 2, 3)]
            loose = 0.4 + wear * 0.6
            twist = Matrix.Rotation(math.radians(0.16 * loose * wob[2]), 3, "Z")
            nudge = Vector((wob[0], wob[1], 0)) * 0.00005 * loose
            o.matrix_world = Matrix.Translation(B @ Vector((x, y, z)) * LDU + turn @ nudge) @ (turn @ twist).to_4x4()
            o["brick_color"] = (*n["color"], 1.0)
            for k, slot in enumerate(mesh["slots"]):
                o.material_slots[k].link = "OBJECT"
                if slot == "main":
                    o.material_slots[k].material = self.plastic(n["finish"])
                else:
                    rgb, finish = n.get("extra", {}).get(slot[1:], ([0.02, 0.02, 0.02], "abs"))
                    o.material_slots[k].material = self.plastic(finish, tuple(rgb))
            self.bricks.objects.link(o)
            self.objects.append(o)
            for c in o.bound_box:
                p = np.array(o.matrix_world @ Vector(c))
                lo, hi = np.minimum(lo, p), np.maximum(hi, p)
        for m in self.materials.values():
            m.node_tree.nodes["wear"].outputs[0].default_value = wear
        return lo, hi

    # ------------------------------------------------------------ stage
    def floor_material(self, name, tile, darken, shine):
        mat = bpy.data.materials.new(f"floor_{name}")
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        coord, scale = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeMapping")
        scale.inputs["Scale"].default_value = (1 / tile,) * 3
        nt.links.new(coord.outputs["Object"], scale.inputs[0])

        def tex(file, data):
            n = nt.nodes.new("ShaderNodeTexImage")
            n.image = self.image(file, data)
            nt.links.new(scale.outputs[0], n.inputs[0])
            return n.outputs[0]
        hsv = nt.nodes.new("ShaderNodeHueSaturation")
        hsv.inputs["Value"].default_value, hsv.inputs["Saturation"].default_value = darken
        nt.links.new(tex(f"{name}_color.jpg", False), hsv.inputs["Color"])
        nt.links.new(hsv.outputs[0], bsdf.inputs["Base Color"])
        rough = nt.nodes.new("ShaderNodeMapRange")
        rough.inputs["To Min"].default_value, rough.inputs["To Max"].default_value = shine
        nt.links.new(tex(f"{name}_rough.jpg", True), rough.inputs["Value"])
        nt.links.new(rough.outputs[0], bsdf.inputs["Roughness"])
        normal = nt.nodes.new("ShaderNodeNormalMap")
        normal.inputs["Strength"].default_value = 0.6
        nt.links.new(tex(f"{name}_normal.jpg", True), normal.inputs["Color"])
        nt.links.new(normal.outputs[0], bsdf.inputs["Normal"])
        return mat

    def light(self, size, energy, color, at, to):
        lamp = bpy.data.lights.new("softbox", "AREA")
        lamp.shape, lamp.size, lamp.size_y, lamp.energy, lamp.color = "RECTANGLE", size[0], size[1], energy, color
        o = bpy.data.objects.new("softbox", lamp)
        o.location = at
        o.rotation_euler = (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
        self.set_group.objects.link(o)

    def stage(self, name, lo, hi, turn):
        for o in list(self.set_group.objects):
            bpy.data.objects.remove(o)
        mid, size = (lo + hi) / 2, float(max(hi - lo))
        world = self.scene.world or bpy.data.worlds.new("world")
        self.scene.world = world
        world.use_nodes = True
        nt = world.node_tree
        nt.nodes.clear()
        out, mix, path = nt.nodes.new("ShaderNodeOutputWorld"), nt.nodes.new("ShaderNodeMixShader"), nt.nodes.new("ShaderNodeLightPath")
        sky, back, env = nt.nodes.new("ShaderNodeBackground"), nt.nodes.new("ShaderNodeBackground"), nt.nodes.new("ShaderNodeTexEnvironment")
        coord, mapping = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeMapping")
        env.image = bpy.data.images.load(str(self.data / "hdri" / f"{name}_1k.hdr"), check_existing=True)
        mapping.inputs["Rotation"].default_value = (0, 0, math.radians(turn))
        nt.links.new(coord.outputs["Generated"], mapping.inputs[0])
        nt.links.new(mapping.outputs[0], env.inputs[0])
        nt.links.new(env.outputs[0], sky.inputs[0])
        nt.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
        nt.links.new(sky.outputs[0], mix.inputs[1])
        nt.links.new(back.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs[0])

        floor = bpy.data.meshes.new("floor")
        reach = 1.6                                      # a table top with a sweep rising behind it, so no horizon line shows
        ring = [(math.cos(a) * reach, math.sin(a) * reach) for a in np.linspace(0, 2 * math.pi, 97)[:-1]]
        rise = [(1.0, 0.0), *[(1 + 0.45 * math.sin(a), 0.45 * (1 - math.cos(a)) * reach) for a in np.linspace(0.1, math.pi / 2, 12)], (1.45, 2.4)]
        verts = [(0, 0, 0)] + [(x * f, y * f, z) for f, z in rise for x, y in ring]
        n = len(ring)
        faces = [(0, 1 + k, 1 + (k + 1) % n) for k in range(n)]
        faces += [(1 + j * n + k, 1 + (j + 1) * n + k, 1 + (j + 1) * n + (k + 1) % n, 1 + j * n + (k + 1) % n) for j in range(len(rise) - 1) for k in range(n)]
        floor.from_pydata(verts, [], faces)
        floor.shade_smooth()
        ground = bpy.data.objects.new("floor", floor)
        ground.location = (mid[0], mid[1], lo[2])
        self.set_group.objects.link(ground)
        key = f"floor_{name}"
        spin = Matrix.Rotation(math.radians(turn), 3, "Z")
        spot = lambda x, y, z: Vector(mid) + spin @ (Vector((x, y, z)) * max(size, 0.06))  # noqa: E731
        # lamp power grows with the square of the distance, so a two-brick build and a castle are lit alike
        watt = max(size, 0.06) ** 2
        if name == "oak_desk":
            sky.inputs[1].default_value = 2.1
            mat = bpy.data.materials.get(key) or self.floor_material("oak", 0.55, (0.8, 0.95), (0.28, 0.55))
            self.light((1.3 * size, 1.6 * size), 230 * watt, (1.0, 0.92, 0.8), spot(-2.6, -0.4, 2.2), mid)
        elif name == "xray":
            sky.inputs[1].default_value = 1.4
            mat = bpy.data.materials.get(key) or self.floor_material("slate", 0.8, (0.25, 0.1), (0.5, 0.8))
            self.light((3 * size, 3 * size), 200 * watt, (0.9, 0.95, 1.0), spot(0, 0, 3), mid)
        else:
            sky.inputs[1].default_value = 0.75
            mat = bpy.data.materials.get(key) or self.floor_material("slate", 0.8, (0.3, 0.25), (0.42, 0.75))
            self.light((1.0 * size, 1.5 * size), 300 * watt, (1.0, 0.965, 0.92), spot(-2.1, -1.7, 2.3), mid)
            self.light((0.7 * size, 2.4 * size), 190 * watt, (0.78, 0.88, 1.0), spot(2.3, 1.9, 1.5), mid)
            self.light((2.6 * size, 2.6 * size), 60 * watt, (0.85, 0.92, 1.0), spot(0, 0, 3.0), mid)
        mat.name = key
        floor.materials.append(mat)
        back.inputs[0].default_value = (0.004, 0.005, 0.007, 1)

    # ------------------------------------------------------------ frame
    def aim(self, req):
        cam, view = req["camera"], self.camera
        eye, at = gl(cam["eye"]), gl(cam["at"])
        view.location = eye
        view.rotation_euler = (at - eye).to_track_quat("-Z", "Y").to_euler()
        view.data.type = "PERSP"
        view.data.sensor_fit, view.data.angle = "VERTICAL", math.radians(cam["fov"])
        # A photograph of something this small is taken from close by, so depth of field is part of its scale.
        view.data.dof.use_dof = bool(req.get("fstop"))
        if req.get("fstop"):
            view.data.dof.focus_distance = float(req.get("focus") or (at - eye).length)
            view.data.dof.aperture_fstop = float(req["fstop"])
            view.data.dof.aperture_blades = 9

    def film(self, req):
        """A clip, one picture after another, with the blur a real shutter leaves on what moves."""
        lo, hi = self.place(req["instances"], float(req.get("wear", 0.25)))
        self.stage(req.get("stage", "dark_tech"), lo, hi, float(req.get("turn", 0)))
        self.aim(req)
        s, view, frames = self.scene, self.camera, req["frames"]
        for n, o in zip(req["instances"], self.objects):
            if n["id"] not in frames[0]["m"]:
                continue
            base, r0, p0 = o.matrix_world.copy(), Matrix((n["m"][3:6], n["m"][6:9], n["m"][9:12])), Vector(n["m"][:3])
            o.rotation_mode, last = "QUATERNION", None
            for f, frame in enumerate(frames):
                m = frame["m"][n["id"]]
                turn = Matrix((m[3:6], m[6:9], m[9:12])) @ r0.inverted()          # how far it went from its place, then into Blender's frame
                go = Matrix.Translation(B @ (Vector(m[:3]) - turn @ p0) * LDU) @ (B @ turn @ B.transposed()).to_4x4()
                where, q, _ = (go @ base).decompose()
                if last is not None and q.dot(last) < 0:
                    q.negate()
                o.location, o.rotation_quaternion, last = where, q, q.copy()
                o.keyframe_insert("location", frame=f)
                o.keyframe_insert("rotation_quaternion", frame=f)
        at, last = gl(req["camera"]["at"]), None
        view.rotation_mode = "QUATERNION"
        for f, frame in enumerate(frames):
            view.location = gl(frame["eye"])
            q = (at - view.location).to_track_quat("-Z", "Y")
            if last is not None and q.dot(last) < 0:
                q.negate()
            view.rotation_quaternion, last = q, q.copy()
            view.keyframe_insert("location", frame=f)
            view.keyframe_insert("rotation_quaternion", frame=f)
        s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = int(req["width"]), int(req["height"]), 100
        s.cycles.samples = int(req.get("samples", 24))
        s.render.use_motion_blur, s.render.motion_blur_shutter = True, 0.45
        s.cycles.denoising_use_gpu = s.cycles.device == "GPU"          # hundreds of pictures: the processor would take most of the time
        s.frame_end = max(s.frame_end, len(frames))
        try:
            for f in range(len(frames) - 1):
                breathe()
                t = time.time()
                s.frame_set(f)
                with tempfile.TemporaryDirectory() as folder:
                    s.render.filepath = f"{folder}/f.webp"
                    bpy.ops.render.render(write_still=True)
                    data = Path(s.render.filepath).read_bytes()
                yield {"type": "final" if f == len(frames) - 2 else "frame", "frame": f, "seconds": round(time.time() - t, 2)}, data
        finally:
            s.render.use_motion_blur = s.cycles.denoising_use_gpu = False
            view.animation_data_clear()
            view.rotation_mode = "XYZ"
            for o in self.objects:
                o.animation_data_clear()
            s.frame_set(0)

    def frames(self, req):
        """Yields (head, image bytes): a fast look, then the real one."""
        t0 = time.time()
        wear = float(req.get("wear", 0.25))
        lo, hi = self.place(req["instances"], wear)
        self.stage(req.get("stage", "dark_tech"), lo, hi, float(req.get("turn", 0)))
        self.aim(req)
        s = self.scene
        s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = int(req.get("width", 1280)), int(req.get("height", 720)), 100
        ready = time.time() - t0
        samples = int(req.get("samples", 128))
        for look, count, percent in ([("preview", 12, 50)] if req.get("preview", True) else []) + [("final", samples, 100)]:
            t = time.time()
            s.cycles.samples, s.render.resolution_percentage = count, percent
            with tempfile.TemporaryDirectory() as folder:
                s.render.filepath = f"{folder}/f.webp"
                bpy.ops.render.render(write_still=True)
                data = Path(s.render.filepath).read_bytes()
            yield {"type": look, "samples": count, "seconds": round(time.time() - t, 2), "setup_seconds": round(ready, 2), "device": self.device,
                   "bricks": len(req["instances"])}, data


    def sheet(self, req):
        """Six small views for the picture check: four flat ones, one three-quarter, one painted by load."""
        lo, hi = self.place(req["instances"], 0.0)
        self.stage("dark_tech", lo, hi, 0)
        for o in self.set_group.objects:
            o.visible_camera = o.type != "MESH"          # no table in the way of the flat views
        s, view, mid, size = self.scene, self.camera, Vector((lo + hi) / 2), float(np.linalg.norm(hi - lo))
        back = next(n for n in s.world.node_tree.nodes if n.type == "BACKGROUND" and not n.inputs[0].is_linked)
        back.inputs[0].default_value = (0.05, 0.055, 0.065, 1)
        view.data.dof.use_dof = False
        s.render.resolution_x = s.render.resolution_y = int(req.get("size", 384))
        s.render.resolution_percentage, s.cycles.samples = 100, int(req.get("samples", 16))
        ways = {"front": (0, -1, 0), "side": (1, 0, 0), "top": (0, -0.001, 1), "rear": (0, 1, 0), "hero": (0.75, -1, 0.7), "stress": (0.75, -1, 0.7)}
        names = req["views"]
        for k, name in enumerate(names):
            way = Vector(ways[name]).normalized()
            flat = name not in ("hero", "stress")
            view.data.type = "ORTHO" if flat else "PERSP"
            view.data.ortho_scale = size * 1.02
            view.data.sensor_fit, view.data.angle = "AUTO", math.radians(30)
            view.location = mid + way * (size * 2 if flat else size * 1.95)
            view.rotation_euler = (-way).to_track_quat("-Z", "Y").to_euler()
            if name == "stress":
                for o, c in zip(self.objects, req["stress"]):
                    o["brick_color"] = (*c, 1.0)
                    for slot in o.material_slots:
                        slot.material = self.plastic("abs")
            with tempfile.TemporaryDirectory() as folder:
                s.render.filepath = f"{folder}/f.webp"
                bpy.ops.render.render(write_still=True)
                yield {"type": "final" if k == len(names) - 1 else "view", "view": name}, Path(s.render.filepath).read_bytes()
        view.data.type = "PERSP"


IDLE = 90  # seconds without a request


def serve(studio: Studio, bind: str):
    import zmq
    sock = zmq.Context().socket(zmq.ROUTER)
    sock.bind(bind)
    print(f"READY {bind} on {studio.device}", flush=True)
    drawn = False
    while True:
        # The card also carries Jeebes' voice. After a photo Cycles keeps hundreds of MB of it, and only a fresh start gives them back.
        if drawn and not sock.poll(IDLE * 1000):
            sock.close(0)
            print("IDLE, letting go of the card", flush=True)
            os.execv(sys.argv[0], sys.argv)
        who, head, *files = sock.recv_multipart()
        try:
            req = json.loads(head)
            if req.get("type") == "ping":
                sock.send_multipart([who, json.dumps({"type": "pong", "device": studio.device, "parts": len(studio.meshes)}).encode(), b""])
                continue
            if req.get("type") == "files":
                for name, data in zip(req["names"], files):
                    if Path(name).name != name or not name.endswith(".lod0.glb"):
                        raise ValueError(f"not a part file: {name}")
                    (studio.data / "glb").mkdir(exist_ok=True)
                    (studio.data / "glb" / name).write_bytes(data)
                sock.send_multipart([who, json.dumps({"type": "stored", "count": len(files)}).encode(), b""])
                continue
            need = studio.missing(n["part"] for n in req["instances"])
            if need:
                sock.send_multipart([who, json.dumps({"type": "need", "parts": need}).encode(), b""])
                continue
            drawn = True
            work, sent = {"sheet": studio.sheet, "film": studio.film}.get(req.get("type"), studio.frames), 0
            studio.where(req.get("type") == "sheet")
            try:
                for info, image in work(req):
                    sock.send_multipart([who, json.dumps(info).encode(), image])
                    sent += 1
            except RuntimeError as e:
                if sent or "memory" not in str(e) or studio.scene.cycles.device == "CPU" or req.get("type") == "film":
                    raise
                print("the card is full, drawing on the processor", flush=True)
                studio.scene.cycles.device = "CPU"
                for info, image in work(req):
                    sock.send_multipart([who, json.dumps(info).encode(), image])
        except Exception as e:  # one bad request must not close the studio
            sock.send_multipart([who, json.dumps({"type": "error", "detail": f"{type(e).__name__}: {e}"}).encode(), b""])


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--bind", default="tcp://0.0.0.0:5577")
    p.add_argument("--once", nargs=2)
    p.add_argument("--packages", help="folder with pyzmq for Blender's own Python")
    p.add_argument("--cpu", type=int, default=0, help="render on this many processor threads instead of the graphics card")
    a = p.parse_args(sys.argv[sys.argv.index("--") + 1:])
    if a.packages:
        sys.path.append(a.packages)
    studio = Studio(a.data)
    if a.cpu:
        studio.device = studio.scene.cycles.device = "CPU"
        studio.scene.render.threads_mode, studio.scene.render.threads = "FIXED", a.cpu
    if a.once:
        for info, image in studio.frames(json.loads(Path(a.once[0]).read_text())):
            Path(a.once[1]).write_bytes(image)
            print("FRAME " + json.dumps(info), flush=True)
    else:
        serve(studio, a.bind)


main()
