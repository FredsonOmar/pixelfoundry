# Install-path test: enable the *packaged* extension the way a user would, then
# render through it. Run after `node tools/pack-extension.mjs --install`.
#
#   node test/run-extension-test.mjs
import os
import sys

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
MODULE = os.environ.get("PIXELFOUNDRY_EXT_MODULE", "bl_ext.pixelfoundry_local.pixelfoundry")
failures = []


def check(label, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + label + (f" — {detail}" if detail and not ok else ""))
    if not ok:
        failures.append(label)


# read_homefile, not read_factory_settings: the factory reset also clears the
# extension repositories, and then the installed package cannot be found
bpy.ops.wm.read_homefile(use_empty=True)
installed = sorted(bpy.context.preferences.addons.keys())
found = [name for name in installed if "pixelfoundry" in name]
check("extension module is present", bool(found), f"addons: {installed}")

module = found[0] if found else MODULE
try:
    bpy.ops.preferences.addon_enable(module=module)
except Exception as error:  # noqa: BLE001
    check("extension enables", False, str(error))
    print(f"{len(failures)} check(s) failed")
    sys.exit(1)
check("extension enables", True)
check("panel properties registered", hasattr(bpy.types.Scene, "pixelmill"))

# render through the packaged code, exactly like the panel does
props = bpy.context.scene.pixelmill
props.source = os.path.join(ROOT, "assets", "fox.glb")
props.views = 2
props.pixel_size = 32
props.cols = 2
props.atlas = "json"
props.out_dir = os.path.join(ROOT, ".tmp", "extension")
bpy.ops.pixelmill.import_model(filepath=props.source)
check("model imported", props.status.startswith("loaded"), props.status)

result = bpy.ops.pixelmill.render(mode="turntable")
report = props.last_json
check("render operator ran", result == {"FINISHED"}, str(result))
check("sheet written", '"sheet"' in report and os.path.isfile(
    os.path.join(props.out_dir, "fox_sheet.png")), report[:200])
check("atlas written", os.path.isfile(os.path.join(props.out_dir, "fox.json")), props.out_dir)

if failures:
    print(f"{len(failures)} check(s) failed: {', '.join(failures)}")
    sys.exit(1)
print("extension path: all checks passed")
