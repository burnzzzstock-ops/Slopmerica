"""Bake the leasing desk and adjoining residents' lounge for the four podium windows.

Run from the repository root with Blender 4.5 LTS or later:
    blender -b --factory-startup --python-exit-code 1 -P scripts/blender/leasing.py
Append -- --blend "/path/Leasing office.blend" for an editable two-frame set.
Frame 1 is daylight. Frame 2 is the night lighting pass.
The unobstructed 16 x 4 m opening fills the 1024 x 256 frame. Glazing and
signs are added by the game so they stay sharp over both lighting states.
"""
import argparse
from math import sin, cos, pi
from pathlib import Path
from random import Random
import sys

import bpy
from mathutils import Vector


def material(name, rgb, metal=0, rough=.5, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = rough
    if glow:
        shader.inputs["Emission Color"].default_value = (*rgb, 1)
        shader.inputs["Emission Strength"].default_value = glow
    return m


def item(name, pos, data, mat=None):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = pos
    if mat:
        data.materials.append(mat)
    return obj


def solid(name, pos, size, mat, radius=0, angle=0):
    # Use metre dimensions on the mesh to give every edge the same bevel width.
    x, y, z = [s / 2 for s in size]
    mesh = bpy.data.meshes.new(name)
    points = [(a*x, b*y, c*z) for c in (-1, 1) for a, b in ((-1,-1),(1,-1),(1,1),(-1,1))]
    faces = [(3,2,1,0),(4,5,6,7)] + [(k,(k+1)%4,(k+1)%4+4,k+4) for k in range(4)]
    mesh.from_pydata(points, [], faces)
    obj = item(name, pos, mesh, mat)
    obj.rotation_euler.z = angle
    if radius:
        bevel = obj.modifiers.new("Soft edge", 'BEVEL')
        bevel.width, bevel.segments = radius, 4
        obj.modifiers.new("Panel normals", 'WEIGHTED_NORMAL')
    return obj


def spin(name, pos, profile, mat):
    n = 32
    mesh = bpy.data.meshes.new(name)
    points = [(r*cos(i*2*pi/n), r*sin(i*2*pi/n), z) for r,z in profile for i in range(n)]
    faces = []
    for j in range(len(profile)-1):
        for i in range(n):
            a, b = j*n+i, j*n+(i+1)%n
            faces.append((a,b,b+n,a+n))
    end = len(points)
    mesh.from_pydata(points, [], faces+[tuple(reversed(range(n))),tuple(range(end-n,end))])
    for face in list(mesh.polygons)[:-2]:
        face.use_smooth = True
    return item(name, pos, mesh, mat)


def light(name, pos, target, power, width, height, tint=(1, .64, .34)):
    lamp = bpy.data.lights.new(name, "AREA")
    lamp.shape, lamp.energy, lamp.color = "RECTANGLE", power, tint
    lamp.size, lamp.size_y = width, height
    obj = item(name, pos, lamp)
    obj.rotation_euler = (Vector(target)-obj.location).to_track_quat("-Z", "Y").to_euler()
    return lamp


def plant(x, y, scale):
    s = scale
    spin("Tapered planter", (x,y,0), ((.23*s,0),(.31*s,.61*s),(.31*s,.64*s)), stone)
    spin("Compost", (x,y,.64*s), ((.28*s,0),(.28*s,.012)), ink)
    # Each frond grows from below the rim, bends out from its central rib and tapers to a tip.
    for i in range(34):
        a = i*2.4
        h, span = rng.uniform(.65,1.69), rng.uniform(.24,.82)
        mesh = bpy.data.meshes.new("Leaf")
        verts, faces = [], []
        for j in range(9):
            t = j/8
            w = .004 + .115*sin(t*pi)**1.2
            u = span*t**1.6
            for k in (-1,0,1):
                v = k*w
                z = t*h + .34*sin(pi*t) - .04*abs(k)
                verts.append((s*(u*cos(a)-v*sin(a)), s*(u*sin(a)+v*cos(a)), s*z))
            if j:
                for k in (0,1):
                    p = 3*j+k
                    faces.append((p-3,p-2,p+1,p))
        mesh.from_pydata(verts, [], faces)
        item("Foliage", (x,y,.60*s), mesh, rng.choice(leaves))


def pendant(x, y, z, r):
    spin("Cord", (x,y,z), ((.011,0),(.011,3.74-z)), ink)
    spin("Lamp holder", (x,y,z), ((.054,r*.88),(.054,r+.12)), brass)
    profile = [(r*cos(t),r*sin(t)) for t in [(i-8)*pi/17 for i in range(17)]]
    spin("Blown glass", (x,y,z), profile, opal)
    light("Pendant pool", (x,y,z-r-.02), (x,y,0), 32, .29, .29)


parser = argparse.ArgumentParser()
parser.add_argument("--blend", type=Path)
args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
out = Path(__file__).resolve().parents[2] / "src/art/bakes"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples, scene.cycles.max_bounces = 48, 5
scene.cycles.use_denoising = True
scene.cycles.seed = 340
rng = Random(731)
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    devices = [d for d in prefs.devices if d.type == "OPTIX"]
    if devices:
        for d in prefs.devices:
            d.use = d in devices
        scene.cycles.device = 'GPU'
        print("Leasing bake on", [d.name for d in devices], flush=True)
except (RuntimeError, TypeError):
    pass

scene.render.resolution_x, scene.render.resolution_y = 1024, 256
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGB'
scene.render.image_settings.quality = 84
scene.view_settings.view_transform = 'AgX'
scene.world = bpy.data.worlds.new("Street")
scene.world.use_nodes = True
sky = scene.world.node_tree.nodes["Background"]
sky.inputs["Color"].default_value = (.52,.68,.92,1)

ivory = material("Limestone plaster", (.61,.57,.47))
stone = material("Ivory ceramic", (.73,.72,.63), 0, .28)
marble = material("Veined marble", (.73,.69,.61), 0, .29)
tree = marble.node_tree
noise = tree.nodes.new('ShaderNodeTexNoise')
noise.inputs["Scale"].default_value = 4
noise.inputs["Detail"].default_value = 6
noise.inputs["Distortion"].default_value = 1.1
ramp = tree.nodes.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].position = .47
ramp.color_ramp.elements[0].color = (.74,.71,.65,1)
ramp.color_ramp.elements[1].position = .55
ramp.color_ramp.elements[1].color = (.68,.63,.57,1)
ramp.color_ramp.elements.new(.51).color = (.31,.29,.27,1)
tree.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
tree.links.new(ramp.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])
ink = material("Blackened steel", (.013,.018,.022), .47, .38)
brass = material("Satin brass", (.84,.49,.17), .74, .27)
teal = material("Petrol blue lacquer", (.016,.12,.125), 0, .36)
fabric = material("Velvet", (.035,.20,.19), 0, .91)
rust = material("Saddle leather", (.45,.13,.044), 0, .54)
opal = material("Opal glass", (1,.76,.44), 0, .28, 7)
oaks = [material("Oak", (.24+k*.04,.087+k*.022,.026+k*.012)) for k in range(4)]
leaves = [material("Leaf", c) for c in ((.025,.14,.052),(.088,.24,.045),(.036,.10,.023))]
solid("Floor", (0,3,-.075), (16.4,6.5,.14), ink)
for i in range(16):
    for j in range(6):
        solid("Stone tile", (i-7.5,j+.5,0), (.994,.994,.018), marble)
solid("Rear", (0,6,2), (16.4,.14,4), ivory)
solid("Ceiling", (0,3,3.93), (16.4,6.25,.14), ink)
for x in (-8.06,0,8.06):
    solid("Party wall", (x,3,2), (.14,6.1,4), ivory)
    for side in (-1,1):
        solid("Panel", (x+side*.086,3,.65), (.03,6,1.30), teal)
        solid("Brass dado rail", (x+side*.086,3,1.31), (.04,6,.035), brass)
# Paired original colour studies on the two outer walls.
for side in (-1,1):
    for y in (1.54,3.38):
        solid("Gallery frame", (side*7.96,y,2.41), (.052,1.30,1.68), ink, .015)
        solid("Linen mat", (side*7.93,y,2.41), (.019,1.23,1.61), stone)
        solid("Silkscreen", (side*7.91,y,2.41), (.015,1.04,1.42), teal if y<3 else oaks[2])
        sun = spin("Sun", (side*7.89,y+.1,2.68), ((.235,0),(.235,.01)), brass)
        sun.rotation_euler.y = pi/2
        for j in range(4):
            solid("Tides", (side*7.89,y,1.84+j*.108), (.012,1.04,.083), [ink,brass,rust,ivory][j])
for i in range(80):
    x = -7.9+i*.2
    solid("Acoustic fin", (x,3,3.76), (.093,5.98,.22), rng.choice(oaks))
    if i%10 == 3:
        solid("Pendant track", (x+.1,2.92,3.68), (.07,4.44,.18), opal)
        light("Linear light", (x+.1,2.92,3.54), (x+.1,2.92,0), 70, .18, 4.4)
for i in range(87):
    x = -7.78+i*.18
    solid("Fluted wall", (x,5.82,1.86), (.13,.20,3.72), rng.choice(oaks))
for x in (-4.8,4.8):
    light("Wall wash", (x,4.3,3.41), (x,5.6,1.64), 190, 4.3, .41)
    solid("Concealed cove", (x,5.66,3.45), (5.9,.10,.06), opal)

# Left room, staffed leasing desk with an illuminated brass wordmark.
solid("Feature wall", (-4.62,5.64,1.78), (4.34,.16,3.43), teal, .04)
for x in (-6.66,-2.58):
    solid("Metal reveal", (x,5.53,1.75), (.04,.07,3.4), brass)
letters = bpy.data.curves.new("Office lettering", 'FONT')
letters.body, letters.align_x, letters.align_y = "LEASING", 'CENTER', 'CENTER'
letters.space_character, letters.size, letters.extrude, letters.bevel_depth = 1.14, .63, .028, .006
mark = item("Tenant lettering", (-4.62,5.51,2.07), letters, brass)
mark.rotation_euler.x = pi/2
for i in range(7):
    solid("Deco crest", (-4.62+(i-3)*.087,5.48,2.67), (.044,.08,.48-.096*abs(i-3)), brass)
solid("Counter plinth", (-4.57,1.85,.12), (3.93,.82,.23), brass)
solid("Marble desk", (-4.57,1.85,.6), (4.10,.89,.93), marble, .04)
solid("Writing surface", (-4.57,1.85,1.094), (4.18,1.05,.084), oaks[1], .028)
solid("Light strip", (-4.57,1.39,1.03), (4.02,.027,.026), opal)
solid("Inset", (-5.80,1.39,.6), (1.28,.05,.89), teal)
for i in range(11):
    solid("Brass flute", (-6.36+i*.11,1.35,.61), (.032,.045,.89), brass)
for x in (-5.47,-3.62):
    solid("Display stand", (x,2.01,1.25), (.086,.12,.25), brass)
    solid("Flat panel", (x,2,1.49), (.63,.072,.36), ink, .022)
for x,z,r in [(-6.32,2.72,.18),(-5.82,2.98,.126),(-3.11,2.83,.18)]:
    pendant(x,1.98,z,r)
light("Concealed desk light", (-4.57,1.31,1.015), (-4.57,1.53,.42), 14, 3.8,.045)
for i in range(3):
    solid("Lease packet", (-4.64,1.84,1.154+.033*i), (.42,.36,.03), [stone,teal,ivory][i], .008, i*.1)
plant(-7.35,1.03,1.03)
plant(-1.32,3.48,1.25)

# Right room, a lounge with book niches and an island of velvet seating.
solid("Library", (4.7,5.51,1.58), (5.72,.34,3.12), ink)
for i in range(4):
    x = 2.57 + i*1.42
    solid("Niche", (x,5.29,1.61), (1.30,.07,2.94), teal)
    for j in range(4):
        z = .21+j*.72
        solid("Oak shelf", (x,5.12,z), (1.35,.47,.074), oaks[2])
        solid("Shelf light", (x,5.21,z+.65), (1.20,.06,.023), opal)
        side = rng.choice([-1,1])
        if (i + 2*j) % 3:
            for k in range(rng.randint(4,8)):
                h = rng.uniform(.20,.47)
                solid("Directory", (x+side*(-.54+.096*k),5.05,z+.037+h/2),
                      (.085,.24,h), rng.choice([stone,rust,teal,ink,*oaks]))
        else:
            for k in range(rng.randint(2,5)):
                solid("Portfolio", (x-.28*side,5.03,z+.084+.094*k),
                      (.53,.28,.093), rng.choice([stone,teal,ink]), .012, rng.uniform(-.14,.14))
        if rng.random() < .69:
            h = rng.uniform(.18,.45)
            spin("Vessel", (x+.38*side,5.06,z+.04),
                 ((.08,0),(.15,h*.44),(.057,h*.84),(.057,h)), rng.choice([stone,brass,oaks[0]]))
solid("Rug", (4,2.26,.031), (5.94,3.54,.036), rust, .016)
for x,y,w,color,angle in [(4.6,3.18,3.62,fabric,0),(1.7,1.77,1.17,rust,.72),(6.97,1.77,1.17,rust,-.72)]:
    def chair(label, u, v, z, width, depth, h, mat, edge):
        solid(label, (x+u*cos(angle)-v*sin(angle),y+u*sin(angle)+v*cos(angle),z),
              (width,depth,h), mat, edge, angle)
    chair("Leg frame",0,0,.14,w-.18,.78,.21,brass,.06)
    chair("Seat",0,0,.39,w,.97,.34,color,.13)
    for side in (-1,1):
        chair("Armrest",side*(w/2-.095),0,.65,.19,.93,.45,color,.087)
    n = 3 if w>2 else 1
    for i in range(n):
        chair("Backrest",((i+.5)/n-.5)*(w-.3),.38,.8,(w-.31)/n,.27,.78,color,.124)
for x,y,r,h in [(3.91,1.49,.75,.52),(5.14,1.25,.45,.39)]:
    spin("Pedestal", (x,y,0), ((r*.47,.04),(r*.44,h)), brass)
    spin("Coffee table", (x,y,h), ((r,.0),(r,.062)), marble)
    solid("Brochure", (x,y,h+.08), (.41,.28,.03), teal, .01, .13)
plant(.74,3.89,1.06)
plant(7.4,3.5,1.18)
for i in range(6):
    pendant(2.01+i*.82,2.3,2.75+.23*cos(i*1.8),.16 if i%2 else .23)
daylight = light("Street light", (-1,-3,2.73), (0,3,1), 1900, 15, 4, (.71,.84,1))

cam = item("Street view", (0,-11,1.55), bpy.data.cameras.new("Window"))
cam.rotation_euler.x = pi/2
cam.data.lens, cam.data.shift_y = 24.75, .45/16
scene.camera = cam
states = (("day",1350,.30,-.32), ("night",0,.035,-1.14))
scene.frame_start, scene.frame_end = 1, len(states)
for frame, (name, energy, ambient, exposure) in enumerate(states, start=1):
    scene.timeline_markers.new(name, frame=frame)
    daylight.energy = energy
    daylight.keyframe_insert(data_path="energy", frame=frame)
    sky.inputs["Strength"].default_value = ambient
    sky.inputs["Strength"].keyframe_insert(data_path="default_value", frame=frame)
    scene.view_settings.exposure = exposure
    scene.view_settings.keyframe_insert(data_path="exposure", frame=frame)
scene.frame_set(1)
if args.blend:
    args.blend.parent.mkdir(exist_ok=True, parents=True)
    bpy.context.preferences.filepaths.save_version = 0
    scene.render.filepath = "//leasing-"
    bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()), compress=True)
for frame, (name, *_) in enumerate(states, start=1):
    scene.frame_set(frame)
    scene.render.filepath = str(out / f"leasing-{name}.webp")
    bpy.ops.render.render(write_still=True)
