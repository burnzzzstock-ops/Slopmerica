"""Bake two original branch sprays for the 3-4 metre broadleaf cards; Blender 5.2+, no external assets.

blender -b --factory-startup -t 3 -P broadleaf.py -- output.png [--blend leaves.blend]
python -c "from PIL import Image; Image.open('output.png').save('src/art/bakes/broadleaf.webp',quality=80,method=6)"
"""
import argparse
import math
import random
import sys
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
parser = argparse.ArgumentParser()
parser.add_argument('output', help='1024 x 512 RGBA PNG')
parser.add_argument('--blend', help='also save the editable Blender scene')
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
verts, faces, face_materials = [], [], []
materials = []


def pigment(name, value, rgb=(1, 1, 1)):
    m = bpy.data.materials.new(name)
    m.diffuse_color = tuple(value * c for c in rgb) + (1,)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = m.diffuse_color
    p.inputs['Roughness'].default_value = .82
    materials.append(m)


pigment('Branch bark', .15, (1, .88, .67))
for tint in [.32, .40, .49, .58, .68, .78, .9]:
    pigment('Leaf %.2f' % tint, tint, (.98, 1, .91))


def face(points, material):
    start = len(verts)
    verts.extend(tuple(p) for p in points)
    faces.append(tuple(range(start, len(verts))))
    face_materials.append(material)


def wood(a, b, ra, rb):
    v = b - a
    n = Vector((-v.y, v.x, 0)).normalized()
    face((a - n*ra, b - n*rb, b + n*rb, a + n*ra), 0)


def leaf(p, direction, length, width, rng, lobed):
    axis = direction.normalized()
    side = Vector((-axis.y, axis.x, rng.uniform(-.8, .8))).normalized()
    axis.z += rng.uniform(-.35, .48)
    axis.normalize()
    ridge = Vector((0, 0, rng.uniform(.14, .28)*length))
    # Two curved halves have different normals. A folded blade catches the light as a whole object.
    profile = [(0,0),(.18,.53),(.43,1),(.64,.78),(.84,.39),(1,0)]
    if lobed:
        profile = [(0,0),(.18,.38),(.21,.72),(.31,.52),(.42,1),(.53,.63),(.66,.87),(.73,.50),(.83,.55),(1,0)]
    m = rng.randrange(1,8)
    prev = None
    for t, w in profile:
        c = p + axis * (length*t)
        mid = c + ridge * math.sin(t * math.pi)
        tip = axis * (length * w * .12)
        row = [c - side * width*w + tip, mid, c + side*width*w + tip]
        if prev:
            for k in (0, 1):
                face((prev[k], prev[k+1], row[k+1], row[k]), m)
        prev = row


def spray(cx, seed, lobed):
    rng = random.Random(seed)
    def stem(t):
        return Vector((cx - .15 + .3*t + .08*math.sin(5*t), -.96 + 1.77*t,
                       -.18 + .26*t + .04*math.sin(9*t)))
    for i in range(12):
        wood(stem(i/12), stem((i+1)/12), .014*(1-i/14), .014*(1-(i+1)/14))
    # A stem forks repeatedly along its length. Shorter basal and apical branches
    # leave windows between neighbouring leaf groups rather than converging at a single point.
    for j in range(17):
        t = .075 + j*.049
        root = stem(t)
        sign = -1 if j % 2 else 1
        span = (.29 + .48*math.sin(t*math.pi)) * rng.uniform(.87, 1.04)
        reach = Vector((sign * span, rng.uniform(.14,.43), rng.uniform(-.13,.12)))
        elbow = Vector((-sign*.04, -.06, .07))
        def arm(k):
            return root + reach*k + elbow*math.sin(math.pi*k)
        wood(root, arm(.55), .0075, .0045)
        wood(arm(.55), arm(1), .0045, .0035)
        for k in range(6):
            base = arm(.18 + k*.149)
            spur = Vector((sign*rng.uniform(.07,.17), (-1 if k%2 else 1)*rng.uniform(.12,.25)+.045,
                           rng.uniform(-.1,.13)))
            # Keep terminal twiglets wide enough to survive the leaf atlas's alpha cutoff.
            wood(base, base+spur, .0048, .0038)
            heading = math.atan2(spur.y, spur.x)
            for h in range(7):
                u = .1 + h*.142
                p = base + spur*u
                a = heading + (-1 if h%2 else 1)*rng.uniform(.65,1.32) + rng.uniform(-.2,.2)
                length = rng.uniform(.078,.133) * (1 - .22*u)
                leaf(p, Vector((math.cos(a),math.sin(a),0)), length, length*rng.uniform(.28,.46), rng, lobed)


spray(-1.13, 450671, False)
spray(1.13, 780229, True)
mesh = bpy.data.meshes.new('Forked twigs and folded individual leaves')
mesh.from_pydata(verts, [], faces)
mesh.update()
obj = bpy.data.objects.new('Two broadleaf boughs', mesh)
scene.collection.objects.link(obj)
for mat in materials:
    mesh.materials.append(mat)
for polygon, material in zip(mesh.polygons, face_materials):
    polygon.material_index = material
bpy.ops.object.camera_add(location=(0,0,5))
scene.camera = bpy.context.object
scene.camera.data.type = 'ORTHO'
scene.camera.data.ortho_scale = 4.52
world = bpy.data.worlds.new('Overcast woodland ambient')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (.75,.75,.75,1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = .72
bpy.ops.object.light_add(type='AREA',location=(-2.5,3.4,5.1))
key = bpy.context.object
key.rotation_euler = (-key.location).to_track_quat('-Z', 'Y').to_euler()
key.data.energy = 470
key.data.shape = 'DISK'
key.data.size = 3.5
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 8
scene.cycles.use_denoising = False
scene.render.resolution_x = 1024
scene.render.resolution_y = 512
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = 'Standard'
scene.render.film_transparent = True
scene.render.image_settings.color_mode = 'RGBA'
scene.render.filepath = args.output
if args.blend:
    bpy.ops.wm.save_as_mainfile(filepath=args.blend, compress=True)
bpy.ops.render.render(write_still=True)
