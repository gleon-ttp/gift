"""Scocca leggera per gli avversari: la stessa forma di car.glb con molti meno triangoli.

Uso: python scripts/models/rival.py   (dopo build.py)
"""
import numpy as np
import trimesh
import fast_simplification

scene = trimesh.load('public/models/car.glb')
src = scene.geometry['body']
src.merge_vertices(merge_norm=True)
v, f = fast_simplification.simplify(src.vertices.astype(np.float32), src.faces.astype(np.int32), target_count=4200, agg=4)
m = trimesh.Trimesh(v, f, process=True)
m.visual = trimesh.visual.ColorVisuals(m)
out = trimesh.Scene()
out.add_geometry(m, node_name='body', geom_name='body')
data = out.export(file_type='glb', include_normals=True)
open('public/models/rival.glb', 'wb').write(data)
print(len(m.faces), 'triangoli', len(data) // 1024, 'KB')
