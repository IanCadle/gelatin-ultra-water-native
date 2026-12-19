"""Fit colour ramps and octave amplitudes to a four-quadrant material study.

Optional authoring tool only. python measure.py <geology PNG> <organic PNG>
Reads pixels and prints numeric descriptors. The player synthesizes its own maps.
Quadrants in reading order: sand, basalt, shingle, limestone, then
driftwood, palm leaflet, sea star skin and palm bark.
"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image

def measure(rgb):
    rgb = rgb.astype(float) / 255
    linear = np.where(rgb <= .04045, rgb/12.92, ((rgb+.055)/1.055)**2.4)
    y = rgb @ [.2126, .7152, .0722]
    # Trim extreme tails to avoid reproducing hard illumination or black voids.
    cuts = np.percentile(y, [2, 18, 38, 62, 82, 98])
    palette = [linear[(y>=a) & (y<=b)].mean(axis=0) for a,b in cuts.reshape(3,2)]
    rms = []
    for _ in range(6):
        h,w = y.shape
        reduced = y[:h//2*2,:w//2*2].reshape(h//2,2,w//2,2).mean(axis=(1,3))
        rms.append(np.sqrt(max(0, y.var()-reduced.var())))
        y = reduced
    return dict(linearRGB=np.round(palette,5).tolist(), bands=np.round(rms,5).tolist())

def atlas(path, materials):
    rgb = np.asarray(Image.open(Path(path)))[:,:,:3]
    h,w = np.array(rgb.shape[:2])//2
    if min(h,w) < 128:
        raise ValueError("Reference too small to measure six frequency bands")
    result = {}
    for n,name in enumerate(materials):
        y,x = n//2*h,n%2*w
        result[name] = measure(rgb[y+10:y+h-10,x+10:x+w-10])
    return result

if __name__ == '__main__':
    minerals = atlas(sys.argv[1], ['sand','basalt','shingle','limestone'])
    plants = atlas(sys.argv[2], ['wood','leaf','star','bark'])
    print(json.dumps(minerals | plants, indent=2))
