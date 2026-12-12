"""Furnish the gym version of the two-bay window. Called by storefront.py --gym."""
from math import radians

import bpy
from mathutils import Vector


def furnish(box, rounded, lathe, area, material):
    graphite = material("Graphite steel", (.053, .067, .083), .54, .29)
    steel = material("Equipment rails", (.44, .52, .57), .74, .24)
    belt = material("Textured rubber", (.019, .025, .033), .05, .89)
    plum = material("Plum upholstery", (.25, .053, .29), .04, .43)
    pip = material("Citrus piping", (.84, .55, .085), .18, .31)
    display = material("Cardio display", (.036, .28, .36), .20, .28, .62)
    mark = material("Display trace", (.16, .89, .96), .08, .35, .70)
    mirror = material("Polished mirror", (.88, .92, .95), 1, .045)

    def beam(name, a, b, width, depth, mat):
        delta = Vector(b) - Vector(a)
        ob = box(name, (Vector(a) + Vector(b)) / 2, (width, depth, delta.length), mat)
        ob.rotation_euler = delta.to_track_quat("Z", "Y").to_euler()
        return ob

    def treadmill(x, y, yaw):
        prior = set(bpy.data.objects)
        rounded(box("Cardio deck", (0, 0, .285), (1.0, 2.20, .25), graphite), .085)
        rounded(box("Tread belt", (0, -.11, .425), (.78, 1.78, .085), belt), .038)
        for side in (-.448, .448):
            box("Safety edge", (side, -.10, .424), (.045, 1.93, .033), pip)
            beam("Swept stanchion", (side, .94, .32), (side, .48, 1.44), .085, .115, steel)
            beam("Hand grip", (side, .50, 1.39), (side, -.12, 1.19), .087, .105, graphite)
            for end in (-.86, .87):
                box("Isolator", (side, end, .125), (.14, .19, .18), belt)
        beam("Display mount", (0, .56, 1.27), (0, .69, 1.50), .19, .15, steel)
        rounded(box("Console", (0, .68, 1.61), (.81, .158, .46), graphite), .06)
        box("Console glass", (0, .594, 1.65), (.64, .024, .25), display)
        for i, h in enumerate((.045, .075, .105, .135, .165)):
            box("Incline indicator", (-.24 + i * .091, .575, 1.57 + h / 2), (.038, .012, h), mark)
        rounded(box("Emergency stop", (.27, .580, 1.445), (.084, .045, .052), pip), .012)
        items = set(bpy.data.objects) - prior
        assembly = bpy.data.objects.new("Treadmill", None)
        next(iter(items)).users_collection[0].objects.link(assembly)
        for obj in items:
            obj.parent = assembly
        assembly.location = (x, y, 0)
        assembly.rotation_euler.z = radians(yaw)

    for centre in ((.45, 1.42, -30), (2.18, 1.88, -30), (3.08, 4.23, -30)):
        treadmill(*centre)

    # A freestanding rack and an inclined bench face the mirror wall.
    for x in (-3.64, -.78):
        beam("Rack leg", (x, 3.88, .09), (x, 4.25, 1.08), .085, .095, graphite)
        box("Rack foot", (x, 4.02, .072), (.19, .83, .12), steel)
    for row, z in enumerate((.61, 1.06)):
        y = 4.04 + row * .16
        box("Weight cradle", (-2.21, y, z), (2.99, .38, .09), graphite)
        for i in range(7):
            x = -3.42 + i * .404
            radius = .078 + (i + row) * .006
            for shift in (-.10, .10):
                head = lathe("Dumbbell head", (x + shift, y -.02, z + radius),
                             ((radius * .85, -.048), (radius, -.032), (radius, .032), (radius * .85, .048)), belt)
                head.rotation_euler.y = radians(90)
            beam("Knurled handle", (x - .068, y -.02, z + radius), (x + .068, y -.02, z + radius), .045, .045, steel)
    beam("Bench frame", (-3.41, 1.20, .31), (-1.42, 1.56, .31), .10, .15, graphite)
    for x, y in ((-3.19, 1.24), (-1.57, 1.54)):
        box("Bench foot", (x, y, .09), (.14, .84, .13), steel)
        beam("Bench post", (x, y, .11), (x, y, .47), .09, .095, graphite)
    seat = rounded(box("Bench seat", (-1.70, 1.51, .53), (.58, .44, .13), plum), .064)
    seat.rotation_euler.z = radians(10)
    back = rounded(box("Incline pad", (-2.57, 1.36, .81), (1.33, .46, .13), plum), .064)
    back.rotation_euler = (0, radians(26), radians(10))
    beam("Adjustment strut", (-2.67, 1.34, .32), (-2.83, 1.30, .88), .07, .075, pip)

    for x in (-2.80, -.93, .94, 2.81):
        box("Mirror edge", (x, 5.79, 1.71), (1.84, .095, 1.66), graphite)
        box("Wall mirror", (x, 5.735, 1.71), (1.79, .021, 1.60), mirror)
    for x in (-2, 2):
        area("Track lighting", (x, 3.77, 3.11), (x, 2, .55), (.62, .79, 1), 115, .90, .55)
