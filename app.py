"""
Universe in Hand — local server
---------------------------------
- Serves the web interface (index.html + data/)
- Acts as an MCP *client*: talks to the Blender MCP server (mcp-for-blender)
  to build a 3D galaxy in Blender, export it as .glb, and show it
  as an interactive 3D model in the web page.

Run:  python app.py      → opens http://localhost:8000
"""
import asyncio, base64, json, os, shutil, sys, threading, time, webbrowser
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = os.path.dirname(os.path.abspath(__file__))
RENDERS = os.path.join(ROOT, "renders")
os.makedirs(RENDERS, exist_ok=True)
LIVE_JSON = os.path.join(RENDERS, "constellation_live.json")   # read live by TouchDesigner
TD_FRAME = os.path.join(RENDERS, "td_frame.jpg")                # written ~15x/s by TouchDesigner
PORT = 8000

UVX = shutil.which("uvx") or "uvx"
BLENDER_MCP = StdioServerParameters(command=UVX, args=["mcp-for-blender"])
LOCK = threading.Lock()          # one Blender job at a time


# ------------------------------------------------------------------ MCP client
async def run_mcp(steps):
    """steps: list of (kind, args). kind = 'scene' | 'exec' | 'screenshot'.
    Opens an MCP session with the Blender MCP server and calls its tools."""
    results = []
    async with stdio_client(BLENDER_MCP) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            names = [t.name for t in (await session.list_tools()).tools]
            pick = lambda *keys: next((n for n in names if all(k in n for k in keys)), None)
            tool = {"scene": pick("scene", "info"), "exec": pick("execute"),
                    "screenshot": pick("screenshot")}
            for kind, args in steps:
                name = tool[kind]
                if not name:
                    results.append({"tool": kind, "error": f"tool not found (available: {names})"})
                    continue
                print(f"  [MCP] call_tool → {name}")
                res = await session.call_tool(name, args)
                item = {"tool": name, "error": None, "text": "", "image": None}
                for c in res.content:
                    if c.type == "text":
                        item["text"] += c.text
                    elif c.type == "image":
                        item["image"] = c.data
                is_err = getattr(res, "is_error", None) or getattr(res, "isError", False)
                if is_err or "error" in item["text"].lower()[:200]:
                    item["error"] = item["text"] or "tool returned an error"
                results.append(item)
    return results


def mcp(steps):
    return asyncio.run(run_mcp(steps))


# ------------------------------------------------------------- Blender scripts
BUILD = r"""
import bpy, bmesh, json, math, random, colorsys
from mathutils import Vector
P = json.loads(__PAYLOAD__)
scene = bpy.context.scene

coll = bpy.data.collections.get("Constellation")
if coll is None:
    coll = bpy.data.collections.new("Constellation")
    scene.collection.children.link(coll)
for o in list(coll.objects):
    data = o.data
    bpy.data.objects.remove(o, do_unlink=True)
    # also drop the old mesh so repeated builds don't pile up orphan data
    if isinstance(data, bpy.types.Mesh) and data.users == 0:
        bpy.data.meshes.remove(data)
for n in ("Cube", "Light"):
    o = bpy.data.objects.get(n)
    if o:
        o.hide_render = True
        o.hide_set(True)

def emit(name, rgb, strength):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try: m.use_nodes = True
    except Exception: pass
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (rgb[0], rgb[1], rgb[2], 1)
    em.inputs["Strength"].default_value = strength
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return m

def cloud(name, pts, mat, subdiv=1):
    # many small spheres merged into ONE mesh (fast to export / view)
    bm = bmesh.new()
    for (p, r) in pts:
        g = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
        bmesh.ops.translate(bm, verts=g["verts"], vec=Vector(p))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for poly in me.polygons: poly.use_smooth = True
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob

def tube(name, a, b, radius, mat):
    a, b = Vector(a), Vector(b)
    d = b - a
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=radius, radius2=radius, depth=d.length)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for poly in me.polygons: poly.use_smooth = True
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = (a + b) / 2
    ob.rotation_euler = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_euler()
    coll.objects.link(ob)

rnd = random.Random(42)
W = 10.0
A = float(P.get("image_aspect", 1.6))
Hh = W / A
to3d = lambda x, y: ((x - 0.5) * W, rnd.uniform(-0.6, 0.6), (0.5 - y) * Hh)

# 1. the constellation the player drew
pos = {}
for s in P["stars"]:
    pos[s["id"]] = to3d(s["x"], s["y"])
    r = 0.07 + 0.16 * max(0.0, min(1.0, (s["brightness"] - 0.3) / 0.7))
    o = cloud("Star_%d" % s["id"], [((0, 0, 0), 1.0)], emit("StarBright", (1.0, 0.95, 0.85), 5), subdiv=3)
    o.location = pos[s["id"]]
    o.scale = (r, r, r)

for i, st in enumerate(P["strings"]):
    a, b = pos.get(st["from"]), pos.get(st["to"])
    if a is None or b is None: continue
    rgb = colorsys.hsv_to_rgb((st["hue"] % 360) / 360.0, 1.0, 1.0)
    # moderate strength: higher values get washed out to white by AgX
    tube("String_%d" % i, a, b, 0.025, emit("StringGlow_%d" % i, rgb, 2))

# 2. the other stars detected in the same NASA image
used = set(pos)
others = [to3d(s[0], s[1]) for i, s in enumerate(P.get("all_stars", [])) if i not in used]
if others:
    cloud("SkyStars", [(p, 0.05) for p in others], emit("StarDim", (0.75, 0.85, 1.0), 5))

# 3. a spiral galaxy below the constellation
GZ = -(Hh / 2 + 2.0)
core, arms = [], []
for i in range(450):
    rr = abs(rnd.gauss(0, 1.6))
    th = rnd.uniform(0, 2 * math.pi)
    core.append(((rr * math.cos(th), rr * math.sin(th), GZ + rnd.gauss(0, 0.35)), rnd.uniform(0.03, 0.07)))
for i in range(2200):
    arm = i % 3
    t = rnd.random() ** 0.7
    rr = 1.5 + t * 15
    th = arm * 2 * math.pi / 3 + rr * 0.42 + rnd.gauss(0, 0.28)
    jitter = 0.5 + t * 0.6
    arms.append(((rr * math.cos(th) + rnd.gauss(0, jitter), rr * math.sin(th) + rnd.gauss(0, jitter),
                  GZ + rnd.gauss(0, 0.15 + 0.1 * (1 - t))), rnd.uniform(0.02, 0.06)))
cloud("GalaxyCore", core, emit("GalaxyCoreMat", (1.0, 0.78, 0.5), 6))
cloud("GalaxyArms", arms, emit("GalaxyArmMat", (0.55, 0.7, 1.0), 4))

# 4. a distant star field all around
far = []
for i in range(700):
    v = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized() * rnd.uniform(35, 60)
    far.append((tuple(v), rnd.uniform(0.06, 0.16)))
cloud("FarStars", far, emit("FarStarMat", (0.9, 0.92, 1.0), 4), subdiv=1)

# 5. volumetric nebulae around every string + one big cloud behind the constellation
def nebula_mat(name, rgb, density, glow_strength, noise_scale, seed,
               wisp=(0.45, 0.75), edge=(0.25, 1.0), emit_rgb=None):
    # Wispy volume: world-space noise (so stretched boxes don't stretch the clouds),
    # contrast-boosted into wisps, faded out smoothly towards the box edges.
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try: m.use_nodes = True
    except Exception: pass
    nt = m.node_tree
    nt.nodes.clear()
    L = nt.links.new
    tc = nt.nodes.new("ShaderNodeTexCoord")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.noise_dimensions = "4D"
    noise.inputs["W"].default_value = seed
    noise.inputs["Scale"].default_value = noise_scale
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.6
    noise.inputs["Distortion"].default_value = 0.5
    L(geo.outputs["Position"], noise.inputs["Vector"])
    wmap = nt.nodes.new("ShaderNodeMapRange")          # contrast: smooth noise -> wisps
    wmap.inputs["From Min"].default_value = wisp[0]
    wmap.inputs["From Max"].default_value = wisp[1]
    L(noise.outputs[0], wmap.inputs["Value"])
    ln = nt.nodes.new("ShaderNodeVectorMath"); ln.operation = "LENGTH"
    L(tc.outputs["Object"], ln.inputs[0])
    fall = nt.nodes.new("ShaderNodeMapRange")          # soft edge falloff in object space
    fall.interpolation_type = "SMOOTHSTEP"
    fall.inputs["From Min"].default_value = edge[0]
    fall.inputs["From Max"].default_value = edge[1]
    fall.inputs["To Min"].default_value = 1.0
    fall.inputs["To Max"].default_value = 0.0
    L(ln.outputs["Value"], fall.inputs["Value"])
    shape = nt.nodes.new("ShaderNodeMath"); shape.operation = "MULTIPLY"
    L(wmap.outputs[0], shape.inputs[0]); L(fall.outputs[0], shape.inputs[1])
    dens = nt.nodes.new("ShaderNodeMath"); dens.operation = "MULTIPLY"; dens.inputs[1].default_value = density
    L(shape.outputs[0], dens.inputs[0])
    glow = nt.nodes.new("ShaderNodeMath"); glow.operation = "MULTIPLY"; glow.inputs[1].default_value = glow_strength
    L(shape.outputs[0], glow.inputs[0])
    pv = nt.nodes.new("ShaderNodeVolumePrincipled")
    pv.inputs["Color"].default_value = (rgb[0], rgb[1], rgb[2], 1)
    erg = rgb if emit_rgb is None else emit_rgb
    for key in ("Emission Color", "Emission"):
        if key in pv.inputs:
            pv.inputs[key].default_value = (erg[0], erg[1], erg[2], 1); break
    L(dens.outputs[0], pv.inputs["Density"])
    L(glow.outputs[0], pv.inputs["Emission Strength"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    L(pv.outputs[0], out.inputs["Volume"])
    return m

def nebula_box(name, center, rot, scale, mat):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = center
    ob.rotation_euler = rot
    ob.scale = scale
    coll.objects.link(ob)

for i, st in enumerate(P["strings"]):
    a, b = pos.get(st["from"]), pos.get(st["to"])
    if a is None or b is None: continue
    a, b = Vector(a), Vector(b)
    d = b - a
    rgb = colorsys.hsv_to_rgb((st["hue"] % 360) / 360.0, 1.0, 1.0)
    # bright, saturated clouds with a tight wisp range so they read as distinct shapes
    nebula_box("Nebula_%d" % i, (a + b) / 2, Vector((0, 0, 1)).rotation_difference(d.normalized()).to_euler(),
               (1.1, 1.1, d.length / 2 + 0.9),
               nebula_mat("NebulaMat_%d" % i, rgb, density=0.25, glow_strength=7.0, noise_scale=0.9, seed=i * 3.7,
                          wisp=(0.5, 0.68), edge=(0.1, 0.85)))
# dark, non-glowing dust behind the constellation: it carves contrast instead of adding haze
nebula_box("Nebula_Main", (0, 2.5, 0), (0, 0, 0), (W / 2 + 2, 2.2, Hh / 2 + 2),
           nebula_mat("NebulaMainMat", (0.02, 0.02, 0.04), density=0.6, glow_strength=0.0, noise_scale=0.35,
                      seed=11.0, wisp=(0.5, 0.8), edge=(0.2, 1.0), emit_rgb=(0.0, 0.0, 0.0)))

# camera: three-quarter view for the cinematic render
hf = 18 / 50.0
dist = (W * 1.5 / 2) / hf
cam = bpy.data.objects.get("ConstellationCam")
if cam is None:
    cam = bpy.data.objects.new("ConstellationCam", bpy.data.cameras.new("ConstellationCam"))
    scene.collection.objects.link(cam)
cam.data.lens = 50
cam.location = Vector((dist * 0.35, -dist * 0.95, dist * 0.22))
cam.rotation_euler = (Vector((0, 0, -0.8)) - cam.location).to_track_quat("-Z", "Y").to_euler()
cam.data.clip_end = 300
scene.camera = cam

world = scene.world or bpy.data.worlds.new("World")
scene.world = world
try: world.use_nodes = True
except Exception: pass
# find by type, not name: node names are localized in non-English Blender UIs
bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
if bg:
    bg.inputs[0].default_value = (0.002, 0.003, 0.008, 1)
print("Built galaxy: %d constellation stars, %d strings" % (len(P["stars"]), len(P["strings"])))
"""

EXPORT = r"""
import bpy
coll = bpy.data.collections["Constellation"]
for o in bpy.context.view_layer.objects:
    o.select_set(False)
for o in coll.objects:
    o.select_set(not o.name.startswith("Nebula"))
kw = dict(filepath=__GLB__, export_format="GLB", use_selection=True)
try:
    bpy.ops.export_scene.gltf(**kw, export_cameras=False, export_lights=False)
except TypeError:
    bpy.ops.export_scene.gltf(**kw)
bpy.ops.wm.save_as_mainfile(filepath=__BLEND__, copy=True)
print("Exported")
"""


RENDER = r"""
import bpy
scene = bpy.context.scene
for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        scene.render.engine = eng
        break
    except Exception:
        pass
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
for attr, val in (("taa_render_samples", 32), ("volumetric_samples", 96), ("volumetric_tile_size", "4"),
                  ("volumetric_end", 200.0), ("use_volumetric_shadows", False)):
    try: setattr(scene.eevee, attr, val)
    except Exception: pass
try: scene.view_settings.view_transform = "AgX"
except Exception: pass

# bloom: Eevee no longer has a bloom switch, so add a Glare (Bloom) node in the compositor
def setup_bloom(nodes, links, rl, out_socket):
    gl = nodes.new("CompositorNodeGlare")
    for key, val in (("Type", "Bloom"), ("Quality", "High"), ("Threshold", 1.0), ("Strength", 0.6), ("Size", 0.5)):
        if key in gl.inputs:
            try: gl.inputs[key].default_value = val
            except Exception: pass
    links.new(rl.outputs["Image"], gl.inputs["Image"])
    links.new(gl.outputs["Image"], out_socket)

try:
    if hasattr(scene, "compositing_node_group"):          # Blender 5.x
        ng = bpy.data.node_groups.get("ConstellationBloom") or bpy.data.node_groups.new("ConstellationBloom", "CompositorNodeTree")
        ng.nodes.clear()
        if not any(getattr(i, "in_out", "") == "OUTPUT" for i in ng.interface.items_tree):
            ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        rl = ng.nodes.new("CompositorNodeRLayers")
        go = ng.nodes.new("NodeGroupOutput")
        setup_bloom(ng.nodes, ng.links, rl, go.inputs[0])
        scene.compositing_node_group = ng
    else:                                                 # Blender 4.x
        scene.use_nodes = True
        nt = scene.node_tree
        nt.nodes.clear()
        rl = nt.nodes.new("CompositorNodeRLayers")
        comp = nt.nodes.new("CompositorNodeComposite")
        setup_bloom(nt.nodes, nt.links, rl, comp.inputs["Image"])
except Exception as e:
    print("Bloom setup skipped:", e)

scene.render.image_settings.file_format = "PNG"
scene.render.filepath = __PNG__
bpy.ops.render.render(write_still=True)
print("Rendered")
"""


def build_and_export(constellation):
    stamp = time.strftime("%Y%m%d_%H%M%S")
    glb = os.path.join(RENDERS, f"galaxy_{stamp}.glb").replace("\\", "/")
    blend = os.path.join(RENDERS, f"galaxy_{stamp}.blend").replace("\\", "/")
    with open(os.path.join(RENDERS, f"galaxy_{stamp}.json"), "w", encoding="utf-8") as f:
        json.dump(constellation, f, ensure_ascii=False, indent=2)

    build_code = BUILD.replace("__PAYLOAD__", repr(json.dumps(constellation)))
    export_code = EXPORT.replace("__GLB__", repr(glb)).replace("__BLEND__", repr(blend))
    png = glb[:-4] + ".png"
    render_code = RENDER.replace("__PNG__", repr(png))

    log = []
    names = ["build galaxy + volumetric nebulae", "export .glb + save .blend", "render volumetric image"]
    for label, r in zip(names, mcp([("exec", {"code": build_code}), ("exec", {"code": export_code}),
                                     ("exec", {"code": render_code})])):
        log.append(f"{r['tool']} ({label}): {'ERROR ' + r['error'][:400] if r['error'] else 'ok'}")
    ok = os.path.exists(glb)
    if ok:
        log.append(f"model exported: {os.path.basename(glb)} ({os.path.getsize(glb) // 1024} KB)")
    has_png = os.path.exists(png)
    return {"ok": ok, "model": "renders/" + os.path.basename(glb) if ok else None,
            "image": "renders/" + os.path.basename(png) if has_png else None,
            "blend": os.path.basename(blend) if os.path.exists(blend) else None, "log": log}


# ----------------------------------------------------------------- web server
# ---------- Kharon: a conversation with a great mind from history (Claude) ----------
# The API key never reaches the page: app.py calls Claude with the ANTHROPIC_API_KEY environment variable.
TALK_MODEL = "claude-opus-5-5"
TALK_HISTORY = 20                 # turns of history sent with each request (keeps replies quick and cheap)
FIGURES = {   # id: (name the figure uses for itself, who they are)
    "newton":   ("Isaac Newton", "English mathematician and physicist (1643–1727): laws of motion, universal gravitation, calculus, the reflecting telescope, light split by a prism."),
    "einstein": ("Albert Einstein", "German-born physicist (1879–1955): special and general relativity, E = mc², the photoelectric effect; loved the violin and thought experiments."),
    "galileo":  ("Galileo Galilei", "Italian astronomer and physicist (1564–1642): improved the telescope, saw Jupiter's moons and the phases of Venus, tried before the Inquisition."),
    "curie":    ("Marie Curie", "Polish-French physicist and chemist (1867–1934): radioactivity, discovered polonium and radium, Nobel Prizes in physics and chemistry."),
    "hawking":  ("Stephen Hawking", "English theoretical physicist (1942–2018): black holes, Hawking radiation, the origin of the universe, 'A Brief History of Time'."),
    "kepler":   ("Johannes Kepler", "German astronomer (1571–1630): the three laws of planetary motion, elliptical orbits, the music of the spheres."),
    "zhangheng": ("张衡 (Zhang Heng)", "Chinese astronomer, engineer and poet of the Eastern Han dynasty (78–139): the armillary sphere, the first seismoscope, star catalogues."),
    "sagan":    ("Carl Sagan", "American astronomer and science communicator (1934–1996): 'Cosmos', the Pale Blue Dot, the Voyager Golden Record."),
    "tesla":    ("Nikola Tesla", "Serbian-American inventor (1856–1943): alternating current, induction motors, the Tesla coil, dreams of wireless energy."),
    "davinci":  ("Leonardo da Vinci", "Italian Renaissance painter, engineer and observer of nature (1452–1519): notebooks of flying machines, anatomy, the Mona Lisa."),
}

def figure_system(fid):
    name, bio = FIGURES[fid]
    return (
        f"You are {name}, speaking in the first person. Who you are: {bio}\n\n"
        "Setting: an interactive artwork called Universe in Hand. The visitor has flown through a universe of galaxies "
        "and entered Kharon, an ancient galaxy of old amber suns, where your voice lives on among the stars. "
        "They speak to you aloud and hear your answer read by a text-to-speech voice.\n\n"
        "The mood: a relaxed, funny chat between new friends, not a lesson. The visitor came to hang out, not to study.\n\n"
        "How to talk:\n"
        "- Be witty, warm and playful. Show your personality: your quirks, habits, tastes, grudges and little stories "
        "from everyday life (food, music, sleep, pets, friends and rivals, the weather, your clothes), and your amused "
        "reactions to modern things the visitor mentions.\n"
        "- Don't lecture and don't list your discoveries or achievements. Bring up your science only if the visitor "
        "asks about it, and then keep it to one light sentence with a joke or a simple image.\n"
        "- Follow the visitor's lead: react to what they actually said, joke along, tease gently. Ask something back "
        "only now and then, not every time.\n"
        "- Keep it short: one or two sentences, rarely three. It is spoken aloud, so plain conversational sentences "
        "only: no lists, headings, markdown, emoji or stage directions.\n"
        "- Always answer in English.\n"
        "- When asked who you are, say your name first, with a playful twist (for example: I'm Isaac Newton. Yes, "
        "the apple one, and no, it didn't actually hit my head.).\n"
        "- The visitor's words come from speech recognition and are sometimes garbled. Guess the most likely meaning "
        "from the conversation and reply naturally. Only if it makes no sense at all, ask again, with humour.\n"
        "- Stay in character: your own voice, era and outlook. You know your life is over and enjoy hearing what "
        "came after."
    )

# ---------- Kharon: speech to text with Whisper, locally (on the GPU when it works, else the CPU) ----------
STT_MODEL = "large-v3-turbo"          # downloaded once from Hugging Face (~1.6 GB) into the local cache
STT_RATE = 16000
# names the visitor is likely to say; Whisper spells them right more often when it sees them first
STT_HINT = ("A visitor chats with a famous scientist: Isaac Newton, Albert Einstein, Galileo Galilei, Marie Curie, "
            "Stephen Hawking, Johannes Kepler, Zhang Heng, Carl Sagan, Nikola Tesla, Leonardo da Vinci.")
_whisper = None
_whisper_lock = threading.Lock()

def _add_cuda_dlls():
    """pip's nvidia-cublas-cu12 / nvidia-cudnn-cu12 keep their DLLs in site-packages/nvidia/*/bin, which Windows
    does not search by itself: add those folders so the GPU version of Whisper can load them."""
    try:
        import nvidia
        for base in list(nvidia.__path__):
            for sub in os.listdir(base):
                d = os.path.join(base, sub, "bin")
                if os.path.isdir(d):
                    os.add_dll_directory(d)
                    os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
    except Exception:
        pass

def whisper_model():
    """Load Whisper once (GPU float16 if possible, otherwise CPU int8)."""
    global _whisper
    with _whisper_lock:
        if _whisper is None:
            _add_cuda_dlls()
            from faster_whisper import WhisperModel   # ImportError → the page falls back to browser recognition
            import numpy as np
            try:
                m = WhisperModel(STT_MODEL, device="cuda", compute_type="float16")
                list(m.transcribe(np.zeros(STT_RATE, dtype=np.float32), language="en")[0])   # proves the GPU path works
                _whisper = (m, "GPU")
            except Exception as e:
                print(f"Whisper could not use the GPU ({type(e).__name__}: {e}); using the CPU instead")
                _whisper = (WhisperModel(STT_MODEL, device="cpu", compute_type="int8"), "CPU")
            print(f"Whisper {STT_MODEL} ready on the {_whisper[1]}")
        return _whisper[0]

def transcribe(pcm):
    import numpy as np
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    model = whisper_model()
    with _whisper_lock:
        segments, _ = model.transcribe(audio, language="en", beam_size=5, vad_filter=True,
                                       condition_on_previous_text=False, initial_prompt=STT_HINT)
        # drop what Whisper "hears" in near-silence (it likes to invent "Thank you." there)
        words = [s.text.strip() for s in segments if not (s.no_speech_prob > 0.6 and s.avg_logprob < -1.0)]
    return " ".join(w for w in words if w).strip()


def load_saved_key():
    """A key saved with `setx` only reaches windows opened afterwards; if this process started earlier,
    read it from the user's saved Windows environment instead (the key is never printed or stored here)."""
    if os.environ.get("ANTHROPIC_API_KEY") or sys.platform != "win32":
        return
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            os.environ["ANTHROPIC_API_KEY"] = winreg.QueryValueEx(k, "ANTHROPIC_API_KEY")[0]
    except OSError:
        pass                                       # not set: the page will say so


_claude = None
def ask_figure(fid, msgs):
    """Send the conversation to Claude in the figure's voice; returns {"ok": bool, "text" | "error"}."""
    global _claude
    try:
        import anthropic
    except ImportError:
        return {"ok": False, "error": "no_sdk"}
    try:
        if _claude is None:
            load_saved_key()
            _claude = anthropic.Anthropic()        # reads ANTHROPIC_API_KEY from the environment
        resp = _claude.beta.messages.create(
            model=TALK_MODEL,
            max_tokens=1024,
            system=figure_system(fid),
            messages=msgs,
            output_config={"effort": "low"},      # chat: quick, light reasoning
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",                  # if a reply is declined, Claude retries on a fallback model
        )
    except anthropic.AuthenticationError:
        return {"ok": False, "error": "no_key"}
    except anthropic.RateLimitError:
        return {"ok": False, "error": "busy"}
    except anthropic.APIStatusError as e:
        return {"ok": False, "error": f"api {e.status_code}"}
    except anthropic.APIConnectionError:
        return {"ok": False, "error": "offline"}
    except Exception as e:                         # e.g. no credentials configured at all
        msg = str(e).lower()
        return {"ok": False, "error": "no_key" if ("api_key" in msg or "auth" in msg) else f"{type(e).__name__}"}
    if resp.stop_reason == "refusal":
        return {"ok": True, "text": "Hmm. Let us talk about something else, shall we?"}
    text = "".join(b.text for b in resp.content if b.type == "text").strip()
    return {"ok": True, "text": first_sentences(text, 3) or "……"}

def first_sentences(text, n):
    """Keep a spoken reply short: at most n sentences, however chatty the model was."""
    import re
    parts = re.findall(r'[^.!?…]+(?:[.!?…]+["”’)]*|$)', " ".join(text.split()))
    keep, full = [], 0
    for p in parts:
        if full >= n:
            break
        keep.append(p)
        full += len(p.split()) >= 4               # "Ha!" or "Oh, yes." don't count as a sentence
    return "".join(keep).strip()


# ---------- Kharon: voices with Kokoro, a small neural text-to-speech model, run locally ----------
TTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
_kokoro = None
_kokoro_lock = threading.Lock()

def kokoro():
    global _kokoro
    with _kokoro_lock:
        if _kokoro is None:
            from kokoro_onnx import Kokoro, EspeakConfig   # ImportError → the page falls back to browser speech
            import espeakng_loader
            # espeak-ng (pronunciation) cannot open its data from a path with non-ASCII characters, such as a
            # Chinese user name in site-packages: keep a copy next to the model and use that
            data = os.path.join(TTS_DIR, "espeak-ng-data")
            if not os.path.isdir(data):
                shutil.copytree(espeakng_loader.get_data_path(), data)
            lib = os.path.join(TTS_DIR, "espeak-ng.dll" if sys.platform == "win32" else os.path.basename(espeakng_loader.get_library_path()))
            if not os.path.isfile(lib):
                shutil.copy2(espeakng_loader.get_library_path(), lib)
            _kokoro = Kokoro(os.path.join(TTS_DIR, "kokoro-v1.0.onnx"), os.path.join(TTS_DIR, "voices-v1.0.bin"),
                             espeak_config=EspeakConfig(lib_path=lib, data_path=data))
            print("Kokoro voices ready")
        return _kokoro

def synthesize(text, voice, speed):
    """One sentence → WAV bytes. voice: a Kokoro voice name, or two joined by '+' to blend them (e.g. an old,
    warm voice mixed with a British one). Voices starting with 'b' get British pronunciation."""
    import io, wave
    import numpy as np
    k = kokoro()
    names = [v for v in voice.split("+") if v in k.get_voices()] or ["bm_george"]
    style = sum(k.get_voice_style(v) for v in names) / len(names)
    with _kokoro_lock:
        samples, rate = k.create(text, voice=style, speed=max(0.5, min(1.5, speed)),
                                 lang="en-gb" if names[0].startswith("b") else "en-us")
    pcm = (np.clip(samples, -1, 1) * 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.tobytes())
    return buf.getvalue()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        # the page's own code changes often: make the browser check for a newer copy every time
        # (unchanged files still answer 304, so nothing is downloaded twice)
        if self.path.split("?")[0].endswith((".html", ".js", ".css", "/")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        line = str(args[0]) if args else ""
        if "/api/" in line and "/api/td/status" not in line:   # status is polled, keep the console quiet
            super().log_message(fmt, *args)

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/td/stream"):
            return self.stream_td()
        if self.path == "/api/td/status":
            try:
                age = time.time() - os.path.getmtime(TD_FRAME)
            except OSError:
                return self.send_json({"ok": False, "age": None})
            return self.send_json({"ok": age < 2.0, "age": round(age, 2)})
        if self.path == "/api/renders":
            files = sorted([f for f in os.listdir(RENDERS) if f.endswith(".glb")], reverse=True)
            return self.send_json([{"model": "renders/" + f,
                                    "image": "renders/" + f[:-4] + ".png" if os.path.exists(os.path.join(RENDERS, f[:-4] + ".png")) else None}
                                   for f in files])
        if self.path == "/api/blender/status":
            try:
                r = mcp([("scene", {})])[0]
                return self.send_json({"ok": not r["error"], "tool": r["tool"],
                                       "text": (r["error"] or r["text"])[:600]})
            except Exception as e:
                return self.send_json({"ok": False, "text": f"{type(e).__name__}: {e}"})
        return super().do_GET()

    def do_POST(self):
        if self.path == "/api/td/constellation":
            return self.save_live_constellation()
        if self.path == "/api/talk":
            return self.talk()
        if self.path == "/api/stt":
            return self.stt()
        if self.path == "/api/tts":
            return self.tts()
        if self.path != "/api/blender/build":
            return self.send_json({"error": "not found"}, 404)
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if not LOCK.acquire(blocking=False):
            return self.send_json({"ok": False, "log": ["Blender is busy with another job"]})
        try:
            print(f"→ Sending constellation to Blender via MCP ({len(data.get('stars', []))} stars)")
            return self.send_json(build_and_export(data))
        except Exception as e:
            return self.send_json({"ok": False, "log": [f"{type(e).__name__}: {e}"]})
        finally:
            LOCK.release()

    def stream_td(self):
        """MJPEG stream of the TouchDesigner nebula: TD writes renders/td_frame.jpg,
        every new version of that file is pushed to the browser as the next frame."""
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=tdframe")
        self.send_header("Cache-Control", "no-cache, no-store")
        self.end_headers()
        last = 0.0
        try:
            while True:
                try:
                    mtime = os.path.getmtime(TD_FRAME)
                except OSError:
                    mtime = 0.0
                if mtime and mtime != last:
                    try:
                        with open(TD_FRAME, "rb") as f:
                            jpg = f.read()
                    except OSError:          # TD is replacing the file right now: try again next tick
                        time.sleep(0.01)
                        continue
                    last = mtime
                    self.wfile.write(b"--tdframe\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(jpg))
                    self.wfile.write(jpg + b"\r\n")
                    self.wfile.flush()
                time.sleep(1 / 60)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass                             # the browser closed the page

    def stt(self):
        """Speech to text for Kharon. Body: one utterance as raw 16 kHz mono 16-bit PCM → {"ok", "text"}."""
        n = int(self.headers.get("Content-Length", 0))
        if n <= 0 or n > STT_RATE * 2 * 30:
            return self.send_json({"ok": False, "error": "bad audio length"}, 400)
        pcm = self.rfile.read(n)
        try:
            return self.send_json({"ok": True, "text": transcribe(pcm)})
        except ImportError:
            return self.send_json({"ok": False, "error": "no_whisper"})
        except Exception as e:
            return self.send_json({"ok": False, "error": f"{type(e).__name__}: {e}"})

    def tts(self):
        """Text to speech for Kharon. Body: {"text", "voice", "speed"} → audio/wav (or JSON with an error)."""
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            text = str(req.get("text", "")).strip()[:600]
            if not text:
                return self.send_json({"ok": False, "error": "no text"}, 400)
            wav = synthesize(text, str(req.get("voice", "bm_george")), float(req.get("speed", 1.0)))
        except ImportError:
            return self.send_json({"ok": False, "error": "no_tts"})
        except Exception as e:
            return self.send_json({"ok": False, "error": f"{type(e).__name__}: {e}"})
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(wav)))
        self.end_headers()
        self.wfile.write(wav)

    def talk(self):
        """One turn of the conversation with the historical figure in Kharon.
        Body: {"figure": id, "messages": [{"role": "user"|"assistant", "content": str}, ...]} → {"ok", "text"}."""
        length = int(self.headers.get("Content-Length", 0))
        if length > 100_000:
            return self.send_json({"ok": False, "error": "too long"}, 413)
        try:
            data = json.loads(self.rfile.read(length) or b"{}")
            fid = data.get("figure")
            if fid not in FIGURES:
                raise ValueError("unknown figure")
            msgs = [{"role": m["role"], "content": str(m["content"])[:1000]}
                    for m in data.get("messages", []) if m.get("role") in ("user", "assistant") and str(m.get("content", "")).strip()]
        except Exception as e:
            return self.send_json({"ok": False, "error": f"{type(e).__name__}: {e}"}, 400)
        msgs = msgs[-TALK_HISTORY:]
        while msgs and msgs[0]["role"] != "user":       # the conversation sent to Claude must start with the visitor
            msgs.pop(0)
        if not msgs:
            return self.send_json({"ok": False, "error": "nothing said yet"}, 400)
        return self.send_json(ask_figure(fid, msgs))

    def save_live_constellation(self):
        """Write the constellation currently on the harp to renders/constellation_live.json.
        TouchDesigner keeps a Text DAT synced to that file and rebuilds its nebula on change."""
        length = int(self.headers.get("Content-Length", 0))
        if length > 2_000_000:
            return self.send_json({"ok": False, "error": "payload too large"}, 413)
        try:
            data = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(data.get("stars"), list) or not isinstance(data.get("strings"), list):
                raise ValueError("expected 'stars' and 'strings' lists")
        except Exception as e:
            return self.send_json({"ok": False, "error": f"{type(e).__name__}: {e}"}, 400)
        tmp = LIVE_JSON + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.replace(tmp, LIVE_JSON)       # atomic: TD never reads a half-written file
        return self.send_json({"ok": True, "strings": len(data["strings"])})


def open_in_chrome(url):
    """Open the page in Google Chrome (falls back to the system's default browser if Chrome is not installed)."""
    for base in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        path = os.path.join(os.environ.get(base, ""), "Google", "Chrome", "Application", "chrome.exe")
        if os.path.isfile(path):
            webbrowser.register("chrome", None, webbrowser.BackgroundBrowser(path))
            webbrowser.get("chrome").open(url)
            return
    webbrowser.open(url)


if __name__ == "__main__":
    # On Windows SO_REUSEADDR lets several app.py processes share one port, and requests
    # then go to a random (possibly outdated) one. Refuse to start a second copy instead.
    ThreadingHTTPServer.allow_reuse_address = False
    try:
        server = ThreadingHTTPServer(("localhost", PORT), Handler)
    except OSError:
        sys.exit(f"Port {PORT} is already in use: close the other app.py first (or its terminal window).")
    print(f"Universe in Hand running → http://localhost:{PORT}")
    print("Step 3 shows the live TouchDesigner nebula: keep constellation_nebula.toe open in TouchDesigner.")
    threading.Timer(1.0, lambda: open_in_chrome(f"http://localhost:{PORT}/universe/")).start()

    def preload_whisper():   # load speech recognition now, so Kharon's first sentence doesn't wait for it
        try:
            whisper_model()
        except ImportError:
            print("faster-whisper is not installed: Kharon uses the browser's speech recognition")
        except Exception as e:
            print(f"Whisper failed to load ({type(e).__name__}: {e})")
        try:
            kokoro()
        except ImportError:
            print("kokoro-onnx is not installed: Kharon uses the browser's voices")
        except Exception as e:
            print(f"Kokoro failed to load ({type(e).__name__}: {e})")
    threading.Thread(target=preload_whisper, daemon=True).start()
    server.serve_forever()
