"""RunPod streaming handler: unpack a job bundle, run its command, stream logs and output files back.

input: {"bundle": base64 tar.gz, "cmd": "bash command run inside the bundle dir",
        "outputs": ["relative/path", ...], "timeout": seconds}
   or: {"probe": true}  -> GPU/WebGL check only.
Yields {"log": "..."} lines, then {"file", "i", "n", "size", "sha256", "data"} chunks
(base64, 1 MiB raw each), then {"done": true, "rc": int, "secs": float}.
"""

import base64, hashlib, io, os, shutil, subprocess, tarfile, tempfile, time
import runpod

CHUNK = 1 << 20


def run(cmd, cwd, timeout):
    p = subprocess.Popen(
        ["bash", "-lc", cmd],
        cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    end, buf = time.time() + timeout, []
    for line in p.stdout:
        buf.append(line.rstrip())
        if len(buf) >= 20:
            yield {"log": "\n".join(buf)}
            buf = []
        if time.time() > end:
            p.kill()
            buf.append(f"TIMEOUT after {timeout}s")
            break
    if buf:
        yield {"log": "\n".join(buf)}
    yield {"rc": p.wait()}


def handler(job):
    inp, t0 = job["input"], time.time()
    if inp.get("probe"):
        rc = None
        for m in run(
            "nvidia-smi --query-gpu=name,driver_version --format=csv,noheader; node /worker/probe.mjs",
            "/worker",
            120,
        ):
            if "rc" in m:
                rc = m["rc"]
            else:
                yield m
        yield {"done": True, "rc": rc, "secs": round(time.time() - t0, 2)}
        return
    d = tempfile.mkdtemp(prefix="job-")
    with tarfile.open(
        fileobj=io.BytesIO(base64.b64decode(inp["bundle"])), mode="r:gz"
    ) as t:
        t.extractall(d, filter="data")
    rc = None
    for m in run(inp["cmd"], d, int(inp.get("timeout", 900))):
        if "rc" in m:
            rc = m["rc"]
        else:
            yield m
    for rel in inp.get("outputs", []):
        f = os.path.realpath(os.path.join(d, rel))
        if not f.startswith(d + os.sep) or not os.path.isfile(f):
            yield {"log": f"missing output {rel}"}
            continue
        data = open(f, "rb").read()
        n, h = max(1, -(-len(data) // CHUNK)), hashlib.sha256(data).hexdigest()
        for i in range(n):
            yield {
                "file": rel,
                "i": i,
                "n": n,
                "size": len(data),
                "sha256": h,
                "data": base64.b64encode(data[i * CHUNK : (i + 1) * CHUNK]).decode(),
            }
    shutil.rmtree(d, ignore_errors=True)  # warm workers are reused: never leave a job behind
    yield {"done": True, "rc": rc, "secs": round(time.time() - t0, 2)}


runpod.serverless.start({"handler": handler})
