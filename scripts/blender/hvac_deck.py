"""Build and bake an original condenser fan deck. Run with Blender in background.

blender --background --python scripts/blender/hvac_deck.py -- [--blend source.blend]
The WebP is the albedo tile used on rooftop equipment. Its raised cabinet and
lower service bay are modeled in the game so they cast the current sun's shadow.
"""
import argparse
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def material(name, color, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1.0)
    shader.inputs['Roughness'].default_value = 0.59
    shader.inputs['Metallic'].default_value = metallic
    return mat


def finish(name, mat):
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    return obj


def panel(name, center, dimensions, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    obj = finish(name, mat)
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = obj.modifiers.new('Folded edges', 'BEVEL')
    bevel.width = min(dimensions) * 0.22
    bevel.segments = 2
    return obj


def cylinder(name, center, radius, depth, mat, vertices=64):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=center)
    return finish(name, mat)


def ring(name, radius, wire, z, mat):
    bpy.ops.mesh.primitive_torus_add(major_segments=80, minor_segments=8,
                                    major_radius=radius, minor_radius=wire, location=(0, 0, z))
    obj = finish(name, mat)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True


def blades(mat):
    # The vanes sweep and twist from the motor hub to the lip of the shroud.
    vertices, polygons = [], []
    for blade in range(5):
        offset = len(vertices)
        for step in range(13):
            t = step / 12
            radius = 0.083 + 0.339 * t
            angle = 2 * math.pi * blade / 5 + 0.75 * t * t
            width = 0.24 + 0.43 * math.sin(math.pi * t * 0.90)
            for side in (-1, 1):
                theta = angle + side * width * 0.5
                vertices.append((radius * math.cos(theta), radius * math.sin(theta),
                                 0.020 + t * 0.013 + side * 0.019 * math.sin(math.pi * t)))
            if step:
                i = offset + 2 * step
                polygons.append((i - 2, i, i + 1, i - 1))
    mesh = bpy.data.meshes.new('Swept vanes')
    mesh.from_pydata(vertices, [], polygons)
    mesh.update()
    obj = bpy.data.objects.new('Five impeller blades', mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)


def softbox(center, power, size):
    bpy.ops.object.light_add(type='AREA', location=center)
    light = bpy.context.object
    light.rotation_euler = (-Vector(center)).to_track_quat('-Z', 'Y').to_euler()
    light.data.energy = power
    light.data.shape = 'DISK'
    light.data.size = size


def main():
    parser = argparse.ArgumentParser()
    default_path = Path(__file__).resolve().parents[2] / 'src/art/bakes/hvac-deck.webp'
    parser.add_argument('--tile', type=Path, default=default_path)
    parser.add_argument('--blend', type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    metal = material('Weathered galvanized deck', (0.40, 0.435, 0.425), 0.24)
    gunmetal = material('Motor and guards', (0.17, 0.20, 0.206), 0.22)
    vanes = material('Oxidized impeller', (0.27, 0.295, 0.28), 0.22)
    recess = material('Coil well', (0.025, 0.032, 0.033))
    amber = material('Maintenance mark', (0.55, 0.24, 0.035))

    panel('Panel lid', (0, 0, -0.05), (1.26, 1.26, 0.10), metal)
    cylinder('Intake well', (0, 0, 0.005), 0.474, 0.010, recess)
    ring('Rolled steel lip', 0.471, 0.017, 0.017, metal)
    ring('Inner shroud', 0.443, 0.012, 0.017, gunmetal)
    blades(vanes)
    cylinder('Motor hub', (0, 0, 0.040), 0.090, 0.036, gunmetal)
    cylinder('Motor cap', (0, 0, 0.063), 0.054, 0.014, metal, 12)
    for radius in (0.15, 0.23, 0.31, 0.39, 0.455):
        ring('Guard hoop', radius, 0.0065, 0.070, metal)
    for i in range(3):
        brace = panel('Guard brace', (0, 0, 0.079), (0.945, 0.014, 0.012), gunmetal)
        brace.rotation_euler.z = i * math.pi / 3 + 0.17
    for x in (-0.55, 0.55):
        for y in (-0.55, 0.55):
            cylinder('Washer', (x, y, 0.006), 0.021, 0.012, gunmetal)
            cylinder('Rivet', (x, y, 0.015), 0.011, 0.008, metal, 6)
    panel('Identification plate', (0.445, -0.495, 0.005), (0.14, 0.055, 0.006), gunmetal)
    panel('Service color stripe', (0.40, -0.495, 0.010), (0.022, 0.043, 0.002), amber)

    scene.world = bpy.data.worlds.new('Diffuse overcast studio')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get('Background').inputs['Color'].default_value = (0.7, 0.73, 0.74, 1)
    scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = 0.45
    softbox((-1.3, 1.1, 3.8), 135, 2.5)
    softbox((1.2, -0.5, 2.6), 28, 2.0)
    bpy.ops.object.camera_add(location=(0, 0, 2))
    camera = bpy.context.object
    camera.rotation_euler = (0, 0, 0)
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = 1.20
    scene.camera = camera
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 48
    scene.cycles.seed = 17
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = 128
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.quality = 94
    args.tile.parent.mkdir(parents=True, exist_ok=True)
    if args.blend:
        args.blend.parent.mkdir(parents=True, exist_ok=True)
        # Keep the optional editable scene portable when copied to another machine.
        scene.render.filepath = '//hvac-deck.webp'
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()), compress=True)
    scene.render.filepath = str(args.tile.resolve())
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
