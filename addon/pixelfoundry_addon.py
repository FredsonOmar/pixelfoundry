# PixelFoundry for Blender
# Render a GLB/OBJ/STL model (turntable or animation clip) straight into a
# pixel-art sprite sheet, using the PixelFoundry colour/dither pipeline.
#
# GUI:  3D Viewport > Sidebar (N) > PixelFoundry
# CLI:  blender -b -P pixelfoundry_addon.py -- --model fox.glb --views 8 --json
#       blender -b -P pixelfoundry_addon.py -- --model fox.glb --clips all --json
#
# The 3D part is Blender's (orthographic camera, real materials, EEVEE/Cycles,
# supersampled renders). The pixel part is PixelFoundry's JS engine, called as a
# subprocess, so sprites look exactly like the ones the web app produces.

bl_info = {
    "name": "PixelFoundry — 3D to sprite sheet",
    "author": "PixelFoundry",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "View3D > Sidebar > PixelFoundry",
    "description": "Render turntables and animation clips to pixel-art sprite sheets",
    "category": "Import-Export",
}

import bpy
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from mathutils import Vector

TAG = "PIXELMILL_JSON:"
VERSION = "1.0.0"

MODEL_EXTS = (".glb", ".gltf", ".obj", ".stl", ".fbx")

PALETTE_ITEMS = [
    ("auto", "Automatic (from the model)", "Palette extracted per sheet"),
    ("pico8", "PICO-8", ""),
    ("gb-dmg", "Game Boy DMG", ""),
    ("sweetie16", "Sweetie 16", ""),
    ("endesga32", "Endesga 32", ""),
    ("dawnbringer16", "DawnBringer 16", ""),
    ("vinik24", "Vinik 24", ""),
    ("apollo", "Apollo", ""),
    ("cga", "CGA", ""),
    ("ega", "EGA", ""),
    ("gray16", "16 greys", ""),
    ("gray2", "1-bit", ""),
    ("rgb15", "15-bit colour (PS1)", "No palette: every channel drops to 5 bits"),
]

DITHER_ITEMS = [
    ("none", "None (nearest colour)", ""),
    ("bayer2", "Bayer 2x2", ""),
    ("bayer4", "Bayer 4x4", ""),
    ("bayer8", "Bayer 8x8", ""),
    ("bluenoise", "Blue noise", ""),
    ("noise", "White noise", ""),
    ("psx", "PlayStation 4x4", "The PS1 GPU's own dither table"),
    ("fs", "Floyd-Steinberg", ""),
    ("atkinson", "Atkinson", ""),
    ("jarvis", "Jarvis-Judice-Ninke", ""),
    ("stucki", "Stucki", ""),
    ("burkes", "Burkes", ""),
    ("sierra3", "Sierra", ""),
    ("sierra_lite", "Sierra Lite", ""),
]

ENGINE_ITEMS = [
    ("BLENDER_EEVEE", "EEVEE (materials, fast)", ""),
    ("BLENDER_WORKBENCH", "Workbench (flat, fastest)", ""),
    ("CYCLES", "Cycles (slowest, best)", ""),
]

AXIS_ITEMS = [("Z", "Yaw (around Z)", ""), ("X", "Pitch (around X)", "")]


# --------------------------------------------------------------------- utils


def log(msg):
    print(f"[pixelfoundry] {msg}")


def emit(payload):
    """One machine-readable line, prefixed so it survives Blender's own output."""
    print(TAG + json.dumps(payload, ensure_ascii=False))


def dir_of_addon():
    return os.path.dirname(os.path.abspath(__file__))


def get_prefs():
    for key in (__package__, __name__, "pixelfoundry_addon"):
        if not key:
            continue
        addon = bpy.context.preferences.addons.get(key)
        if addon and getattr(addon, "preferences", None):
            return addon.preferences
    return None


def find_cli(prefs=None):
    prefs = prefs or get_prefs()
    candidates = []
    if prefs and getattr(prefs, "cli_path", ""):
        candidates.append(prefs.cli_path)
    if os.environ.get("PIXELMILL_CLI"):
        candidates.append(os.environ["PIXELMILL_CLI"])
    here = dir_of_addon()
    for rel in ("../cli.mjs", "cli.mjs", "../../cli.mjs"):
        candidates.append(os.path.normpath(os.path.join(here, rel)))
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


def find_node(prefs=None):
    prefs = prefs or get_prefs()
    if prefs and getattr(prefs, "node_path", ""):
        return prefs.node_path
    if os.environ.get("PIXELMILL_NODE"):
        return os.environ["PIXELMILL_NODE"]
    found = shutil.which("node") or shutil.which("node.exe")
    if found:
        return found
    for guess in (
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
        "/usr/local/bin/node",
        "/usr/bin/node",
    ):
        if os.path.isfile(guess):
            return guess
    return None


def default_out_dir():
    base = bpy.path.abspath("//") if bpy.data.filepath else os.path.expanduser("~/pixelfoundry")
    return os.path.join(base, "pixelfoundry")


def hex_color(rgb):
    """Blender colour pickers store linear values; the pipeline wants sRGB hex."""
    def to_srgb(c):
        c = max(0.0, min(1.0, float(c)))
        return c * 12.92 if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055
    return "#" + "".join(f"{int(round(to_srgb(c) * 255)):02x}" for c in rgb[:3])


def ensure_dir(path):
    path = os.path.abspath(path)
    os.makedirs(path, exist_ok=True)
    return path


def render_to(path):
    """Blender resolves relative render paths against the drive root, so always
    hand it an absolute one, then make sure the file really landed."""
    path = os.path.abspath(path)
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    if not os.path.isfile(path):
        raise RuntimeError(f"Blender did not write {path}")
    return path


def mesh_objects():
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def evaluated_points(objects, depsgraph):
    points = []
    for obj in objects:
        ev = obj.evaluated_get(depsgraph)
        matrix = ev.matrix_world
        for corner in ev.bound_box:
            points.append(matrix @ Vector(corner))
    return points


def points_at_frames(objects, frames):
    """Union of world-space bounds across frames, so every frame shares a box."""
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    previous = scene.frame_current
    points = []
    if not frames:
        return evaluated_points(objects, depsgraph)
    for frame in frames:
        scene.frame_set(int(round(frame)))
        depsgraph.update()
        points.extend(evaluated_points(objects, depsgraph))
    scene.frame_set(previous)
    return points


def bounds(points):
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi


def camera_quat(az_deg, el_deg, axis):
    """Camera orientation looking at the origin from (az, elevation)."""
    az = math.radians(az_deg)
    el = math.radians(el_deg)
    if axis == "X":
        direction = Vector((0.0, -math.cos(az) * math.cos(el), math.sin(az) * math.cos(el) + math.sin(el)))
    else:
        direction = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    return (-direction).to_track_quat("Z", "Y")


def fit_ortho(points, center, quats, margin):
    """Half-extent that contains every point in every view -> one shared framing."""
    half = 0.0
    for quat in quats:
        inv = quat.inverted()
        for p in points:
            local = inv @ (p - center)
            half = max(half, abs(local.x), abs(local.y))
    return max(half, 1e-4) * (1.0 + margin)


def get_camera(name="PixelFoundry Camera"):
    cam = bpy.data.objects.get(name)
    if cam is None:
        data = bpy.data.cameras.new(name)
        cam = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(cam)
    return cam


def place_camera(cam, center, quat, ortho_scale, radius, ortho):
    cam.data.type = "ORTHO" if ortho else "PERSP"
    distance = max(radius * 4.0, ortho_scale * 2.0, 0.5)
    offset = (quat @ Vector((0.0, 0.0, 1.0))) * distance
    cam.location = center + offset
    cam.rotation_mode = "QUATERNION"
    cam.rotation_quaternion = quat
    cam.data.ortho_scale = ortho_scale * 2.0
    cam.data.clip_start = max(0.001, distance - radius * 4.0)
    cam.data.clip_end = distance + radius * 8.0
    bpy.context.scene.camera = cam
    return cam


def setup_render(engine, samples, px, transparent=True):
    scene = bpy.context.scene
    scene.render.engine = engine
    scene.render.resolution_x = px
    scene.render.resolution_y = px
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = transparent
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 15
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:
        pass
    if engine == "BLENDER_WORKBENCH":
        shading = scene.display.shading
        # Workbench paints from the material's viewport colour, which glTF does
        # not fill in; textured models must be drawn from their image instead.
        textured = any(
            node.type == "TEX_IMAGE"
            for mat in bpy.data.materials
            if mat.use_nodes and mat.node_tree
            for node in mat.node_tree.nodes
        )
        shading.light = "STUDIO"
        shading.color_type = "TEXTURE" if textured else "MATERIAL"
        shading.show_shadows = False
        shading.show_cavity = False
        shading.show_specular_highlight = False
        try:
            scene.display.render_aa = "8"
        except Exception:
            pass
    elif engine == "BLENDER_EEVEE":
        try:
            scene.eevee.taa_render_samples = samples
        except Exception:
            pass
    elif engine == "CYCLES":
        scene.cycles.samples = samples
        scene.cycles.use_denoising = True
        scene.cycles.device = "CPU"


def ensure_lights(center, radius, enabled=True, follow_camera=True, distance=None, keep_existing=True):
    """A three-sun rig. Suns are distance-independent, so the look is the same at
    any model scale. With `follow_camera` the rig is parented to the camera and
    every view gets identical shading — what a sprite sheet needs."""
    if not enabled:
        return []
    scene = bpy.context.scene
    if keep_existing and any(o.type == "LIGHT" for o in scene.objects if not o.name.startswith("PM ")):
        return []

    world = scene.world or bpy.data.worlds.new("PixelFoundryWorld")
    scene.world = world
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    if background:
        background.inputs[0].default_value = (0.42, 0.44, 0.5, 1.0)
        background.inputs[1].default_value = 0.16

    cam = get_camera()
    distance = distance or radius * 4.0
    for name in ("PM Key", "PM Fill", "PM Rim"):
        old = bpy.data.objects.get(name)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)

    # positions in camera space (x right, y up, z back); model sits at (0,0,-distance)
    rig = {
        "PM Key": ((-1.15, 1.45, -0.35), 1.30),
        "PM Fill": ((1.35, 0.15, -0.30), 0.38),
        "PM Rim": ((0.15, 1.10, 1.05), 0.50),
    }
    created = []
    for name, (offset, strength) in rig.items():
        data = bpy.data.lights.new(name, "SUN")
        data.energy = strength
        data.angle = math.radians(12.0)
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        local = Vector(offset) * max(radius, 1e-3)
        target = Vector((0.0, 0.0, -distance))
        if follow_camera:
            obj.parent = cam
            obj.location = local
            direction = target - local
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = direction.to_track_quat("-Z", "Y")
        else:
            world_pos = cam.matrix_world @ local
            obj.location = center + (world_pos - (cam.matrix_world @ Vector((0, 0, 0))))
            aim = center - obj.location
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = aim.to_track_quat("-Z", "Y")
        created.append(obj)
    return created


def import_model(filepath, clean=False):
    ext = os.path.splitext(filepath)[1].lower()
    if clean:
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=filepath)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=filepath)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=filepath)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=filepath)
    else:
        raise RuntimeError(f"unsupported model type: {ext}")
    meshes = mesh_objects()
    if not meshes:
        raise RuntimeError("the file has no mesh objects")
    return meshes


def armatures():
    return [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]


def action_names():
    """Every action in the file; glTF clips land here as actions."""
    return sorted({action.name for action in bpy.data.actions})


def assign_action(armature, action):
    anim = armature.animation_data_create()
    previous = (anim.action, getattr(anim, "action_slot", None))
    anim.action = action
    if hasattr(anim, "action_slot") and getattr(action, "slots", None):
        try:
            anim.action_slot = action.slots[0]
        except Exception:
            pass
    return previous


def restore_action(armature, previous):
    anim = armature.animation_data
    if not anim:
        return
    action, slot = previous
    anim.action = action
    if slot is not None and hasattr(anim, "action_slot"):
        try:
            anim.action_slot = slot
        except Exception:
            pass


def clip_frames(action, count, loop=True):
    start, end = action.frame_range
    if count < 2:
        return [start]
    span = end - start
    steps = count if loop else count - 1
    return [start + span * i / steps for i in range(count)]


# ------------------------------------------------------------------ pipeline


def run_pipeline(frames, out_dir, pixel_size, palette, colors, dither, cols,
                 outline=None, median=0, preset=None, sweeps=None,
                 variant_frame=1, variant_cols=None, variant_native=False,
                 style=None, sheet_path=None, variants_out=None, variant_sheet=None,
                 pad=0, atlas=None, atlas_path=None, atlas_tag=None, fps=None,
                 extra=None):
    """Convert rendered PNGs with the PixelFoundry JS engine and return its report."""
    prefs = get_prefs()
    cli = find_cli(prefs)
    node = find_node(prefs)
    if not cli:
        raise RuntimeError("cli.mjs not found — set the path in the add-on preferences")
    if not node:
        raise RuntimeError("Node.js not found — install Node or set the path in the preferences")

    frames = sorted(frames)
    if not frames:
        raise RuntimeError("no frames were rendered")

    prefix = os.path.splitext(os.path.basename(frames[0]))[0].rsplit("_", 1)[0]
    sheet = sheet_path or os.path.join(out_dir, f"{prefix}_sheet.png")
    cmd = [node, cli, *frames, "--out-dir", out_dir, "--upscale", "1",
           "--sheet", str(cols), "--sheet-out", sheet,
           # renders are already transparent: never let a preset key the sprite out
           "--bg-key", "off", "--json", "--quiet"]
    if style:
        # a style is the whole look; sending the panel's size/palette/dither as
        # well would quietly override it and flatten its identity
        cmd += ["--style", style]
    else:
        cmd += ["--size", str(pixel_size), "--palette", palette,
                "--colors", str(colors), "--dither", dither, "--scale", "kcentroid"]
    if preset:
        cmd += ["--preset", preset]
    if median:
        cmd += ["--median", str(int(median))]
    for sweep in sweeps or []:
        cmd += ["--sweep", sweep]
    if sweeps:
        cmd += ["--variant-frame", str(max(1, int(variant_frame)))]
        if variant_cols:
            cmd += ["--variant-cols", str(int(variant_cols))]
        if variant_native:
            cmd += ["--variant-native"]
        if variants_out:
            cmd += ["--variants-out", variants_out]
        if variant_sheet:
            cmd += ["--variant-sheet", variant_sheet]
    if pad:
        cmd += ["--pad", str(int(pad))]
    if atlas:
        cmd += ["--atlas", atlas]
        if atlas_path:
            cmd += ["--atlas-out", atlas_path]
        if atlas_tag:
            cmd += ["--atlas-tag", atlas_tag]
    if fps:
        cmd += ["--fps", str(int(fps))]
    if outline:
        cmd += ["--outline", outline.lstrip("#")]
    if extra:
        cmd += list(extra)

    log(" ".join(cmd[:1] + ["…"] + cmd[-8:]))
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
    line = ""
    for candidate in (proc.stdout or "").strip().splitlines():
        candidate = candidate.strip()
        if candidate.startswith("{"):
            line = candidate
    if not line:
        raise RuntimeError(f"pipeline failed: {(proc.stderr or proc.stdout or '').strip()[:400]}")
    report = json.loads(line)
    if not report.get("ok"):
        raise RuntimeError(f"pipeline error: {report.get('error')}")
    report["sheet"] = report.get("sheet") or sheet
    return report


# ------------------------------------------------------------------ the job


def safe_name(text):
    """A filename-safe tag for a clip name ('Walk cycle' -> 'Walk-cycle')."""
    keep = "".join(c if (c.isalnum() or c in "-_") else "-" for c in str(text)).strip("-")
    return keep or "clip"


def resolve_clips(job):
    """Which clips to render: [] = turntable, one name = single clip, many = one sheet each."""
    raw = job.get("clips")
    names = []
    if isinstance(raw, (list, tuple)):
        names = [str(n).strip() for n in raw if str(n).strip()]
    elif isinstance(raw, str) and raw.strip():
        words = [w.strip() for w in raw.split(",") if w.strip()]
        if any(w.lower() in ("all", "*") for w in words):
            names = action_names()
            if not names:
                raise RuntimeError("no animation clips in the scene (import a rigged .glb)")
        else:
            names = [w for w in words if w.lower() not in ("none", "turntable")]
    if not names and job.get("clip"):
        names = [job["clip"]]
    seen, ordered = set(), []
    for name in names:
        if name not in seen:
            seen.add(name)
            ordered.append(name)
    return ordered


def sample_clip(job, clip, objects):
    """Pose the rig at the sampled times and return (times, world-space bounds points)."""
    count = int(job.get("frames", 8))
    loop = bool(job.get("loop", True))
    action = bpy.data.actions.get(clip)
    if not action:
        raise RuntimeError(f"animation clip not found: {clip}")
    armature = armatures()[0] if armatures() else None
    if not armature:
        raise RuntimeError("the clip needs an armature in the scene")
    previous = assign_action(armature, action)
    try:
        times = clip_frames(action, count, loop)
        return times, points_at_frames(objects, times)
    finally:
        restore_action(armature, previous)


def render_views(job, clip, prefix, frames_dir, objects, center, radius, sampled=None, shared=None):
    """Render one clip (or a turntable) and return the frame paths."""
    scene = bpy.context.scene
    axis = job.get("axis", "Z")
    ortho = job.get("ortho", True)
    margin = float(job.get("margin", 0.10))
    elevation = float(job.get("elevation", 20.0))
    follow = bool(job.get("lights_follow", True))

    if clip:
        if sampled and clip in sampled:
            times, points = sampled[clip]
        else:
            times, points = sample_clip(job, clip, objects)
        armature = armatures()[0] if armatures() else None
        action = bpy.data.actions[clip]
        previous = assign_action(armature, action)
        try:
            if shared:
                center, radius = shared["center"], shared["radius"]
                quat, half = shared["quat"], shared["half"]
            else:
                lo, hi = bounds(points)
                center = lo + (hi - lo) * 0.5
                radius = max((hi - lo).length * 0.5, 1e-3)
                quat = camera_quat(float(job.get("azimuth", 30.0)), elevation, axis)
                half = fit_ortho(points, center, [quat], margin)
            cam = place_camera(get_camera(), center, quat, half, radius, ortho)
            rendered = []
            for index, frame in enumerate(times):
                scene.frame_set(int(round(frame)))
                if follow:
                    ensure_lights(center, radius, follow_camera=True)
                path = render_to(os.path.join(frames_dir, f"{prefix}_clip_{index:03d}.png"))
                rendered.append(path)
                log(f"{clip} frame {index + 1}/{len(times)} @ {frame:.1f}")
            del cam
        finally:
            restore_action(armature, previous)
        return rendered

    views = max(1, int(job.get("views", 8)))
    az_list = [i * 360.0 / views + float(job.get("azimuth", 30.0)) for i in range(views)]
    quats = [camera_quat(az, elevation, axis) for az in az_list]
    points = evaluated_points(objects, bpy.context.evaluated_depsgraph_get())
    half = fit_ortho(points, center, quats, margin)
    rendered = []
    for index, quat in enumerate(quats):
        place_camera(get_camera(), center, quat, half, radius, ortho)
        if follow:
            ensure_lights(center, radius, follow_camera=True)
        path = render_to(os.path.join(frames_dir, f"{prefix}_{index:03d}.png"))
        rendered.append(path)
        log(f"view {index + 1}/{views} ({az_list[index]:.0f} deg)")
    return rendered


def render_job(job):
    """Render + convert. `job` is a plain dict so the GUI and the CLI share it."""
    started = time.time()
    engine = job.get("engine", "BLENDER_EEVEE")
    samples = int(job.get("samples", 24))
    px = int(job.get("render_px", 512))
    out_dir = ensure_dir(job.get("out_dir") or default_out_dir())
    prefix_base = job.get("name") or "sprite"
    frames_dir = ensure_dir(os.path.join(out_dir, "_frames"))

    objects = mesh_objects()
    if not objects:
        raise RuntimeError("no mesh objects in the scene")

    setup_render(engine, samples, px, transparent=job.get("transparent", True))
    lo, hi = bounds(evaluated_points(objects, bpy.context.evaluated_depsgraph_get()))
    center = (lo + hi) * 0.5
    radius = max((hi - lo).length * 0.5, 1e-3)
    ensure_lights(center, radius, enabled=job.get("lights", True), follow_camera=bool(job.get("lights_follow", True)))

    clips = resolve_clips(job)
    sampled, shared = None, None
    if len(clips) > 1:
        # One camera fit for the whole run. With a fit per clip every sheet gets its
        # own zoom, so the sprite changes size when the game switches animation.
        sampled = {clip: sample_clip(job, clip, objects) for clip in clips}
        union = [point for _times, points in sampled.values() for point in points]
        lo, hi = bounds(union)
        frame_center = lo + (hi - lo) * 0.5
        quat = camera_quat(
            float(job.get("azimuth", 30.0)), float(job.get("elevation", 20.0)), job.get("axis", "Z")
        )
        shared = {
            "center": frame_center,
            "radius": max((hi - lo).length * 0.5, 1e-3),
            "quat": quat,
            "half": fit_ortho(union, frame_center, [quat], float(job.get("margin", 0.10))),
        }
    reports = []
    for clip in (clips or [""]):
        prefix = prefix_base if not clip else f"{prefix_base}_{safe_name(clip)}"
        report = {
            "ok": True,
            "version": VERSION,
            "engine": engine,
            "renderPx": px,
            "ortho": job.get("ortho", True),
            "elevation": float(job.get("elevation", 20.0)),
            "axis": job.get("axis", "Z"),
            "clip": clip or None,
            "outDir": out_dir,
            "framesDir": frames_dir,
        }
        rendered = render_views(job, clip, prefix, frames_dir, objects, center, radius, sampled, shared)
        report["frames"] = len(rendered)

        if job.get("convert", True):
            pipeline = run_pipeline(
                rendered,
                out_dir,
                int(job.get("pixel_size", 96)),
                job.get("palette", "auto"),
                int(job.get("colors", 24)),
                job.get("dither", "none"),
                int(job.get("cols", 4)),
                job.get("outline"),
                int(job.get("median", 0)),
                job.get("preset"),
                job.get("sweeps"),
                int(job.get("variant_frame", 1)),
                job.get("variant_cols"),
                bool(job.get("variant_native", False)),
                job.get("style"),
                sheet_path=os.path.join(out_dir, f"{prefix}_sheet.png"),
                # one variants folder per clip, or the last clip overwrites the rest
                variants_out=os.path.join(out_dir, "variants", safe_name(clip)) if clips else None,
                variant_sheet=os.path.join(out_dir, f"{prefix}_variants.png") if clips else None,
                pad=int(job.get("pad", 0) or 0),
                atlas=job.get("atlas"),
                atlas_path=os.path.join(out_dir, f"{prefix}.json") if job.get("atlas") else None,
                atlas_tag=job.get("atlas_tag") or (clip or None),
                fps=job.get("fps"),
            )
            report["sheet"] = pipeline.get("sheet")
            report["sheetSize"] = pipeline.get("sheetSize")
            report["pixelSize"] = pipeline.get("size")
            report["colors"] = pipeline.get("colors")
            report["sprites"] = [item.get("file") for item in pipeline.get("items", [])]
            report["variants"] = [
                {k: item[k] for k in ("index", "label", "size", "colors", "file") if k in item}
                for item in pipeline.get("variants", [])
            ]
            report["variantSheet"] = pipeline.get("variantSheet")
            if pipeline.get("atlas"):
                report["atlas"] = os.path.basename(pipeline["atlas"])

        report["ms"] = int((time.time() - started) * 1000)
        report["status"] = "ok"
        reports.append(report)

    if len(reports) == 1:
        return reports[0]

    # several clips in one call: one compact line per clip, plus the roll-up. Long paths
    # would blow up the json an agent has to read, so each item keeps only what differs.
    def compact(report):
        item = {
            "clip": report.get("clip"),
            "frames": report.get("frames"),
            "sheet": os.path.basename(report["sheet"]) if report.get("sheet") else None,
            "sheetSize": report.get("sheetSize"),
            "colors": report.get("colors"),
        }
        if report.get("atlas"):
            item["atlas"] = report["atlas"]
        if report.get("variants"):
            item["variants"] = len(report["variants"])
            item["variantSheet"] = os.path.basename(report["variantSheet"] or "")
        return item

    return {
        "ok": True,
        "version": VERSION,
        "engine": engine,
        "allClips": bool(clips),
        "clips": len(reports),
        "frames": sum(item.get("frames", 0) for item in reports),
        "sharedFraming": shared is not None,
        "outDir": out_dir,
        "items": [compact(report) for report in reports],
        "ms": int((time.time() - started) * 1000),
        "status": "ok",
    }


# ------------------------------------------------------------------- addon UI


class PMSettings(bpy.types.PropertyGroup):
    source: bpy.props.StringProperty(name="Model", subtype="FILE_PATH", default="")
    engine: bpy.props.EnumProperty(name="Engine", items=ENGINE_ITEMS, default="BLENDER_EEVEE")
    samples: bpy.props.IntProperty(name="Samples", default=24, min=1, max=512)
    render_px: bpy.props.IntProperty(name="Render size", default=512, min=32, max=4096)
    pixel_size: bpy.props.IntProperty(name="Sprite size", default=96, min=8, max=512)
    ortho: bpy.props.BoolProperty(name="Orthographic", default=True)
    elevation: bpy.props.FloatProperty(name="Elevation", default=20.0, min=-89.0, max=89.0)
    margin: bpy.props.FloatProperty(name="Margin", default=0.10, min=0.0, max=0.6)
    views: bpy.props.IntProperty(name="Views", default=8, min=1, max=64)
    axis: bpy.props.EnumProperty(name="Axis", items=AXIS_ITEMS, default="Z")
    azimuth: bpy.props.FloatProperty(
        name="Azimuth", default=30.0, min=-360.0, max=360.0,
        description="Rotation offset. 30° gives a three-quarter view for clips",
    )
    clip: bpy.props.StringProperty(name="Clip", default="")
    all_clips: bpy.props.BoolProperty(
        name="Every clip",
        description="Render one sheet per clip in one pass instead of a single clip",
        default=False,
    )
    clip_frames: bpy.props.IntProperty(name="Clip frames", default=8, min=2, max=240)
    loop: bpy.props.BoolProperty(name="Loop (drop last pose)", default=True)
    palette: bpy.props.EnumProperty(name="Palette", items=PALETTE_ITEMS, default="auto")
    colors: bpy.props.IntProperty(name="Colours", default=24, min=2, max=128)
    dither: bpy.props.EnumProperty(name="Dither", items=DITHER_ITEMS, default="none")
    median: bpy.props.IntProperty(name="Median filter", default=0, min=0, max=4)
    outline: bpy.props.BoolProperty(name="Outline", default=False)
    outline_color: bpy.props.FloatVectorProperty(
        name="Outline colour", subtype="COLOR_GAMMA", size=3, min=0.0, max=1.0,
        default=(0.012, 0.007, 0.006),
    )
    cols: bpy.props.IntProperty(name="Sheet columns", default=4, min=1, max=32)
    pad: bpy.props.IntProperty(
        name="Cell padding", description="Transparent gap between sheet cells, in pixels",
        default=0, min=0, max=16,
    )
    atlas: bpy.props.EnumProperty(
        name="Atlas JSON",
        description="Engine-ready metadata written next to the sheet",
        items=[
            ("none", "No atlas", "Sheet only"),
            ("json", "Plain JSON", "meta + frames, easy to read"),
            ("phaser", "Phaser 3", "Phaser/Phaser-Aseprite hash format"),
            ("texturepacker", "TexturePacker", "TexturePacker/Aseprite array format"),
        ],
        default="json",
    )
    fps: bpy.props.IntProperty(
        name="Clip fps", description="Frame rate recorded in the atlas",
        default=12, min=1, max=120,
    )
    style: bpy.props.EnumProperty(
        name="Style",
        description="Pixel-art style applied before the individual settings",
        items=[
            ("none", "No style", "Use the settings below as they are"),
            ("nes", "NES Sprite", "48 px, 8 colours, 4 flat bands, hard black outline"),
            ("snes", "SNES Sprite", "64 px, 16 colours, 6 bands, light Bayer"),
            ("pico", "PICO-8 Toy", "64 px, fixed PICO-8 set, 4 bands"),
            ("gbp", "Game Boy Pocket", "96 px, 4 greens, ordered dither"),
            ("arcade", "Arcade", "80 px, punched-up chroma, heavy Floyd-Steinberg"),
            ("ink", "1-Bit Ink", "96 px, two inks, hard luminance threshold"),
            ("etch", "Engraving", "128 px, sepia inks, etched hatching"),
            ("blueprint", "Blueprint", "128 px, blue print inks, hatched shadows"),
            ("riso", "Riso Print", "112 px, two riso inks, screen-print dither"),
            ("cel", "Cel Shade", "128 px, three flat bands, crisp edges"),
            ("sticker", "Sticker", "96 px, flat bands, outline and drop shadow"),
            ("amber", "Amber Terminal", "96 px, amber phosphor, ordered dither"),
            ("cga", "CGA DOS", "80 px, 16 CGA colours, heavy Bayer"),
            ("gba", "GBA Sprite", "112 px, 32 colours, 5 bands, thin outline"),
            ("dots", "Halftone", "112 px, 8 colours, rotated dot screen"),
            ("newsprint", "Newsprint", "96 px, two inks, hard ordered screen"),
            ("pop", "Pop Poster", "96 px, three flat inks on a dither"),
            ("lineart", "Line Art", "128 px, edge ink only: a drawing"),
            ("crt", "CRT Scanlines", "96 px, green phosphor with scanlines"),
            ("noir", "Noir", "112 px, black and white bands with hatching"),
            ("glass", "Stained Glass", "128 px, saturated panels with an inner lead line"),
            ("pastel", "Pastel", "112 px, soft Sweetie-16 bands"),
            ("ps1", "PlayStation", "320 px, 15-bit colour with the console's own 4x4 dither"),
        ],
        default="none",
    )
    variants: bpy.props.StringProperty(
        name="Variations", default="size=32,48,64,96",
        description="Sweeps, e.g. size=32,64,128;palette=auto16,pico8;dither=none,bayer4",
    )
    variant_frame: bpy.props.IntProperty(name="Variation frame", default=1, min=1, max=240)
    variant_cols: bpy.props.IntProperty(name="Variation columns", default=0, min=0, max=32)
    out_dir: bpy.props.StringProperty(name="Output", subtype="DIR_PATH", default="")
    lights: bpy.props.BoolProperty(name="Studio lights (if none in scene)", default=True)
    lights_follow: bpy.props.BoolProperty(name="Lights follow the camera", default=True)
    status: bpy.props.StringProperty(name="Status", default="")
    last_json: bpy.props.StringProperty(name="Last report", default="")


def job_from_scene(props, convert=True):
    return {
        "axis": props.axis,
        "azimuth": props.azimuth,
        "ortho": props.ortho,
        "margin": props.margin,
        "elevation": props.elevation,
        "render_px": props.render_px,
        "engine": props.engine,
        "samples": props.samples,
        "out_dir": bpy.path.abspath(props.out_dir) if props.out_dir else default_out_dir(),
        "name": os.path.splitext(os.path.basename(bpy.path.abspath(props.source)))[0] or "sprite",
        "clip": props.clip,
        "clips": "all" if props.all_clips else "",
        "frames": props.clip_frames,
        "loop": props.loop,
        "views": props.views,
        "pixel_size": props.pixel_size,
        "palette": props.palette,
        "colors": props.colors,
        "dither": props.dither,
        "median": props.median,
        "cols": props.cols,
        "pad": props.pad,
        "atlas": None if props.atlas == "none" else props.atlas,
        "fps": props.fps,
        "style": props.style if props.style != "none" else None,
        "sweeps": [part.strip() for part in props.variants.split(";") if part.strip()],
        "variant_frame": props.variant_frame,
        "variant_cols": props.variant_cols or None,
        "outline": hex_color(props.outline_color) if props.outline else None,
        "lights": props.lights,
        "lights_follow": props.lights_follow,
        "convert": convert,
    }


class PMPreferences(bpy.types.AddonPreferences):
    bl_idname = __name__

    cli_path: bpy.props.StringProperty(
        name="PixelFoundry engine (cli.mjs)", subtype="FILE_PATH", default="",
        description="Path to cli.mjs. Leave empty to auto-detect next to this add-on",
    )
    node_path: bpy.props.StringProperty(
        name="Node.js", subtype="FILE_PATH", default="",
        description="Leave empty to use the node found in PATH",
    )
    out_dir: bpy.props.StringProperty(name="Default output folder", subtype="DIR_PATH", default="")

    def draw(self, context):
        layout = self.layout
        layout.label(text="The 3D render is Blender's; the pixel conversion runs on Node.", icon="INFO")
        layout.prop(self, "cli_path", text="cli.mjs")
        layout.prop(self, "node_path", text="node")
        layout.prop(self, "out_dir", text="Output")
        cli = find_cli(self)
        node = find_node(self)
        box = layout.box()
        box.label(text=f"engine: {cli or 'not found'}", icon="CHECKMARK" if cli else "ERROR")
        box.label(text=f"node:   {node or 'not found'}", icon="CHECKMARK" if node else "ERROR")


class PIXELMILL_OT_import(bpy.types.Operator):
    """Load a model into the scene"""
    bl_idname = "pixelmill.import_model"
    bl_label = "Open model…"
    bl_options = {"REGISTER", "UNDO"}

    filepath: bpy.props.StringProperty(subtype="FILE_PATH")
    filter_glob: bpy.props.StringProperty(default="*.glb;*.gltf;*.obj;*.stl;*.fbx", options={"HIDDEN"})
    clean: bpy.props.BoolProperty(name="Clear scene first", default=True)

    def execute(self, context):
        path = bpy.path.abspath(self.filepath)
        try:
            import_model(path, clean=self.clean)
        except Exception as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        props = context.scene.pixelmill
        props.source = path
        props.status = f"loaded {os.path.basename(path)}"
        props.clip = action_names()[0] if action_names() else ""
        return {"FINISHED"}

    def invoke(self, context, event):
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}


class PIXELMILL_OT_render(bpy.types.Operator):
    """Render the turntable (or the selected clip) and build the sheet"""
    bl_idname = "pixelmill.render"
    bl_label = "Render + convert"
    bl_options = {"REGISTER"}

    mode: bpy.props.EnumProperty(
        items=[("turntable", "Turntable", ""), ("clip", "Clip", ""), ("clips", "All clips", "")],
        default="turntable",
    )

    def execute(self, context):
        props = context.scene.pixelmill
        job = job_from_scene(props)
        if self.mode == "clip":
            if not props.clip:
                self.report({"ERROR"}, "pick an animation clip first")
                return {"CANCELLED"}
            job["clips"] = ""
        elif self.mode == "clips":
            job["clips"] = "all"
            job["clip"] = ""
        else:
            job["clip"] = ""
            job["clips"] = ""
        props.status = "rendering…"
        try:
            report = render_job(job)
        except Exception as error:
            props.status = f"error: {error}"
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        if report.get("items"):
            props.status = f"{report['clips']} clips, {report['frames']} frames → {report['outDir']}"
        else:
            props.status = f"{report['frames']} frames → {os.path.basename(report.get('sheet') or report['outDir'])}"
        props.last_json = json.dumps(report)
        emit(report)
        return {"FINISHED"}


def natural_key(text):
    """'frame_9' before 'frame_10': a plain sort puts 10 first."""
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", text)]


def existing_frames(job):
    frames_dir = os.path.join(job["out_dir"], "_frames")
    if not os.path.isdir(frames_dir):
        return []
    names = [
        name for name in os.listdir(frames_dir)
        if name.lower().endswith(".png") and name.startswith(job["name"])
    ]
    return [os.path.join(frames_dir, name) for name in sorted(names, key=natural_key)]


class PIXELMILL_OT_convert(bpy.types.Operator):
    """Convert already-rendered frames with the current pixel settings"""
    bl_idname = "pixelmill.convert"
    bl_label = "Convert frames"
    bl_options = {"REGISTER"}

    def execute(self, context):
        props = context.scene.pixelmill
        job = job_from_scene(props, convert=False)
        frames = existing_frames(job)
        try:
            report = run_pipeline(
                frames, job["out_dir"], job["pixel_size"], job["palette"],
                job["colors"], job["dither"], job["cols"], job["outline"],
                job.get("median", 0), job.get("preset"),
            )
        except Exception as error:
            props.status = f"error: {error}"
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        props.status = f"converted {report['frames']} frames"
        props.last_json = json.dumps(report)
        emit(report)
        return {"FINISHED"}


class PIXELMILL_OT_variants(bpy.types.Operator):
    """Pixel variations of the frames already rendered (no re-render)"""
    bl_idname = "pixelmill.variants"
    bl_label = "Sweep pixels"
    bl_options = {"REGISTER"}

    def execute(self, context):
        props = context.scene.pixelmill
        job = job_from_scene(props, convert=False)
        frames = existing_frames(job)
        if not frames:
            self.report({"ERROR"}, "render the model first")
            return {"CANCELLED"}
        if not job.get("sweeps"):
            self.report({"ERROR"}, "no variations: write e.g. size=32,64,128")
            return {"CANCELLED"}
        try:
            report = run_pipeline(
                frames, job["out_dir"], job["pixel_size"], job["palette"], job["colors"],
                job["dither"], job["cols"], job["outline"], job.get("median", 0),
                job.get("preset"), job.get("sweeps"), job["variant_frame"],
                job.get("variant_cols"), False, job.get("style"),
            )
        except Exception as error:
            props.status = f"error: {error}"
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        count = len(report.get("variants") or [])
        props.status = f"{count} variations → {os.path.basename(report.get('variantSheet') or job['out_dir'])}"
        props.last_json = json.dumps(report)
        emit(report)
        return {"FINISHED"}


class PIXELMILL_OT_open_out(bpy.types.Operator):
    """Open the output folder"""
    bl_idname = "pixelmill.open_out"
    bl_label = "Open output folder"

    def execute(self, context):
        props = context.scene.pixelmill
        path = bpy.path.abspath(props.out_dir) if props.out_dir else default_out_dir()
        ensure_dir(path)
        if sys.platform == "win32":
            os.startfile(path)
        elif sys.platform == "darwin":
            subprocess.Popen(["open", path])
        else:
            subprocess.Popen(["xdg-open", path])
        return {"FINISHED"}


class PIXELMILL_OT_doctor(bpy.types.Operator):
    """Check that Blender, Node and the PixelFoundry engine are reachable"""
    bl_idname = "pixelmill.doctor"
    bl_label = "Check setup"

    def execute(self, context):
        prefs = get_prefs()
        cli = find_cli(prefs)
        node = find_node(prefs)
        payload = {
            "ok": bool(cli and node),
            "blender": bpy.app.version_string,
            "node": node,
            "cli": cli,
            "actions": action_names(),
            "meshes": len(mesh_objects()),
        }
        context.scene.pixelmill.status = "setup ok" if payload["ok"] else "missing Node or cli.mjs"
        emit(payload)
        return {"FINISHED"}


class PIXELMILL_PT_panel(bpy.types.Panel):
    bl_label = "PixelFoundry"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "PixelFoundry"

    def draw(self, context):
        props = context.scene.pixelmill
        layout = self.layout

        box = layout.box()
        box.label(text="Model", icon="MESH_MONKEY")
        row = box.row(align=True)
        row.prop(props, "source", text="")
        row.operator("pixelmill.import_model", text="Open…", icon="FILEBROWSER")
        box.label(text=f"meshes: {len(mesh_objects())}", icon="INFO")

        box = layout.box()
        box.label(text="Render", icon="CAMERA_DATA")
        row = box.row()
        row.prop(props, "engine", text="")
        row = box.row(align=True)
        row.prop(props, "render_px")
        row.prop(props, "samples")
        box.prop(props, "ortho")
        row = box.row(align=True)
        row.prop(props, "elevation")
        row.prop(props, "margin")
        box.prop(props, "azimuth")
        box.prop(props, "lights")
        if props.lights:
            box.prop(props, "lights_follow")

        box = layout.box()
        box.label(text="Turntable", icon="ORIENTATION_GIMBAL")
        row = box.row(align=True)
        row.prop(props, "axis", text="")
        row.prop(props, "views")
        box.operator("pixelmill.render", text="Render turntable", icon="RENDER_ANIMATION").mode = "turntable"

        box = layout.box()
        box.label(text="Animation", icon="ARMATURE_DATA")
        names = action_names()
        if names:
            row = box.row()
            row.prop_search(props, "clip", bpy.data, "actions", text="")
            row = box.row(align=True)
            row.prop(props, "clip_frames")
            row.prop(props, "loop")
            box.prop(props, "all_clips", text=f"One sheet per clip ({len(names)})")
            row = box.row(align=True)
            row.operator("pixelmill.render", text="Render clip", icon="PLAY").mode = "clip"
            row.operator("pixelmill.render", text="All clips", icon="RENDER_ANIMATION").mode = "clips"
        else:
            box.label(text="no clips in the file", icon="INFO")

        box = layout.box()
        box.label(text="Pixels", icon="IMAGE_DATA")
        row = box.row(align=True)
        row.prop(props, "palette", text="")
        row = box.row(align=True)
        row.prop(props, "pixel_size")
        row.prop(props, "colors")
        box.prop(props, "dither", text="")
        row = box.row(align=True)
        row.prop(props, "median")
        row = box.row(align=True)
        row.prop(props, "outline")
        row.prop(props, "outline_color", text="")
        row = box.row(align=True)
        row.prop(props, "cols")
        row.prop(props, "pad")
        row = box.row(align=True)
        row.prop(props, "atlas", text="")
        row.prop(props, "fps")
        box.operator("pixelmill.convert", text="Convert frames")

        box = layout.box()
        box.label(text="Style", icon="SHADING_RENDERED")
        box.prop(props, "style", text="")
        box.operator("pixelmill.variants", text="Sweep styles or sizes", icon="DUPLICATE")

        box = layout.box()
        box.label(text="Variations", icon="MOD_MULTIRES")
        box.prop(props, "variants", text="")
        row = box.row(align=True)
        row.prop(props, "variant_frame")
        row.prop(props, "variant_cols")
        box.operator("pixelmill.variants", text="Sweep pixels", icon="DUPLICATE")

        box = layout.box()
        box.label(text="Output", icon="FILE_FOLDER")
        box.prop(props, "out_dir", text="")
        row = box.row(align=True)
        row.operator("pixelmill.open_out", text="Open folder", icon="FILE_FOLDER")
        row.operator("pixelmill.doctor", text="Check setup", icon="CHECKMARK")

        if props.status:
            layout.label(text=props.status[:60], icon="INFO")


classes = (
    PMPreferences,
    PMSettings,
    PIXELMILL_OT_import,
    PIXELMILL_OT_render,
    PIXELMILL_OT_convert,
    PIXELMILL_OT_variants,
    PIXELMILL_OT_open_out,
    PIXELMILL_OT_doctor,
    PIXELMILL_PT_panel,
)


def register():
    for cls in classes:
        bpy.utils.register_class(cls)
    bpy.types.Scene.pixelmill = bpy.props.PointerProperty(type=PMSettings)


def unregister():
    # Idempotent: Blender may call this after a failed reload, or after an
    # older copy of the add-on already removed the shared scene property.
    if hasattr(bpy.types.Scene, "pixelmill"):
        del bpy.types.Scene.pixelmill
    for cls in reversed(classes):
        if not getattr(cls, "is_registered", False):
            continue
        try:
            bpy.utils.unregister_class(cls)
        except RuntimeError:
            pass


# --------------------------------------------------------------- headless CLI


def parse_argv(argv):
    job = {"convert": True, "json": False, "clean": True}
    mapping = {
        "--model": ("model", str), "--glb": ("model", str),
        "--views": ("views", int), "--axis": ("axis", str),
        "--elevation": ("elevation", float), "--margin": ("margin", float),
        "--render-px": ("render_px", int), "--size": ("pixel_size", int),
        "--palette": ("palette", str), "--colors": ("colors", int),
        "--dither": ("dither", str), "--cols": ("cols", int),
        "--median": ("median", int), "--preset": ("preset", str),
        "--variant-frame": ("variant_frame", int), "--variant-cols": ("variant_cols", int),
        "--style": ("style", str),
        "--engine": ("engine", str), "--samples": ("samples", int),
        "--clip": ("clip", str), "--clips": ("clips", str), "--frames": ("frames", int),
        "--out": ("out_dir", str), "--name": ("name", str),
        "--outline": ("outline", str), "--azimuth": ("azimuth", float),
        "--pad": ("pad", int), "--atlas": ("atlas", str), "--atlas-tag": ("atlas_tag", str),
        "--fps": ("fps", int),
    }
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in mapping:
            key, kind = mapping[arg]
            if index + 1 >= len(argv):
                raise SystemExit(f"missing value for {arg}")
            job[key] = kind(argv[index + 1])
            index += 2
            continue
        if arg == "--sweep":
            if index + 1 >= len(argv):
                raise SystemExit("missing value for --sweep")
            # accept the panel syntax here too: "size=32,64;dither=none,fs"
            job.setdefault("sweeps", []).extend(
                part.strip() for part in argv[index + 1].split(";") if part.strip()
            )
            index += 2
            continue
        if arg == "--variant-native":
            job["variant_native"] = True
        elif arg == "--persp":
            job["ortho"] = False
        elif arg == "--no-lights":
            job["lights"] = False
        elif arg == "--fixed-lights":
            job["lights_follow"] = False
        elif arg == "--no-convert":
            job["convert"] = False
        elif arg == "--no-clean":
            job["clean"] = False
        elif arg == "--json":
            job["json"] = True
        elif arg == "--loop":
            job["loop"] = True
        elif arg == "--no-loop":
            job["loop"] = False
        elif arg in ("--help", "-h"):
            print(__doc__)
            raise SystemExit(0)
        else:
            raise SystemExit(f"unknown option: {arg}")
        index += 1
    return job


def run_headless(job):
    if not job.get("model"):
        raise SystemExit("--model is required")
    model = os.path.abspath(job["model"])
    if not job.get("out_dir"):
        job["out_dir"] = os.path.join(os.path.dirname(model), "pixelfoundry")
    if not job.get("name"):
        job["name"] = os.path.splitext(os.path.basename(model))[0]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_model(model, clean=False)
    report = render_job(job)
    return report


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    try:
        options = parse_argv(argv)
        result = run_headless(options)
        emit(result)
    except SystemExit:
        raise
    except Exception as error:
        import traceback
        traceback.print_exc()
        emit({"ok": False, "error": str(error)})
        sys.exit(1)
