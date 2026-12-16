# Generic GPU render runtime: headless Chrome (Vulkan/ANGLE) + Node + ffmpeg + Python.
# Holds no project code, fonts or secrets: every job ships its own bundle.
FROM nvidia/cuda:12.6.3-base-ubuntu24.04
ENV DEBIAN_FRONTEND=noninteractive \
    NVIDIA_DRIVER_CAPABILITIES=all \
    CHROME=/usr/bin/google-chrome \
    CHROME_ARGS="--no-sandbox --use-angle=vulkan --enable-features=Vulkan --ignore-gpu-blocklist --enable-gpu" \
    NODE_PATH=/usr/lib/node_modules \
    PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
      python3 python3-pip python3-numpy ffmpeg libvulkan1 libegl1 libgl1 libgles2 fonts-noto-core \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends google-chrome-stable nodejs \
 && npm install -g playwright-core@1 && npm cache clean --force \
 && pip3 install --no-cache-dir --break-system-packages runpod \
 && apt-get clean
WORKDIR /worker
COPY handler.py probe.mjs ./
CMD ["python3", "-u", "/worker/handler.py"]
