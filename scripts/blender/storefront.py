"""Author and bake the two-bay shop window with Blender in background mode.

blender -b -P scripts/blender/storefront.py [-- --gym --blend /path/room.blend]
The two WebPs are game assets. The optional blend keeps the editable set.
"""
import argparse
import math
from pathlib import Path
import random
import sys

import bpy
from mathutils import Vector


def material(name, rgb, metallic=0, roughness=0.55, emission=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    color = (*rgb, 1)
    shader.inputs["Base Color"].default_value = color
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Emission Color"].default_value = color
    shader.inputs["Emission Strength"].default_value = emission
    return mat


def grain(mat, scale, distance):
    tree = mat.node_tree
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 2
    bump = tree.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = .26
    bump.inputs["Distance"].default_value = distance
    tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    tree.links.new(bump.outputs["Normal"], tree.nodes["Principled BSDF"].inputs["Normal"])


def collection(name):
    group = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(group)
    return group


def add_object(name, data, position):
    obj = bpy.data.objects.new(name, data)
    group.objects.link(obj)
    obj.location = position
    return obj


box_meshes = {}


def box(name, position, size, mat):
    key = (size, mat.name)
    if key not in box_meshes:
        mesh = bpy.data.meshes.new(name)
        x, y, z = (d * 0.5 for d in size)
        points = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z),
                  (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
        faces = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5),
                 (2, 3, 7, 6), (3, 0, 4, 7)]
        mesh.from_pydata(points, [], faces)
        mesh.materials.append(mat)
        box_meshes[key] = mesh
    return add_object(name, box_meshes[key], position)


def rounded(obj, radius):
    bevel = obj.modifiers.new("Rolled edges", "BEVEL")
    bevel.width = radius
    bevel.segments = 3
    obj.modifiers.new("Panel normals", "WEIGHTED_NORMAL")
    return obj


lathe_meshes = {}


def lathe(name, position, profile, mat):
    """Spin a radius/height profile for a lamp shade, bottle or urn."""
    key = (profile, mat.name)
    if key not in lathe_meshes:
        sides = 24
        verts, faces = [], []
        for radius, z in profile:
            for k in range(sides):
                angle = k * math.tau / sides
                verts.append((radius * math.cos(angle), radius * math.sin(angle), z))
        for j in range(len(profile) - 1):
            for k in range(sides):
                a = j * sides + k
                b = j * sides + (k + 1) % sides
                faces.append((a, b, b + sides, a + sides))
        faces += [tuple(reversed(range(sides))), tuple(range(len(verts) - sides, len(verts)))]
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        for face in list(mesh.polygons)[:-2]:
            face.use_smooth = True
        mesh.materials.append(mat)
        lathe_meshes[key] = mesh
    return add_object(name, lathe_meshes[key], position)


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def area(name, position, target, color, power, width, depth):
    lamp = bpy.data.lights.new(name, "AREA")
    lamp.shape = "RECTANGLE"
    lamp.color = color
    lamp.energy = power
    lamp.size = width
    lamp.size_y = depth
    obj = add_object(name, lamp, position)
    aim(obj, target)
    return lamp


def stocked_shelf(center_x, y, width, levels, stock_height):
    """Paper boxes, book sleeves and tins in small runs of matching colours."""
    for shelf, height in enumerate(levels):
        box("Shelf with folded lip", (center_x, y, height), (width, .52, .045), enamel)
        box("Shelf-edge ticket rail", (center_x, y - .263, height), (width, .03, .055), paper)
        x = center_x - width / 2 + .10
        while x < center_x + width / 2 - .22:
            stock = rng.choice(packaging)
            w = rng.choice((.095, .14, .19))
            h = stock_height * rng.uniform(.57, 1.06)
            bottled = shelf == 2 and rng.random() < .72
            for _ in range(rng.randint(2, 5)):
                if x + w > center_x + width / 2 - .06:
                    break
                yy = y - .10 + rng.uniform(-.045, .045)
                if bottled:
                    foot = (x + w / 2, yy, height + .024)
                    bottle = ((w * .43, 0), (w * .47, h * .08), (w * .47, h * .69),
                              (w * .23, h * .85), (w * .22, h))
                    lathe("Bottle", foot, bottle, stock)
                    lathe("Bottle cap", foot, ((w * .235, h * .94), (w * .235, h * 1.02)), paper)
                else:
                    box("Stock", (x + w / 2, yy, height + h / 2 + .024), (w, .19, h), stock)
                if shelf % 2 == 0:
                    box("Paper band", (x + w / 2, yy - .095, height + h * .67), (w * .74, .005, h * .105), paper)
                x += w + .025
            x += rng.uniform(.045, .13)


parser = argparse.ArgumentParser()
parser.add_argument("--blend", type=Path)
parser.add_argument("--gym", action="store_true", help="Furnish the room for the fitness tenant")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
root = Path(__file__).resolve().parents[2]
out = root / "src/art/storefront"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = random.Random(12451)
scene.render.engine = "CYCLES"
scene.cycles.samples = 56
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.cycles.seed = 221
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    gpu = [device for device in prefs.devices if device.type == "OPTIX"]
    if gpu:
        for device in prefs.devices:
            device.use = device in gpu
        scene.cycles.device = "GPU"
        print("Cycles OptiX:", ", ".join(device.name for device in gpu), flush=True)
except (TypeError, RuntimeError):
    pass  # Cycles also bakes the same scene on a CPU.

scene.render.resolution_x, scene.render.resolution_y = 512, 200
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.quality = 87
scene.view_settings.view_transform = "AgX"
world = bpy.data.worlds.new("Exterior sky")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (.48, .62, .82, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = .22
scene.world = world

cream = material("Warm painted plaster", (.55, .51, .39))
grain(cream, 42, .016)
paper = material("Paper ivory", (.75, .68, .49))
teal = (material("Purple acoustic panel", (.145, .062, .22), .06, .75) if args.gym
        else material("Petrol enamel", (.027, .16, .16), .20, .37))
ochre = material("Ochre sign enamel", (.59, .21, .044))
steel = material("Brushed aluminum", (.36, .40, .41), .72, .32)
enamel = material("Pale shelf enamel", (.45, .44, .39), .25)
charcoal = material("Rubber and dark trim", (.027, .038, .04))
wood = material("Oiled counter wood", (.34, .16, .057))
grain(wood, 6, .014)
copper = material("Spun copper", (.46, .21, .077), .69, .27)
lamp = material("Fluorescent diffuser", (.65, .83, 1.0) if args.gym else (1.0, .78, .45), roughness=.30, emission=3.2)
cool_lamp = material("Cool cabinet diffuser", (.62, .91, 1.0), roughness=.30, emission=2.0)
packaging = [material(name, color) for name, color in (
    ("Berry paper", (.34, .033, .045)), ("Marigold paper", (.78, .36, .057)),
    ("Tomato label", (.57, .09, .045)), ("Mint label", (.20, .42, .32)),
    ("Parchment", (.68, .55, .34)), ("Denim blue", (.06, .21, .32)))]

group = collection("01 • Architecture")
box("Back wall", (0, 5.9, 1.65), (8.6, .12, 3.45), cream)
for x in (-4.21, 4.21):
    box("Side wall", (x, 2.8, 1.65), (.12, 6.3, 3.45), cream)
    box("Painted wainscot", (x * .986, 2.8, .64), (.04, 6.2, 1.28), teal)
    box("Chair rail", (x * .982, 2.8, 1.31), (.04, 6.2, .055), ochre)
box("Rear colour band", (0, 5.824, 2.51), (8.5, .025, .46), teal)
box("Rear pinstripe", (0, 5.805, 2.76), (8.5, .022, .055), ochre)
box("Tiled floor bed", (0, 2.75, -.045), (8.55, 6.5, .08), charcoal)
floor_tiles = [material("Terrazzo " + str(i), (.28 + i * .016, .265 + i * .014, .225 + i * .012))
               for i in range(4)]
if args.gym:
    floor_tiles = [material("Gym floor " + str(i), (.065 + i * .004, .076 + i * .004, .089 + i * .004))
                   for i in range(4)]
for ix in range(-7, 7):
    for iy in range(-1, 10):
        box("Terrazzo tile", ((ix + .5) * .61, (iy + .5) * .61, 0), (.602, .602, .013), rng.choice(floor_tiles))
box("Acoustic ceiling", (0, 2.8, 3.39), (8.55, 6.2, .12), cream)
for x in range(-4, 5):
    box("Suspended grid runner", (x, 2.7, 3.317), (.023, 6.4, .022), steel)
for y in range(6):
    box("Ceiling cross tee", (0, y, 3.316), (8.5, .023, .022), steel)

if args.gym:
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from fitness import furnish
    group = collection("02 • Cardio and strength equipment")
    furnish(box, rounded, lathe, area, material)
else:
    group = collection("02 • Cabinetry and displays")
    for x in (-2.82, -1.60, -.38):
        box("Chiller back", (x, 5.59, 1.03), (1.20, .32, 2.05), charcoal)
        stocked_shelf(x, 5.12, 1.10, (.22, .62, 1.04, 1.45), .33)
        for edge in (-.59, .59):
            box("Door mullion", (x + edge, 4.82, 1.08), (.055, .065, 1.91), steel)
        rounded(box("Refrigerator canopy", (x, 5.20, 2.12), (1.21, .82, .21), teal), .037)
        box("Canopy diffuser", (x, 4.78, 2.13), (1.03, .018, .075), cool_lamp)
        box("Kickplate", (x, 5.10, .105), (1.20, .65, .21), steel)
    box("Display island carcass", (-2.45, 1.66, .56), (2.70, .65, 1.12), teal)
    stocked_shelf(-2.45, 1.22, 2.62, (.20, .61, 1.02), .31)
    for x in (-3.85, -1.05):
        box("Display end panel", (x, 1.6, .62), (.095, .95, 1.22), wood)
    box("Timber service counter", (2.50, 2.21, .53), (2.52, .93, 1.06), teal)
    for i in range(16):
        box("Fluted counter front", (1.32 + i * .157, 1.735, .55), (.080, .025, .81), wood)
    rounded(box("Counter top", (2.50, 2.21, 1.085), (2.63, 1.02, .09), paper), .035)
    box("Till foot", (2.27, 2.16, 1.160), (.40, .37, .06), charcoal)
    box("Till stand", (2.27, 2.19, 1.33), (.095, .13, .34), steel)
    screen = box("Register screen", (2.27, 2.18, 1.49), (.53, .082, .33), charcoal)
    screen.rotation_euler.x = -.15
    for x in (2.94, 3.28):
        foot = (x, 2.13, 1.13)
        lathe("Coffee urn base", foot, ((.14, 0), (.144, .066), (.10, .085), (.10, .21)), charcoal)
        lathe("Coffee urn", foot, ((.09, .17), (.122, .20), (.122, .52), (.095, .57), (.074, .585)), steel)
        lathe("Insulated lid", foot, ((.097, .56), (.10, .585), (.061, .61)), charcoal)
        box("Tap", (x, 1.99, 1.36), (.035, .10, .055), charcoal)
    for j in range(7):
        lathe("Stacked takeaway cup", (3.53, 1.99, 1.13 + j * .021), ((.042, 0), (.059, .113), (.062, .115)), paper)
    for x in (1.34, 3.44):
        lathe("Pendant flex", (x, 2.56, 2.64), ((.014, 0), (.014, .68)), charcoal)
        lathe("Spun pendant shade", (x, 2.56, 2.46), ((.192, 0), (.197, .017), (.14, .098), (.047, .173), (.033, .208)), copper)
        lathe("Opal pendant lens", (x, 2.56, 2.45), ((.174, 0), (.185, .012)), lamp)
        area("Counter pendant", (x, 2.56, 2.425), (x, 2.16, 1.0), (1, .69, .36), 17, .25, .25)
    box("Menu board frame", (2.57, 5.77, 2.01), (2.23, .11, .72), wood)
    box("Menu board enamel", (2.57, 5.70, 2.01), (2.11, .04, .61), charcoal)
    for side in (1.72, 2.71):
        for j, w in enumerate((.65, .49, .63, .44)):
            box("Menu chalk", (side + w / 2, 5.67, 2.19 - j * .115), (w, .008, .018), paper)
    box("Entrance mat", (.02, .65, .026), (1.45, 1.05, .034), charcoal)

group = collection("03 • Lighting and camera")
for x, y in ((-2.3, 2.1), (.48, 3.85), (2.85, 1.62)):
    box("Fixture housing", (x, y, 3.23), (.28, 1.48, .16), charcoal)
    box("Opal diffuser", (x, y, 3.135), (.25, 1.44, .043), lamp)
    area("Overhead practical", (x, y, 3.09), (x, y, 0), (.65, .84, 1) if args.gym else (1, .80, .55), 60, .32, 1.48)
if not args.gym:
    area("Cool cabinet spill", (-1.60, 4.62, 2.15), (-1.60, 5.40, .88), (.65, .86, 1), 37, 3.2, .36)
daylight = area("Daylight through the windows", (-1.2, -2.9, 2.7), (0, 3.4, 1.1),
                (.77, .88, 1), 640, 6.8, 3.5)
camera = add_object("Window view", bpy.data.cameras.new("Window camera"), (0, -7.65, 1.55))
aim(camera, (0, 2.0, 1.60))
camera.data.lens = 33.3
scene.camera = camera
if args.blend:
    args.blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()), compress=True)

for name, power, exposure in (("day", 640, -.15), ("night", 0, -1.10)):
    daylight.energy = power
    scene.view_settings.exposure = exposure
    scene.render.filepath = str(out / (("fitness-" if args.gym else "") + name + ".webp"))
    bpy.ops.render.render(write_still=True)
