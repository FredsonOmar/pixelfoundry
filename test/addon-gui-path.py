# GUI-path smoke test for the Blender add-on.
#
#   blender -b -noaudio -P test/addon-gui-path.py
#
# The panel itself cannot be drawn in background mode, but every code path behind
# it can be driven: register the add-on, load a model the way the "Open…" button
# does, build a job from the panel properties, and run the operators. Exits 1 when
# a report is missing or a sheet was not written.
import os
import sys

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.join(ROOT, "addon"))

bpy.ops.wm.read_factory_settings(use_empty=True)
import pixelfoundry_addon as pm  # noqa: E402

failures = []


def check(label, condition, detail=""):
    print(("PASS " if condition else "FAIL ") + label + (f" — {detail}" if detail and not condition else ""))
    if not condition:
        failures.append(label)


pm.register()
props = bpy.context.scene.pixelmill
props.source = os.path.join(ROOT, "assets", "fox.glb")
props.clip_frames = 3
props.pixel_size = 32
props.cols = 3
props.pad = 1
props.out_dir = os.path.join(ROOT, ".tmp", "gui")
props.all_clips = True

check("panel defaults", props.all_clips is True and props.atlas == "json" and props.pad == 1)

pm.import_model(props.source, clean=False)
check("model loaded", len(pm.mesh_objects()) > 0, f"{len(pm.mesh_objects())} meshes")
check("clips found", len(pm.action_names()) >= 2, str(pm.action_names()))

# --- every clip in one call -------------------------------------------------
result = bpy.ops.pixelmill.render(mode="clips")
report = pm.json.loads(props.last_json) if props.last_json else {}
check("operator finished (all clips)", result == {"FINISHED"}, str(result))
check("all clips reported", report.get("clips", 0) >= 2, props.last_json[:200])
check("shared framing", report.get("sharedFraming") is True, props.last_json[:200])
check("one atlas per clip", all(item.get("atlas") for item in report.get("items", [])), props.last_json[:300])
for item in report.get("items", []):
    sheet = os.path.join(report.get("outDir", ""), item.get("sheet") or "")
    check(f"sheet written: {item.get('clip')}", os.path.isfile(sheet), sheet)
    atlas = os.path.join(report.get("outDir", ""), item.get("atlas") or "")
    check(f"atlas written: {item.get('clip')}", os.path.isfile(atlas), atlas)
    check(f"padded cell: {item.get('clip')}",
          item.get("sheetSize", [0, 0])[0] == (props.pixel_size + props.pad) * props.cols,
          str(item.get("sheetSize")))

# --- a single clip stays flat ------------------------------------------------
props.all_clips = False
props.clip = pm.action_names()[-1]
props.atlas = "none"
result = bpy.ops.pixelmill.render(mode="clip")
single = pm.json.loads(props.last_json) if props.last_json else {}
check("operator finished (single clip)", result == {"FINISHED"}, str(result))
check("single report is flat", "items" not in single and single.get("sheet"), props.last_json[:200])
check("no atlas when disabled", not single.get("atlas"), str(single.get("atlas")))

# --- turntable path ----------------------------------------------------------
result = bpy.ops.pixelmill.render(mode="turntable")
turntable = pm.json.loads(props.last_json) if props.last_json else {}
check("operator finished (turntable)", result == {"FINISHED"}, str(result))
check("turntable frames", turntable.get("frames") == props.views, str(turntable.get("frames")))

# --- convert the frames again without rendering -------------------------------
props.atlas = "json"
props.median = 1
result = bpy.ops.pixelmill.convert()
check("convert reuses frames", result == {"FINISHED"} and props.status.startswith("converted"), props.status)

pm.unregister()
check("unregister", not hasattr(bpy.types.Scene, "pixelmill"))

if failures:
    print(f"{len(failures)} check(s) failed: {', '.join(failures)}")
    sys.exit(1)
print("addon gui path: all checks passed")
