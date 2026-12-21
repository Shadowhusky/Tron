"""The app icon: the green key from straight above, with the husky as its legend.

blender -b --factory-startup -P key.py -- <legend.png> <out.png> <pixels> [samples]

The base outline is the icon outline of macOS. The legend is white on black.
"""

import sys
from math import cos, pi, radians, sin

import bpy
import numpy as np
from mathutils import Vector

legend, out, pixels, *rest = sys.argv[sys.argv.index("--") + 1 :]
samples = int(rest[0]) if rest else 96

PLASTIC = "#007a48"
INK = "#f3eddf"
HEIGHT = 0.30
SIDE, BACK, FRONT = 0.076, 0.052, 0.124
EDGE = 0.024
DISH = 0.028
COLUMNS = 512
LIGHTS = [
    {"azimuth": 128, "elevation": 44, "distance": 3.2, "size": (2.6, 1.9), "power": 108},
    {"azimuth": 300, "elevation": 40, "distance": 5.0, "size": (3.2, 2.6), "power": 26},
]
DOME = 0.26


def linear(colour):
    channels = [int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels] + [1]


def squircle(half_x, half_y, power, shift=0.0):
    t = np.arange(COLUMNS) / COLUMNS * 2 * pi
    r = (np.abs(np.cos(t)) ** power + np.abs(np.sin(t)) ** power) ** (-1 / power)
    return np.stack([half_x * r * np.cos(t), half_y * r * np.sin(t) + shift], 1)


def key():
    base = squircle(0.5, 0.5, 5)
    half_x, half_y, shift = 0.5 - SIDE, 0.5 - (BACK + FRONT) / 2, (FRONT - BACK) / 2
    top = squircle(half_x, half_y, 4.6, shift)
    inner = squircle(half_x - EDGE, half_y - EDGE, 4.2, shift)

    def dish(ring):
        away = np.hypot(ring[:, 0] / half_x, (ring[:, 1] - shift) / half_y)
        return HEIGHT - DISH * (1 - np.minimum(1, away) ** 2)

    level = lambda ring, z: np.column_stack([ring, np.broadcast_to(z, len(ring))])
    foot, rim, rest = level(base, 0.0), level(top, dish(top)), level(inner, dish(inner))
    rows = [foot + (rim - foot) * s for s in np.linspace(0, 0.8, 9)]
    start = rows[-1]
    a, b = start + (rim - start) * 0.6, rest + (rim - rest) * 0.6
    for t in np.linspace(0, 1, 17)[1:]:
        rows.append((1 - t) ** 3 * start + 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t**2 * b + t**3 * rest)
    for s in np.linspace(0, 1, 25)[1:]:
        ring = inner + ((0, shift) - inner) * s * 0.999
        rows.append(level(ring, dish(ring)))
    faces = [
        (j * COLUMNS + i, j * COLUMNS + (i + 1) % COLUMNS, (j + 1) * COLUMNS + (i + 1) % COLUMNS, (j + 1) * COLUMNS + i)
        for j in range(len(rows) - 1)
        for i in range(COLUMNS)
    ]
    mesh = bpy.data.meshes.new("key")
    mesh.from_pydata(np.concatenate(rows).tolist(), [], faces)
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    return mesh


def plastic():
    material = bpy.data.materials.new("plastic")
    material.use_nodes = True
    tree = material.node_tree
    node = lambda kind: tree.nodes.new(kind)
    body = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    body.inputs["Roughness"].default_value = 0.62
    body.inputs["Specular IOR Level"].default_value = 0.22

    place, shift = node("ShaderNodeTexCoord"), node("ShaderNodeVectorMath")
    shift.inputs[1].default_value = (0.5, 0.5, 0)
    print_ = node("ShaderNodeTexImage")
    print_.image = bpy.data.images.load(legend)
    print_.image.colorspace_settings.name = "Non-Color"
    print_.extension = "CLIP"
    mix = node("ShaderNodeMix")
    mix.data_type = "RGBA"
    colours = [socket for socket in mix.inputs if socket.type == "RGBA"]
    colours[0].default_value, colours[1].default_value = linear(PLASTIC), linear(INK)
    tree.links.new(place.outputs["Object"], shift.inputs[0])
    tree.links.new(shift.outputs[0], print_.inputs[0])
    tree.links.new(print_.outputs["Color"], mix.inputs[0])
    tree.links.new(next(socket for socket in mix.outputs if socket.type == "RGBA"), body.inputs["Base Color"])

    grain, bump = node("ShaderNodeTexNoise"), node("ShaderNodeBump")
    grain.inputs["Scale"].default_value = 170
    grain.inputs["Detail"].default_value = 3
    bump.inputs["Strength"].default_value = 0.10
    bump.inputs["Distance"].default_value = 0.004
    tree.links.new(place.outputs["Object"], grain.inputs["Vector"])
    tree.links.new(grain.outputs[0], bump.inputs["Height"])
    tree.links.new(bump.outputs[0], body.inputs["Normal"])
    return material


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.render.threads_mode = "FIXED"
scene.render.threads = 14
scene.cycles.samples = samples
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "Standard"
scene.render.resolution_x = scene.render.resolution_y = int(pixels)
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.filepath = out

world = scene.world = bpy.data.worlds.new("dome")
world.use_nodes = True
next(n for n in world.node_tree.nodes if n.type == "BACKGROUND").inputs[1].default_value = DOME
next(n for n in world.node_tree.nodes if n.type == "BACKGROUND").inputs[0].default_value = (1, 1, 1, 1)

cap = bpy.data.objects.new("key", key())
cap.data.materials.append(plastic())
scene.collection.objects.link(cap)

for setup in LIGHTS:
    lamp = bpy.data.lights.new("softbox", "AREA")
    lamp.shape = "RECTANGLE"
    (lamp.size, lamp.size_y), lamp.energy = setup["size"], setup["power"]
    box = bpy.data.objects.new("softbox", lamp)
    a, e = radians(setup["azimuth"]), radians(setup["elevation"])
    way = Vector((cos(a) * cos(e), sin(a) * cos(e), sin(e)))
    box.location = way * setup["distance"]
    box.rotation_euler = way.to_track_quat("Z", "Y").to_euler()
    scene.collection.objects.link(box)

eye = bpy.data.cameras.new("eye")
eye.type = "ORTHO"
eye.ortho_scale = 1.0
camera = bpy.data.objects.new("eye", eye)
camera.location = (0, 0, 4)
scene.collection.objects.link(camera)
scene.camera = camera
bpy.ops.render.render(write_still=True)
