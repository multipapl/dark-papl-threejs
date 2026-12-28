"""The maps Tripo baked into a GLB -> the maps of the game. For the textures.py of a character, run with the Python of ComfyUI (it has PIL and numpy)."""
import io, json, os, struct
import numpy as np
from PIL import Image

def maps(file):
    """color, rm (green is roughness, blue is metal) and normal of the first material."""
    with open(file, 'rb') as f:
        f.read(12); n = struct.unpack('<II', f.read(8))[0]; head = json.loads(f.read(n)); f.read(8); base = f.tell()
        def read(texture):
            source = head['textures'][texture['index']]; image = source.get('source', source.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
            view = head['bufferViews'][head['images'][image]['bufferView']]
            f.seek(base + view.get('byteOffset', 0)); return Image.open(io.BytesIO(f.read(view['byteLength']))).convert('RGB')
        m = head['materials'][0]; p = m['pbrMetallicRoughness']
        return {k: read(t) for k, t in (('color', p.get('baseColorTexture')), ('rm', p.get('metallicRoughnessTexture')), ('normal', m.get('normalTexture'))) if t}

def save(image, file, size):
    if not isinstance(image, Image.Image): image = Image.fromarray(np.clip(image * 255 + .5, 0, 255).astype('uint8'))
    os.makedirs(os.path.dirname(file), exist_ok=True)
    image.resize((size, size), Image.LANCZOS).save(file, quality=94, subsampling=0); print(os.path.basename(file), image.size, '->', size)

def grey(color): return (color @ np.array([.3, .59, .11]))[..., None]
def array(image): return np.asarray(image, 'float32') / 255
