"""Makes radx_safety/scene.onnx: the image half of OpenCLIP ViT-B/32 without its weights. Needs the `onnx` package.

    python tools/make_scene_graph.py
"""
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

sys.path.insert(0, str(Path(__file__).parent.parent))
from radx_safety.scene import places   # noqa: E402

W, HEADS, LAYERS, TOKENS, OUT = 768, 12, 12, 50, 512
shapes = {"visual.class_embedding": (W,), "visual.positional_embedding": (TOKENS, W), "visual.proj": (W, OUT), "visual.conv1.weight": (W, 3, 32, 32)}
for n in ("ln_pre", "ln_post"):
    shapes |= {f"visual.{n}.weight": (W,), f"visual.{n}.bias": (W,)}
for i in range(LAYERS):
    b = f"visual.transformer.resblocks.{i}."
    shapes |= {b + "attn.in_proj_weight": (3 * W, W), b + "attn.in_proj_bias": (3 * W,), b + "attn.out_proj.weight": (W, W), b + "attn.out_proj.bias": (W,),
               b + "ln_1.weight": (W,), b + "ln_1.bias": (W,), b + "ln_2.weight": (W,), b + "ln_2.bias": (W,),
               b + "mlp.c_fc.weight": (4 * W, W), b + "mlp.c_fc.bias": (4 * W,), b + "mlp.c_proj.weight": (W, 4 * W), b + "mlp.c_proj.bias": (W,)}

nodes, inits, count = [], [], 0


def op(kind, *inputs, outputs=1, **attrs):
    global count
    names = [f"t{count + i}" for i in range(outputs)]
    count += outputs
    nodes.append(helper.make_node(kind, list(inputs), names, **attrs))
    return names[0] if outputs == 1 else names


def const(name, value):
    inits.append(numpy_helper.from_array(np.array(value), name))
    return name


for name, (offset, size) in places(shapes).items():
    t = TensorProto(name=name, data_type=TensorProto.FLOAT, dims=shapes[name], data_location=TensorProto.EXTERNAL)
    for k, v in (("location", "scene_weights.bin"), ("offset", offset), ("length", size)):
        t.external_data.add(key=k, value=str(v))
    inits.append(t)

linear = lambda x, n: op("Add", op("MatMul", x, op("Transpose", n + ".weight", perm=[1, 0])), n + ".bias")
norm = lambda x, n: op("LayerNormalization", x, n + ".weight", n + ".bias", axis=-1, epsilon=1e-5)
split = const("three", np.array([W, W, W], np.int64))
heads, flat = const("heads", np.array([0, TOKENS, HEADS, W // HEADS], np.int64)), const("flat", np.array([0, TOKENS, W], np.int64))
scale, quick = const("scale", np.float32((W // HEADS) ** -0.5)), const("quick", np.float32(1.702))

x = op("Conv", "pictures", "visual.conv1.weight", strides=[32, 32], kernel_shape=[32, 32])
x = op("Transpose", op("Reshape", x, const("grid", np.array([0, W, TOKENS - 1], np.int64))), perm=[0, 2, 1])
n = op("Shape", "pictures", start=0, end=1)
first = op("Expand", op("Reshape", "visual.class_embedding", const("one", np.array([1, 1, W], np.int64))), op("Concat", n, const("rest", np.array([1, W], np.int64)), axis=0))
x = norm(op("Add", op("Concat", first, x, axis=1), "visual.positional_embedding"), "visual.ln_pre")
for i in range(LAYERS):
    b = f"visual.transformer.resblocks.{i}."
    q, k, v = op("Split", op("Add", op("MatMul", norm(x, b + "ln_1"), op("Transpose", b + "attn.in_proj_weight", perm=[1, 0])), b + "attn.in_proj_bias"), split, outputs=3, axis=-1)
    q, v = (op("Transpose", op("Reshape", t, heads), perm=[0, 2, 1, 3]) for t in (q, v))
    k = op("Transpose", op("Reshape", k, heads), perm=[0, 2, 3, 1])
    a = op("MatMul", op("Softmax", op("Mul", op("MatMul", q, k), scale), axis=-1), v)
    x = op("Add", x, linear(op("Reshape", op("Transpose", a, perm=[0, 2, 1, 3]), flat), b + "attn.out_proj"))
    h = linear(norm(x, b + "ln_2"), b + "mlp.c_fc")
    x = op("Add", x, linear(op("Mul", h, op("Sigmoid", op("Mul", h, quick))), b + "mlp.c_proj"))
x = op("Gather", norm(x, "visual.ln_post"), const("zero", np.int64(0)), axis=1)
x = op("MatMul", x, "visual.proj")
nodes.append(helper.make_node("LpNormalization", [x], ["numbers"], axis=-1, p=2))

graph = helper.make_graph(nodes, "openclip-vit-b-32-image", [helper.make_tensor_value_info("pictures", TensorProto.FLOAT, ["n", 3, 224, 224])],
                          [helper.make_tensor_value_info("numbers", TensorProto.FLOAT, ["n", OUT])], inits)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)
target = Path(__file__).parent.parent / "radx_safety" / "scene.onnx"
target.write_bytes(model.SerializeToString())
print(target, target.stat().st_size)
