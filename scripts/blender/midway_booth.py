"""Bake the Slop County ticket room. Run blender -b -P scripts/blender/midway_booth.py [-- /path/to/editable.blend]."""
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def finish(name, color, metal=0, rough=.55):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    return m


def box(name, location, size, mat, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    ob = bpy.context.object
    ob.name = name
    ob.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    ob.data.materials.append(mat)
    if bevel:
        b = ob.modifiers.new("Rolled edges", "BEVEL")
        b.width, b.segments = bevel, 3
        ob.modifiers.new("Casing normals", "WEIGHTED_NORMAL")
    return ob


def disc(name, x, y, z, radius, depth, mat):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=radius, depth=depth,
                                       location=(x, y, z), rotation=(math.pi / 2, 0, 0))
    ob = bpy.context.object
    ob.name = name
    ob.data.materials.append(mat)


def type_line(body, x, y, z, height, mat):
    bpy.ops.object.text_add(location=(x, y, z), rotation=(math.pi / 2, 0, 0))
    ob = bpy.context.object
    ob.data.body, ob.data.size = body, height
    ob.data.align_x = 'CENTER'
    ob.data.materials.append(mat)


def softbox(pos, target, size, power, color):
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.rotation_euler = (Vector(target) - lamp.location).to_track_quat('-Z', 'Y').to_euler()
    lamp.data.size, lamp.data.energy, lamp.data.color = size, power, color


bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(7128)
cream = finish("Warm enamel", (.69, .61, .43))
teal = finish("Bottle-green enamel", (.035, .19, .17), .22, .35)
red = finish("Oxide red paint", (.54, .067, .032), .13)
wood = finish("Worn honey ash", (.34, .17, .07))
black = finish("Cast iron", (.035, .042, .039), .35)
tin = finish("Rolled tin", (.43, .47, .42), .66, .31)
paper = finish("Ticket stock", (.89, .78, .49))
ink = finish("Printer ink", (.044, .072, .062))

box("Back of the ticket booth", (0, .4, 1.05), (4.6, .11, 2.9), teal)
for x in range(-9, 10):
    box("Beaded wall joint", (x * .23, .335, 1.1), (.012, .025, 2.7), teal, .004)
box("Countertop", (0, -.1, .24), (4.7, .84, .14), wood, .024)
# A pigeonhole cabinet for strips of coloured tickets, with stamped bin numbers.
box("Cabinet interior", (-.99, .13, 1.35), (1.73, .22, 1.41), black, .026)
for i in range(4):
    box("Rolled shelf", (-.99, -.025, .67 + .45 * i), (1.76, .35, .042), cream, .012)
for i in range(5):
    box("Ticket divider", (-1.86 + i * .435, -.02, 1.35), (.034, .35, 1.40), cream, .008)
for i in range(4):
    for j in range(3):
        x, z = -1.64 + i * .435, .70 + j * .45
        for k in range(rng.randrange(2, 7)):
            box("Ticket booklet", (x+rng.uniform(-.022,.022), -.08, z+.028*k),
                (.30+rng.uniform(-.05,.04), .24, .024), [red, paper, cream][(i+j)%3], .005)
        box("Number tab", (x,-.209,z-.018), (.105,.007,.045), tin)
        type_line(str(10+i+4*j), x,-.215,z-.034,.038,ink)
# Time clock with a cast lip, hand-painted numbers and real clock hands.
disc("Clock rim", .60, .19, 1.69, .34, .10, tin)
disc("Clock dial", .60, .127, 1.69, .304, .015, paper)
for k in range(12):
    a = k * math.pi / 6
    tick = box("Clock tick", (.60 + math.sin(a)*.264,.11,1.69+math.cos(a)*.264),
               (.014,.01,.041), ink)
    tick.rotation_euler.y = a
for a, length in ((.77,.15), (-1.13,.22)):
    hand = box("Clock hand", (.60+math.sin(a)*length/2,.086,1.69+math.cos(a)*length/2),
               (.022,.016,length), ink)
    hand.rotation_euler.y = a
disc("Clock pin", .60,.063,1.69,.029,.025,red)
# County day book and paper punch clipped beside the clock.
box("Framed operator permit", (1.44,.175,1.49), (.72,.09,.89), wood,.022)
box("Permit paper", (1.44,.119,1.49), (.62,.02,.78), paper)
type_line("SLOP COUNTY",1.44,.102,1.70,.080,ink)
type_line("MIDWAY",1.44,.102,1.52,.102,red)
type_line("OPERATOR No. 07",1.44,.102,1.39,.054,ink)
disc("Permit seal", 1.44,.101,1.24,.060,.012,red)
for i in range(7):
    box("Day book sheets", (1.17,-.13,.353+.031*i), (.47,.31,.025), cream if i%2 else wood,.012)
box("Ticket punch base", (.07,-.3,.369), (.51,.44,.104), black,.033)
box("Punch throat", (.07,-.16,.47), (.44,.15,.19), teal,.03)
lever=box("Counter lever", (.07,-.28,.554), (.13,.44,.055), tin,.014)
lever.rotation_euler.x=-.21
for i in range(3):
    box("Ticket stacks", (-.70+i*.235, -.26, .37), (.19,.28,.119-i*.018), [paper,red,cream][i], .012)

scene = bpy.context.scene
scene.world = bpy.data.worlds.new('Afternoon shade')
scene.world.use_nodes = True
scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = .32
softbox((-2.1,-3.7,3.4),(0,0,1),3.8,340,(1,.88,.68))
softbox((2.2,-2.4,1.9),(0,0,1.2),2,130,(.67,.84,1))
bpy.ops.object.camera_add(location=(0,-5.6,1.33))
camera=bpy.context.object
camera.rotation_euler=(Vector((0,.1,1.23))-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.type='ORTHO'
camera.data.ortho_scale=4.05
scene.camera=camera
scene.render.engine='CYCLES'
scene.cycles.samples=40
scene.cycles.use_denoising=True
prefs=bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type='OPTIX'
    prefs.get_devices()
    if any(d.type=='OPTIX' for d in prefs.devices):
        for d in prefs.devices:
            d.use=d.type=='OPTIX'
        scene.cycles.device='GPU'
        print("Baking on", [d.name for d in prefs.devices if d.use])
except (TypeError, RuntimeError):
    pass
scene.render.resolution_x,scene.render.resolution_y=512,256
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='WEBP'
scene.render.image_settings.quality=93
scene.view_settings.view_transform='AgX'
tile=Path(__file__).resolve().parents[2] / 'src/art/bakes/county-ticket-room.webp'
if '--' in sys.argv:
    blend=Path(sys.argv[sys.argv.index('--')+1]).resolve()
    scene.render.filepath='//county-ticket-room.webp'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(blend),compress=True)
scene.render.filepath=str(tile)
bpy.ops.render.render(write_still=True)
